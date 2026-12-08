'use strict';
// bridge/tts/setup.sh: the uv installer is checked against a pinned SHA-256 before it runs. The checks on the
// script's text run everywhere; its install_uv function is also run, with a pretend curl and installer in a
// temporary folder, where a bash is at hand (not on Windows, where "bash" may be WSL's: there only with
// CUFF_TEST_BASH set to a bash.exe that is not WSL's).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SH = fs.readFileSync(path.join(__dirname, 'tts', 'setup.sh'), 'utf8').replace(/\r\n/g, '\n');
const BASH = process.env.CUFF_TEST_BASH || (process.platform === 'win32' ? '' : 'bash');

// A line where curl's output goes into a shell: after a "|", past any VAR=value words, the command is sh, bash or dash.
function pipesCurlIntoShell(text) {
  return text.split('\n').filter((line) => line.includes('curl')).some((line) => line.split('|').slice(1).some((part) => {
    const words = part.trim().split(/\s+/);
    while (words.length && words[0].includes('=')) words.shift();
    return ['sh', 'bash', 'dash'].includes(words[0]);
  }));
}

test('setup.sh pins the uv installer by SHA-256 and never pipes a download into a shell', () => {
  assert.match(SH, /^UV_VERSION=\d+\.\d+\.\d+$/m);
  assert.match(SH, /^UV_INSTALLER_SHA256=[0-9a-f]{64}$/m);
  assert.ok(!pipesCurlIntoShell(SH), 'a curl output is piped into a shell');
  // The check itself: it catches the old form and lets a checksum pipe and the script's echo lines through.
  assert.ok(pipesCurlIntoShell('curl -LsSf https://x/install.sh | UV_UNMANAGED_INSTALL=/usr/local/bin sh'));
  assert.ok(pipesCurlIntoShell('curl -fsS https://x/a.sh | bash -s --'));
  assert.ok(!pipesCurlIntoShell('curl -LsSf https://x/install.sh | sha256sum'));
  assert.ok(!pipesCurlIntoShell('  echo "+ curl -LsSf -o <temporary folder>/install.sh $url"'));
  assert.match(SH, /install_uv \|\| exit 1/);
  assert.match(SH, /SHA-256 changes with UV_VERSION/);
});

// The function from setup.sh, run on its own.
function runInstallUv({ installer, sha, dry, curlFails }) {
  const fn = /^install_uv\(\) \{\n[\s\S]*?\n\}\n/m.exec(SH);
  assert.ok(fn, 'install_uv() not found in setup.sh');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-uvsh-'));
  const bin = path.join(tmp, 'bin');
  const dest = path.join(tmp, 'dest');
  fs.mkdirSync(bin);
  fs.mkdirSync(dest);
  fs.writeFileSync(path.join(tmp, 'installer.sh'), installer);
  // A pretend curl: notes that it ran and writes the pretend installer to the -o file.
  fs.writeFileSync(path.join(bin, 'curl'), '#!/bin/sh\n: > "$CW_TMP/curl-ran"\n[ -z "$CW_CURL_FAILS" ] || exit 22\n'
    + 'while [ $# -gt 0 ]; do if [ "$1" = -o ]; then cp "$CW_TMP/installer.sh" "$2"; fi; shift; done\n', { mode: 0o755 });
  const script = 'set -euo pipefail\nPATH="$CW_TMP/bin:$PATH"\nUV_VERSION=0.0.1\nUV_INSTALLER_SHA256=' + sha + '\nUV_DIR="$CW_TMP/dest"\nDRY="${CW_DRY:-}"\n'
    + fn[0] + 'install_uv || exit 1\necho finished\n';
  fs.writeFileSync(path.join(tmp, 'run.sh'), script);
  const toBash = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (m, d) => '/' + d.toLowerCase()) : p);
  const r = spawnSync(BASH, [toBash(path.join(tmp, 'run.sh'))], {
    encoding: 'utf8',
    env: { ...process.env, CW_TMP: toBash(tmp), CW_DRY: dry ? '1' : '', CW_CURL_FAILS: curlFails ? '1' : '' },
  });
  const out = { status: r.status, stdout: r.stdout, stderr: r.stderr, ran: fs.existsSync(path.join(dest, 'installed')), curlRan: fs.existsSync(path.join(tmp, 'curl-ran')) };
  fs.rmSync(tmp, { recursive: true, force: true });
  return out;
}

const INSTALLER = '#!/bin/sh\n: > "$UV_UNMANAGED_INSTALL/installed"\n';
const GOOD = crypto.createHash('sha256').update(INSTALLER).digest('hex');
const skip = !BASH || spawnSync(BASH, ['-c', 'command -v sha256sum'], { encoding: 'utf8' }).status !== 0 ? 'needs bash with sha256sum' : false;

test('the installer runs when its SHA-256 matches', { skip }, () => {
  const r = runInstallUv({ installer: INSTALLER, sha: GOOD });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(r.ran, 'the installer did not run');
  assert.match(r.stdout, /finished/);
});

test('a different installer is refused, not run, and setup stops with a clear message', { skip }, () => {
  const r = runInstallUv({ installer: INSTALLER + 'echo something else\n', sha: GOOD });
  assert.strictEqual(r.status, 1);
  assert.ok(!r.ran, 'the changed installer ran');
  assert.doesNotMatch(r.stdout, /finished/);
  assert.match(r.stderr, /is not the one this script expects/);
  assert.match(r.stderr, /Stopped without running it/);
});

test('a failed download stops setup', { skip }, () => {
  const r = runInstallUv({ installer: INSTALLER, sha: GOOD, curlFails: true });
  assert.strictEqual(r.status, 1);
  assert.ok(!r.ran);
  assert.match(r.stderr, /Could not download the uv installer/);
});

test('DRY_RUN only says what it would do', { skip }, () => {
  const r = runInstallUv({ installer: INSTALLER, sha: GOOD, dry: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!r.curlRan, 'curl ran in a dry run');
  assert.ok(!r.ran);
  assert.match(r.stdout, /check that its SHA-256 is [0-9a-f]{64}/);
});

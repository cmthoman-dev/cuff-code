#!/usr/bin/env node
// Builds the release's bridge bundle: everything that runs on the computer, as one .tar.gz, for
// `node bridge/bridge.js --update` (and for people who would rather unpack than clone).
//
//   node scripts/build-bridge-bundle.js [--out dist] [--tag v2.1.0]
//   node scripts/build-bridge-bundle.js --tag v2.1.0-rc.3     a release candidate's bundle (see build below)
//
// Writes <out>/bridge-bundle-v<version>.tar.gz. The tag defaults to v + the VERSION file and has to equal
// it. The same files always give the same bytes (sorted, fixed times and owners), so a build can be
// checked by building it again.
//
// What goes in: bridge/ without its tests, hooks/ and .claude-plugin/ (the plugin), VERSION, the licence
// and notice, and the install, uninstall and doctor scripts with the helper they load (scripts/common.ps1).
// Nothing else: no apps, no docs, no tests, no build files.
// Inside it is one folder, cuff-code-bridge-<version>/, which update.js strips.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pack } = require('../bridge/tar.js');

const ROOT = path.resolve(__dirname, '..');
const DIRS = ['bridge', 'hooks', '.claude-plugin'];
const FILES = ['VERSION', 'LICENSE', 'NOTICE', 'install.ps1', 'install.sh', 'uninstall.ps1', 'doctor.ps1', 'scripts/common.ps1', 'scripts/prerequisites.json', 'scripts/verify-release.js'];
// Left out of the folders above: tests, local tool folders and what a machine makes while running.
const SKIP_DIRS = new Set(['__pycache__', '.venv', 'venv', 'models', 'node_modules']);
const SKIP_FILE = /(\.test\.js|\.pyc|\.log)$|^\.gitignore$|^test_[^/]*\.py$|^test-[^/]*\.js$/;
const GZIP_OS_UNIX = 3;

function walk(dir, rel, out) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const here = rel + '/' + name;
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink()) throw new Error(here + ' is a link: the bundle holds plain files only');
    if (st.isDirectory()) { if (!SKIP_DIRS.has(name)) walk(full, here, out); continue; }
    if (SKIP_FILE.test(name)) continue;
    out.push(here);
  }
}

// The paths (relative to the repository root, with "/") that go into the bundle, sorted.
function collect(root = ROOT) {
  const out = [];
  for (const d of DIRS) walk(path.join(root, d), d, out);
  for (const f of FILES) {
    if (!fs.existsSync(path.join(root, f))) throw new Error(f + ' is missing');
    out.push(f);
  }
  return out.sort();
}

// Files are stored with LF line endings in the bundle whatever the checkout did to them (a Windows
// checkout may have CRLF): scripts and the VERSION file read the same everywhere.
function bytesOf(root, rel) {
  const data = fs.readFileSync(path.join(root, ...rel.split('/')));
  return /\.(js|json|sh|ps1|py|html|txt|md|yml|yaml)$|^(VERSION|LICENSE|NOTICE)$|\.gitignore$/.test(rel) && data.includes(13)
    ? Buffer.from(data.toString('utf8').replace(/\r\n/g, '\n'))
    : data;
}

function build({ root = ROOT, tag = '' } = {}) {
  const version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('VERSION holds "' + version + '", not a version');
  // A release candidate's tag, v2.1.0-rc.3, makes the candidate's bundle: the same files, and a CANDIDATE file
  // ("rc.3") that tells the copy, and the updater, which candidate it is. VERSION still says 2.1.0.
  const m = /^v(\d+\.\d+\.\d+)(?:-(rc\.\d+))?$/.exec(tag);
  if (tag && (!m || m[1] !== version)) throw new Error('The tag ' + tag + ' is not v' + version + ' (the VERSION file), nor a candidate of it (v' + version + '-rc.N)');
  const candidate = (m && m[2]) || '';
  const full = version + (candidate ? '-' + candidate : '');
  const top = 'cuff-code-bridge-' + full;
  const files = collect(root).map((rel) => ({ rel, data: bytesOf(root, rel) }));
  if (candidate) files.push({ rel: 'CANDIDATE', data: Buffer.from(candidate + '\n') });
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const entries = files.map(({ rel, data }) => ({
    path: top + '/' + rel,
    data,
    mode: /\.sh$/.test(rel) ? 0o755 : 0o644,
  }));
  const gz = zlib.gzipSync(pack(entries, { mtime: 0 }), { level: 9 });
  // The gzip header's OS byte (RFC 1952) says which system wrote the file: zlib puts in this one's (Windows,
  // macOS and Linux differ), and nothing reads it. Fixed to 3 (Unix), so a rebuild on any system has the same
  // header. The modification time in the header is 0 already. (The compressed bytes themselves come from the zlib
  // in Node.js, so a rebuild to compare with a release uses the release's Node.js major version: 26.)
  gz[9] = GZIP_OS_UNIX;
  return { name: 'bridge-bundle-v' + full + '.tar.gz', bytes: gz, files: entries.length };
}

module.exports = { collect, build, GZIP_OS_UNIX };

if (require.main === module) {
  const args = process.argv.slice(2);
  const val = (flag, fallback) => { const i = args.indexOf(flag); return i === -1 ? fallback : args[i + 1] || fallback; };
  try {
    const out = path.resolve(val('--out', 'dist'));
    const r = build({ tag: val('--tag', '') });
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, r.name), r.bytes);
    console.log('Wrote ' + path.join(out, r.name) + ' (' + r.files + ' files, ' + r.bytes.length + ' bytes)');
  } catch (e) {
    console.error('::error::' + e.message);
    process.exit(1);
  }
}

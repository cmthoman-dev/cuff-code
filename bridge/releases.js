'use strict';
// Where release installs live, and which one is current. A release install is a folder of versions:
//
//   <root>/versions/2.1.0/   one release's bridge bundle, unpacked (bridge/, hooks/, VERSION ...)
//   <root>/versions/2.0.2/   the one before it, kept so that --rollback has somewhere to go
//   <root>/versions/2.2.0-rc.1/   a release candidate, when one was installed with --update --pre
//   <root>/current           a text file: the version in use ("2.1.0")
//   <root>/previous          a text file: the version --rollback goes back to
//   <root>/stt/              the dictation setup (.venv and models/): made once, shared by every version
//   <root>/start.js, start.ps1   launchers that start the version in use (a logon task points at start.ps1)
//   <root>/switched-from     git checkouts moved over to releases (bridge.js --update --switch-to-releases)
//   <root>/pq-verified       written once an update here has checked a post-quantum (ML-DSA) signature
//
// A text file rather than a link, because a link needs rights on Windows that an ordinary account may
// not have. update.js writes them; start.js reads `current`, so that whatever starts the bridge (the
// plugin's hook, a logon task, the setup page's restart button) starts the version in use.
// A git checkout never defers to this (it is developer mode and runs itself), unless it was switched over
// to releases with --switch-to-releases, which notes it in <root>/switched-from.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse, compare, isGitCheckout } = require('./version.js');

// A folder named in the bridge's config.json (the installer saves the places you chose there), or ''.
function configFolder(name, env, home) {
  try {
    const file = path.join(env.CUFF_STATE_DIR || path.join(home, '.cuffcode'), 'config.json');
    const v = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))[name];
    return typeof v === 'string' && path.isAbsolute(v) ? path.resolve(v) : '';
  } catch { return ''; }
}

// The folder holding the versions: CUFF_INSTALL_DIR in the environment, then in config.json (where install.ps1 saves
// the folder you chose, so that whatever starts the bridge finds it), then the default. Not the bridge's own
// folder (~/.cuffcode), which keeps the token and settings and is never replaced.
function installRoot(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.CUFF_INSTALL_DIR) return path.resolve(env.CUFF_INSTALL_DIR);
  const chosen = configFolder('CUFF_INSTALL_DIR', env, home);
  if (chosen) return chosen;
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'cuff-code');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'cuff-code');
}

const versionsDir = (root) => path.join(root, 'versions');
const versionDir = (root, version) => path.join(versionsDir(root), version);

// The install folder a copy belongs to when its bridge folder is <root>/versions/<version>/bridge, else ''.
function releaseRootOf(bridgeDir) {
  const dir = path.normalize(String(bridgeDir)).replace(/[\\/]+$/, '');
  const versionFolder = path.dirname(dir);
  const versions = path.dirname(versionFolder);
  if (path.basename(dir) !== 'bridge' || path.basename(versions) !== 'versions' || !parse(path.basename(versionFolder))) return '';
  return path.dirname(versions);
}

// Where the dictation setup lives: the speech server's Python environment (.venv) and the files it downloads
// (models/). It is several GB, made once by install.ps1 -Dictation, and has to outlive any one version, so a
// release install keeps it beside the versions, in <root>/stt, never inside versions/<v> (an update would
// otherwise leave the new version without it, and pruning would delete it). A git checkout, or any other
// copy, keeps it in its own bridge/stt, as it always has. CUFF_STT_HOME names another folder.
// The speech server's code (server.py, models.json, the requirement lists) always comes from the version.
function speechHome(bridgeDir, env = process.env) {
  if (env.CUFF_STT_HOME) return path.resolve(env.CUFF_STT_HOME);
  const root = releaseRootOf(bridgeDir);
  return root ? path.join(root, 'stt') : path.join(bridgeDir, 'stt');
}

// The version named in <root>/<name> ('current' or 'previous'), or '' when there is none or it is not a version.
function readPointer(root, name) {
  try {
    const text = fs.readFileSync(path.join(root, name), 'utf8').trim();
    return parse(text) ? text : '';
  } catch { return ''; }
}

// Written to a file of its own and renamed over the old one, so a reader sees the old or the new, never half.
function writePointer(root, name, version) {
  if (!parse(version)) throw new Error('not a version: ' + version);
  fs.mkdirSync(root, { recursive: true });
  const tmp = path.join(root, name + '.' + process.pid + '.tmp');
  fs.writeFileSync(tmp, version + '\n');
  fs.renameSync(tmp, path.join(root, name));
}
function clearPointer(root, name) {
  try { fs.unlinkSync(path.join(root, name)); } catch {}
}

// The installed versions that are complete (a bridge.js and a VERSION in them), newest first.
function installedVersions(root) {
  let names = [];
  try { names = fs.readdirSync(versionsDir(root)); } catch { return []; }
  return names.filter((n) => parse(n) && fs.existsSync(path.join(versionDir(root, n), 'bridge', 'bridge.js')))
    .sort((a, b) => compare(b, a));
}

// The git checkouts that were switched over to releases (one folder per line of <root>/switched-from).
function switchedCheckouts(root) {
  try {
    return fs.readFileSync(path.join(root, 'switched-from'), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  } catch { return []; }
}
function samePath(a, b) {
  const norm = (p) => {
    let r = path.resolve(p);
    try { r = fs.realpathSync(r); } catch {}
    return process.platform === 'win32' ? r.toLowerCase() : r;
  };
  return norm(a) === norm(b);
}
const isSwitched = (root, checkout) => switchedCheckouts(root).some((c) => samePath(c, checkout));
function setSwitched(root, checkout, on) {
  const list = switchedCheckouts(root).filter((c) => !samePath(c, checkout));
  if (on) list.push(path.resolve(checkout));
  fs.mkdirSync(root, { recursive: true });
  if (list.length) fs.writeFileSync(path.join(root, 'switched-from'), list.join('\n') + '\n');
  else clearPointer(root, 'switched-from');
}

// Launchers in the install folder that start whichever version is current, so that what starts the bridge
// (a logon task above all) keeps one path while the versions under it come and go. Every update writes them.
const START_JS = [
  '#!/usr/bin/env node',
  '// Cuff Code: runs bridge/start.js of the version named in "current" next to this file, with the same',
  '// options (--restart, --stop, --setup, --doctor, --update ...). Written by bridge/update.js; do not edit.',
  "'use strict';",
  "const fs = require('fs');",
  "const path = require('path');",
  "let v = '';",
  "try { v = fs.readFileSync(path.join(__dirname, 'current'), 'utf8').trim(); } catch {}",
  "if (!/^\\d+\\.\\d+\\.\\d+(-rc\\.\\d+)?$/.test(v)) { console.error('No version is current in ' + __dirname + ': run bridge/bridge.js --update from a copy of Cuff Code.'); process.exit(1); }",
  "const start = path.join(__dirname, 'versions', v, 'bridge', 'start.js');",
  'process.argv[1] = start;',
  'require(start);',
  '',
].join('\n');
const START_PS1 = [
  '# Cuff Code: runs bridge\\start.ps1 of the version named in "current" next to this file, with the same',
  '# options (-Restart, -Stop, -Setup, -Update ...). A logon task points here. Written by bridge/update.js; do not edit.',
  "$v = ''",
  "try { $v = ((Get-Content -LiteralPath (Join-Path $PSScriptRoot 'current') -TotalCount 1 -ErrorAction Stop) -join '').Trim() } catch { }",
  "if ($v -notmatch '^\\d+\\.\\d+\\.\\d+(-rc\\.\\d+)?$') { \"No version is current in ${PSScriptRoot}: run bridge\\bridge.js --update from a copy of Cuff Code.\"; exit 1 }",
  "& (Join-Path $PSScriptRoot \"versions\\$v\\bridge\\start.ps1\") @args",
  'exit $LASTEXITCODE',
  '',
].join('\r\n');
function writeLaunchers(root) {
  fs.mkdirSync(root, { recursive: true });
  for (const [name, text] of [['start.js', START_JS], ['start.ps1', START_PS1]]) {
    const file = path.join(root, name);
    try { if (fs.readFileSync(file, 'utf8') === text) continue; } catch {}
    const tmp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
  }
}

// The bridge.js to start when start.js (in `bridgeDir`) is not in a git checkout (or is one that was switched
// over to releases) and a release install is in use: { bridge, version, root }. null when this copy should
// simply run itself: --here, a git checkout, no install, or this copy already is the current one.
function installedBridge(bridgeDir, { here = false, env = process.env } = {}) {
  if (here) return null;
  const root = installRoot(env);
  const checkout = path.dirname(bridgeDir);
  if (isGitCheckout(checkout) && !isSwitched(root, checkout)) return null;
  const version = readPointer(root, 'current');
  if (!version) return null;
  const bridge = path.join(versionDir(root, version), 'bridge', 'bridge.js');
  if (!fs.existsSync(bridge)) return null;
  try {
    if (fs.realpathSync(bridge) === fs.realpathSync(path.join(bridgeDir, 'bridge.js'))) return null;
  } catch { return null; }
  return { bridge, version, root };
}

module.exports = {
  installRoot, versionsDir, versionDir, releaseRootOf, speechHome, readPointer, writePointer, clearPointer, installedVersions,
  installedBridge, switchedCheckouts, isSwitched, setSwitched, writeLaunchers, START_JS, START_PS1,
};

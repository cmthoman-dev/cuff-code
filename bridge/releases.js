'use strict';
// Where release installs live, and which one is current. A release install is a folder of versions:
//
//   <root>/versions/2.1.0/   one release's bridge bundle, unpacked (bridge/, hooks/, VERSION ...)
//   <root>/versions/2.0.2/   the one before it, kept so that --rollback has somewhere to go
//   <root>/current           a text file: the version in use ("2.1.0")
//   <root>/previous          a text file: the version --rollback goes back to
//
// A text file rather than a link, because a link needs rights on Windows that an ordinary account may
// not have. update.js writes them; start.js reads `current`, so that whatever starts the bridge (the
// plugin's hook, a logon task, the setup page's restart button) starts the version in use.
// A git checkout never defers to this: it is developer mode and runs itself.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse, isGitCheckout } = require('./version.js');

// The folder holding the versions. CUFF_INSTALL_DIR moves it (tests do that; so can you). Not the
// bridge's own folder (~/.cuffcode), which keeps the token and settings and is never replaced.
function installRoot(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.CUFF_INSTALL_DIR) return path.resolve(env.CUFF_INSTALL_DIR);
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'cuff-code');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'cuff-code');
}

const versionsDir = (root) => path.join(root, 'versions');
const versionDir = (root, version) => path.join(versionsDir(root), version);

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
    .sort((a, b) => { const x = parse(a), y = parse(b); return y[0] - x[0] || y[1] - x[1] || y[2] - x[2]; });
}

// The bridge.js to start when start.js (in `bridgeDir`) is not in a git checkout and a release install
// is in use: { bridge, version, root }. null when this copy should simply run itself: --here, a git
// checkout, no install, or this copy already is the current one.
function installedBridge(bridgeDir, { here = false, env = process.env } = {}) {
  if (here) return null;
  if (isGitCheckout(path.dirname(bridgeDir))) return null;
  const root = installRoot(env);
  const version = readPointer(root, 'current');
  if (!version) return null;
  const bridge = path.join(versionDir(root, version), 'bridge', 'bridge.js');
  if (!fs.existsSync(bridge)) return null;
  try {
    if (fs.realpathSync(bridge) === fs.realpathSync(path.join(bridgeDir, 'bridge.js'))) return null;
  } catch { return null; }
  return { bridge, version, root };
}

module.exports = { installRoot, versionsDir, versionDir, readPointer, writePointer, clearPointer, installedVersions, installedBridge };

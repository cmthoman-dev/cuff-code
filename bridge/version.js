'use strict';
// The version of Cuff Code this copy of the bridge belongs to. One number for the whole product: the
// VERSION file at the root of the repository (and of a release's bridge bundle) is its source of truth.
// The apps' versionName, the plugin's version in .claude-plugin/plugin.json and the release tag all
// equal it (scripts/check-version.js checks that). See "Releases" in docs/SETUP.md.
const fs = require('fs');
const path = require('path');

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;

// [major, minor, patch] of "1.2.3" (a leading "v" is allowed), or null.
function parse(text) {
  const m = VERSION_RE.exec(String(text || '').trim().replace(/^v/, ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// Negative when a is older than b, 0 when equal, positive when newer; null when either is not a version.
function compare(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// The version in <root>/VERSION, or '' when the file is missing or is not a version.
function readVersion(root) {
  try {
    const text = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
    return parse(text) ? text : '';
  } catch { return ''; }
}

// The version of the copy this file is in: bridge/ sits one level under the root that holds VERSION.
function bridgeVersion(bridgeDir = __dirname) {
  return readVersion(path.resolve(bridgeDir, '..')) || 'unknown';
}

// A git checkout (or linked worktree) has a ".git" at its root: that is developer mode. A release's
// bundle, and the copy a plugin cache holds, have none.
function isGitCheckout(root) {
  try { fs.statSync(path.join(root, '.git')); return true; } catch { return false; }
}

module.exports = { parse, compare, readVersion, bridgeVersion, isGitCheckout };

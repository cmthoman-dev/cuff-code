'use strict';
// The version of Cuff Code this copy of the bridge belongs to. One number for the whole product: the
// VERSION file at the root of the repository (and of a release's bridge bundle) is its source of truth.
// The apps' versionName, the plugin's version in .claude-plugin/plugin.json and the release tag all
// equal it (scripts/check-version.js checks that). See "Releases" in docs/SETUP.md.
const fs = require('fs');
const path = require('path');

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;
// A release candidate is named after the version it is a candidate for: 2.1.0-rc.3. The VERSION file never says
// so (a candidate is the very commit that may become the release); a candidate's bundle carries a CANDIDATE file
// ("rc.3") beside VERSION, written when the bundle is built (scripts/build-bridge-bundle.js).
const FULL_RE = /^(\d+)\.(\d+)\.(\d+)(?:-rc\.(\d+))?$/;
const CANDIDATE_RE = /^rc\.\d+$/;

// [major, minor, patch, candidate] of "1.2.3" or "1.2.3-rc.4" (a leading "v" is allowed), or null. The last is
// the candidate's number, and Infinity for the release itself: a candidate comes before its release.
function parse(text) {
  const m = FULL_RE.exec(String(text || '').trim().replace(/^v/, ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? Infinity : Number(m[4])] : null;
}
const isCandidate = (text) => { const p = parse(text); return !!p && p[3] !== Infinity; };

// Negative when a is older than b, 0 when equal, positive when newer; null when either is not a version.
function compare(a, b) {
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x[3] === y[3] ? 0 : x[3] < y[3] ? -1 : 1;
}

// The version in <root>/VERSION, or '' when the file is missing or is not a version.
function readVersion(root) {
  try {
    const text = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim();
    return VERSION_RE.test(text) ? text : '';
  } catch { return ''; }
}

// Which release candidate the copy in <root> is ("rc.3"), from its CANDIDATE file; '' for a release, a git
// checkout, or anything else.
function readCandidate(root) {
  try {
    const text = fs.readFileSync(path.join(root, 'CANDIDATE'), 'utf8').trim();
    return CANDIDATE_RE.test(text) ? text : '';
  } catch { return ''; }
}
const bridgeCandidate = (bridgeDir = __dirname) => readCandidate(path.resolve(bridgeDir, '..'));

// The version of the copy this file is in: bridge/ sits one level under the root that holds VERSION.
function bridgeVersion(bridgeDir = __dirname) {
  return readVersion(path.resolve(bridgeDir, '..')) || 'unknown';
}

// A git checkout (or linked worktree) has a ".git" at its root: that is developer mode. A release's
// bundle, and the copy a plugin cache holds, have none.
function isGitCheckout(root) {
  try { fs.statSync(path.join(root, '.git')); return true; } catch { return false; }
}

module.exports = { parse, compare, isCandidate, readVersion, readCandidate, bridgeVersion, bridgeCandidate, isGitCheckout };

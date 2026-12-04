'use strict';
// Where should the bridge run from? A linked git worktree (.claude/worktrees/<name>) holds only the
// tracked files: the speech servers' setup folders (bridge/stt/.venv, bridge/tts/...) are untracked,
// so a bridge started from there answers "Speech to text is not set up". start.js therefore starts
// the bridge from the main checkout when it is run from a worktree.
//
// No git needed: a linked worktree has a ".git" FILE ("gitdir: <main>/.git/worktrees/<name>") instead
// of a folder, and that folder's "commondir" file points back to the main ".git".
const fs = require('fs');
const path = require('path');

// The main checkout's root when `root` is a linked worktree, otherwise null (an ordinary checkout,
// a submodule, a bare repository, or anything unreadable).
function mainCheckoutOf(root) {
  try {
    const dotGit = path.join(root, '.git');
    if (!fs.statSync(dotGit).isFile()) return null;
    const m = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
    if (!m) return null;
    const gitDir = path.resolve(root, m[1]);
    const common = path.resolve(gitDir, fs.readFileSync(path.join(gitDir, 'commondir'), 'utf8').trim());
    if (path.basename(common) !== '.git') return null;
    const main = path.dirname(common);
    return path.resolve(main) === path.resolve(root) ? null : main;
  } catch { return null; }
}

// The bridge.js to start. `here` (--here, or CUFF_HERE=1) keeps the one next to this file.
// Returns { bridge, main }, where main is set only when the main checkout's copy replaces the local one.
function resolveBridge(bridgeDir, { here = false } = {}) {
  const local = path.join(bridgeDir, 'bridge.js');
  if (here) return { bridge: local, main: null };
  const main = mainCheckoutOf(path.dirname(bridgeDir));
  if (main) {
    const candidate = path.join(main, 'bridge', 'bridge.js');
    if (fs.existsSync(candidate)) return { bridge: candidate, main };
  }
  return { bridge: local, main: null };
}

module.exports = { mainCheckoutOf, resolveBridge };

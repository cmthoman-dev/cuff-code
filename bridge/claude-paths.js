'use strict';
// Where Claude keeps its things on this computer: the Claude desktop app's data folder, and Claude Code's own
// folder (login, settings, chats). install.ps1 looks in the same places (Find-ClaudeDesktopDir in scripts/common.ps1;
// scripts/test-scripts.ps1 checks that the two agree), and saves in config.json what it was told instead.
const fs = require('fs');
const os = require('os');
const path = require('path');

// The folders the desktop app may keep its data in, the usual one first. Installed as a Windows package it can be
// the package's own folder (Windows redirects what such an app writes under AppData), and a company's own setup of the
// app uses "Claude-3p".
function desktopCandidates(env = process.env, platform = process.platform, home = os.homedir()) {
  if (platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Claude')];
  if (platform !== 'win32') return [path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude')];
  const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  let packages = [];
  try { packages = fs.readdirSync(path.join(local, 'Packages')).filter((n) => /^(Anthropic\.?)?Claude_/i.test(n)).sort(); } catch {}
  return [path.join(roaming, 'Claude'), ...packages.map((n) => path.join(local, 'Packages', n, 'LocalCache', 'Roaming', 'Claude')), path.join(local, 'Claude-3p')];
}

// The desktop app's data folder: of the ones that hold its files, one with Claude Code sessions, and of several the
// one the app used last. '' when there is none (the app is not installed, or was never opened).
function findDesktopDir(env = process.env, platform = process.platform, home = os.homedir()) {
  const at = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
  let best = '', score = [-1, -1];
  for (const dir of desktopCandidates(env, platform, home)) {
    const sessions = at(path.join(dir, 'claude-code-sessions'));
    const used = Math.max(at(path.join(dir, 'config.json')), at(path.join(dir, 'claude_desktop_config.json')));
    if (!sessions && !used) continue;
    const s = [sessions ? 1 : 0, used];
    if (s[0] > score[0] || (s[0] === score[0] && s[1] > score[1])) { best = dir; score = s; }
  }
  return best;
}

// CUFF_CLAUDE_CONFIG_DIR (the environment or config.json) says which folder is this computer's own Claude Code login,
// whatever CLAUDE_CONFIG_DIR the bridge happened to be started with (a session of another account has its own). Claude
// Code treats its usual folder a little differently when it is named, so for that one the variable is taken out.
function applyConfigDir(env = process.env, saved = {}, home = os.homedir()) {
  const chosen = env.CUFF_CLAUDE_CONFIG_DIR || saved.CUFF_CLAUDE_CONFIG_DIR;
  if (typeof chosen !== 'string' || !path.isAbsolute(chosen)) return;
  const same = path.relative(path.resolve(chosen), path.join(home, '.claude')) === '';
  if (same) delete env.CLAUDE_CONFIG_DIR; else env.CLAUDE_CONFIG_DIR = path.resolve(chosen);
}

module.exports = { desktopCandidates, findDesktopDir, applyConfigDir };

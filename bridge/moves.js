// Records where a Claude session's transcript lives while the session works in a git worktree.
// Claude Code moves the transcript to <projects>/<project folder>--claude-worktrees-<name>/ on
// EnterWorktree and back on ExitWorktree; the bridge reads <state dir>/moves.json to find it.
// Run as a PostToolUse hook for EnterWorktree|ExitWorktree (hooks/hooks.json).
//
// moves.json: { "<session id>": { cwd, dir, project, at } }
//   cwd      the folder the session now works in (the worktree)
//   dir      the projects folder name its transcript now lives in
//   project  the original project folder name (where the session is listed)
//   at       when it was recorded (ms)
// ExitWorktree removes the entry. Fails silently and prints nothing: it must never disturb the session.
const fs = require('fs');
const os = require('os');
const path = require('path');

const WT_MARK = '--claude-worktrees-';
const STATE_DIR = process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
const FILE = path.join(STATE_DIR, 'moves.json');
const MAX_AGE = 90 * 24 * 3600_000; // entries of sessions long gone are dropped

function apply(input) {
  const id = String(input.session_id || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  let moves = {};
  try { moves = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch {}
  const now = Date.now();
  for (const k of Object.keys(moves)) if (!moves[k] || now - (moves[k].at || 0) > MAX_AGE) delete moves[k];
  if (input.tool_name === 'ExitWorktree') {
    const r = input.tool_response || {};
    if (r.restoredCwd === undefined && r.action === undefined) return; // it did not take effect
    delete moves[id];
  } else if (input.tool_name === 'EnterWorktree') {
    // transcript_path and cwd are those after the move.
    const dir = path.basename(path.dirname(String(input.transcript_path || '')));
    const i = dir.indexOf(WT_MARK);
    const cwd = String(input.cwd || (input.tool_response || {}).worktreePath || '');
    if (i <= 0 || !cwd) return;
    moves[id] = { cwd, dir, project: dir.slice(0, i), at: now };
  } else return;
  if (require('./legacy-state.js').pendingNotice()) return; // the install is still in the old folder: no new one beside it
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmp = FILE + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(moves));
  fs.renameSync(tmp, FILE);
}

let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => { try { apply(JSON.parse(raw.replace(/^﻿/, ''))); } catch {} });
process.stdin.on('error', () => {});

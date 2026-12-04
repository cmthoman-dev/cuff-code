// Where the bridge keeps its files, and what to say when an install from before the rename (Claude
// Watch, ~/.claude-watch) is still where it was. The old name appears in this file and in
// migrate-from-claude-watch.js, and nowhere else in the bridge's code. No dependencies.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const OLD_DIR_NAME = '.claude-watch';
const NEW_DIR_NAME = '.cuffcode';
const MIGRATE_COMMAND = 'node bridge/migrate-from-claude-watch.js';

const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

// How the two folders stand in [home]:
//   none      there is no old folder (a fresh install, or an install made after the rename)
//   pending   the old folder is there and the new one is not: the migration has not run
//   linked    the old name is a link (to the new folder, once migrated): nothing to do
//   conflict  both are real folders: the migration will not merge them
function legacyState(home = os.homedir()) {
  const oldDir = path.join(home, OLD_DIR_NAME);
  const newDir = path.join(home, NEW_DIR_NAME);
  let status;
  if (isLink(oldDir)) status = 'linked';
  else if (!isDir(oldDir)) status = 'none';
  else if (!isDir(newDir)) status = 'pending';
  else status = 'conflict';
  return { oldDir, newDir, status };
}

// The folder the bridge's files are in: CUFF_STATE_DIR, else ~/.cuffcode. Until the migration has
// run, the old folder is the one that holds them, so the scripts that only read or stop (--stop,
// the doctor, the uninstaller) look there; anything that would start or change things refuses.
function stateDir(env = process.env, home = os.homedir()) {
  if (env.CUFF_STATE_DIR) return env.CUFF_STATE_DIR;
  const s = legacyState(home);
  return s.status === 'pending' ? s.oldDir : s.newDir;
}

// What to tell someone whose settings are still in the old folder, or null when they are not.
// Only the default folders count: a CUFF_STATE_DIR is the person's own choice.
function pendingNotice(env = process.env, home = os.homedir()) {
  if (env.CUFF_STATE_DIR) return null;
  const s = legacyState(home);
  if (s.status !== 'pending') return null;
  return 'Your settings and logins are still in ' + s.oldDir + ' (Claude Watch, the name before Cuff Code). '
    + 'Cuff Code keeps them in ' + s.newDir + ', and will not start a fresh install next to the old one. '
    + 'With the bridge and Claude\'s background services stopped, run: ' + MIGRATE_COMMAND + '   '
    + '(or: node bridge/restart-sessions.js --migrate, which stops and restarts them for you). '
    + 'See docs/SETUP.md, "Upgrading from Claude Watch".';
}

module.exports = { legacyState, stateDir, pendingNotice, OLD_DIR_NAME, NEW_DIR_NAME, MIGRATE_COMMAND };

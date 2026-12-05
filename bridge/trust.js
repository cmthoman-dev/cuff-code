// Each login keeps its own list of trusted folders, and a background chat won't start in a folder
// its login hasn't trusted. A folder you trusted on this computer (in ~/.claude's list), or one
// inside it (a worktree under .claude/worktrees, say: Claude Code trusts those through their
// parent), is noted as trusted in the account folder's list too; nothing else is.
const fs = require('fs');
const path = require('path');

const norm = (p) => path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const within = (folder, root) => folder === root || folder.startsWith(root + '/');
const trusted = (j, want, inside) => Object.entries((j && j.projects) || {})
  .some(([k, v]) => v && v.hasTrustDialogAccepted && (inside ? within(want, norm(k)) : norm(k) === want));

// [dir]: the account's login folder; [cwd]: where the chat starts; [baseFile]: this computer's
// login's .claude.json. Returns the folder noted as trusted, or '' when nothing was written.
function trustLike(dir, cwd, baseFile, log = console.log) {
  if (!dir || !cwd) return '';
  const want = norm(cwd);
  let base;
  try { base = JSON.parse(fs.readFileSync(baseFile, 'utf8')); } catch { return ''; }
  if (!trusted(base, want, true)) return '';
  const file = path.join(dir, '.claude.json');
  let j = {};
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch (e) { if (e.code !== 'ENOENT') return ''; }
  if (trusted(j, want, false)) return '';
  j.projects = j.projects || {};
  const key = path.resolve(cwd).replace(/\\/g, '/');
  j.projects[key] = { ...(j.projects[key] || {}), hasTrustDialogAccepted: true };
  try {
    fs.writeFileSync(file + '.watch-tmp', JSON.stringify(j, null, 2));
    fs.renameSync(file + '.watch-tmp', file);
    log(`[${new Date().toISOString()}] ${path.basename(dir)} now trusts ${key}, as this computer's login does`);
    return key;
  } catch (e) { log('Could not note trust in ' + file + ': ' + e.message); return ''; }
}

module.exports = { trustLike };

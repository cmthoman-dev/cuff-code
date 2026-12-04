'use strict';
// Which folders an image named by a session's file card may be served from.
//
// 1. The folder the session works in (and, for a session in a Claude Code git worktree, the repository
//    it belongs to).
// 2. The session's own scratchpad, the folder Claude Code makes for its temporary files, which is where
//    screenshots and generated images end up:
//        <temp folder>/claude/<16 hex digits>/<the session's id>/scratchpad/...
//    only the scratchpad of the session whose card names the file (its id is in the transcript entry),
//    not another session's, and not the rest of the temp folder (which holds task output and other
//    programs' files). The temp folder is the system's, or CLAUDE_CODE_TMPDIR when that is set (Claude
//    Code puts its "claude" folder inside it).
//
// The check is made again when the picture is read, on real paths (see bridge.js), so a link inside
// either folder cannot lead out of it.
const path = require('path');
const { inside } = require('./safe.js');

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE = /\.(png|jpe?g|gif|bmp)$/i;

/** Claude Code's folder for temporary files, given the system temp folder and CLAUDE_CODE_TMPDIR. */
const claudeTemp = (osTmp, envTmp) => path.join(envTmp || osTmp, 'claude');

/**
 * The scratchpad folder of [sessionId] that the absolute path [where] is inside, or '' when it is not
 * inside that session's scratchpad. [tmpRoot]: Claude Code's temp folder (claudeTemp).
 */
function scratchRootOf(where, sessionId, tmpRoot) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || !tmpRoot) return '';
  const rel = path.relative(tmpRoot, where);
  if (!rel || path.isAbsolute(rel)) return '';
  const parts = rel.split(path.sep);
  if (parts.length < 4) return ''; // <hash>/<session>/scratchpad/<file>
  if (!/^[0-9a-f]{16}$/i.test(parts[0]) || parts[1].toLowerCase() !== sessionId.toLowerCase() || parts[2].toLowerCase() !== 'scratchpad') return '';
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return '';
  return path.join(tmpRoot, parts[0], parts[1], parts[2]);
}

/** The work folder and, for a Claude Code worktree, its repository (never a whole drive). */
function workRoots(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return [];
  const dir = path.resolve(cwd);
  const roots = [dir];
  // A worktree of Claude Code lives in <repository>/.claude/worktrees/<name>: the repository's own files are its files too.
  const wt = /^(.*?)[\\/]\.claude[\\/]worktrees[\\/][^\\/]+/.exec(dir);
  if (wt && wt[1]) roots.push(path.resolve(wt[1]));
  return roots.filter((r) => path.parse(r).root !== r);
}

/**
 * The folders image [file] may be served from for a card in the session [sessionId] working in [cwd]:
 * { roots: [...], scratch: [the roots that are scratchpads] }; empty when it is not an image, not an
 * absolute path, or in none of them.
 */
function pictureRoots(file, cwd, sessionId, tmpRoot) {
  const none = { roots: [], scratch: [] };
  if (typeof file !== 'string' || !IMAGE.test(file) || !path.isAbsolute(file)) return none;
  const where = path.resolve(file);
  const roots = workRoots(cwd).filter((r) => inside(r, where));
  const scratch = scratchRootOf(where, sessionId, tmpRoot);
  if (scratch) roots.push(scratch);
  return { roots, scratch: scratch ? [scratch] : [] };
}

module.exports = { claudeTemp, scratchRootOf, workRoots, pictureRoots, IMAGE, SESSION_ID };

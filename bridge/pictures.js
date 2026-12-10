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
// 3. The session's own tool-results folder, next to its transcript, where Claude Code keeps tool output
//    too long for the transcript (screenshots among it):
//        <projects folder>/<project>/<the session's id>/tool-results/...
//    again only that session's, by the id in the transcript entry.
//
// A relative path is taken from the folder the session works in, then checked like any other.
//
// The check is made again when the picture is read, on real paths (see bridge.js), so a link inside
// any of these folders cannot lead out of it.
const path = require('path');
const { inside } = require('./safe.js');

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// WebP is decoded by Windows' own codec (WIC) on a Windows bridge, and by the watch elsewhere.
const IMAGE = /\.(png|jpe?g|gif|bmp|webp)$/i;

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

/**
 * The tool-results folder of [sessionId] that the absolute path [where] is inside, or '' when it is not
 * inside that session's. [projectsDir]: the projects folder the session's transcript is in.
 */
function resultsRootOf(where, sessionId, projectsDir) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId) || !projectsDir) return '';
  const rel = path.relative(projectsDir, where);
  if (!rel || path.isAbsolute(rel)) return '';
  const parts = rel.split(path.sep);
  if (parts.length < 4) return ''; // <project>/<session>/tool-results/<file>
  if (parts.some((p) => p === '' || p === '.' || p === '..')) return '';
  if (parts[1].toLowerCase() !== sessionId.toLowerCase() || parts[2].toLowerCase() !== 'tool-results') return '';
  return path.join(projectsDir, parts[0], parts[1], parts[2]);
}

/** [file] as an absolute path: a relative one is taken from [cwd] (when that is absolute); '' when neither. */
function absolutePicture(file, cwd) {
  if (typeof file !== 'string' || !file) return '';
  if (path.isAbsolute(file)) return path.resolve(file);
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return '';
  return path.resolve(cwd, file);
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
 * { file: its absolute path, roots: [...], scratch: [the roots that are scratchpads], results: [the
 * roots that are tool-results folders] }; no roots when it is not an image or in none of them.
 * [projectsDir]: the projects folder the session's transcript is in.
 */
function pictureRoots(file, cwd, sessionId, tmpRoot, projectsDir) {
  const where = absolutePicture(file, cwd);
  const none = { file: where, roots: [], scratch: [], results: [] };
  if (!where || !IMAGE.test(where)) return none;
  const roots = workRoots(cwd).filter((r) => inside(r, where));
  const scratch = scratchRootOf(where, sessionId, tmpRoot);
  if (scratch) roots.push(scratch);
  const results = resultsRootOf(where, sessionId, projectsDir);
  if (results) roots.push(results);
  return { file: where, roots, scratch: scratch ? [scratch] : [], results: results ? [results] : [] };
}

// --- Picture files ---

// The file name extension for a pasted picture's media type, or '' for one the bridge doesn't show.
const PASTED_TYPES = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp' };
const pastedExt = (mediaType) => PASTED_TYPES[String(mediaType || '').toLowerCase()] || '';

// The media type of a picture file, by its name.
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
const typeOf = (file) => TYPES[path.extname(String(file)).slice(1).toLowerCase()] || 'application/octet-stream';

/**
 * Whether a picture's file is cut short, from its first and last bytes ([head], [tail]: a few KB of
 * each): a PNG without its end chunk, a JPEG without its end marker, a GIF without its trailer. Such a
 * file can still be opened, and comes out partly or wholly black, so it is reported rather than shown.
 * Other formats, and a file too short to tell, are not judged here.
 */
function cutShort(head, tail) {
  if (!head || head.length < 4 || !tail || !tail.length) return false;
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return tail.indexOf(Buffer.from('IEND')) < 0;
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return tail.indexOf(Buffer.from([0xff, 0xd9])) < 0;
  if (head.toString('latin1', 0, 4) === 'GIF8') return !tail.subarray(-16).includes(0x3b);
  return false;
}

// Small copies the bridge makes are named <id>-<the file's change time, or "b" for a picture kept in a
// transcript>-<size>-<how they are drawn>.jpg. A change to how they are drawn changes the last part, so
// copies drawn the old way are not served again (and are cleared away when the bridge starts).
const THUMB_RECIPE = 'r3';
const thumbName = (id, version, px) => `${id}-${version}-${px}-${THUMB_RECIPE}.jpg`;
const THUMB_NAME = new RegExp(`^[0-9a-f]{16}-(\\d+|b)-\\d+-${THUMB_RECIPE}\\.jpg$`);
/** Whether a file in the thumbnails folder should go: not named the current way, or older than [maxAgeMs]. */
const staleThumb = (name, mtimeMs, now, maxAgeMs) => !THUMB_NAME.test(name) || now - mtimeMs > maxAgeMs;

module.exports = {
  claudeTemp, scratchRootOf, resultsRootOf, absolutePicture, workRoots, pictureRoots, IMAGE, SESSION_ID,
  pastedExt, typeOf, cutShort, thumbName, staleThumb,
};

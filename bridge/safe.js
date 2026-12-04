'use strict';
// Small checks and cleaners for text that comes from outside the bridge (the watch, a transcript, the
// setup page) before it is used: put in a command, a note to a Claude session, or a path.
const path = require('path');

// Plain ASCII letters, digits and . _ % + - only: PowerShell reads other characters as quotes (the
// typographic single and double quotes among them) or as operators, and a leading - would be taken
// for an option.
const EMAIL_RE = /^[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*\.[A-Za-z]{2,24}$/;
const validEmail = (e) => typeof e === 'string' && e.length <= 254 && EMAIL_RE.test(e);

// A character class from code points and [first, last] ranges (so the source holds no invisible characters).
const unit = (n) => '\\u' + n.toString(16).padStart(4, '0');
const charClass = (...parts) => new RegExp('[' + parts.map((p) => (Array.isArray(p) ? unit(p[0]) + '-' + unit(p[1]) : unit(p))).join('') + ']', 'g');
// Controls (newline, tab, escape ...), line and paragraph separators, zero-width and direction marks.
const INVISIBLE = charClass([0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2066, 0x2069], 0xfeff);
// < and > in their plain and look-alike forms (single angle quotes, brackets, full-width).
const ANGLES = charClass(0x3c, 0x3e, 0x2039, 0x203a, 0x27e8, 0x27e9, 0x3008, 0x3009, 0xff1c, 0xff1e);
// " and its typographic forms.
const DOUBLE_QUOTES = charClass(0x22, [0x201c, 0x201f]);

/**
 * [text] made safe to put inside a note in quotes: control characters (newlines, tabs, escapes) and
 * angle brackets become spaces, double quotes become ', runs of spaces become one, and it is cut to
 * [max] characters (with "..."). A title can then neither break the note's framing nor pass for an
 * instruction of its own.
 */
function noteText(text, max = 80) {
  let t = String(text == null ? '' : text)
    .replace(INVISIBLE, ' ')
    .replace(ANGLES, ' ')
    .replace(DOUBLE_QUOTES, "'")
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > max) t = t.slice(0, Math.max(0, max - 3)).trimEnd() + '...';
  return t;
}

/**
 * What a permission prompt shows of a command (or path, or address): the first [max] characters on one
 * line. When there is more, it says so in the text itself, with how long the whole thing is, so a long
 * command can't pass for the short one shown (the watch app shows this text as it is).
 */
function cutSummary(text, max = 300) {
  const whole = String(text == null ? '' : text);
  const line = whole.replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  return line.slice(0, max) + ' ... [CUT: ' + line.length + ' characters in all, only the first ' + max + ' are shown]';
}

/** An identifier (session id, model name) for a note: only letters, digits and . _ : - [ ], at most 80 of them. */
const noteId = (s) => String(s == null ? '' : s).replace(/[^A-Za-z0-9_.:\-[\]]/g, '').slice(0, 80);

/**
 * Keeps one stray error (in a request, a background job, a child that failed to start) from ending the
 * bridge, which the watch would then lose until a restart: uncaught exceptions and rejected promises on
 * [proc] are written to [log] and the process carries on. It still ends when
 *  - the server could not listen (the port is taken, no permission): serving nothing is worse than ending;
 *  - errors come faster than [limit] in a minute: something is wrong over and over, and ending (so a
 *    supervisor or the tray's Restart starts it afresh) beats spinning.
 * [now]: the clock (a test passes its own).
 */
function installCrashGuard(proc, log, exit, { limit = 30, now = Date.now } = {}) {
  const times = [];
  const handle = (kind) => (err) => {
    const text = err && err.stack ? err.stack : String(err);
    log(`${kind} (kept serving): ${text}`);
    const listenFailed = err && err.syscall === 'listen' && ['EADDRINUSE', 'EACCES', 'EADDRNOTAVAIL'].includes(err.code);
    times.push(now());
    while (times.length && times[0] < now() - 60_000) times.shift();
    if (listenFailed) { log('the bridge could not listen: ending'); exit(1); }
    else if (times.length > limit) { log(`more than ${limit} unexpected errors in a minute: ending`); exit(1); }
  };
  proc.on('uncaughtException', handle('uncaught exception'));
  proc.on('unhandledRejection', handle('unhandled rejection'));
}

/** Whether [file] is [dir] or lies inside it (compared as paths already resolved: no .. and no links out). */
function inside(dir, file) {
  const rel = path.relative(dir, file);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

module.exports = { validEmail, noteText, noteId, cutSummary, installCrashGuard, inside };

#!/usr/bin/env node
// Cuff Code bridge: a tiny zero-dependency HTTP server that exposes your
// Claude Code projects and sessions to the Wear OS app, and runs prompts
// through the local `claude` CLI. Run it on the machine where Claude Code lives.
'use strict';
// `node bridge/bridge.js --update | --check-update | --rollback` (with --version X.Y.Z, --no-restart,
// --force, --root DIR) updates the bridge from a release (update.js) and exits. It starts no server, makes
// no token and touches no state: it never meets the bridge that is running, which update.js restarts through
// start.js --restart when it has switched versions. --switch-to-releases moves a git checkout over to releases.
if (require.main === module && ['--update', '--check-update', '--rollback', '--switch-to-releases'].some((a) => process.argv.includes(a))) {
  const rest = process.argv.slice(2).map((a) => (a === '--update' ? null : a === '--check-update' ? '--check' : a)).filter((a) => a !== null);
  require('./update.js').main(rest).then((code) => process.exit(code));
  return;
}
const http = require('http');
const https = require('https');
const tls = require('tls');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, spawnSync, execFile } = require('child_process');
const { StringDecoder } = require('string_decoder');
const net = require('net');
const { qrSvg } = require('./qr.js');
const { tasksOf } = require('./tasks.js');
const { staleBusy, turnMarks, noTurn } = require('./background.js');
const { WATCH_MARK, WATCH_ACK, CODEX_MARK, CHATGPT_MARK, DUET_MARK, ANTIGRAVITY_MARK, GEMINI_MARK, relayRefusal, CARD_NOTE, unmark, chatLine, directLines } = require('./chat-lines.js');
const { DecisionBook, answerText } = require('./decisions.js');
const { pickRecent, needsOf, permissionRows, duetRows, WINDOW_MS } = require('./recent.js');
const { askNote, coordinatorNote, foundAt } = require('./questions.js');
const { createSetupGuard } = require('./setup-guard.js');
const { withTelemetryOff } = require('./speech-env.js');
const ttsUser = require('./tts-user.js');
const { opusPieces, pieceFrames } = require('./opus-pieces.js');
const { usageOfLine, usageWith } = require('./rate-limit.js');
const { SHELL_PS } = require('./shell-ps.js');
const appVersions = require('./app-versions.js');
const ttsModels = require('./tts-models.js');
const { trustLike: trustLikeIn } = require('./trust.js');
const { shellPath } = require('./shell-path.js');
const claudePaths = require('./claude-paths.js');
const { loginKey } = require('./login-key.js');
const listen = require('./listen.js');
const tlsCert = require('./tls-cert.js');
const pictureRules = require('./pictures.js');
const { validEmail, noteText, noteId, cutSummary, installCrashGuard, inside } = require('./safe.js');
const answerTools = require('./answers.js');
const { permissionOptions } = require('./permissions.js');
const { bridgeVersion, bridgeCandidate, isGitCheckout } = require('./version.js');
const { speechHome, releaseRootOf } = require('./releases.js');

// The version of Cuff Code this bridge belongs to (the VERSION file; the apps' and the plugin's are the same number).
const BRIDGE_VERSION = bridgeVersion(__dirname);
// "rc.3" when this copy is a release candidate's bundle, else ''. The version stays the one it is a candidate
// for, which is what the apps compare with their own.
const BRIDGE_CANDIDATE = bridgeCandidate(__dirname);
// How this copy is updated: 'git' (a checkout, the developer setup: git pull) or 'release' (a release's bundle,
// installed and updated with bridge.js --update). The phone app words its version notice by it.
const BRIDGE_CHANNEL = isGitCheckout(path.dirname(__dirname)) ? 'git' : 'release';

// A stray error in one request or background job is logged and the bridge keeps serving (the watch
// would lose it until a restart otherwise); see installCrashGuard for when it still ends.
installCrashGuard(process, (m) => console.error(`[${new Date().toISOString()}] ${m}`), (code) => process.exit(code));

// A bridge started from inside a Claude session (its Bash, or the plugin's SessionStart hook) inherits
// that session's identity. Passed on, it makes `claude attach` refuse the session as "opened from one of
// its own commands", and new sessions think they are its children. The bridge is nobody's child: drop it.
for (const k of Object.keys(process.env)) {
  // Only the session's own markers: CLAUDE_CODE_… settings of your own (a Git Bash path, a provider) stay.
  if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_JOB_DIR|CLAUDE_EFFORT|CUFF_CHAT_MODEL|CLAUDE_CODE_(SESSION_ID|CHILD_SESSION|CHILD_NOTES_DIR|BRIDGE_SESSION_ID|MESSAGING_SOCKET|MESSAGING_TOKEN|SESSION_ATTENDED|ENTRYPOINT|EXECPATH|ALT_SCREEN_FULL_REPAINT|HOST_SHORT_TEMP_DIRS|EMIT_SESSION_STATE_EVENTS))$/.test(k)) delete process.env[k];
}

// Settings can also be kept in ~/.cuffcode/config.json, e.g. {"CUFF_HOST": "0.0.0.0"}:
// each CUFF_… key there is used unless the environment already sets it. (Not CUFF_INSTALL_DIR: releases.js reads that one
// itself, and in the environment it would make a git checkout's --update install there.)
// CUFF_STATE_DIR moves all of the bridge's own files (default ~/.cuffcode), e.g. to try a
// second bridge without touching the first one's state.
const STATE_DIR = process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
// Private from the moment it is made: it holds the token (private-dir.js). start.js usually made it already.
try { require('./private-dir.js').makePrivateDir(STATE_DIR, { log: (m) => console.error(m) }); } catch {}
try {
  const saved = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'config.json'), 'utf8').replace(/^﻿/, ''));
  for (const [k, v] of Object.entries(saved)) if (/^CUFF_[A-Z_]+$/.test(k) && k !== 'CUFF_INSTALL_DIR' && process.env[k] === undefined) process.env[k] = String(v);
} catch {}
const claudeEnabled = process.env.CUFF_CLAUDE !== '0';
if (claudeEnabled) claudePaths.applyConfigDir();
// Keep disabled-provider discovery away from real profiles, including a previous installation.
const claudeHome = claudeEnabled ? process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude')
  : path.join(STATE_DIR, 'disabled-claude');
const { profiles, isCodex } = require('./codex-profiles.js');
const codex = process.env.CUFF_CODEX === '1' ? profiles(STATE_DIR, {
  notify: codexNotify,
  watchInbox: process.env.CUFF_CODEX_INBOX === '1',
  autoSteer: process.env.CUFF_CODEX_AUTO_STEER === '1',
  desktopQueue: process.env.CUFF_CODEX_DESKTOP_QUEUE === '1',
  approval: process.env.CUFF_CODEX_APPROVALS === '1' ? codexApproval : null,
  permission: sessionPermission,
}) : null;
// A trusted local startup hook touches this file. Never consume a path or
// command from a session. A failed check retries once after the CLI cooldown.
if (codex) {
  let checking = false;
  fs.watchFile(path.join(STATE_DIR, 'codex-check'), { interval: 1000, persistent: false }, async (now, before) => {
    if (checking || !now.nlink || now.mtimeMs === before.mtimeMs) return;
    checking = true;
    try {
      const profile = codex.get('openai.codex');
      try { await profile.probe(); }
      catch (e) {
        if (e.status === 409) throw e;
        await new Promise(resolve => setTimeout(resolve, 10500));
        await profile.probe();
      }
      console.log('Codex startup check passed.');
    } catch (e) {
      console.warn(e.status === 409 ? 'Codex needs sign-in.' : 'Codex startup check failed. Check the Codex CLI.');
    } finally { checking = false; }
  });
}
function openCodex(project) {
  if (!codex) throw httpError(404, 'Codex is disabled');
  return codex.get(project);
}
async function codexSessions(project, includeClaudeRuns = true) {
  const list = await (project ? openCodex(project) : codex).sessions(includeClaudeRuns);
  return list.filter(s => !hidden(s.id));
}
const { create: createAntigravity, isAntigravity } = require('./antigravity.js');
const { build: installAntigravityPlugin, defaultPluginDir: antigravityPluginDir } = require('./antigravity-plugin.js');
const antigravity = process.env.CUFF_ANTIGRAVITY === '1' ? createAntigravity({
  state: STATE_DIR,
  notify: antigravityNotify,
}) : null;
function openAntigravity(project) {
  if (!antigravity || project !== antigravity.project) throw httpError(404, 'Antigravity is disabled');
  return antigravity;
}
async function antigravitySessions(project) {
  const list = await (project ? openAntigravity(project) : antigravity).sessions();
  return list.filter((s) => !hidden(s.id));
}

const PORT = Number(process.env.CUFF_PORT || 8477);
const HOST = process.env.CUFF_HOST || '127.0.0.1';
const CLAUDE_BIN = process.env.CUFF_CLAUDE_BIN || 'claude';
const PERMISSION_MODE = process.env.CUFF_PERMISSION_MODE || '';
const MODEL = process.env.CUFF_MODEL || '';
const TIMEOUT_MS = Number(process.env.CUFF_TIMEOUT_MS || 15 * 60 * 1000);
const PROJECTS_DIR = path.join(claudeHome, 'projects');
// The Claude desktop app's per-session metadata (titles, archive state, who spawned whom).
const DESKTOP_DIR = !claudeEnabled ? path.join(claudeHome, 'desktop') : process.env.CUFF_DESKTOP_DIR || claudePaths.findDesktopDir() || claudePaths.desktopCandidates()[0];
const DESKTOP_SESSIONS = path.join(DESKTOP_DIR, 'claude-code-sessions');
const QUICK_DIR = path.join(STATE_DIR, 'quick-chat');
const WATCH_HINT =
  'The user is talking to you from a smartwatch with a tiny screen. Keep replies to a few short ' +
  'plain-text sentences: no tables, no long code blocks, minimal markdown, unless asked for more.';
// For Claude Code chats (not quick chats): the user can't talk to it while a turn runs, so long work
// goes to the background and the turn ends. The CLI starts a turn of its own when that work reports
// back, and the bridge keeps the process open until it does.
const BACKGROUND_HINT =
  'Keep the conversation responsive: the user is waiting on their watch and cannot talk to you ' +
  'while your turn runs. When a request needs long work (a build or test run, edits across many ' +
  'files, a long investigation), start it in the background (a background agent, or a background ' +
  'command), tell the user in a sentence what is running, and end your turn. You will be told when ' +
  'it finishes; then report the result. Quick work (a few tool calls) you just do. Messages the user ' +
  'sends while you work reach you between steps: answer them briefly and carry on. ' +
  "Pick each background worker's model and effort to fit the job (a cheap one for simple work). The " +
  'user has a limit on how many run at once and a ceiling on their model and effort; a worker above ' +
  'the ceiling is lowered to it. Only when the user has asked in this chat for a stronger worker, put ' +
  "[approved] in that worker's description. " +
  'Before any tool call, start your reply with one short line acknowledging the message (what you are ' +
  'about to do), so the user knows it arrived; skip it when the whole answer is that short.';

// The hook that holds background workers to the limits set on the watch (bridge/workers.js), for the
// chats the bridge runs. A settings file of its own, passed with --settings, so nothing else changes.
const WORKER_HOOKS = path.join(STATE_DIR, 'worker-hooks.json');
function workerHooks() {
  // Paths go between double quotes in a command the shell runs, escaped (bridge/shell-path.js).
  const cmd = (arg) => `${shellPath(process.execPath)} ${shellPath(path.join(__dirname, 'workers.js'))} ${arg}`;
  const want = JSON.stringify({ hooks: {
    PreToolUse: [{ matcher: 'Agent|Task', hooks: [{ type: 'command', command: cmd('pre'), timeout: 10 }] }],
    SubagentStop: [{ hooks: [{ type: 'command', command: cmd('stop'), timeout: 10 }] }],
  } }, null, 2);
  try { if (fs.readFileSync(WORKER_HOOKS, 'utf8') === want) return WORKER_HOOKS; } catch {}
  fs.writeFileSync(WORKER_HOOKS, want);
  return WORKER_HOOKS;
}

const ID_RE = /^[A-Za-z0-9_.-]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CHUNK = 512 * 1024;

fs.mkdirSync(QUICK_DIR, { recursive: true });
const TOKEN = loadToken();

// https for the phone and watch, whatever way they reach the bridge: its own key and certificate
// (tls-cert.js), made the first time and kept in the state folder. Every pairing link carries the pin
// of the key, which the phone and watch accept and nothing else. Without them (the folder can't be
// written) the phone and watch can't reach the bridge at all: plain http is only for this computer's
// own tools (localTool, below).
// A key file that is there but can't be read (busy, locked, access denied) is never replaced: https
// stays off, and TLS_ERROR says why (the log, and the setup page's Checks).
let TLS = null;
let TLS_ERROR = '';
let TLS_REPLACED = '';
try {
  TLS = tlsCert.ensure(STATE_DIR);
  if (TLS.replaced) {
    TLS_REPLACED = TLS.replaced;
    console.error(`[${new Date().toISOString()}] WARNING: ${tlsCert.KEY_FILE} in the state folder held no usable key, so it was renamed to ${TLS.replaced} and a NEW https key was made. EVERY paired phone and watch must pair again: show the pairing code on the setup page and scan it with the phone app.`);
  } else if (TLS.created) console.log(`[${new Date().toISOString()}] Made this bridge's https key and certificate (${tlsCert.KEY_FILE}, ${tlsCert.CERT_FILE} in the state folder). The pairing code on the setup page carries its pin: a phone paired before this has to scan it again.`);
  else if (TLS.renewed) console.log(`[${new Date().toISOString()}] Made a new https certificate for the same key: the pin, and paired phones, are unchanged.`);
} catch (e) {
  TLS_ERROR = e.code === 'KEY_UNREADABLE' ? 'No https: ' + e.message + '.' : `No https: could not make or read the key and certificate in ${STATE_DIR} (${e.message}). The phone and watch cannot reach the bridge until it can.`;
  console.error(`[${new Date().toISOString()}] ${TLS_ERROR}`);
}

function loadToken() {
  // A token from the environment is guessable if it is short, and anyone on the network who guesses it
  // can run Claude here: under 16 characters, the bridge does not start.
  if (process.env.CUFF_TOKEN) {
    if (process.env.CUFF_TOKEN.length < 16) {
      console.error('CUFF_TOKEN is too short: use at least 16 characters (a random one: node -e "console.log(require(\'crypto\').randomBytes(16).toString(\'hex\'))"), or unset it and the bridge makes its own token in ' + path.join(STATE_DIR, 'token') + '.');
      process.exit(1);
    }
    return process.env.CUFF_TOKEN;
  }
  const file = path.join(STATE_DIR, 'token');
  try {
    const t = fs.readFileSync(file, 'utf8').trim();
    if (t) return t;
  } catch {}
  const t = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(file, t + '\n', { mode: 0o600 });
  return t;
}

// Claude Code names a project's folder after its cwd, with non-alphanumerics as '-'.
const encodeCwd = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, '-');
const QUICK_ID = encodeCwd(QUICK_DIR);
// Chats put away from the watch: left out of its lists until restored there. This is the watch's
// own list; the Claude app's archive is not touched. Chats archived in the Claude app are left out too (see [hidden]).
const ARCHIVE_FILE = path.join(STATE_DIR, 'archived.json');
let archived = {}; // session id -> { project, title, at }
try { archived = JSON.parse(fs.readFileSync(ARCHIVE_FILE, 'utf8')) || {}; } catch {}
// Chats the Claude app has archived that were brought back on the watch: session id -> when. One archived there
// again later is put away again.
const RESTORED_FILE = path.join(STATE_DIR, 'restored.json');
let restored = {};
try { restored = JSON.parse(fs.readFileSync(RESTORED_FILE, 'utf8')) || {}; } catch {}
// The chats archived in the Claude app: session id -> its record. A chat two accounts have is archived only when both
// have it so. Every list asks this for each of its chats, and the records are hundreds of files: kept for a moment.
let appArchiveCache = { at: 0, map: new Map() };
function appArchive() {
  if (Date.now() - appArchiveCache.at < 2000) return appArchiveCache.map;
  const map = new Map();
  const open = new Set();
  for (const r of desktopRecords()) {
    if (!r.archived) { open.add(r.id); continue; }
    const had = map.get(r.id);
    if (!had || r.archivedAt > had.archivedAt) map.set(r.id, r);
  }
  for (const id of open) map.delete(id);
  appArchiveCache = { at: Date.now(), map };
  return map;
}
// Whether the Claude app's archive hides a chat: unless it was brought back on the watch since.
function appArchived(id) {
  const r = appArchive().get(id);
  return !!r && r.archivedAt > (restored[id] || 0);
}
// A chat that is in the archive, the watch's or the Claude app's: in no list and no count but the archive's.
const hidden = (id) => !!archived[id] || appArchived(id);

function readChunk(file, start, len) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    return buf.toString('utf8', 0, n);
  } finally {
    fs.closeSync(fd);
  }
}

// Parse the complete JSONL lines in the head or tail of a (possibly huge) transcript.
function readLines(file, size, fromEnd) {
  const start = fromEnd ? Math.max(0, size - CHUNK) : 0;
  const lines = readChunk(file, start, Math.min(size, CHUNK)).split('\n');
  if (start > 0) lines.shift();
  if (!fromEnd && size > CHUNK) lines.pop();
  const out = [];
  for (const l of lines) {
    if (!l) continue;
    try { out.push(JSON.parse(l)); } catch {}
  }
  return out;
}

function messageText(entry) {
  const c = entry.message && entry.message.content;
  if (typeof c === 'string') return c.trim();
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b.type === 'text' && b.text).map((b) => b.text).join('\n').trim();
}

// A real chat turn: not a subagent, not a tool result, not harness-injected markup.
function chatTurn(entry) {
  if ((entry.type !== 'user' && entry.type !== 'assistant') || entry.isSidechain || entry.isMeta) return null;
  const text = messageText(entry);
  if (!text || (entry.type === 'user' && text.startsWith('<'))) return null;
  return { role: entry.type, text };
}

// Names given to sessions on the watch: shown wherever the bridge lists them, over the app's own.
const TITLES_FILE = path.join(STATE_DIR, 'titles.json');
let titles = {};
try { titles = JSON.parse(fs.readFileSync(TITLES_FILE, 'utf8')) || {}; } catch {}

const metaCache = new Map(); // file -> { mtimeMs, meta }
function sessionMeta(file, stat) {
  const hit = metaCache.get(file);
  if (hit && hit.mtimeMs === stat.mtimeMs) return hit.meta;
  const head = readLines(file, stat.size, false);
  const tail = stat.size > CHUNK ? readLines(file, stat.size, true) : head;
  let title = '';
  // A name given with /rename (or on the watch) wins over the one Claude made up.
  for (let i = tail.length - 1; i >= 0 && !title; i--) if (tail[i].type === 'custom-title') title = tail[i].customTitle || '';
  for (let i = tail.length - 1; i >= 0 && !title; i--) {
    if (tail[i].type === 'ai-title' || tail[i].type === 'summary') title = tail[i].aiTitle || tail[i].summary || '';
  }
  title = titles[path.basename(file, '.jsonl')] || title;
  let cwd = '';
  let first = '';
  for (const e of head) {
    if (!cwd && e.cwd) cwd = e.cwd;
    if (!first) { const t = chatTurn(e); if (t && t.role === 'user') first = t.text; }
    if (cwd && first) break;
  }
  const meta = { title: (title || first || 'Untitled').replace(/\s+/g, ' ').slice(0, 80), cwd, empty: !first };
  metaCache.set(file, { mtimeMs: stat.mtimeMs, meta });
  return meta;
}

// A background session that works in a git worktree has its transcript moved by Claude Code to
// <project>--claude-worktrees-<name>/ while it is there (and back afterwards). These helpers find
// it wherever it is, so a chat stays under its original folder.
const WT_MARK = '--claude-worktrees-';
let wtDirsCache = { at: 0, names: [] };
function worktreeProjectDirs(projectId) {
  if (Date.now() - wtDirsCache.at > 2000) {
    let names = [];
    try { names = fs.readdirSync(PROJECTS_DIR).filter((n) => n.includes(WT_MARK)); } catch {}
    wtDirsCache = { at: Date.now(), names };
  }
  return wtDirsCache.names.filter((n) => n.startsWith(projectId + WT_MARK));
}
// moves.json, written by the plugin's EnterWorktree/ExitWorktree hook (bridge/moves.js): per session
// id, the folder it works in (cwd), the projects folder its transcript lives in (dir) and the
// original project folder (project). It covers every session, the bridge's chats or not.
const MOVES_FILE = path.join(STATE_DIR, 'moves.json');
let movesCache = { at: 0, mtimeMs: -1, moves: {} };
function movesNow() {
  if (Date.now() - movesCache.at < 1000) return movesCache.moves;
  let moves = movesCache.moves;
  try {
    const st = fs.statSync(MOVES_FILE);
    if (st.mtimeMs !== movesCache.mtimeMs) {
      moves = JSON.parse(fs.readFileSync(MOVES_FILE, 'utf8')) || {};
      movesCache.mtimeMs = st.mtimeMs;
    }
  } catch { moves = {}; movesCache.mtimeMs = -1; }
  movesCache = { at: Date.now(), mtimeMs: movesCache.mtimeMs, moves };
  return moves;
}
// The moves entries of a project's sessions whose transcript is where the entry says.
function movedSessions(projectId) {
  const out = [];
  const moves = movesNow();
  for (const id of Object.keys(moves)) {
    const m = moves[id];
    if (m && m.project === projectId && typeof m.dir === 'string' && UUID_RE.test(id) && fs.existsSync(path.join(PROJECTS_DIR, m.dir, id + '.jsonl'))) out.push({ id, dir: m.dir });
  }
  return out;
}
const wtHits = new Map(); // project/session -> the worktree folder it was last found in
// project/session -> when its transcript was last looked for and found nowhere. The desktop app
// keeps records of hundreds of sessions whose transcripts are gone, and each miss looks in every
// worktree folder: on Windows those checks add up to seconds per list.
// The session list looks in each folder's listing (read once per list) rather than checking file by
// file: the desktop app keeps records of hundreds of sessions whose transcripts are gone, and each of
// those was looked for in every worktree folder, seconds per list on Windows.
function folderLister() {
  const seen = new Map(); // folder name -> Set of its file names
  return (name) => {
    let s = seen.get(name);
    if (!s) {
      try { s = new Set(fs.readdirSync(path.join(PROJECTS_DIR, name))); } catch { s = new Set(); }
      seen.set(name, s);
    }
    return s;
  };
}
function listedSessionFile(projectId, sessionId, ls) {
  const f = sessionId + '.jsonl';
  const moved = movesNow()[sessionId];
  const dirs = [moved && typeof moved.dir === 'string' ? moved.dir : '', projectId, wtHits.get(projectId + '/' + sessionId) || '', ...worktreeProjectDirs(projectId)];
  for (const d of dirs) if (d && ls(d).has(f)) return path.join(PROJECTS_DIR, d, f);
  return null;
}
function sessionDir(projectId, sessionId) {
  return findSessionDir(projectId, sessionId) || path.join(PROJECTS_DIR, projectId);
}
function findSessionDir(projectId, sessionId) {
  const moved = movesNow()[sessionId];
  if (moved && typeof moved.dir === 'string' && fs.existsSync(path.join(PROJECTS_DIR, moved.dir, sessionId + '.jsonl'))) return path.join(PROJECTS_DIR, moved.dir);
  const direct = path.join(PROJECTS_DIR, projectId);
  if (fs.existsSync(path.join(direct, sessionId + '.jsonl'))) return direct;
  const key = projectId + '/' + sessionId;
  const hit = wtHits.get(key);
  if (hit && fs.existsSync(path.join(PROJECTS_DIR, hit, sessionId + '.jsonl'))) return path.join(PROJECTS_DIR, hit);
  wtHits.delete(key);
  for (const n of worktreeProjectDirs(projectId)) {
    if (fs.existsSync(path.join(PROJECTS_DIR, n, sessionId + '.jsonl'))) { wtHits.set(key, n); return path.join(PROJECTS_DIR, n); }
  }
  return null;
}
const sessionFile = (projectId, sessionId) => path.join(sessionDir(projectId, sessionId), sessionId + '.jsonl');

// The folder to run `claude --resume <id>` in: while the session's transcript lives in a worktree's
// folder, that worktree (Claude Code looks a session up by the folder it runs in), else [fallback].
function resumeCwd(projectId, sessionId, fallback) {
  const moved = movesNow()[sessionId];
  if (moved && moved.cwd && fs.existsSync(moved.cwd) && fs.existsSync(path.join(PROJECTS_DIR, moved.dir || '', sessionId + '.jsonl'))) return moved.cwd;
  // No entry: the worktree is named by the folder the transcript was found in.
  const dir = path.basename(sessionDir(projectId, sessionId));
  const i = dir.indexOf(WT_MARK);
  if (i > 0 && dir.slice(0, i) === projectId && fs.existsSync(path.join(PROJECTS_DIR, dir, sessionId + '.jsonl'))) {
    const wt = path.join(fallback || '', '.claude', 'worktrees', dir.slice(i + WT_MARK.length));
    if (fallback && fs.existsSync(wt)) return wt;
  }
  return fallback;
}

// A chat the bridge itself runs (so a worktree folder's session of it is listed, unlike a helper's).
const ownChat = (id) => !!(rcSaved[id] || modelPrefs[id] || runs.has(id) || running.has(id));

function sessionFiles(projectId) {
  const out = [];
  const seen = new Set();
  const add = (dir, onlyOwn) => {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) {
      if (!n.endsWith('.jsonl') || !UUID_RE.test(n.slice(0, -6))) continue;
      const id = n.slice(0, -6);
      if (seen.has(id) || (onlyOwn && !ownChat(id))) continue;
      const file = path.join(dir, n);
      try { out.push({ id, file, stat: fs.statSync(file) }); seen.add(id); } catch {}
    }
  };
  add(path.join(PROJECTS_DIR, projectId), false);
  // Sessions the plugin's hook saw move into a worktree: any session, not only the bridge's chats.
  for (const m of movedSessions(projectId)) {
    if (seen.has(m.id)) continue;
    const file = path.join(PROJECTS_DIR, m.dir, m.id + '.jsonl');
    try { out.push({ id: m.id, file, stat: fs.statSync(file) }); seen.add(m.id); } catch {}
  }
  for (const n of worktreeProjectDirs(projectId)) add(path.join(PROJECTS_DIR, n), true);
  return out.sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
}

// Repo folders the desktop app's sessions were started from. Their sessions usually run in
// worktrees, so the folder itself may hold no session to learn its path from.
function repoFolders() {
  const out = new Map(); // project id -> folder
  for (const r of desktopRecords()) {
    if (r.originCwd && !isWorktree(r.originCwd) && !out.has(encodeCwd(r.originCwd))) out.set(encodeCwd(r.originCwd), r.originCwd);
  }
  return out;
}

function projectCwd(projectId) {
  if (projectId === QUICK_ID) return QUICK_DIR;
  const same = (cwd) => encodeCwd(cwd).toLowerCase() === projectId.toLowerCase();
  let there = '';
  let first = '';
  for (const s of sessionFiles(projectId)) {
    const cwd = sessionMeta(s.file, s.stat).cwd;
    if (!cwd) continue;
    // A session can have begun elsewhere (the app's scratch folder, often deleted since) and moved
    // here: only a folder this project is named after is surely its own.
    if (same(cwd)) return cwd;
    if (!there && !isWorktree(cwd) && fs.existsSync(cwd)) there = cwd;
    if (!first || (isWorktree(first) && !isWorktree(cwd))) first = cwd;
  }
  // A repo folder whose own sessions moved into worktrees (or that has none yet), or the folder the
  // app has for a session of it; else (a long folder name is shortened) one a session began in.
  const rec = desktopRecords().find((r) => r.project === projectId);
  return repoFolders().get(projectId) || (rec && rec.cwd) || there || first;
}

// Folders you can start a Claude Code session in: every folder with sessions of its own, plus the
// repo folders behind the desktop app's worktree sessions. Quick chats are not a folder to code in,
// so they are left to the home screen.
function listProjects() {
  let ids = [];
  try { ids = fs.readdirSync(PROJECTS_DIR).filter((n) => ID_RE.test(n)); } catch {}
  const repos = repoFolders();
  const home = os.homedir();
  const out = [];
  for (const id of new Set([...ids, ...repos.keys()])) {
    if (id === QUICK_ID || id.includes('-claude-worktrees-')) continue; // a worktree's sessions show under its repo
    const files = sessionFiles(id);
    if (!files.length && !repos.has(id)) continue;
    const cwd = projectCwd(id);
    if (!cwd || !fs.existsSync(cwd)) continue; // can't run claude there any more
    if (isWorktree(cwd)) continue; // a desktop session's worktree, listed with its session instead
    const name = path.resolve(cwd) === path.resolve(home) ? 'Home folder' : path.basename(cwd) || cwd;
    out.push({ id, name, sessions: files.filter((s) => !hidden(s.id)).length, updated: files.length ? Math.round(files[0].stat.mtimeMs) : 0 });
  }
  out.sort((a, b) => b.updated - a.updated);
  return out;
}

function listSessions(projectId) {
  return sessionFiles(projectId)
    .filter((s) => !hidden(s.id))
    .slice(0, 40)
    .map((s) => ({ id: s.id, updated: Math.round(s.stat.mtimeMs), ...sessionMeta(s.file, s.stat) }))
    .filter((s) => !s.empty)
    .map(({ id, title, updated }) => ({ id, title, updated }));
}

const decodeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const oneLine = (s) => s.replace(/\s+/g, ' ').trim();

// The turns of one transcript entry as the watch shows them: what you said and what Claude
// said, plus, in a project thread, your messages to the thread, the coordinator's notes, what
// the thread posted to you, and what it reported to the coordinator. [agent] keeps a helper
// agent's own (sidechain) entries.

// What a helper agent hands back, and the harness's note that a background task ended: not things
// you said. The helper's own chat (under Helpers) already shows its report.
// Both start a turn of their own (Claude answers a helper's report, or a finished task, with no
// message from you). What Claude says in that turn is shown like any other reply; the entry that
// starts it is not, in whatever shape it is recorded.
const helperNote = (text) => /^\s*(\[SYSTEM NOTIFICATION[^\]]*\]\s*)?<task-notification>/.test(text)
  || /^\s*<agent-message [^>]*>\s*\[Subagent hand-back\]/.test(text)
  || /^Another Claude session sent a message:\s*<agent-message [^>]*>\s*\[Subagent hand-back\]/.test(text);
// The same, by how Claude Code marks the entry: a helper's hand-back (a "peer" message with
// handback set), or a notice from the session's own background tasks. Not the coordinator's notes
// to a project thread: those arrive with the same kind (task-notification) and the subkind
// "projects-relay"; they are what the thread chat shows as the Coordinator's lines.
const injectedEntry = (entry) => entry.type === 'user' && !!entry.origin
  && ((entry.origin.kind === 'task-notification' && entry.origin.subkind !== 'projects-relay')
    || (entry.origin.kind === 'peer' && !!entry.origin.handback));

// The pictures in a user entry of the transcript [file]: ones you pasted (image blocks of your
// message), and ones a tool handed Claude (image blocks in a tool's result: a screenshot, an image
// file it read). Each gets an id made from the entry's uuid and where the block is in it; the
// picture itself stays in the transcript until the watch asks for it.
function entryPictures(entry, file) {
  const out = { pasted: [], seen: [] };
  const c = entry.message && entry.message.content;
  if (!file || !Array.isArray(c) || !pictureRules.SESSION_ID.test(String(entry.uuid || ''))) return out;
  c.forEach((b, i) => {
    if (!b) return;
    if (b.type === 'image') {
      const id = blobPictureId(file, entry.uuid, [i], b);
      if (id) out.pasted.push(pictureItem('Picture', id));
    } else if (b.type === 'tool_result' && Array.isArray(b.content)) {
      b.content.forEach((x, j) => {
        const id = x && x.type === 'image' ? blobPictureId(file, entry.uuid, [i, j], x) : '';
        if (id) out.seen.push(pictureItem('Picture', id));
      });
    }
  });
  return out;
}

function turnsOf(entry, agent, file) {
  // A message that came in through the cloud (a reply from the watch) is marked as a note to the
  // model, not as typed here; it is still what you said. A compaction summary is not.
  const peer = entry.type === 'user' && entry.origin && entry.origin.kind === 'peer';
  if ((entry.isMeta && !peer) || entry.isCompactSummary || (entry.isSidechain && !agent) || injectedEntry(entry)) return [];
  // A message that arrived while Claude was mid-turn is recorded as a queued command.
  const queued = entry.type === 'attachment' && entry.attachment;
  if (queued && queued.type === 'queued_command' && typeof queued.prompt === 'string' && queued.prompt.trim()) {
    if (helperNote(queued.prompt)) return [];
    return [{ role: 'user', text: unmark(queued.prompt.trim()) }];
  }
  if (entry.type === 'user') {
    const text = messageText(entry);
    // Pictures: yours show with your message (a message that is only a picture too); those a tool
    // handed Claude show as a small card on Claude's side, opened on the watch with a tap.
    const pics = agent ? { pasted: [], seen: [] } : entryPictures(entry, file);
    const cards = pics.pasted.length ? [{ kind: 'picture', text: '', items: pics.pasted.slice(0, 6) }] : [];
    if (!text) {
      if (cards.length) return [{ role: 'user', text: '', cards }];
      if (pics.seen.length) return [{ role: 'assistant', text: '', card: { kind: 'seen', text: '', items: pics.seen.slice(0, 6) } }];
      return [];
    }
    if (helperNote(text)) return [];
    const peer = /^Another Claude session sent a message:\s*([\s\S]*?)\n\s*\nThis came from another Claude session/.exec(text);
    if (peer) return [{ role: 'user', text: unmark(peer[1].trim()) }];
    if (!text.startsWith('<')) return [{ role: 'user', text: unmark(text), ...(cards.length ? { cards } : {}) }];
    const out = [];
    for (const m of text.matchAll(/<relay ([^>]*)>[\s\S]*?<note>([\s\S]*?)<\/note>/g)) {
      const from = (/from="([^"]*)"/.exec(m[1]) || [])[1] || '';
      out.push({ role: 'user', label: from === 'coordinator' ? 'Coordinator' : from || 'Relay', text: oneLine(decodeXml(m[2])) });
    }
    for (const m of text.matchAll(/<message ([^>]*)>([\s\S]*?)<\/message>/g)) {
      if (/from="human"/.test(m[1])) out.push({ role: 'user', text: decodeXml(m[2]).trim() });
    }
    return out;
  }
  const c = entry.type === 'assistant' && entry.message && entry.message.content;
  if (!Array.isArray(c)) return [];
  const out = [];
  for (const b of c) {
    if (b.type === 'text' && b.text && b.text.trim()) out.push({ role: 'assistant', text: b.text.trim() });
    if (b.type !== 'tool_use' || !b.input) continue;
    if (b.name === 'mcp__hearthbot__post_message' && b.input.text) out.push({ role: 'assistant', label: 'Posted to you', text: String(b.input.text) });
    else if (b.name === 'PushNotification' && b.input.message) out.push({ role: 'assistant', label: 'Notified you', text: String(b.input.message) });
    else if (/send_message$/.test(b.name) && b.input.session_id === '@parent' && b.input.message) out.push({ role: 'assistant', label: 'To coordinator', text: String(b.input.message) });
    else if (!agent) {
      const card = cardOf(b, entry.cwd, entry.sessionId, file);
      if (card) out.push({ role: 'assistant', text: '', card });
    }
  }
  return out;
}

// What the Claude app shows as a card and not as text: the next-step box a turn ends with, the
// task list, a question put to you, a plan to approve, files sent to you.
const clip = (s, n) => { s = String(s || '').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
const listOf = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch {} }
  return [];
};
const taskItems = (list) => list.slice(0, 12).map((t) => ({
  text: clip(t && (t.content || t.subject), 80),
  state: !t ? 0 : t.status === 'completed' ? 2 : t.status === 'in_progress' ? 1 : 0,
}));
function cardOf(b, cwd, sessionId, file) {
  const i = b.input;
  if (b.name === 'mcp__ccd_turn__wrap_up' && i.recap) {
    // Buttons that answer in words; the app's own actions (commit, open a PR) stay in the app.
    const actions = listOf(i.actions).filter((a) => a && !a.action && a.label).map((a) => clip(a.label, 30)).slice(0, 2);
    return { kind: 'next', text: clip(i.recap, 600), ask: clip(i.ask, 200), actions };
  }
  if (b.name === 'mcp__ccd_turn__update_plan') {
    if (listOf(i.items).length) return { kind: 'tasks', items: taskItems(listOf(i.items)) };
    return { kind: 'tasksOp', advance: !!i.advance, done: listOf(i.done), start: Number(i.start) || 0 };
  }
  if (b.name === 'TodoWrite' && listOf(i.todos).length) return { kind: 'tasks', items: taskItems(listOf(i.todos)) };
  if (b.name === 'AskUserQuestion' && listOf(i.questions).length) {
    return {
      kind: 'question',
      items: listOf(i.questions).slice(0, 4).map((q) => ({ text: clip(q && q.question, 300), options: listOf(q && q.options).map((o) => clip(o && o.label, 40)).slice(0, 4) })),
    };
  }
  if (b.name === 'ExitPlanMode' && i.plan) return { kind: 'plan', text: clip(i.plan, 3000) };
  if (b.name === 'SendUserFile' && listOf(i.files).length) {
    return { kind: 'file', text: clip(i.caption, 200), items: listOf(i.files).slice(0, 6).map((f) => pictureItem(path.basename(String(f)), pictureId(String(f), cwd, sessionId, file))) };
  }
  return null;
}

// --- Voice ---
// Conversation mode on the watch reads replies with a neural speech model on this computer: the Tontaube
// server (bridge/tts/setup.sh), which runs in its own WSL distro and listens only on localhost.
// The bridge starts it when the watch switches conversation mode on and stops the distro after TTS_IDLE
// without use, so its GPU memory is only held while it is used. Speech goes to the watch as Opus
// in small pieces while the rest is still being generated; with no server the watch uses its own
// voice.
// A distro name is letters, digits, . _ and - (it is an argument of wsl.exe, never part of a script).
const TTS_DISTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(process.env.CUFF_TTS_DISTRO || '') ? process.env.CUFF_TTS_DISTRO : 'tontaube';
const TTS_PORT = Number(process.env.CUFF_TTS_PORT) || 8478;
const TTS_IDLE = (Number(process.env.CUFF_TTS_IDLE_MIN) || 10) * 60_000;
const TTS_BITRATE = ['32k', '64k', '96k', '128k'].includes(process.env.CUFF_TTS_BITRATE) ? process.env.CUFF_TTS_BITRATE : '64k'; // Opus, mono
const TTS_VOICE = process.env.CUFF_TTS_VOICE || ''; // a file under the server's voices/, e.g. samples/Marcus.mp3
// CPU pinning (Setup page). The lists are checked against the CPU count found at run time: CPUs this
// computer doesn't have are left out (one line in the log), and a list with none that exist means all.
const cpuTools = require('./cpus');
const HOST_CPUS = os.cpus().length || 1;
function wslConfigText() {
  try { return fs.readFileSync(path.join(os.homedir(), '.wslconfig'), 'utf8'); } catch { return ''; }
}
// The WSL VM's own CPU count (its vCPUs): from .wslconfig, else the host's. Not knowable before it runs.
const wslCpuCount = () => cpuTools.wslVcpus(process.platform === 'win32' ? wslConfigText() : '', HOST_CPUS);
function cpuPin(key, count, where) {
  const r = cpuTools.resolveCpus(process.env[key] || '', count, where);
  if (r.warning) console.log(`[${new Date().toISOString()}] ${key}: ${r.warning}`);
  return r;
}
const STT_PIN = cpuPin('CUFF_STT_CPUS', HOST_CPUS, 'this computer');
const TTS_PIN = cpuPin('CUFF_TTS_CPUS', wslCpuCount().count, 'the WSL VM');
// A voice server left running by an earlier bridge keeps the pin it was started with; this file says
// which, so a changed setting starts it again.
const TTS_PIN_FILE = path.join(STATE_DIR, 'tts-cpus');
const ttsPinSaved = () => { try { return fs.readFileSync(TTS_PIN_FILE, 'utf8').trim(); } catch { return ''; } };
// The voice models at pinned commits (bridge/tts/models.json, bridge/tts-models.js), read once here. Without the
// file the server is started as before, at its default versions (tags), and the log says so.
let TTS_MODELS = null;
try { TTS_MODELS = ttsModels.load(); } catch (e) { console.log(`[${new Date().toISOString()}] voice models not pinned: ${e.message}`); }
const tts = { state: 'off', used: 0, error: '', proc: null, engine: '', slowUntil: 0 }; // off | starting | ready
// The natural voice needs the GPU. When that is busy (a game, a build) the model can take many
// minutes to load, so after TTS_LOAD_MAX the Flash voice is started on the CPU instead, and
// later starts go straight to it for half an hour.
const TTS_LOAD_MAX = (Number(process.env.CUFF_TTS_LOAD_SEC) || 150) * 1000;
const ttsEngine = () => tts.engine || engineNow();
// Buffers, in seconds (Setup page). The server holds back this much speech before sending the first
// of it (0.4-6.0, in 0.4 s steps): more gives a slow machine headroom, at the cost of a later start.
// The watch then waits for WATCH_LEAD of sound before playing (0.2-3.5; its player holds 4 s).
const secs = (name, def, lo, hi, step) => {
  const v = Number(process.env[name]);
  if (!process.env[name] || !Number.isFinite(v)) return def;
  const c = Math.min(hi, Math.max(lo, v));
  return step ? Number((Math.round(c / step) * step).toFixed(1)) : c;
};
const TTS_BUFFER = secs('CUFF_TTS_BUFFER_SEC', 4.8, 0.4, 6, 0.4);
const TTS_CPU_BUFFER = secs('CUFF_TTS_CPU_BUFFER_SEC', 6.0, 0.4, 6, 0.4);
const WATCH_LEAD = secs('CUFF_TTS_WATCH_LEAD_SEC', 1.5, 0.2, 3.5);

function ttsRequest(method, pathname, body, timeout) {
  return new Promise((resolve) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const req = http.request({ host: '127.0.0.1', port: TTS_PORT, path: pathname, method, timeout,
      headers: data ? { 'content-type': 'application/json', 'content-length': data.length } : {} }, resolve);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', () => resolve(null));
    req.end(data || undefined);
  });
}

async function ttsUp() {
  const res = await ttsRequest('GET', '/readyz', null, 1500);
  if (res) res.resume();
  return !!res && res.statusCode === 200;
}

// Which user the server is started as (bridge/tts-user.js): asked of the distro once per bridge start,
// when the server is first started, never while speech is being made. Without an answer: root, as before.
const ttsStartAs = ttsUser.createStartPicker({
  log: (line) => console.log(`[${new Date().toISOString()}] ${line}`),
  detect: () => new Promise((resolve) => {
    let out = '';
    let p;
    try { p = spawn('wsl.exe', ['-d', TTS_DISTRO, '-u', 'root', '--', 'sh', '-s'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }); } catch { resolve(null); return; }
    const timer = setTimeout(() => { try { p.kill(); } catch {} }, 20_000);
    p.stdout.on('data', (d) => { out += d; });
    p.stdin.on('error', () => {});
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.on('exit', () => { clearTimeout(timer); resolve(out); });
    p.stdin.end(ttsUser.DETECT_SCRIPT + '\n');
  }),
});

// Starts the server unless it is up or on its way; returns at once.
function ttsEnsure() {
  tts.used = Date.now();
  if (tts.state !== 'off' || process.platform !== 'win32') return;
  tts.state = 'starting';
  tts.error = '';
  (async () => {
    const launch = async (engine, patience) => {
      tts.engine = engine;
      // The natural model on the CPU: the same 4-bit model with LITE_DEVICE=cpu (no GPU memory, about real time).
      // With CUFF_TTS_CPUS it runs under taskset in the VM, and its thread counts follow the list.
      const as = await ttsStartAs(); // the unprivileged user when the distro has been set up for it, else root
      if (tts.state !== 'starting') return; // stopped while the distro was being asked
      // The models it downloads are named by repository and commit (bridge/tts/models.json), not by tag.
      const run = cpuTools.wslCommand(ttsModels.startEnv({ port: TTS_PORT, engine, pins: TTS_MODELS }),
        as.uv + ' run --frozen tontaube serve' + (engine === 'flash' ? ' --model flash --device cpu' : ''), TTS_PIN.text, TTS_PIN.cpus.length);
      const proc = spawn('wsl.exe', ttsUser.wslArgs(TTS_DISTRO, as, run), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      tts.proc = proc;
      try { fs.writeFileSync(TTS_PIN_FILE, TTS_PIN.text); } catch {}
      let tail = '';
      const keep = (d) => { tail = (tail + d).slice(-600); };
      proc.stdout.on('data', keep);
      proc.stderr.on('data', keep);
      proc.on('error', (e) => { tail += String(e); });
      proc.on('exit', (code) => {
        if (tts.proc !== proc) return;
        tts.proc = null;
        if (tts.state !== 'off') console.log(`[${new Date().toISOString()}] voice server exited (${code}): ${tail.trim().split('\n').pop() || ''}`);
        tts.error = tts.state === 'starting' ? 'The voice server did not start' : '';
        tts.state = 'off';
      });
      const until = Date.now() + patience;
      while (tts.state === 'starting' && tts.proc === proc && Date.now() < until && !(await ttsUp())) await new Promise((r) => setTimeout(r, 2000));
    };
    // A bridge restart may have left it running: kept, unless it was started with another CPU list.
    if (await ttsUp() && ttsPinSaved() === TTS_PIN.text) {
      tts.engine = tts.engine || engineNow();
    } else {
      // The first start ever downloads the models, so the last try can take a long while.
      const long = 40 * 60_000;
      const end = () => new Promise((r) => { const k = spawn('wsl.exe', ['--terminate', TTS_DISTRO], { windowsHide: true, stdio: 'ignore' }); k.on('exit', r); k.on('error', r); });
      await end(); // one left loading by an earlier bridge would hold the port
      const slow = engineNow() === 'v1' && Date.now() < tts.slowUntil;
      if (engineNow() === 'flash' || slow) await launch('flash', long);
      else if (engineNow() === 'cpu') await launch('cpu', long);
      else {
        await launch('v1', TTS_LOAD_MAX);
        if (tts.state === 'starting' && tts.proc && !(await ttsUp())) {
          console.log(`[${new Date().toISOString()}] natural voice not loaded in ${TTS_LOAD_MAX / 1000} s (GPU busy?): starting Flash on the CPU`);
          tts.slowUntil = Date.now() + 30 * 60_000;
          tts.proc = null; // its exit is not the server's end
          await end();
          if (tts.state === 'starting') await launch('flash', long);
        }
      }
    }
    if (tts.state !== 'starting') return;
    if (await ttsUp()) {
      tts.state = 'ready';
      tts.used = Date.now();
      console.log(`[${new Date().toISOString()}] voice server ready (${ttsEngine() === 'flash' ? 'Flash, CPU' : ttsEngine() === 'cpu' ? 'natural, CPU' : 'natural, GPU'})`);
    } else {
      ttsStop('did not become ready');
    }
  })();
}

function ttsStop(why) {
  if (tts.state === 'off') return;
  console.log(`[${new Date().toISOString()}] voice server stopped (${why})`);
  tts.state = 'off';
  tts.proc = null;
  tts.engine = '';
  try { spawn('wsl.exe', ['--terminate', TTS_DISTRO], { windowsHide: true, stdio: 'ignore' }).on('error', () => {}); } catch {}
}
// Flash or the natural voice on the CPU, when picked, stays loaded: it holds no GPU memory.
// (Flash standing in for a busy GPU is still stopped when idle, so the natural voice gets another try.)
// Nor while Claude is still working on a turn and the voice was used within the hour: a long reply
// would otherwise find it unloaded, and reloading takes a minute or more.
const TTS_TURN_KEEP = 60 * 60_000;
setInterval(() => {
  if (tts.state !== 'ready' || engineNow() !== 'v1' || Date.now() - tts.used <= TTS_IDLE) return;
  const working = [...runs.values()].some((r) => r.turn);
  if (working && Date.now() - tts.used < TTS_TURN_KEEP) return;
  ttsStop('idle');
}, 60_000).unref();

// The server's bundled English voices (voices/manifest.json in its distro), and the one picked on
// the watch.
const VOICE_FILE = path.join(STATE_DIR, 'voice.json');
let voicePick = '';
let stylePick = '';
let enginePick = '';
try { const saved = JSON.parse(fs.readFileSync(VOICE_FILE, 'utf8')); voicePick = saved.voice || ''; stylePick = saved.style || ''; enginePick = saved.engine || ''; } catch {}
// Which model speaks: TontaubeV1.1 on the GPU (many voices, styles), the same model on the CPU (no
// GPU memory, but only about real time on a desktop CPU, so long readings may pause), or its small
// Flash model on the CPU (one English voice, fast).
const ENGINES = [{ id: 'v1', name: 'Natural', note: 'GPU, all voices' }, { id: 'cpu', name: 'Natural (CPU)', note: 'CPU, all voices, may pause' }, { id: 'flash', name: 'Flash', note: 'CPU, one voice' }];
const engineNow = () => (['flash', 'cpu'].includes(enginePick) ? enginePick : 'v1');
// How it speaks, apart from whose voice: the server's speaking styles.
const STYLES = ['conversational', 'agentic', 'audiobook'];
const styleNow = () => (STYLES.includes(stylePick) ? stylePick : 'conversational');
let voiceList = null;
const voiceNow = () => voicePick || TTS_VOICE;

function voices() {
  if (voiceList) return Promise.resolve(voiceList);
  if (process.platform !== 'win32') return Promise.resolve([]);
  return new Promise((resolve) => {
    let out = '';
    const p = spawn('wsl.exe', ['-d', TTS_DISTRO, '-u', 'root', '--', 'cat', '/opt/tontaube/voices/manifest.json'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    const timer = setTimeout(() => p.kill(), 20_000);
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', () => resolve([]));
    p.on('exit', () => {
      clearTimeout(timer);
      try {
        const all = JSON.parse(out).voices || {};
        voiceList = Object.keys(all).filter((f) => all[f].language === 'en').sort()
          .map((f) => ({ id: 'samples/' + f, name: f.replace(/\.[a-z0-9]+$/i, ''), style: all[f].style || '' }));
      } catch {}
      resolve(voiceList || []);
    });
  });
}

// What is set up on this computer, for the watch to say so where you pick it (and point at the guide), not find
// out by a screen that closes or a voice that is not the one chosen. Only looks: starts nothing.
// dictation: the speech server's Python environment is there. voice: the computer voice's server is (its list of
// voices can be read).
// The watch waits on this with a screen open, so it must not wait on WSL: the voice server is looked for once at a
// time, for at most VOICE_LOOK_MS (a cold WSL can take longer; then "voice" is left out, and the watch says
// nothing), and "not there" is remembered for a minute, so opening Settings does not start wsl.exe each time.
const VOICE_LOOK_MS = 2500;
const VOICE_MISSING_MS = 60_000;
let voiceMissingAt = 0;
let voiceLook = null;
function voiceInstalled() {
  if (voiceList) return Promise.resolve(true);
  if (voiceMissingAt && Date.now() - voiceMissingAt < VOICE_MISSING_MS) return Promise.resolve(false);
  if (!voiceLook) {
    voiceLook = voices().then((list) => list.length > 0, () => false).then((there) => {
      voiceLook = null;
      voiceMissingAt = there ? 0 : Date.now();
      return there;
    });
  }
  return Promise.race([voiceLook, new Promise((resolve) => { setTimeout(() => resolve(null), VOICE_LOOK_MS).unref(); })]);
}

async function setupInfo() {
  const info = { dictation: fs.existsSync(STT_PY) };
  const voice = await voiceInstalled();
  if (voice !== null) info.voice = voice;
  return info;
}

async function voiceInfo() {
  const all = await voices();
  return { voices: all, current: voiceNow() || (all.some((v) => v.id === 'samples/Marcus.mp3') ? 'samples/Marcus.mp3' : ''), styles: STYLES, style: styleNow(), engines: ENGINES, engine: engineNow(), running: tts.state === 'off' ? '' : ttsEngine(), state: tts.state };
}

async function voiceSet(id, style, engine) {
  if (engine && !ENGINES.some((e) => e.id === engine)) throw httpError(400, 'Unknown engine');
  const swap = engine && engine !== engineNow();
  if (id && !(await voices()).some((v) => v.id === id)) throw httpError(400, 'Unknown voice');
  if (style && !STYLES.includes(style)) throw httpError(400, 'Unknown style');
  if (id) voicePick = id;
  if (style) stylePick = style;
  if (engine) { enginePick = engine; tts.slowUntil = 0; }
  try { fs.writeFileSync(VOICE_FILE, JSON.stringify({ voice: voicePick, style: stylePick, engine: enginePick })); } catch {}
  if (swap) {
    // The other model is another server process: stop this one and start that.
    if (tts.state === 'off') tts.state = 'ready'; // so the stop below also ends a server this bridge didn't start
    ttsStop('engine changed');
    await new Promise((r) => setTimeout(r, 4000));
    ttsEnsure();
  }
  return voiceInfo();
}

const speeches = new Map(); // id -> { chunks: [base64 Opus pieces], frames (20 ms each, so far), done, error, wake: [], at }

// Starts reading [text] aloud: the pieces collect in a job the watch then reads from.
async function speechStart(text) {
  text = String(text || '').trim().slice(0, 6000);
  if (!text) throw httpError(400, 'Nothing to say');
  if (tts.state !== 'ready') {
    ttsEnsure();
    throw httpError(503, tts.error || 'The voice is starting');
  }
  tts.used = Date.now();
  // The watch reads one text at a time, so a reading still being made was given up on (stopped,
  // or its chat was left). The server makes one at a time: end it, or this one waits behind it.
  for (const j of speeches.values()) {
    if (j.done || !j.res) continue;
    j.done = true;
    j.error = 'Stopped';
    try { j.res.destroy(); } catch {}
    for (const w of j.wake.splice(0)) w();
  }
  const ask = (verbalizer) => {
    // Flash has one voice and streams frame by frame; V1.1 takes a voice, a style and a start buffer.
    const body = ttsEngine() === 'flash'
      ? { text, format: 'opus', bitrate: TTS_BITRATE, verbalizer }
      : { text, language: 'english', tag: styleNow(), format: 'opus', bitrate: TTS_BITRATE, streaming_initial_seconds: ttsEngine() === 'cpu' ? TTS_CPU_BUFFER : TTS_BUFFER, verbalizer };
    if (ttsEngine() !== 'flash' && voiceNow()) body.voice_path = voiceNow();
    return ttsRequest('POST', '/stream', body, 120_000);
  };
  // Numbers, dates and units read as words where the server has its rule verbalizer.
  let res = await ask('rules');
  if (res && res.statusCode === 422) { res.resume(); res = await ask('off'); }
  if (!res || res.statusCode !== 200) {
    if (res) res.resume();
    if (!res) ttsStop('not answering');
    throw httpError(502, 'The voice server refused' + (res ? ' (' + res.statusCode + ')' : ''));
  }
  const id = crypto.randomBytes(8).toString('hex');
  const job = { chunks: [], frames: 0, done: false, error: '', wake: [], at: Date.now(), res };
  speeches.set(id, job);
  const wake = () => { for (const w of job.wake.splice(0)) w(); };
  let buf = '';
  res.setEncoding('utf8');
  res.on('data', (d) => {
    tts.used = Date.now();
    buf += d;
    let cut;
    while ((cut = buf.search(/\r?\n\r?\n/)) >= 0) {
      const event = buf.slice(0, cut);
      buf = buf.slice(cut).replace(/^(\r?\n){2}/, '');
      for (const line of event.split(/\r?\n/)) {
        if (!line.startsWith('data:')) continue;
        try {
          const e = JSON.parse(line.slice(5));
          if (e.audio_b64) for (const piece of opusPieces(e.audio_b64)) { job.chunks.push(piece); job.frames += pieceFrames(piece); }
          if (e.done) job.done = true;
          if (e.error || e.detail) job.error = String(e.error || e.detail).slice(0, 200);
        } catch {}
      }
    }
    wake();
  });
  // A stream that ends without its done mark was cut off: say so, so the watch reads the rest itself.
  const end = () => {
    if (!job.done) {
      job.error = job.error || 'The voice stopped early';
      console.log(`[${new Date().toISOString()}] voice stream ended early (${job.chunks.length} pieces): ${job.error}`);
    }
    job.done = true; job.res = null; wake();
  };
  res.on('end', end);
  res.on('error', end);
  res.on('close', end);
  for (const [k, j] of speeches) if (Date.now() - j.at > 10 * 60_000) speeches.delete(k);
  return { id, lead: WATCH_LEAD };
}

// The job's pieces from [from] on (about 60 KB at most), waiting a few seconds for the next one.
async function speechRead(id, from) {
  const job = speeches.get(id);
  if (!job) throw httpError(404, 'No such speech');
  from = Math.max(0, Number(from) || 0);
  const until = Date.now() + 8000;
  while (job.chunks.length <= from && !job.done && Date.now() < until) {
    await new Promise((r) => { job.wake.push(r); setTimeout(r, 1000); });
  }
  const chunks = [];
  let size = 0;
  for (let i = from; i < job.chunks.length && (!chunks.length || size + job.chunks[i].length <= 70_000); i++) { chunks.push(job.chunks[i]); size += job.chunks[i].length; }
  const next = from + chunks.length;
  // [frames]: how long the whole reading is (20 ms each), as soon as the voice has made all of it, which is
  // usually well before the watch has fetched it all: the watch then knows where in the text the sound is
  // (to pause and resume in place). 0 until then, and for a reading that was cut off.
  return { chunks, next, done: job.done && next >= job.chunks.length, error: job.error, frames: job.done && !job.error ? job.frames : 0 };
}

// --- Pictures ---
// Pictures show on the watch as small JPEGs: ones a session sent you (SendUserFile), ones you pasted
// into a message, and, a tap away, ones a tool handed Claude (a screenshot, an image file it read).
// Only pictures a transcript names can be asked for, by an id the bridge gave out for them.
// - A file card's picture: only inside the folder the session works in (for a session in a git
//   worktree, also the repository it belongs to), that session's own scratchpad or its own
//   tool-results folder (pictures.js): a card naming any other image on the computer gets no id. The
//   check is made again when the picture is read, on the real path, so a link inside one of those
//   folders can't lead out of it.
// - A picture kept in the transcript itself (pasted, or in a tool's result): read from there when the
//   watch asks for it, by the entry's uuid and the block's place in it.
// Windows makes the small copy in the bridge's background shell (GDI+, and WIC for what GDI+ can't
// open, such as WebP). Elsewhere ImageMagick makes it when it is installed; otherwise the picture goes
// as it is, up to RAW_MAX, and the watch makes it small.
const THUMB_DIR = path.join(STATE_DIR, 'thumbs');
const THUMB_PX = 360;
const THUMB_MIN = 40; // the short side of a long thin picture, at least
const THUMB_DAYS = 30; // small copies older than this are cleared away when the bridge starts
const RAW_MAX = 1024 * 1024;
const MAX_PICTURES = 2000;
// id -> { file, roots: [folders it may be in], scratch: [those that are scratchpads], results: [those
// that are tool-results folders] }, or { blob: { transcript, uuid, at: [block, block in it], ext } }.
const pictures = new Map();
// Card item -> what its id stands for: the turns of a chat are kept, so an id let go (MAX_PICTURES, or
// one never given out by this run of the bridge) is given out again when the chat is next sent.
const pictureSource = new WeakMap();
const claudeTempDir = () => pictureRules.claudeTemp(os.tmpdir(), process.env.CLAUDE_CODE_TMPDIR);
// An id, not a secret: SHA-256 only so that no weak hash is in use anywhere.
const sha16 = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);
function keepPicture(id, rec) {
  pictures.delete(id); // newest last
  pictures.set(id, rec);
  while (pictures.size > MAX_PICTURES) pictures.delete(pictures.keys().next().value);
}
/** A card's item for a picture: [id] is '' when it can't be shown. */
function pictureItem(text, id) {
  const item = { text, image: id };
  if (id) pictureSource.set(item, pictures.get(id));
  return item;
}
// A file a card names, in the session [sessionId] working in [cwd], whose transcript is [transcript].
function pictureId(file, cwd, sessionId, transcript) {
  const projects = transcript ? path.dirname(path.dirname(transcript)) : PROJECTS_DIR;
  const { file: where, roots, scratch, results } = pictureRules.pictureRoots(String(file), cwd, sessionId, claudeTempDir(), projects);
  if (!roots.length) return '';
  const id = sha16(where);
  const had = pictures.get(id);
  const add = (k, now) => [...new Set([...((had && had[k]) || []), ...now])];
  keepPicture(id, { file: where, roots: add('roots', roots), scratch: add('scratch', scratch), results: add('results', results) });
  return id;
}
// A picture inside a transcript entry: block [at] of entry [uuid] (and, for a tool's result, the block in it).
function blobPictureId(transcript, uuid, at, b) {
  const src = b && b.source;
  const ext = src && src.type === 'base64' && typeof src.data === 'string' && src.data ? pictureRules.pastedExt(src.media_type) : '';
  if (!ext) return '';
  const id = sha16('blob\0' + uuid + '\0' + at.join('.'));
  keepPicture(id, { blob: { transcript, uuid, at, ext } });
  return id;
}
// What changes when the picture does: the file's change time ("b" for one in a transcript, which
// doesn't change). The watch keeps pictures by id and this, so a file made again under the same name
// is fetched again.
function pictureVersion(rec) {
  if (!rec) return '';
  if (rec.blob) return 'b';
  try { return String(Math.round(fs.statSync(rec.file).mtimeMs)); } catch { return ''; }
}
/** [card] as sent to the watch: each picture with its version (its id given out again if it was let go). */
function pictureVersions(card) {
  if (!card || !Array.isArray(card.items) || !card.items.some((x) => x && x.image)) return card;
  return {
    ...card,
    items: card.items.map((x) => {
      if (!x || !x.image) return x;
      let rec = pictures.get(x.image);
      if (!rec && pictureSource.get(x)) { rec = pictureSource.get(x); keepPicture(x.image, rec); }
      return { ...x, v: pictureVersion(rec) };
    }),
  };
}
const logPicture = (id, why) => console.log(`[${new Date().toISOString()}] picture ${id}: ${why}`);

async function picture(id) {
  const hit = pictures.get(id);
  if (!hit) throw httpError(404, 'Open the chat again to load this picture');
  try {
    return hit.blob ? await blobPicture(id, hit.blob) : await filePicture(id, hit);
  } catch (e) {
    if (e && e.status !== 403) logPicture(id, (e && e.message) || String(e));
    throw e;
  }
}

async function filePicture(id, hit) {
  let file;
  try { file = fs.realpathSync(hit.file); } catch { throw httpError(404, 'The file is gone'); }
  const real = (r) => { try { return fs.realpathSync(r); } catch { return ''; } };
  // A scratchpad also has to be really inside Claude Code's temp folder, and a tool-results folder
  // inside the projects folder its path names: a link in place of one of their folders, leading
  // elsewhere, does not make that place one of them.
  const tmpReal = hit.scratch.length ? real(claudeTempDir()) : '';
  const allowed = (r) => {
    const rr = real(r);
    if (!rr || !inside(rr, file)) return false;
    if (hit.scratch.includes(r)) return !!tmpReal && inside(tmpReal, rr);
    if ((hit.results || []).includes(r)) { const pr = real(path.dirname(path.dirname(path.dirname(r)))); return !!pr && inside(pr, rr); }
    return true;
  };
  if (!hit.roots.some(allowed)) throw httpError(403, "That picture is outside the chat's folder");
  let st;
  try { st = fs.statSync(file); } catch { throw httpError(404, 'The file is gone'); }
  const out = path.join(THUMB_DIR, pictureRules.thumbName(id, Math.round(st.mtimeMs), THUMB_PX));
  if (fs.existsSync(out)) return { data: fs.readFileSync(out).toString('base64'), type: 'image/jpeg' };
  if (!st.size) throw httpError(422, 'The picture file is empty');
  const head = readBytes(file, 0, 16);
  const tail = readBytes(file, Math.max(0, st.size - 65536), Math.min(st.size, 65536));
  if (pictureRules.cutShort(head, tail)) throw httpError(422, 'The picture file is cut short');
  return smallCopy(out, file, st.size);
}

async function blobPicture(id, blob) {
  const out = path.join(THUMB_DIR, pictureRules.thumbName(id, 'b', THUMB_PX));
  if (fs.existsSync(out)) return { data: fs.readFileSync(out).toString('base64'), type: 'image/jpeg' };
  let entry = null;
  try { entry = await entryOf(blob.transcript, blob.uuid); } catch {}
  const content = entry && entry.message && entry.message.content;
  let b = Array.isArray(content) ? content[blob.at[0]] : null;
  if (blob.at.length > 1) b = b && Array.isArray(b.content) ? b.content[blob.at[1]] : null;
  const data = b && b.source && typeof b.source.data === 'string' ? Buffer.from(b.source.data, 'base64') : null;
  if (!data || !data.length) throw httpError(404, 'The picture is no longer in the chat');
  if (pictureRules.cutShort(data.subarray(0, 16), data.subarray(-65536))) throw httpError(422, 'The picture is cut short');
  fs.mkdirSync(THUMB_DIR, { recursive: true });
  const src = path.join(THUMB_DIR, `${id}-src.${blob.ext}`);
  await fs.promises.writeFile(src, data);
  try { return await smallCopy(out, src, data.length); } finally { fs.promises.unlink(src).catch(() => {}); }
}

// The small copy of picture file [src] ([size] bytes), kept as [out]; or, where none can be made, the
// picture as it is (raw), for the watch to make small.
async function smallCopy(out, src, size) {
  const tool = await pictureTool();
  if (tool !== 'raw') {
    fs.mkdirSync(THUMB_DIR, { recursive: true });
    // Into a file of its own first: a half-written picture is never taken for a finished one.
    const part = out + '.part';
    const why = tool === 'shell' ? await shellThumb(src, part) : await magickThumb(tool, src, part);
    if (!why && fs.existsSync(part)) {
      fs.renameSync(part, out);
      return { data: fs.readFileSync(out).toString('base64'), type: 'image/jpeg' };
    }
    fs.promises.unlink(part).catch(() => {});
    logPicture(path.basename(out).slice(0, 16), `${tool === 'shell' ? 'PowerShell' : tool}: ${why || 'no picture made'}`);
    if (tool === 'shell') throw httpError(500, "Windows couldn't read the picture");
    // ImageMagick couldn't (a format it has no support for): as it is, below.
  }
  if (size > RAW_MAX) {
    throw httpError(413, `Too big to send as it is (${(size / 1048576).toFixed(1)} MB): a bridge on Windows, or ImageMagick on this computer, makes pictures small first`);
  }
  return { data: (await fs.promises.readFile(src)).toString('base64'), type: pictureRules.typeOf(src), raw: true };
}

// How small copies are made: "shell" (Windows), the ImageMagick command found elsewhere, or "raw"
// (none: the picture goes as it is). CUFF_PICTURE_TOOL=raw makes it raw anywhere (the tests).
let magickFound = null;
function pictureTool() {
  if (process.env.CUFF_PICTURE_TOOL === 'raw') return Promise.resolve('raw');
  if (process.platform === 'win32') return Promise.resolve('shell');
  if (!magickFound) {
    magickFound = new Promise((resolve) => {
      const look = (bins) => {
        if (!bins.length) { resolve(''); return; }
        execFile(bins[0], ['-version'], { timeout: 5000, windowsHide: true }, (err, out) => (!err && /ImageMagick/.test(String(out)) ? resolve(bins[0]) : look(bins.slice(1))));
      };
      look(['magick', 'convert']);
    });
  }
  return magickFound.then((m) => m || 'raw');
}

// ImageMagick: the first frame, turned upright, at most THUMB_PX across, on white. '' when it worked.
const magickThumb = (bin, src, part) => new Promise((resolve) => {
  execFile(bin, [src + '[0]', '-auto-orient', '-thumbnail', `${THUMB_PX}x${THUMB_PX}>`, '-background', 'white', '-alpha', 'remove', '-alpha', 'off', '-quality', '85', 'jpg:' + part],
    { timeout: 20_000, windowsHide: true },
    (err, _out, stderr) => resolve(err ? String(stderr || err.message).trim().split('\n')[0] || 'failed' : ''));
});

// The bridge's background shell (see shellAsk and SHELL_PS); '' when it worked, else why not.
async function shellThumb(src, part) {
  const b64 = (t) => Buffer.from(t, 'utf8').toString('base64');
  const r = await shellAsk(['thumb', b64(src), b64(part), String(THUMB_PX), String(THUMB_MIN)].join('\t'), 20_000);
  if (r === 'ok') return '';
  return r ? r.replace(/^error\s*/, '') || 'failed' : 'no answer';
}

// The entry [uuid] of transcript [file], found by reading it from its end (the pictures asked for are
// mostly recent ones), a few MB at a time and without holding up the bridge's other work.
async function entryOf(file, uuid) {
  const needle = Buffer.from(`"uuid":"${uuid}"`);
  const fh = await fs.promises.open(file, 'r');
  try {
    const size = (await fh.stat()).size;
    const read = async (from, len) => { const buf = Buffer.alloc(len); const { bytesRead } = await fh.read(buf, 0, len, from); return buf.subarray(0, bytesRead); };
    const STEP = 4 * 1024 * 1024;
    let hit = -1;
    for (let end = size; end > 0 && hit < 0;) {
      const from = Math.max(0, end - STEP);
      const buf = await read(from, Math.min(size, end + needle.length) - from);
      const at = buf.lastIndexOf(needle);
      if (at >= 0) hit = from + at;
      end = from;
    }
    if (hit < 0) return null;
    let start = hit;
    while (start > 0) {
      const from = Math.max(0, start - STEP);
      const nl = (await read(from, start - from)).lastIndexOf(10);
      if (nl >= 0) { start = from + nl + 1; break; }
      start = from;
    }
    let stop = hit;
    while (stop < size) {
      const buf = await read(stop, Math.min(STEP, size - stop));
      const nl = buf.indexOf(10);
      if (nl >= 0) { stop += nl; break; }
      stop += buf.length;
      if (!buf.length) break;
    }
    return JSON.parse((await read(start, stop - start)).toString('utf8'));
  } finally {
    await fh.close();
  }
}

// Small copies drawn an older way, or made more than THUMB_DAYS ago, are cleared away at the start
// (in the background: nothing waits on it).
function clearOldThumbs() {
  fs.promises.readdir(THUMB_DIR).then(async (names) => {
    const now = Date.now();
    for (const n of names) {
      const p = path.join(THUMB_DIR, n);
      try {
        const st = await fs.promises.stat(p);
        if (st.isFile() && pictureRules.staleThumb(n, st.mtimeMs, now, THUMB_DAYS * 86_400_000)) await fs.promises.unlink(p);
      } catch {}
    }
  }).catch(() => {});
}
setImmediate(clearOldThumbs);

// The bridge's one background shell: a single hidden PowerShell, started the first time it is
// needed and kept open, that answers a line for each line it is sent. Everything the bridge needs
// PowerShell for goes through it (who is at the computer, checked every minute while a phone
// listens; a small copy of a picture), so no shell is started per job: starting one and loading
// what it needs costs about a second of processor time. It ends with the bridge (its input closes).
// Resolves with the answer line, or null (no answer in time, or the shell is gone; the next ask
// starts another).
const shell = { proc: null, buf: '', waiters: [] };
function shellAsk(line, timeoutMs) {
  if (process.platform !== 'win32' || /[\r\n]/.test(line)) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      if (!shell.proc) {
        const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SHELL_PS], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
        shell.proc = p;
        shell.buf = '';
        const gone = () => {
          if (shell.proc !== p) return;
          shell.proc = null;
          for (const w of shell.waiters.splice(0)) w(null);
        };
        p.on('error', gone);
        p.on('exit', gone);
        p.stdin.on('error', () => {});
        p.stdout.on('data', (d) => {
          if (shell.proc !== p) return;
          shell.buf += d;
          let at;
          while ((at = shell.buf.indexOf('\n')) >= 0) {
            const answer = shell.buf.slice(0, at).trim();
            shell.buf = shell.buf.slice(at + 1);
            const w = shell.waiters.shift();
            if (w) w(answer);
          }
        });
      }
      let done = false;
      const answer = (v) => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
      // No answer: this shell is ended (answers come in the order asked, so one missing would
      // shift the rest), and the next ask starts another.
      const timer = setTimeout(() => {
        const p = shell.proc;
        shell.proc = null;
        try { if (p) p.kill(); } catch {}
        for (const w of shell.waiters.splice(0)) w(null);
        answer(null);
      }, timeoutMs);
      shell.waiters.push(answer);
      shell.proc.stdin.write(line + '\n');
    } catch { resolve(null); }
  });
}

// Whether you are at this computer with the Claude app in front: the foreground window's process
// name and how long since the last key or mouse input. Null when it can't tell.
async function screenState() {
  const m = /^(\d+)\|(.*)$/.exec((await shellAsk('', 10_000)) || '');
  return m ? { idle: Number(m[1]), app: m[2].trim() } : null;
}

function transcriptFile(projectId, sessionId, agent) {
  if (!agent) return sessionFile(projectId, sessionId);
  if (!/^[A-Za-z0-9]+$/.test(agent)) throw httpError(400, 'Bad helper');
  return path.join(sessionDir(projectId, sessionId), sessionId, 'subagents', `agent-${agent}.jsonl`);
}

function readBytes(file, start, len) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    return buf.subarray(0, fs.readSync(fd, buf, 0, len, start));
  } finally {
    fs.closeSync(fd);
  }
}

// The turns in a run of transcript lines. Most lines of a long session are tool output and
// harness records, some of them huge: only the ones that can hold a turn are parsed.
function linesToTurns(lines, file) {
  const out = [];
  for (const l of lines) {
    if (!l || !(l.includes('"type":"user"') || l.includes('"type":"assistant"') || l.includes('queued_command'))) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const time = Date.parse(e.timestamp || '') || 0;
    for (const t of turnsOf(e, undefined, file)) out.push({ ...t, time });
  }
  return out;
}

// Each thing Claude writes is a message of its own, as it comes in: its notes along the way (between
// tool calls) and then its answer, so a long turn reads as several bubbles. Cards (task lists, file
// cards, next steps) join the message before them.
function mergeTurns(turns) {
  const out = [];
  let plan = null; // the task list as it stands: later calls only tick steps off
  let planAt = null; // the message of this turn showing the task list: it moves to the newest one
  for (const t of turns) {
    let last = out[out.length - 1];
    if (t.role === 'user') planAt = null; // an earlier turn keeps its list as it stood
    if (!t.card) {
      out.push({ role: t.role, label: t.label || '', time: t.time, parts: [t.text], cards: t.cards ? [...t.cards] : [] });
      continue;
    }
    const joins = last && t.role === 'assistant' && !t.label && last.role === 'assistant' && !last.label;
    if (!joins) { last = { role: 'assistant', label: '', time: t.time, parts: [], cards: [] }; out.push(last); }
    const c = t.card;
    if (c.kind === 'tasks' || c.kind === 'tasksOp' || c.kind === 'next') {
      if (c.kind === 'tasks') plan = c.items.map((x) => ({ ...x }));
      else if (plan) {
        plan = plan.map((x) => ({ ...x }));
        if (c.kind === 'next') plan.forEach((x) => { x.state = 2; }); // wrapping up checks the list off
        if (c.advance) {
          const at = plan.findIndex((x) => x.state === 1);
          if (at >= 0) plan[at].state = 2;
          const next = plan.find((x) => x.state === 0);
          if (next) next.state = 1;
        }
        for (const d of c.done || []) if (plan[d - 1]) plan[d - 1].state = 2;
        if (c.start && plan[c.start - 1]) plan[c.start - 1].state = 1;
      }
      // One task list per turn, on its newest message, as it stood at the end of the turn.
      if (plan && (c.kind !== 'next' || (planAt && planAt.cards.some((x) => x.kind === 'tasks')))) {
        if (planAt) planAt.cards = planAt.cards.filter((x) => x.kind !== 'tasks');
        last.cards = last.cards.filter((x) => x.kind !== 'tasks');
        last.cards.push({ kind: 'tasks', items: plan });
        planAt = last;
      }
      if (c.kind !== 'next') continue;
    }
    // Pictures a tool handed Claude one after another (a run of screenshots) make one card, of the
    // newest few; its text says how many there were. A new card: the cached turns stay as they are.
    const prev = last.cards[last.cards.length - 1];
    if (c.kind === 'seen' && prev && prev.kind === 'seen') {
      const count = (prev.count || prev.items.length) + c.items.length;
      last.cards[last.cards.length - 1] = { ...prev, items: [...prev.items, ...c.items].slice(-6), count, text: count > 6 ? `${count} pictures` : '' };
      continue;
    }
    last.cards.push(c);
  }
  // A message whose only card was the task list, now shown further on, is left empty.
  return out.filter((m) => m.role === 'user' || m.parts.some(Boolean) || m.cards.length);
}

// A session's turns, read back from the end of its transcript until there are enough messages
// (a busy session's last megabyte can hold only a couple), then kept and added to as it grows.
const turnsCache = new Map(); // transcript -> { size, turns, enough, whole }
const SCAN_STEP = 2 * 1024 * 1024;
const SCAN_MAX = 32 * 1024 * 1024;
const TURNS_CACHED = 40; // transcripts
const TURNS_KEPT = 3000; // turns of one transcript
function sessionTurns(file, n) {
  const size = fs.statSync(file).size;
  const c = turnsCache.get(file);
  if (c && size >= c.size && (c.whole || c.enough >= n)) {
    if (size > c.size) {
      const buf = readBytes(file, c.size, size - c.size);
      const end = buf.lastIndexOf(10) + 1; // a line still being written waits for the next read
      if (end > 0) {
        c.turns.push(...linesToTurns(buf.toString('utf8', 0, end).split('\n'), file));
        c.size += end;
      }
    }
    // A chat followed for days: read afresh from its end next time, so what is kept (and merged on
    // every request) stays small.
    turnsCache.delete(file);
    if (c.turns.length <= TURNS_KEPT) turnsCache.set(file, c);
    return c.turns;
  }
  const blocks = [];
  let carry = Buffer.alloc(0);
  let end = size;
  let consumed = size;
  let count = 0;
  while (end > 0 && size - end < SCAN_MAX && count <= n) {
    const from = Math.max(0, end - SCAN_STEP);
    let buf = Buffer.concat([readBytes(file, from, end - from), carry]);
    if (end === size) {
      const stop = buf.lastIndexOf(10) + 1;
      consumed = from + stop;
      buf = buf.subarray(0, stop);
    }
    // The first line of a chunk usually starts in the chunk before it: hand it on.
    const cut = from > 0 ? buf.indexOf(10) + 1 : 0;
    end = from;
    if (from > 0 && cut === 0) { carry = buf; continue; }
    carry = buf.subarray(0, cut);
    blocks.unshift(linesToTurns(buf.toString('utf8', cut).split('\n'), file));
    count = mergeTurns(blocks.flat()).length;
  }
  const turns = blocks.flat();
  turnsCache.delete(file);
  turnsCache.set(file, { size: consumed, turns, enough: n, whole: end === 0 });
  // Only the chats looked at lately are kept: the one read longest ago goes first.
  if (turnsCache.size > TURNS_CACHED) turnsCache.delete(turnsCache.keys().next().value);
  return turns;
}

function listMessages(projectId, sessionId, n, agent) {
  const file = transcriptFile(projectId, sessionId, agent);
  if (agent) {
    let turns = [];
    try {
      const size = fs.statSync(file).size;
      // A helper's first entry is its brief: keep it even when the tail no longer reaches it.
      const lines = readLines(file, size, true);
      if (size > CHUNK) lines.unshift(...readLines(file, size, false).slice(0, 1));
      turns = lines.flatMap((e) => turnsOf(e, agent)).filter((t) => t.text);
    } catch {}
    return turns.slice(-n).map((t) => ({ role: t.role, label: t.label || '', time: 0, text: t.text.length > 4000 ? t.text.slice(0, 4000) + '…' : t.text }));
  }
  let merged = [];
  try { merged = mergeTurns(sessionTurns(file, n)).slice(-n); } catch {}
  return merged.map((m, i) => {
    // The newest messages in full; older ones shorter, to keep each refresh small for the watch.
    const max = i >= merged.length - 8 ? 4000 : 1500;
    let text = m.parts.filter(Boolean).join('\n\n');
    if (m.parts.length > 1 && text.length > max) {
      // Too long: the answer at the end matters more than the notes before it.
      let kept = m.parts[m.parts.length - 1];
      for (let k = m.parts.length - 2; k >= 0 && kept.length + m.parts[k].length + 2 <= max; k--) kept = m.parts[k] + '\n\n' + kept;
      text = '…\n\n' + kept;
    }
    if (text.length > max + 4) text = text.slice(0, max) + '…';
    return { role: m.role, label: m.label, time: m.time || 0, text, cards: (m.cards || []).map(pictureVersions) };
  });
}

// --- Desktop sessions, and Claude Projects: project > coordinator > threads > helper agents ---

const isWorktree = (cwd) => /[\\/]\.claude[\\/]worktrees[\\/]/.test(cwd);

const desktopCache = new Map(); // metadata file -> { mtimeMs, rec }
function desktopRecords() {
  const out = [];
  const dirs = [];
  try {
    for (const account of fs.readdirSync(DESKTOP_SESSIONS)) {
      try {
        for (const org of fs.readdirSync(path.join(DESKTOP_SESSIONS, account))) dirs.push(path.join(DESKTOP_SESSIONS, account, org));
      } catch {}
    }
  } catch {
    return out;
  }
  for (const dir of dirs) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const n of names) {
      if (!n.startsWith('local_') || !n.endsWith('.json')) continue;
      const file = path.join(dir, n);
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      let hit = desktopCache.get(file);
      if (!hit || hit.mtimeMs !== st.mtimeMs) {
        let rec = null;
        try { rec = desktopRecord(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch {}
        hit = { mtimeMs: st.mtimeMs, rec };
        desktopCache.set(file, hit);
      }
      if (hit.rec) out.push({ ...hit.rec, org: path.basename(dir), title: titles[hit.rec.id] || hit.rec.title });
    }
  }
  return out;
}

// --- claude.ai accounts ---
// The bridge can be signed in to more than one claude.ai account: the CLI's usual login, plus one
// config folder per further account under ~/.cuffcode/accounts/<name> (signed in once with
// CLAUDE_CONFIG_DIR=<that folder> claude auth login), or listed in CUFF_ACCOUNTS
// (separated by ;). Each project, chat, cloud send and usage figure uses the login of the account
// it belongs to, so there is nothing to switch. Every further folder's projects/ is a junction to
// the usual one, so a chat's transcript is in the same place whichever login runs it.
const BASE_CONFIG = path.resolve(claudeHome);
const ACCOUNTS_DIR = path.join(STATE_DIR, 'accounts');
const accounts = []; // { dir, base, org, email, name }; the usual login first
const accountDupes = new Map(); // folder -> the account it is signed in to, which an earlier folder already has
let cliOrg = ''; // the first account's organization
function accountDirs() {
  if (!claudeEnabled) return [];
  const dirs = [BASE_CONFIG];
  try {
    for (const n of fs.readdirSync(ACCOUNTS_DIR).sort()) {
      // An account is a plain folder name. Hidden folders and ones like primary.lock, x.tmp or x.bak
      // are other tools' working copies (an account switcher's lock, a backup), not accounts.
      if (n.startsWith('.') || /\.(lock|tmp|temp|bak|old|backup)$/i.test(n)) continue;
      const d = path.join(ACCOUNTS_DIR, n);
      try { if (fs.statSync(d).isDirectory()) dirs.push(d); } catch {}
    }
  } catch {}
  for (const d of String(process.env.CUFF_ACCOUNTS || '').split(';').map((x) => x.trim()).filter(Boolean)) dirs.push(d);
  return [...new Set(dirs.map((d) => path.resolve(d)))];
}
function linkProjects(dir) {
  const p = path.join(dir, 'projects');
  if (fs.existsSync(p)) return;
  try { fs.symlinkSync(PROJECTS_DIR, p, 'junction'); } catch (e) { console.log('Could not link ' + p + ': ' + e.message); }
}
// Each further login uses this computer's own Claude setup: its instructions, settings (hooks,
// permissions, plugins switched on), plugins, skills, agents and commands, from ~/.claude. Folders
// are linked (each account's synced plugins and skills sit under its own id there, so they don't
// mix); a folder the login made for itself is set aside first, not deleted. Files are linked where
// Windows allows it, else hard-linked, and put back whenever ~/.claude's copy changes.
const SHARED_DIRS = ['plugins', 'skills', 'agents', 'commands'];
const SHARED_FILES = ['CLAUDE.md', 'settings.json'];
function shareConfig(dir) {
  for (const n of SHARED_DIRS) {
    const from = path.join(BASE_CONFIG, n);
    const to = path.join(dir, n);
    if (!fs.existsSync(from)) continue;
    let st = null;
    try { st = fs.lstatSync(to); } catch {}
    if (st && st.isSymbolicLink()) continue;
    try {
      if (st) fs.renameSync(to, to + '.own-' + Date.now());
      fs.symlinkSync(from, to, 'junction');
    } catch (e) { console.log('Could not link ' + to + ': ' + e.message); }
  }
  for (const n of SHARED_FILES) {
    const from = path.join(BASE_CONFIG, n);
    const to = path.join(dir, n);
    let src;
    try { src = fs.statSync(from); } catch { continue; }
    let st = null;
    try { st = fs.lstatSync(to); } catch {}
    if (st && st.isSymbolicLink()) continue;
    if (st && st.ino === src.ino && st.dev === src.dev) continue; // already the same file
    try {
      // The login's own file is kept once; later it is only a stale copy of ~/.claude's, from a broken link.
      if (st) {
        const kept = fs.readdirSync(dir).some((f) => f.startsWith(n + '.own-'));
        if (kept) fs.unlinkSync(to); else fs.renameSync(to, to + '.own-' + Date.now());
      }
      try { fs.symlinkSync(from, to, 'file'); } catch { fs.linkSync(from, to); }
    } catch (e) { console.log('Could not share ' + to + ': ' + e.message); }
  }
}
// Which account a folder's login really is. `claude auth status` reports the account noted in the
// folder's settings, which can be stale: the Claude desktop app replaces ~/.claude's login token
// when you switch accounts there without touching that note. So the token itself is asked
// (a free read of its own profile). Answers are kept by a hash of the refresh token, so a login
// whose access token has run out is still known; the CLI renews it on its next model request.
const LOGINS_FILE = path.join(STATE_DIR, 'logins.json');
let loginIds = {};
try { loginIds = JSON.parse(fs.readFileSync(LOGINS_FILE, 'utf8')) || {}; } catch {}
async function loginWho(acct) {
  const login = accountLogin(acct);
  if (!login || !login.accessToken) return null;
  const keys = [login.refreshToken, login.accessToken].filter(Boolean).map(loginKey);
  if ((login.expiresAt || 0) > Date.now() + 60_000) {
    try {
      const r = await fetch('https://api.anthropic.com/api/oauth/profile', {
        headers: { Authorization: 'Bearer ' + login.accessToken, 'anthropic-beta': 'oauth-2025-04-20' },
        signal: AbortSignal.timeout(8000),
      });
      if (r.ok) {
        const p = await r.json();
        const who = { org: String((p.organization && p.organization.uuid) || ''), email: String((p.account && p.account.email) || '') };
        if (who.org) {
          for (const k of keys) loginIds[k] = who;
          try { fs.writeFileSync(LOGINS_FILE, JSON.stringify(loginIds)); } catch {}
          return who;
        }
      }
    } catch {}
  }
  for (const k of keys) if (loginIds[k]) return loginIds[k];
  return null;
}
// A login file that changed (a desktop account switch, a new sign-in, a renewal) is looked at again soon.
const loginStamps = new Map(); // folder -> its login file's mtime when last looked at
function loginStamp(dir) { try { return fs.statSync(path.join(dir, '.credentials.json')).mtimeMs; } catch { return 0; } }
setInterval(() => {
  const dirs = accountDirs();
  for (const d of dirs) if (d !== BASE_CONFIG) shareConfig(d); // an editor that replaced a file broke its link
  if (dirs.some((d) => loginStamps.get(d) !== loginStamp(d))) accountsRefresh().catch(() => {});
}, 15_000);
let accountsBusy = null;
function accountsRefresh() {
  if (!claudeEnabled) return Promise.resolve();
  if (accountsBusy) return accountsBusy;
  accountsBusy = (async () => {
    const found = [];
    const dupes = new Map();
    for (const dir of accountDirs()) {
      const base = dir === BASE_CONFIG;
      if (!base) { linkProjects(dir); shareConfig(dir); }
      loginStamps.set(dir, loginStamp(dir));
      const { out } = await runClaude(['auth', 'status'], 30_000, { dir, base });
      let j = {};
      try { j = JSON.parse(out); } catch {}
      if (!j.loggedIn) continue;
      let who = await loginWho({ dir, base });
      if (!who && j.orgId) {
        // Not known yet and its token has run out: a small model request renews it, then ask again.
        await runClaude(['-p', 'Reply with just: ok', '--model', 'haiku', '--no-session-persistence', '--output-format', 'json'], 60_000, { dir, base });
        loginStamps.set(dir, loginStamp(dir));
        who = await loginWho({ dir, base });
      }
      if (who) {
        if (j.orgId && who.org !== j.orgId) console.log(`[${new Date().toISOString()}] ${base ? "this computer's login" : path.basename(dir)} is ${who.email}, though its settings name ${j.email}`);
        j = { ...j, orgId: who.org, email: who.email || j.email };
      }
      if (!j.orgId) continue;
      const same = found.find((a) => a.org === j.orgId);
      // A folder on the account ~/.claude holds now is not a mistake: ~/.claude follows the desktop
      // app, and is used while it holds that account (it runs background chats); the folder keeps
      // the account working after the app switches.
      if (same) { dupes.set(dir, { email: String(j.email || ''), of: same.base ? "this computer's login" : path.basename(same.dir), standby: !!same.base, org: j.orgId }); continue; }
      const email = String(j.email || '');
      found.push({ dir, base, org: j.orgId, email, plan: typeof j.subscriptionType === 'string' ? j.subscriptionType : undefined, name: email.split('@')[0] || String(j.orgName || 'Account').slice(0, 24) });
    }
    if (found.length || !accounts.length) accounts.splice(0, accounts.length, ...found);
    accountDupes.clear();
    for (const [d, v] of dupes) accountDupes.set(d, v);
    cliOrg = accounts.length ? accounts[0].org : '';
  })().finally(() => { accountsBusy = null; });
  return accountsBusy;
}
accountsRefresh();
setInterval(() => { accountsRefresh().catch(() => {}); }, 10 * 60_000);
const accountOf = (org) => (org && accounts.find((a) => a.org === org)) || null;
const defaultAccount = () => accounts[0] || { dir: BASE_CONFIG, base: true, org: '', email: '', name: '' };
// The accounts to try for something of [org], its own first.
function accountsFor(org) {
  const own = accountOf(org);
  const all = accounts.length ? accounts : [defaultAccount()];
  return own ? [own, ...all.filter((a) => a !== own)] : [...all];
}
function accountEnv(acct) { return acct && !acct.base ? { ...process.env, CLAUDE_CONFIG_DIR: acct.dir } : process.env; }
// The environment for a login folder (empty: ~/.claude).
const homeEnv = (dir) => accountEnv({ dir: dir || BASE_CONFIG, base: !dir || dir === BASE_CONFIG });
// The login folder that runs an account's background chats: its own folder, which stays on that
// account whatever the desktop app does, else ~/.claude while it holds the account. Each login
// folder has its own background service, and its chats show in that account's apps.
function rcDirFor(org) {
  for (const [d, v] of accountDupes) if (v.standby && v.org === org) return d;
  const a = accountOf(org);
  return a ? a.dir : null;
}
// A folder trusted on this computer (or inside one) is noted as trusted in the account folder too.
function trustLike(dir, cwd) {
  if (!dir || dir === BASE_CONFIG || !cwd) return;
  trustLikeIn(dir, cwd, process.env.CLAUDE_CONFIG_DIR ? path.join(BASE_CONFIG, '.claude.json') : path.join(os.homedir(), '.claude.json'));
}
function accountLogin(acct) {
  try { return JSON.parse(fs.readFileSync(path.join(acct.dir, '.credentials.json'), 'utf8')).claudeAiOauth || null; } catch { return null; }
}
// The organization a cloud session (cse_… or session_…) belongs to, from the app's records.
function orgOfCloud(session) {
  const t = String(session || '').replace(/^[a-z]+_/, '');
  const rec = sessionIndex().all.find((r) => r.cloud && String(r.cloud).replace(/^[a-z]+_/, '') === t);
  return rec ? rec.org : '';
}
function orgOfProject(id) {
  const p = sessionIndex().projects.get(id);
  return p && p.threads.length ? p.threads[0].org : '';
}
// The account a chat runs on: the one it was started on from the watch, else the app's, else the usual.
function sessionAccount(projectId, sessionId) {
  const own = (sessionId && modelPrefs[sessionId]) || {};
  const rec = sessionId ? desktopRecords().find((r) => r.id === sessionId) : null;
  return accountOf(own.account) || accountOf(rec && rec.org) || defaultAccount();
}
// Which account the Claude desktop app is signed in to now: its config.json names the account
// (lastKnownAccountUuid); its own settings pair accounts with organizations, and its session
// folders (claude-code-sessions/<account>/<org>) are the fallback. One sign-in at a time.
let appCache = { key: '', org: '' };
function appOrg() {
  const f = path.join(DESKTOP_DIR, 'config.json');
  const g = path.join(DESKTOP_DIR, 'claude_desktop_config.json');
  let key = '';
  try { key = fs.statSync(f).mtimeMs + '|'; } catch { return ''; }
  try { key += fs.statSync(g).mtimeMs; } catch {}
  if (key === appCache.key) return appCache.org;
  let account = '';
  try { account = JSON.parse(fs.readFileSync(f, 'utf8')).lastKnownAccountUuid || ''; } catch {}
  let org = '';
  if (account) {
    const pairs = new Map(); // org -> how often it is paired with this account
    try {
      const walk = (o) => {
        if (!o || typeof o !== 'object') return;
        if (o.accountUuid === account && UUID_RE.test(o.orgUuid || '')) pairs.set(o.orgUuid, (pairs.get(o.orgUuid) || 0) + 1);
        for (const [k, v] of Object.entries(o)) {
          const m = /^([0-9a-f-]{36}):([0-9a-f-]{36})$/.exec(k);
          if (m && m[2] === account) pairs.set(m[1], (pairs.get(m[1]) || 0) + 1);
          walk(v);
        }
      };
      walk(JSON.parse(fs.readFileSync(g, 'utf8')));
    } catch {}
    let best = -1;
    try {
      for (const o of fs.readdirSync(path.join(DESKTOP_SESSIONS, account))) {
        const score = (pairs.get(o) || 0) * 1e15 + fs.statSync(path.join(DESKTOP_SESSIONS, account, o)).mtimeMs;
        if (score > best) { best = score; org = o; }
      }
    } catch {}
    if (!org && pairs.size) org = [...pairs.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  appCache = { key, org };
  return org;
}
const appAccount = () => accountOf(appOrg());
// For a session or project of [org] while the app is on another account: it can't answer until
// you switch the app to its account.
function pausedNote(org) {
  const now = appOrg();
  if (!org || !now || org === now) return '';
  const there = accountOf(now);
  return 'Paused: the Claude app is on ' + (there ? there.name : 'another account');
}

// --- The app's chats on an account it isn't signed in to ---
// The Claude app runs the chats of one account at a time, so after a switch nothing in it answers the
// other account's. The bridge then runs such a chat itself, as it does its own: its transcript is on
// this computer, and its account's login folder stays signed in. Once the app is on that account
// again the bridge ends its own (idle) process and the app has the chat back, so that two don't write
// to one conversation. Not a Claude Project's threads: their project tools are the app's.
const LENT_FILE = path.join(STATE_DIR, 'lent.json');
// session id -> { at, closed, closedAt }: the app's chats the bridge has taken over. [closed]: the
// Remote Control id found closed at [closedAt] (the app has not opened the chat since).
let lent = {};
try { lent = JSON.parse(fs.readFileSync(LENT_FILE, 'utf8')) || {}; } catch {}
const lentSave = () => { try { fs.writeFileSync(LENT_FILE, JSON.stringify(lent)); } catch {} };
const lentSending = new Set(); // with a message on its way: not given back meanwhile
const appChat = (id) => sessionIndex().chats.get(id) || null;
function appAway(r) {
  const now = appOrg();
  return !!(r.org && now && r.org !== now);
}
// Whether the bridge, not the app, runs this chat of the app's (or will, from its next message).
function bridgeRuns(id) {
  const r = id ? appChat(id) : null;
  if (!r) return false;
  return appAway(r) ? !!accountOf(r.org) : !!lent[id];
}
// The model and effort the bridge runs a chat with: set on the watch, else as the app has them.
function chatOptions(id) {
  const own = modelPrefs[id] || {};
  const r = bridgeRuns(id) ? appChat(id) : null;
  return { model: own.model || (r && r.model) || MODEL, effort: own.effort || (r && EFFORTS.includes(r.effort) ? r.effort : '') };
}
// The app is on the chat's account, but has not opened it since its Remote Control was found closed.
const lentStays = (id, r) => appOrg() !== r.org || (lent[id].closed === r.cloud && (r.focused || 0) <= lent[id].closedAt);
// Where a message to a chat goes: the Remote Control id of the app's session, or '' for the bridge.
async function sendRoute(id) {
  const r = id ? appChat(id) : null;
  if (!r) return !id || rcSaved[id] ? '' : threadCloudId(id);
  if (rcSaved[id] && !lent[id]) return '';
  if (appAway(r)) {
    if (!accounts.length) await accountsRefresh();
    if (!accountOf(r.org)) throw httpError(409, "The bridge isn't signed in to this chat's account. Add it on the setup page, or switch the Claude app to it");
    if (!lent[id]) { lent[id] = { at: Date.now() }; lentSave(); }
    return '';
  }
  if (!lent[id]) return r.cloud;
  return !lentStays(id, r) && await lentBack(id) ? r.cloud : '';
}
// Lets the app have its chat back: false while Claude is at work on it here.
async function lentBack(id) {
  const run = runs.get(id);
  if (run && (run.turn || run.bg || run.adopted)) return false;
  if (rcSaved[id]) {
    await rcRefresh();
    const a = rcLive.get(id);
    if ((a && a.status === 'busy') || (rcRuns.get(id) || {}).turn) return false;
    await rcStopSession(id);
  }
  if (run) liveEnd(run, true);
  delete lent[id];
  lentSave();
  delete rcSaved[id];
  rcSaveFile();
  const own = modelPrefs[id];
  if (own) {
    // The app's own choice holds again.
    delete own.model;
    delete own.effort;
    if (!Object.keys(own).length) delete modelPrefs[id];
    try { fs.writeFileSync(MODEL_FILE, JSON.stringify(modelPrefs)); } catch {}
  }
  console.log(`[${new Date().toISOString()}] ${id} given back to the Claude app`);
  return true;
}
let lentLooking = false;
setInterval(async () => {
  if (lentLooking) return;
  lentLooking = true;
  try {
    for (const id of Object.keys(lent)) {
      const r = appChat(id);
      if (r && !lentSending.has(id) && !lentStays(id, r)) await lentBack(id);
    }
  } catch (e) { console.log('Giving a chat back: ' + e.message); } finally { lentLooking = false; }
}, Number(process.env.CUFF_LENT_MS) || 15_000).unref();
// A chat open on this computer (the app, a terminal) with Remote Control on: its Remote Control id and
// when it was opened, as Claude Code notes them for each running session.
function openRemote(id) {
  for (const base of [BASE_CONFIG, ...accountDirs()]) {
    let names = [];
    try { names = fs.readdirSync(path.join(base, 'sessions')); } catch {}
    for (const name of names) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(base, 'sessions', name), 'utf8'));
        if (j.sessionId !== id || j.kind !== 'interactive' || !CLOUD_ID_RE.test(j.bridgeSessionId || '')) continue;
        process.kill(j.pid, 0); // throws: it has ended
        return { cloud: j.bridgeSessionId, at: j.startedAt || 0 };
      } catch {}
    }
  }
  return null;
}
const remoteShut = new Map(); // session id -> when its open copy's Remote Control was found closed
// Sends to the open copy, which then goes on with the chat alone. False: there is none to send to.
async function sendOpen(id, text, from) {
  const own = runs.get(id);
  if ((own && own.turn) || (rcRuns.get(id) || {}).turn) return false; // the bridge's own copy is at work
  const open = openRemote(id);
  if (!open || open.at <= (remoteShut.get(id) || 0)) return false;
  try { await cloudSend({ session: open.cloud }, text, from); } catch (e) {
    if (!/archived|cannot accept|not found|40[134]/i.test(e.message)) throw e; // it may have arrived
    remoteShut.set(id, Date.now());
    return false;
  }
  if (lent[id]) await lentBack(id);
  else if (rcSaved[id]) await rcStopSession(id);
  return true;
}
// A message to a chat, wherever it runs. Resolves with its session id. [from] identifies the relay
// (the MCP server's write tools), marked wherever it lands, never as typed on the watch.
async function sendChat(project, session, text, account, from = '') {
  const plain = from ? relayMark(from) + '\n' + text : text; // a run of the bridge's own: the mark is in the prompt
  if (session) lentSending.add(session);
  try {
    if (session && await sendOpen(session, text, from)) return session;
    const cloud = await sendRoute(session);
    if (!cloud) return await send(project, session, plain, account);
    try { await cloudSend({ session: cloud }, text, from); } catch (e) {
      // Nothing in the app has it open any more (it was signed out of the account and back in): the
      // bridge runs it, until it is opened there.
      const r = appChat(session);
      if (!/archived|cannot accept/i.test(e.message) || !r || !accountOf(r.org)) throw e;
      lent[session] = { at: Date.now(), closed: r.cloud, closedAt: Date.now() };
      lentSave();
      return await send(project, session, plain, account);
    }
    return session;
  } finally { lentSending.delete(session); }
}

const accountList = () => accounts.map((a) => {
  const u = usageNow(a);
  return { id: a.org, name: a.name, email: a.email, plan: a.plan, usage: u, app: a.org === appOrg() };
});

function desktopRecord(j) {
  if (!j || !UUID_RE.test(j.cliSessionId || '') || !j.cwd) return null;
  const rc = j.remoteControlSpawn || null;
  const bridgeIds = Array.isArray(j.bridgeSessionIds) ? j.bridgeSessionIds : [];
  return {
    id: j.cliSessionId,
    localId: j.sessionId,
    project: encodeCwd(j.cwd),
    cwd: j.cwd,
    title: String(j.title || '').replace(/\s+/g, ' ').trim().slice(0, 80),
    updated: j.lastActivityAt || j.createdAt || 0,
    created: j.createdAt || 0,
    // As the Claude app has them set for the session.
    model: String(j.model || ''),
    effort: String(j.effort || ''),
    archived: !!j.isArchived,
    archivedAt: Number(j.archiveSetAtMs) || 1,
    // When you last had this session open in the Claude app.
    focused: j.lastFocusedAt || 0,
    // The repo folder a worktree session was started from.
    originCwd: String(j.originCwd || ''),
    // Mid-turn: the desktop app has seen activity since the last turn started or ended.
    midTurn: (j.lastActivityAt || 0) - (j.lastTurnEdgeAt || 0) > 2000 ? j.lastActivityAt : 0,
    // The one-line status the Claude app shows under a thread, and its category ("completed", …).
    status: String((j.postTurnSummary && j.postTurnSummary.status_detail) || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    statusCategory: String((j.postTurnSummary && j.postTurnSummary.status_category) || ''),
    parentLocalId: (j.spawnedFrom && j.spawnedFrom.sessionId) || '',
    spawned: !!(rc && (rc.createdByProgram || rc.projectThreadChild)),
    // Its Remote Control id: `claude -p --cloud <id>` puts a message into the session as the desktop
    // app has it open, for a project thread (cse_…) and for a session of your own (session_…).
    // /clear archives the session's Remote Control id and appends a new one: take the newest.
    cloud: (rc && rc.ccrSessionId) || bridgeIds.findLast((b) => /^cse_/.test(b)) || bridgeIds.findLast((b) => /^session_/.test(b)) || '',
  };
}

// The Claude Project a thread belongs to, from the "Where you are" block a thread is started with.
const projectCache = new Map(); // transcript -> { id, name } or null once known not to be a thread
function threadProject(file, size) {
  if (projectCache.has(file)) return projectCache.get(file);
  const head = readChunk(file, 0, Math.min(size, 2 * 1024 * 1024));
  const m = /Project: \\"((?:[^"\\]|\\.){1,120}?)\\" \(id: `(chan_[A-Za-z0-9_-]+)`\)/.exec(head);
  let found = null;
  if (m) found = { id: m[2], name: JSON.parse('"' + m[1] + '"') };
  else {
    const w = /<project id=\\"(chan_[A-Za-z0-9_-]+)\\"/.exec(head);
    if (w) found = { id: w[1], name: 'Claude Project' };
  }
  if (found || head.includes('"type":"assistant"')) projectCache.set(file, found);
  return found;
}

// What a thread said about itself in the project: the name it gave itself (rename_thread) and
// whether it marked itself resolved. Both can be anywhere in a long transcript, so it is scanned
// once and then only as it grows.
const scanCache = new Map(); // transcript -> { scanned: bytes read, renamed: title or '', resolved }
function threadScan(r) {
  const hit = scanCache.get(r.file) || { scanned: 0, renamed: '', resolved: false };
  if (r.size > hit.scanned) {
    const re = /"name":"mcp__hearthbot__(?:rename_thread","input":\{"title":"((?:[^"\\]|\\.)*)"|set_thread_resolved","input":\{"resolved":(true|false))/g;
    const from = Math.max(0, hit.scanned - 4096); // overlap, in case a match straddled the old end
    const step = 4 * 1024 * 1024;
    for (let pos = from; pos < r.size; pos += step) {
      const text = readChunk(r.file, Math.max(0, pos - 4096), Math.min(step + 4096, r.size - Math.max(0, pos - 4096)));
      for (const m of text.matchAll(re)) {
        if (m[2]) hit.resolved = m[2] === 'true';
        else { try { hit.renamed = JSON.parse('"' + m[1] + '"'); } catch {} }
      }
    }
    hit.scanned = r.size;
    scanCache.set(r.file, hit);
  }
  return hit;
}

// A thread's title as the Claude app's project overview shows it: the desktop title, which follows
// the project's name for the thread; else the name the thread gave itself.
function threadTitle(r) {
  return oneLine(r.title || threadScan(r).renamed || 'Thread').slice(0, 80);
}

// Helper agents a thread (or any session) started with the Agent tool.
function helperAgents(r) {
  const dir = path.join(sessionDir(r.project, r.id), r.id, 'subagents');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.meta.json')); } catch { return []; }
  const out = [];
  for (const n of names) {
    const agent = n.slice('agent-'.length, -'.meta.json'.length);
    let meta = {};
    try { meta = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch {}
    let mtime = 0;
    try { mtime = fs.statSync(path.join(dir, `agent-${agent}.jsonl`)).mtimeMs; } catch {}
    out.push({
      agent,
      title: oneLine(meta.description || meta.agentType || 'Helper'),
      kind: [meta.agentType, meta.model && String(meta.model).replace(/^claude-/, '')].filter(Boolean).join(' · '),
      updated: Math.round(mtime),
      busy: meta.finished === false || (!meta.finished && Date.now() - mtime < 20_000),
    });
  }
  return out.sort((a, b) => b.updated - a.updated);
}

// What a helper agent ran on: the model its own transcript says it replied from (else the model
// in its meta file) and the effort recorded with its replies. Read from the start of the
// transcript, and kept once found. Either is '' when not known.
const helperRunCache = new Map(); // agent transcript -> { model, effort, size }
const EFFORT_IDS = ['low', 'medium', 'high', 'xhigh', 'max'];
function helperRun(r, agent) {
  const dir = path.join(sessionDir(r.project, r.id), r.id, 'subagents');
  const file = path.join(dir, `agent-${agent}.jsonl`);
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return { model: '', effort: '' }; }
  const hit = helperRunCache.get(file);
  if (hit && (hit.model && hit.effort || hit.size === size)) return hit;
  const run = { model: '', effort: '', size };
  try {
    const lines = readBytes(file, 0, Math.min(size, 512 * 1024)).toString('utf8').split('\n');
    for (const l of lines) {
      if (!l.includes('"type":"assistant"')) continue;
      let e;
      try { e = JSON.parse(l); } catch { continue; }
      const m = e.message && e.message.model;
      if (!run.model && typeof m === 'string' && !m.startsWith('<')) run.model = m;
      if (!run.effort && EFFORT_IDS.includes(e.effort)) run.effort = e.effort;
      if (run.model && run.effort) break;
    }
  } catch {}
  if (!run.model) {
    try { run.model = String(JSON.parse(fs.readFileSync(path.join(dir, `agent-${agent}.meta.json`), 'utf8')).model || ''); } catch {}
  }
  helperRunCache.set(file, run);
  if (helperRunCache.size > 200) helperRunCache.delete(helperRunCache.keys().next().value);
  return run;
}

// A model as the watch shows it: "Opus 5.5" for a full id, "Opus" for the alias an Agent call named.
function modelLabel(id) {
  id = String(id || '').trim();
  if (/^claude-/.test(id)) return modelName(id);
  return id ? id[0].toUpperCase() + id.slice(1) : '';
}

// A helper's model and effort: what its transcript says, else what its Agent call asked for
// ([asked]). The same words as a chat's model line ("Opus 5.5 · high"), '' when nothing is known.
function helperModel(r, agent, asked) {
  asked = asked || {};
  const run = helperRun(r, agent);
  const model = modelLabel(run.model || asked.model);
  const effort = run.effort || (EFFORT_IDS.includes(asked.effort) ? asked.effort : '');
  return { model, effort, line: [model, effort].filter(Boolean).join(' · ') };
}

// How many helpers a session has, cached until its subagents folder changes.
const helperCountCache = new Map(); // subagents dir -> { mtimeMs, count }
function helperCount(r) {
  const dir = path.join(sessionDir(r.project, r.id), r.id, 'subagents');
  let st;
  try { st = fs.statSync(dir); } catch { return 0; }
  const hit = helperCountCache.get(dir);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.count;
  let count = 0;
  try { count = fs.readdirSync(dir).filter((n) => n.endsWith('.meta.json')).length; } catch {}
  helperCountCache.set(dir, { mtimeMs: st.mtimeMs, count });
  return count;
}

const OTHER = 'other';

// When the transcript last had a message (yours, Claude's, a tool's). The file itself changes
// long after a thread goes quiet: the app keeps appending its own bookkeeping (data-flow records,
// queue entries) to it, which would date an idle thread, and its project, "just now". A notice that
// starts no turn (one only recorded, or a helper's "waiting on its own background work") is not a
// message either: nothing answers it.
const saidCache = new Map(); // transcript -> { size, at }
function lastSaid(file, st) {
  const hit = saidCache.get(file);
  if (hit && hit.size === st.size) return hit.at;
  let at = 0;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    // Back through the tail until a message turns up; bookkeeping runs can be long.
    for (let span = 256 * 1024; !at; span *= 4) {
      const start = Math.max(0, st.size - span);
      const buf = Buffer.alloc(st.size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split('\n');
      if (start > 0) lines.shift(); // cut mid-line
      for (let i = lines.length - 1; i >= 0 && !at; i--) {
        const line = lines[i];
        if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
        try {
          const o = JSON.parse(line);
          if ((o.type === 'user' || o.type === 'assistant') && o.timestamp && !noTurn(o)) at = Date.parse(o.timestamp) || 0;
        } catch {}
      }
      if (start === 0) break;
    }
  } catch {} finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
  if (!at) at = Math.round(st.mtimeMs); // no messages found: the file's own time
  at = Math.min(at, Math.round(st.mtimeMs));
  saidCache.set(file, { size: st.size, at });
  return at;
}

// Built from every desktop session (hundreds), each looked up on disk, and asked for several times
// in one request (each project's account, the relay prefetch): kept for a moment.
let indexCache = { at: 0, idx: null };
function sessionIndex() {
  if (indexCache.idx && Date.now() - indexCache.at < 2000) return indexCache.idx;
  const idx = buildSessionIndex();
  indexCache = { at: Date.now(), idx };
  return idx;
}
function buildSessionIndex() {
  const recs = [];
  const ls = folderLister();
  for (const r of desktopRecords()) {
    if (r.archived && (appArchived(r.id) || !appArchive().has(r.id))) continue;
    const file = listedSessionFile(r.project, r.id, ls);
    if (!file) continue; // nothing to show without a transcript
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    const said = lastSaid(file, st);
    recs.push({ ...r, file, size: st.size, mtime: st.mtimeMs, said, updated: Math.max(r.updated, said) });
  }
  const byLocal = new Map(recs.map((r) => [r.localId, r]));
  const children = new Map(); // session id -> sessions it started
  const projects = new Map(); // chan_… -> { id, name, threads }
  const top = [];
  for (const r of recs) {
    const parent = r.parentLocalId && byLocal.get(r.parentLocalId);
    if (parent) {
      if (!children.has(parent.id)) children.set(parent.id, []);
      children.get(parent.id).push(r);
      continue;
    }
    const proj = threadProject(r.file, r.size) || (r.spawned ? { id: OTHER, name: 'Other project threads' } : null);
    if (!proj) { top.push(r); continue; }
    if (!projects.has(proj.id)) projects.set(proj.id, { id: proj.id, name: proj.name, threads: [] });
    const p = projects.get(proj.id);
    if (p.name === 'Claude Project' && proj.name !== 'Claude Project') p.name = proj.name;
    p.threads.push(r);
  }
  for (const list of [top, ...children.values(), ...[...projects.values()].map((p) => p.threads)]) list.sort((a, b) => b.updated - a.updated);
  // The app's chats by id, a project's threads aside; of one both accounts have, the app's current account's.
  const chats = new Map();
  const threads = new Set([...projects.values()].flatMap((p) => p.threads));
  const now = appOrg();
  for (const r of recs) {
    if (!r.cloud || threads.has(r)) continue;
    const had = chats.get(r.id);
    if (!had || (had.org !== now && (r.org === now || r.updated > had.updated))) chats.set(r.id, r);
  }
  return { all: recs, top, children, projects, chats };
}

// Working: we are running it, its transcript just changed, or the transcript is mid-turn.
// (The desktop app's own activity times are not used for this: they move after a turn has ended,
// on a background task's notice for one, and then read as mid-turn for hours.)
const isBusy = (r) => !asking(r.file, r.mtime) && (running.has(r.id) || Date.now() - (r.said || r.mtime) < 20_000 || inTurn(r.file, r.mtime));

// A turn can go a long while without writing to the transcript (a build, a helper agent at
// work), so "written lately" alone drops the working notice mid-turn. The transcript itself
// says whether a turn is open: it ends on your message, a tool call or a tool result, and not on
// Claude's closing answer.
// It also says when the turn has stopped to ask you something (the question dialog, or a plan to
// approve): the call is there and its answer is not. That is waiting on you, not working.
const turnCache = new Map(); // transcript -> { mtimeMs, open, ask, askAt, askTool, askQs, askSig }
function turnOpen(file, mtimeMs) { return turnState(file, mtimeMs).open; }
function turnState(file, mtimeMs) {
  const hit = turnCache.get(file);
  if (hit && hit.mtimeMs === mtimeMs) return hit;
  let open = false;
  let ask = '';
  let askAt = 0; // when it was asked
  // A question dialog that can be answered from the watch: the call's id, its questions as they are
  // (null when they are not in a shape the watch can answer), and their signature (answers.js).
  let askTool = '';
  let askQs = null;
  let askSig = '';
  let answered = false;
  try {
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - CHUNK);
    const lines = readChunk(file, start, size - start).split('\n');
    for (let i = lines.length - 1; i >= (start > 0 ? 1 : 0); i--) {
      const l = lines[i];
      if (!l || !(l.includes('"type":"user"') || l.includes('"type":"assistant"') || l.includes('queued_command'))) continue;
      let e;
      try { e = JSON.parse(l); } catch { continue; }
      if (e.isSidechain || e.isCompactSummary) continue;
      if (e.type === 'attachment') {
        if (e.attachment && e.attachment.type === 'queued_command') { open = true; break; }
        continue;
      }
      if (e.type === 'assistant' && e.message) {
        // An error note from the harness, or the answer that ends the turn. A project thread can
        // also end its turn by calling no_reply_needed, with nothing said after it.
        const c = Array.isArray(e.message.content) ? e.message.content : [];
        const done = e.isApiErrorMessage || e.message.model === '<synthetic>'
          || ['end_turn', 'stop_sequence', 'max_tokens', 'refusal'].includes(e.message.stop_reason)
          || c.some((b) => b.type === 'tool_use' && /no_reply_needed$/.test(b.name || ''));
        open = !done;
        if (open && !answered) {
          for (const b of c) {
            if (b.type !== 'tool_use' || !b.input) continue;
            if (b.name === 'AskUserQuestion' && Array.isArray(b.input.questions)) {
              ask = b.input.questions.map((q) => [String(q.question || '')]
                .concat((Array.isArray(q.options) ? q.options : []).map((o) => '• ' + String(o.label || ''))).join('\n')).join('\n\n');
              askTool = typeof b.id === 'string' ? b.id.slice(0, 100) : '';
              askQs = askTool ? answerTools.questionsOf(b.input) : null;
              askSig = askQs ? answerTools.signature(askQs) : '';
            } else if (b.name === 'ExitPlanMode') {
              ask = 'A plan is waiting for your approval.';
              askTool = ''; askQs = null; askSig = '';
            }
          }
          if (ask) askAt = Date.parse(e.timestamp || '') || Math.round(mtimeMs);
        }
        break;
      }
      if (e.type === 'user' && e.message) {
        if (e.isMeta && !(e.origin && e.origin.kind === 'peer')) continue;
        const c = e.message.content;
        // A tool result: the call before it says whether the turn goes on.
        if (Array.isArray(c) && c.some((b) => b.type === 'tool_result')) { answered = true; continue; }
        const text = messageText(e);
        // A note from the harness (a finished background task, a relayed note) starts a turn only
        // if the session is there to take it; if it is, its first tool call shows up right after.
        if (text.startsWith('<')) continue;
        open = !text.startsWith('[Request interrupted');
        break;
      }
    }
  } catch {}
  const state = { mtimeMs, open, ask: ask.slice(0, 1500), askAt, askTool: ask ? askTool : '', askQs: ask ? askQs : null, askSig: ask ? askSig : '' };
  turnCache.set(file, state);
  return state;
}

// The question a session is waiting on you to answer, or ''. One left for a day is taken as dead.
function asking(file, mtimeMs) {
  if (Date.now() - mtimeMs > 24 * 3600 * 1000) return '';
  return turnState(file, mtimeMs).ask;
}

// The same as news for the watch: { text, time }, or null. Not while a permission prompt of the session
// waits, which has a notification of its own.
function askNews(session, file, mtimeMs) {
  const ask = asking(file, mtimeMs);
  if (!ask) return null;
  for (const p of permissions.values()) if (p.session === session) return null;
  return { text: askNote(ask), time: turnState(file, mtimeMs).askAt };
}

// The question dialog a session waits on, for the watch to answer by tapping: null unless it is an
// AskUserQuestion in a shape the watch can answer. [answerable] says a hook is waiting that can carry the
// answer back (see questionWaits); without one the question is answered at the computer.
function pendingQuestion(session, file, mtimeMs) {
  if (!asking(file, mtimeMs)) return null;
  const st = turnState(file, mtimeMs);
  if (!st.askQs || !st.askTool) return null;
  return { tool: st.askTool, answerable: questionWaits.answerable(session, st.askSig) && !answeredTools.has(st.askTool), questions: answerTools.viewOf(st.askQs) };
}

// How long since the session or one of its helper agents wrote anything.
function quietFor(file, mtimeMs) {
  let newest = mtimeMs;
  try {
    const dir = path.join(file.replace(/\.jsonl$/, ''), 'subagents');
    for (const n of fs.readdirSync(dir)) {
      try { newest = Math.max(newest, fs.statSync(path.join(dir, n)).mtimeMs); } catch {}
    }
  } catch {}
  return Date.now() - newest;
}

// Mid-turn by its transcript. A turn left open for 20 minutes with nothing written anywhere is
// taken as abandoned (the app was closed, or it waits on something that isn't coming).
const TURN_QUIET_MAX = 20 * 60_000;
function inTurn(file, mtimeMs) {
  // The bridge's own run of it ended (or was cut off) after its last write: nothing is at work on
  // it, whatever the transcript's last entry says.
  const cut = cutOff.get(path.basename(file, '.jsonl'));
  if (cut && mtimeMs <= cut) return false;
  if (Date.now() - mtimeMs >= TURN_QUIET_MAX && quietFor(file, mtimeMs) >= TURN_QUIET_MAX) return false;
  return turnOpen(file, mtimeMs);
}

// A desktop session's Remote Control id, so the watch can reply through the cloud however the
// session was opened (project screen, folder, tile). Refreshed at most every 30 s.
let threadClouds = { at: 0, ids: new Map() };
function threadCloudId(session) {
  if (Date.now() - threadClouds.at > 30_000) {
    const ids = new Map();
    for (const r of sessionIndex().all) if (r.cloud) ids.set(r.id, r.cloud);
    threadClouds = { at: Date.now(), ids };
  }
  return threadClouds.ids.get(session) || '';
}

function sessionItem(r, idx, thread) {
  return {
    project: r.project,
    id: r.id,
    title: thread ? threadTitle(r) : r.title || sessionMeta(r.file, fs.statSync(r.file)).title,
    updated: r.updated,
    threads: (idx.children.get(r.id) || []).length,
    helpers: helperCount(r),
    busy: isBusy(r),
    // Stopped mid-turn on a question for you.
    asking: !!asking(r.file, r.mtime),
    // Blocked on a permission prompt (its turn is still open, so it is busy too).
    permission: permissionWaits(r.id),
    cloud: bridgeRuns(r.id) ? '' : r.cloud || '',
    // The name the thread gave itself, which the coordinator's chat uses for it.
    alt: thread ? oneLine(threadScan(r).renamed || '').slice(0, 80) : '',
    // Resolved: it marked itself so, or its last turn's status says it finished.
    resolved: thread ? threadScan(r).resolved || r.statusCategory === 'completed' : false,
    status: thread ? r.status : '',
    paused: bridgeRuns(r.id) ? '' : pausedNote(r.org),
  };
}

// Sessions started outside the desktop app (terminal, or from the watch) in your folders.
function cliSessions(known) {
  const out = [];
  let ids = [];
  try { ids = fs.readdirSync(PROJECTS_DIR).filter((n) => ID_RE.test(n)); } catch {}
  const since = Date.now() - 30 * 24 * 3600 * 1000;
  for (const project of ids) {
    if (project === QUICK_ID || project.includes('-claude-worktrees-')) continue;
    for (const s of sessionFiles(project).slice(0, 10)) {
      if (known.has(s.id) || s.stat.mtimeMs < since) continue;
      const meta = sessionMeta(s.file, s.stat);
      if (meta.empty || !meta.cwd || !fs.existsSync(meta.cwd)) continue;
      out.push({ project, id: s.id, title: meta.title, updated: Math.round(s.stat.mtimeMs), threads: 0, helpers: 0, busy: running.has(s.id) || Date.now() - s.stat.mtimeMs < 20_000, permission: permissionWaits(s.id), cloud: '' });
    }
  }
  return out;
}

function projectSummary(p) {
  // A Watch relay thread changes each time it looks at the project's chat for the watch: that
  // isn't the project doing anything, so it neither dates the project nor shows it working.
  const real = p.threads.filter((r) => !isRelay(r));
  const work = real.length ? real : p.threads;
  return {
    id: p.id,
    name: p.name,
    threads: p.threads.length,
    updated: work[0].updated,
    busy: real.some(isBusy),
    // A thread stopped on a question, or the coordinator has question cards waiting on you.
    asking: p.threads.some((r) => !!asking(r.file, r.mtime)) || waitingCards(p.id).length > 0,
    // One of its threads is blocked on a permission prompt.
    permission: p.threads.some((r) => permissionWaits(r.id)),
    // On another claude.ai account than the CLI's: the watch can read it but not message it.
    otherAccount: !!cliOrg && !p.threads.some((r) => accountOf(r.org)),
    account: accounts.length > 1 ? ((accountOf(p.threads[0].org) || {}).name || '') : '',
    paused: pausedNote(p.threads[0].org),
  };
}

// What is in the archive: the chats put away from the watch, and your own chats the Claude app has archived (a
// project's threads and the sessions a chat started are in no list to begin with).
function archivedList() {
  const list = Object.entries(archived).map(([id, a]) => ({ project: a.project, id, title: a.title, updated: a.at }));
  const ls = folderLister();
  for (const [id, r] of appArchive()) {
    if (archived[id] || !appArchived(id) || r.spawned || r.parentLocalId) continue;
    const file = listedSessionFile(r.project, id, ls);
    if (!file) continue;
    try { if (threadProject(file, fs.statSync(file).size)) continue; } catch { continue; }
    list.push({ project: r.project, id, title: r.title || 'Untitled', updated: r.archivedAt > 1 ? r.archivedAt : r.updated });
  }
  return list.sort((a, b) => b.updated - a.updated);
}

// Puts a chat away or brings it back. Only chats outside Claude Projects: a project's threads
// belong to its coordinator.
async function archiveSet(project, session, on) {
  if (on && isCodex(project)) {
    const { title } = await openCodex(project).details(session);
    archived[session] = { project, title, at: Date.now() };
  } else if (on && isAntigravity(project)) {
    const { title } = await openAntigravity(project).details(session);
    archived[session] = { project, title, at: Date.now() };
  } else if (on) {
    const idx = sessionIndex();
    for (const p of idx.projects.values()) if (p.threads.some((r) => r.id === session)) throw httpError(400, 'This is a project thread');
    const file = sessionFile(project, session);
    let title = '';
    try { title = sessionMeta(file, fs.statSync(file)).title; } catch { throw httpError(404, 'Unknown chat'); }
    const rec = idx.all.find((r) => r.id === session);
    archived[session] = { project, title: (rec && rec.title) || title || 'Untitled', at: Date.now() };
  } else {
    delete archived[session];
    if (appArchive().has(session)) {
      restored[session] = Date.now();
      try { fs.writeFileSync(RESTORED_FILE, JSON.stringify(restored)); } catch {}
    }
  }
  indexCache = { at: 0, idx: null }; // which chats are listed has changed
  try { fs.writeFileSync(ARCHIVE_FILE, JSON.stringify(archived)); } catch {}
  return { sessions: archivedList() };
}

async function listHome(includeClaudeRuns = false) {
  const idx = sessionIndex();
  const known = new Set(idx.all.map((r) => r.id));
  for (const r of desktopRecords()) known.add(r.id); // archived ones too
  const sessions = idx.top.filter((r) => !hidden(r.id)).slice(0, 40).map((r) => sessionItem(r, idx, false))
    .concat(cliSessions(known).filter((s) => !hidden(s.id)));
  // Share one time budget across Codex and Antigravity lookups so a stalled backend
  // cannot exhaust the watch's Home timeout. Keep any results already ready.
  const deadline = (codex || antigravity) && new Promise(resolve => setTimeout(() => resolve([]), 4000).unref());
  const withinBudget = work => Promise.race([work, deadline]);
  const [extra, profiles, agyExtra, agyAccount] = await Promise.all([
    codex ? withinBudget(codexSessions(undefined, includeClaudeRuns)) : [],
    codex ? withinBudget(codex.rows()) : [],
    antigravity ? withinBudget(antigravitySessions().catch(() => [])) : [],
    antigravity ? withinBudget(antigravity.account().catch(() => null)) : null,
  ]);
  sessions.push(...extra, ...agyExtra);
  sessions.sort((a, b) => b.updated - a.updated);
  const projects = [...idx.projects.values()].map(projectSummary)
    .sort((a, b) => (a.id === OTHER) - (b.id === OTHER) || b.updated - a.updated);
  const recent = recentUpdates(idx, sessions);
  if (codex || antigravity) await withinBudget(Promise.all(recent.filter(c => (isCodex(c.project) || isAntigravity(c.project)) && !c.text).map(async c => {
    const hit = snippets.get(c.id);
    if (hit && hit.updated === c.updated && Date.now() - hit.at < 60000) {
      c.text = hit.text;
      return;
    }
    const note = isCodex(c.project)
      ? await openCodex(c.project).reply(c.id, 0).catch(() => null)
      : await openAntigravity(c.project).reply(c.id, 0).catch(() => null);
    if (note) {
      c.text = oneLine(note.text).slice(0, 140);
      snippets.set(c.id, { updated: c.updated, text: c.text, at: Date.now() });
      while (snippets.size > 100) snippets.delete(snippets.keys().next().value);
    }
  })));
  const extraAccounts = [...profiles, ...(agyAccount ? [agyAccount] : [])];
  return { sessions: sessions.slice(0, 40), projects, recent, quick: sessionFiles(QUICK_ID).filter((s) => !hidden(s.id)).length, quickId: QUICK_ID, usage: usageNow(appAccount() || defaultAccount()), accounts: accountList().concat(extraAccounts),
    // Logins that are signed in to an account an earlier one already has: the watch says why it lists fewer.
    sameLogins: [...accountDupes].filter(([, v]) => !v.standby).map(([d, v]) => ({ name: path.basename(d), of: v.of })),
    // The relays this bridge marks as such (`"from"` on a send, relayFrom): the MCP server writes only to a bridge
    // that says so, as an older one would send a relay under the watch's "typed by the user" header.
    ...(codex && { codex: true }), ...(antigravity && { antigravity: true }), relays: ['duet', 'chatgpt', 'codex', 'antigravity', 'gemini'] };
}

// What lately replied, finished a turn or needs you: the watch's Updates page (a swipe from any
// chat) lists these. Your sessions, project threads on this computer, and the coordinators whose
// chat was read lately, as picked by recent.js, each with a snippet of what it last said or what it
// waits on you for. Cheap: a snippet is read once per change of a chat (see [snippets]).
const snippets = new Map(); // session -> { updated, text }
// The MCP server's log of its write tools (mcp/writes.jsonl, written only by it): the last day's, read again only
// when the file changes. Its tail is enough (at most 30 writes an hour).
const DUET_LOG = path.join(STATE_DIR, 'mcp', 'writes.jsonl');
let duetSeen = { key: '', list: [] };
function duetWrites() {
  let st;
  try { st = fs.statSync(DUET_LOG); } catch { return []; }
  const key = st.size + ':' + st.mtimeMs;
  if (key === duetSeen.key) return duetSeen.list;
  const list = [];
  try {
    const from = Math.max(0, st.size - 256 * 1024);
    for (const line of readChunk(DUET_LOG, from, st.size - from).split('\n')) {
      try { const e = JSON.parse(line); if (e && typeof e === 'object') list.push(e); } catch {}
    }
  } catch {}
  duetSeen = { key, list };
  return list;
}
function snippetOf(project, id, updated) {
  const hit = snippets.get(id);
  if (hit && hit.updated === updated) return hit.text;
  let text = '';
  try {
    const last = listMessages(project, id, 6).filter((m) => m.role === 'assistant' && m.text).pop();
    if (last) text = oneLine(last.text).slice(0, 140);
  } catch {}
  snippets.set(id, { updated, text });
  while (snippets.size > 100) snippets.delete(snippets.keys().next().value);
  return text;
}
function recentUpdates(idx, sessions) {
  try {
    const now = Date.now();
    const waiting = new Map(); // session -> its newest permission prompt still waiting
    for (const p of permissions.values()) waiting.set(p.session, p);
    // The question or plan a session stopped on ('' if none). Asked of every chat, as a session of
    // the terminal's has no such flag in the home list; read once per change of its transcript.
    const askOf = (it) => { try { const f = sessionFile(it.project, it.id); return asking(f, fs.statSync(f).mtimeMs); } catch { return ''; } };
    const cands = [];
    const add = (it, where) => {
      if (it.updated < now - WINDOW_MS) return;
      const ask = isCodex(it.project) ? openCodex(it.project).question(it.id).ask || '' : isAntigravity(it.project) ? (openAntigravity(it.project).question(it.id).ask || (it.asking ? 'Question waiting' : '')) : askOf(it);
      const perm = waiting.get(it.id);
      const update = isCodex(it.project) && openCodex(it.project).update(it.id);
      const text = perm ? `Allow ${perm.tool}? ${perm.summary}` : ask;
      cands.push({
        project: it.project, id: it.id, title: it.title, where, updated: it.updated, busy: it.busy,
        needs: needsOf(ask, !!perm), activity: !!update && update.time >= it.updated, text: text ? oneLine(text).slice(0, 140) : update && update.time >= it.updated ? update.text : undefined, cloud: it.cloud || '', helpers: (it.helpers || 0) + (it.threads || 0),
      });
    };
    for (const s of sessions) add(s, isCodex(s.project) ? 'Codex' : isAntigravity(s.project) ? 'Antigravity' : '');
    for (const p of idx.projects.values()) {
      for (const r of p.threads) if (!isRelay(r) && r.updated >= now - WINDOW_MS) add(sessionItem(r, idx, true), p.id === OTHER ? '' : p.name);
      const direct = p.id === OTHER ? null : directOf(p.id);
      const reply = direct && direct.messages.filter((m) => m.kind === 'reply').sort((a, b) => a.time - b.time).pop();
      // Question cards waiting on you make the coordinator's row a question that needs you; the
      // text is the first, with "(+N more)" when several wait.
      const cards = p.id === OTHER ? [] : waitingCards(p.id);
      if (cards.length) {
        const more = cards.length > 1 ? ` (+${cards.length - 1} more)` : '';
        const first = oneLine(cards[0].question).slice(0, 140 - more.length) + more;
        cands.push({ project: p.id, id: p.id, title: p.name || 'Project', where: '', updated: Math.max(cards[cards.length - 1].time, reply ? reply.time : 0), busy: false, needs: 'question', cloud: '', helpers: 0, coordinator: true, text: first });
      } else if (reply) cands.push({ project: p.id, id: p.id, title: p.name || 'Project', where: '', updated: reply.time, busy: false, needs: '', cloud: '', helpers: 0, coordinator: true, text: oneLine(reply.text).slice(0, 140) });
    }
    // A prompt from a chat none of the lists above has (a background worker's, one archived): listed all the same.
    cands.push(...permissionRows([...waiting.values()], new Set(cands.map((c) => c.id)), (s) => oneLine(s).slice(0, 140)));
    // What another Claude sent, answered or stopped through the MCP server's write tools.
    const titles = new Map(cands.map((c) => [c.id, c.title]));
    for (const [id, p] of idx.projects) titles.set(id, p.name);
    cands.push(...duetRows(duetWrites(), now, (id) => titles.get(id)));
    // What it waits on you for, else what it last said.
    return pickRecent(cands, now).map((c) => {
      const out = { project: c.project, id: c.id, title: c.title, where: c.where, updated: c.updated, needs: c.needs, text: c.text ?? ((isCodex(c.project) || isAntigravity(c.project)) ? '' : snippetOf(c.project, c.id, c.updated)) };
      if (c.cloud) out.cloud = c.cloud;
      if (c.helpers) out.helpers = c.helpers;
      if (c.coordinator) out.coordinator = true;
      return out;
    });
  } catch (e) {
    console.error(e);
    return [];
  }
}

// --- The project's coordinator: its notes to threads, messages sent to it, and sending ---

const CLOUD_ID_RE = /^(session|cse)_[A-Za-z0-9]+$/;
const PROJECT_ID_RE = /^chan_[A-Za-z0-9_-]+$/;
const SENT_LOG = path.join(STATE_DIR, 'cloud-sent.jsonl');

// What a thread's transcript says about the project around it: the notes the coordinator relayed
// to it (its brief, and later instructions), what it pushed to your phone, and what it reported
// back to the coordinator.
const signalCache = new Map(); // transcript -> { mtimeMs, notes, pushes, reports }
function threadSignals(file) {
  let st;
  try { st = fs.statSync(file); } catch { return { notes: [], pushes: [], reports: [] }; }
  const hit = signalCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  const lines = readLines(file, st.size, false).concat(st.size > CHUNK ? readLines(file, st.size, true) : []);
  const seen = new Set();
  const out = { mtimeMs: st.mtimeMs, notes: [], pushes: [], reports: [] };
  const clip = (s) => oneLine(String(s)).slice(0, 600);
  for (const e of lines) {
    if (e.isSidechain || e.isMeta || (e.uuid && seen.has(e.uuid))) continue;
    if (e.uuid) seen.add(e.uuid);
    const time = Date.parse(e.timestamp || '') || 0;
    if (e.type === 'user') {
      for (const m of messageText(e).matchAll(/<relay ([^>]*)>[\s\S]*?<note>([\s\S]*?)<\/note>/g)) {
        const attrs = {};
        for (const x of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) attrs[x[1]] = x[2];
        if (attrs.from !== 'coordinator' || !attrs.session) continue;
        out.notes.push({ session: attrs.session, time: time || Date.parse(attrs['current-time'] || '') || 0, text: clip(decodeXml(m[2])) });
      }
    } else if (e.type === 'assistant' && e.message && Array.isArray(e.message.content)) {
      for (const p of e.message.content) {
        if (p.type !== 'tool_use' || !p.input) continue;
        if (p.name === 'PushNotification' && p.input.message) out.pushes.push({ time, text: clip(p.input.message) });
        else if (/send_message$/.test(p.name) && p.input.session_id === '@parent' && p.input.message) out.reports.push({ time, text: clip(p.input.message) });
      }
    }
  }
  signalCache.set(file, out);
  return out;
}

let sentCache = { key: '', rows: [] }; // the log's newest entries, read again only when it changes
function sentLog(target) {
  let st;
  try { st = fs.statSync(SENT_LOG); } catch { return []; }
  const key = st.size + ':' + st.mtimeMs;
  if (sentCache.key !== key) {
    const rows = [];
    try {
      const from = Math.max(0, st.size - CHUNK);
      const lines = readChunk(SENT_LOG, from, st.size - from).split('\n');
      if (from > 0) lines.shift();
      for (const l of lines) { try { if (l) rows.push(JSON.parse(l)); } catch {} }
    } catch {}
    sentCache = { key, rows: rows.slice(-500) };
  }
  return sentCache.rows.filter((r) => r.target === target || r.session === target);
}

// --- The project chat, read through a relay thread ---
// The chat with the coordinator lives in the cloud and the claude CLI can send to it but not read
// it. A project thread on this computer can read it (its read_project_chat tool), and what it
// read is saved in its transcript. So a small thread named "Watch relay" reads the chat whenever
// the bridge pings it, and the bridge takes the messages from that transcript.

const RELAY_RE = /watch.?relay/i;
const isRelay = (r) => RELAY_RE.test(r.title || '') || RELAY_RE.test(threadScan(r).renamed || '');
// The project's relay thread: the newest one, so a fresh relay takes over from the one it replaces.
const relayOf = (p) => (p && p.threads.filter(isRelay).sort((a, b) => (b.created || 0) - (a.created || 0))[0]) || null;

// Everything the relay has read lately: the chat's messages by id, and the cursor to continue from.
const relayCache = new Map(); // transcript -> { mtimeMs, messages, cursor, readAt }
function relayRead(r) {
  let st;
  try { st = fs.statSync(r.file); } catch { return { messages: [], cursor: '', readAt: 0, channel: { session: '', at: 0 }, author: { session: '', at: 0 } }; }
  const hit = relayCache.get(r.file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  const start = Math.max(0, st.size - 3 * 1024 * 1024);
  const lines = readChunk(r.file, start, st.size - start).split('\n');
  if (start > 0) lines.shift();
  const calls = new Set();
  const asks = new Set();
  const byId = new Map();
  let cursor = '';
  let readAt = 0;
  // The coordinator's session: what the thread was told when it asked (channel), and who wrote
  // the newest coordinator message it read (author). A coordinator is restarted under a new
  // session id now and then, and the old one is archived.
  let channel = { session: '', at: 0 };
  let author = { session: '', at: 0 };
  // How many tokens the thread carries into each turn now: every look at the chat pays for them.
  let context = 0;
  for (const l of lines) {
    if (!l.includes('read_project_chat') && !l.includes('_session_id') && !l.includes('tool_result')) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const c = e.message && e.message.content;
    if (!Array.isArray(c)) continue;
    const u = e.type === 'assistant' && e.message.usage;
    if (u) context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) || context;
    for (const b of c) {
      if (b.type === 'tool_use' && /read_project_chat$/.test(b.name || '')) calls.add(b.id);
      if (b.type === 'tool_use' && /get_(channel|project)_session_id$/.test(b.name || '')) asks.add(b.id);
      if (b.type !== 'tool_result') continue;
      const text = Array.isArray(b.content) ? b.content.map((x) => x.text || '').join('') : String(b.content || '');
      if (asks.has(b.tool_use_id)) {
        const m = /"session_id"\s*:\s*"((?:session|cse)_[A-Za-z0-9]+)"/.exec(text);
        const at = Date.parse(e.timestamp || '') || 0;
        if (m && at >= channel.at) channel = { session: m[1], at };
        continue;
      }
      if (!calls.has(b.tool_use_id)) continue;
      const rows = e.mcpMeta && e.mcpMeta._meta && e.mcpMeta._meta['anthropic/hearth.rows'];
      for (const m of (rows && Array.isArray(rows.messages) && rows.messages) || []) {
        if (m.author_kind !== 'agent' || m.where !== 'timeline' || !CLOUD_ID_RE.test(m.author_id || '')) continue;
        const at = Date.parse(m.written_at || '') || 0;
        if (at > author.at) author = { session: m.author_id, at };
      }
      const a = text.indexOf('{"messages"');
      let page = null;
      // The JSON is followed by the wrapper's closing text: take the longest prefix that parses.
      for (let end = text.lastIndexOf('}'), n = 0; a >= 0 && end > a && n < 40 && !page; end = text.lastIndexOf('}', end - 1), n++) {
        try { page = JSON.parse(text.slice(a, end + 1)); } catch {}
      }
      if (!page || !Array.isArray(page.messages)) continue;
      for (const m of page.messages) if (m && m.id) byId.set(m.id, m);
      if (page.cursor && parseInt(page.cursor, 10) > (parseInt(cursor, 10) || 0)) cursor = String(page.cursor);
      readAt = Math.max(readAt, Date.parse(e.timestamp || '') || 0);
    }
  }
  const out = { mtimeMs: st.mtimeMs, messages: [...byId.values()], cursor, readAt, channel, author, context };
  relayCache.set(r.file, out);
  return out;
}

// Asks the relay thread to read what the chat has said since it last looked (or the last 6 hours).
// The chat reads oldest first from a cursor of "<microseconds>.<uuid>", so a cursor made from a
// time starts the read there.
const relayState = new Map(); // project id -> { busy, last, follow }
async function relayPing(id, relay) {
  const state = relayState.get(id) || { busy: false, last: 0, follow: 0 };
  relayState.set(id, state);
  if (state.busy || !bridgeSettings.relayFallback || !CLOUD_ID_RE.test(relay.cloud || '')) return false;
  state.busy = true;
  state.last = Date.now();
  state.asked = state.last; // a look is under way until the thread has read, or this is cleared
  try {
    const read = relayRead(relay);
    const seen = read.cursor;
    const floor = (Date.now() - 6 * 3600 * 1000) * 1000;
    const cursor = seen && /^[0-9]{10,20}\.[0-9a-f-]{36}$/.test(seen) && parseInt(seen, 10) > floor ? seen : floor + '.00000000-0000-4000-8000-000000000000';
    // Now and then the same turn also asks which session the coordinator is, in case it was restarted.
    const who = Date.now() - read.channel.at > 30 * 60_000;
    // All the calls go in one response, so a look is one model request and not one per tool.
    const r = await cloudSendRetry(relay.cloud, 'The watch is asking. In ONE response, call these tools together (in parallel): '
      + 'read_project_chat with cursor "' + cursor + '" and limit 30, without full_bodies; '
      + (who ? 'get_channel_session_id; ' : '')
      + 'and no_reply_needed with reason nothing_to_add. Do this even if earlier reads came back empty. Write no text.');
    console.log('[' + new Date().toISOString() + '] relay ping ' + (r.ok ? 'sent' : 'failed: ' + r.error)
      + (read.context ? ' (relay context ' + Math.round(read.context / 1000) + 'k tokens)' : ''));
    if (r.ok) relayRenew(id, relay).catch(() => {});
    else state.asked = 0;
    return !!r.ok;
  } finally {
    state.busy = false;
  }
}

// A relay thread can't be compacted from outside (a message to it arrives as a note, not as a
// command), and every look carries its whole context. So once that reaches RENEW_AT tokens the
// coordinator is asked for a fresh relay thread, which then takes over (relayOf picks the
// newest). Off unless CUFF_RELAY_RENEW=1, at most once a day, and only while the watch is
// using the chat. Costs one coordinator turn.
const RENEW = process.env.CUFF_RELAY_RENEW === '1';
const RENEW_AT = Number(process.env.CUFF_RELAY_RENEW_AT) || 500_000;
const RENEW_FILE = path.join(STATE_DIR, 'relay-renew.json');
let renewed = {}; // project id -> when a fresh relay was last asked for
try { renewed = JSON.parse(fs.readFileSync(RENEW_FILE, 'utf8')) || {}; } catch {}

// Set up relay on the watch: asks the project's coordinator to start a Watch relay thread. Only
// when you tap it, and at most every 15 minutes per project.
const relayAsked = new Map(); // project id -> when the coordinator was asked
async function relaySetup(id) {
  if (!PROJECT_ID_RE.test(id || '')) throw httpError(400, 'Bad project');
  const p = sessionIndex().projects.get(id);
  if (!p) throw httpError(404, 'Unknown project');
  if (relayOf(p)) throw httpError(409, 'This project already has a Watch relay thread');
  if (Date.now() - (relayAsked.get(id) || 0) < 15 * 60_000) return { ok: true, at: relayAsked.get(id) };
  const r = await coordinatorSend(id, 'The user tapped "Set up relay" on their watch. Please start a thread on this PC named exactly "Watch relay", '
    + 'on Haiku at low effort. Its job: when a message arrives that begins "The watch is asking", make exactly the tool calls the message asks for '
    + '(such as read_project_chat, get_channel_session_id, set_session_model, set_session_effort, stop_session, no_reply_needed) and write nothing else. '
    + 'One short line back is enough.');
  console.log(`[${new Date().toISOString()}] relay setup for ${id} ${r.ok ? 'asked' : 'failed: ' + r.error}`);
  if (!r.ok) throw httpError(502, String(r.error || 'Not sent').slice(0, 300));
  relayAsked.set(id, Date.now());
  return { ok: true, at: relayAsked.get(id) };
}

async function relayRenew(id, relay) {
  const context = relayRead(relay).context;
  if (context < RENEW_AT) return;
  if (!RENEW) {
    console.log(`[${new Date().toISOString()}] relay context ${Math.round(context / 1000)}k tokens: set CUFF_RELAY_RENEW=1 to have it replaced`);
    return;
  }
  if (Date.now() - (renewed[id] || 0) < 24 * 3600 * 1000) return;
  renewed[id] = Date.now();
  try { fs.writeFileSync(RENEW_FILE, JSON.stringify(renewed)); } catch {}
  const r = await coordinatorSend(id, 'Automatic note from the watch bridge: the "Watch relay" thread has grown to about '
    + Math.round(context / 1000) + 'k tokens of context, and every look at this chat from the watch pays for all of it. '
    + 'Please start a fresh thread on the PC named "Watch relay", on Haiku at low effort, with the same job (when it gets a message, '
    + 'make exactly the tool calls the message asks for and write nothing), then resolve the old Watch relay thread. One short line back is enough.');
  console.log(`[${new Date().toISOString()}] relay renewal ${r.ok ? 'asked' : 'failed: ' + r.error} (context ${Math.round(context / 1000)}k)`);
}

// Asks the relay thread which session the project's coordinator is now, and waits for its answer
// (one small turn, a few seconds). '' when there is no relay thread or it didn't answer.
async function relayWho(id) {
  const p = sessionIndex().projects.get(id);
  const relay = relayOf(p);
  if (!relay || !CLOUD_ID_RE.test(relay.cloud || '')) return '';
  const asked = Date.now();
  const r = await cloudSendRetry(relay.cloud, 'In ONE response, call these tools together (in parallel): get_channel_session_id; and no_reply_needed with reason nothing_to_add. Write no text.');
  if (!r.ok) return '';
  for (let i = 0; i < 14; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const c = relayRead(relay).channel;
    if (c.at > asked - 2000) return c.session;
  }
  return '';
}

// Whether a look at the chat is under way: asked for, and the relay thread hasn't read since.
function relayChecking(id, readAt) {
  const state = relayState.get(id);
  return !!state && (state.busy || ((state.asked || 0) > readAt && Date.now() - state.asked < 45_000));
}

// The watch app opened on its list: look at the chats of up to two projects now (at most every
// two minutes each), so a chat is up to date by the time it is opened. One relay turn each.
function relayPrefetch() {
  let n = 0;
  for (const [id, p] of sessionIndex().projects) {
    if (!PROJECT_ID_RE.test(id)) continue;
    const relay = relayOf(p);
    const early = n++ < 2;
    // A direct read is free; only when it fails is the relay thread asked.
    directFresh(id, 20_000).then((ok) => {
      if (ok || !relay || !early) return;
      const state = relayState.get(id);
      if (state && (state.busy || state.following || Date.now() - state.last < 120_000)) return;
      relayPing(id, relay).catch(() => {});
    }).catch(() => {});
  }
}

// The watch asked for this project's chat: it is on screen there. Looks at the chat once when it
// opens (at most every 20 s), and picks the wait for an answer back up if one is still owed.
function relaySeen(id, opened) {
  const state = relayState.get(id) || { busy: false, last: 0, follow: 0 };
  relayState.set(id, state);
  state.seen = Date.now();
  if (state.pending && !state.following && Date.now() - state.pending < 10 * 60_000) {
    relayFollow(id, state.pending).catch(() => {});
    return;
  }
  if (!opened || state.following || state.busy || Date.now() - state.last < 20_000) return;
  const p = sessionIndex().projects.get(id);
  const relay = relayOf(p);
  if (relay) relayPing(id, relay).catch(() => {});
}

// After a message to the coordinator: look for its answer until one shows up, at about 5, 17,
// 30, 45, 60, 80 s and then less often for roughly four minutes. Each look is a turn of the relay
// thread, so it only looks while the watch is still asking for the chat; if the watch comes back
// later, relaySeen resumes it. This runs on this computer only.
async function relayFollow(id, sentAt) {
  const state = relayState.get(id) || { busy: false, last: 0, follow: 0 };
  relayState.set(id, state);
  state.pending = sentAt;
  const run = ++state.follow;
  state.following = true;
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const answered = (relay) => relayRead(relay).messages.some((m) => m.author !== 'user' && chatLine(m) && Date.parse(m.created_at || '') > sentAt);
  try {
    for (const pause of [5_000, 8_000, 8_000, 10_000, 12_000, 15_000, 20_000, 30_000, 45_000, 60_000]) {
      await wait(pause);
      if (state.follow !== run) return; // a newer message took over
      if (Date.now() - (state.seen || 0) > 30_000) return; // the watch stopped looking
      const p = sessionIndex().projects.get(id);
      const relay = relayOf(p);
      if (!relay) break;
      const asked = Date.now();
      await relayPing(id, relay);
      // Wait for the thread to read (a few seconds), then see whether the coordinator has answered.
      for (let i = 0; i < 10; i++) {
        await wait(1500);
        if (answered(relay)) { state.pending = 0; return; }
        if (relayRead(relay).readAt > asked) break; // it has looked, and there is no answer yet
      }
    }
    state.pending = 0; // no answer in four minutes: the next time the chat opens will show it
  } finally {
    if (state.follow === run) state.following = false;
  }
}

// What the watch can switch on the bridge. relayFallback: when a direct read of a project's chat
// fails, ask the "Watch relay" thread to read it (a Haiku turn each time). Off unless switched on.
const SETTINGS_FILE = path.join(STATE_DIR, 'settings.json');
// workers: the background workers of chats the bridge runs (bridge/workers.js reads them from the file).
const WORKERS_DEFAULT = { max: 3, model: 'sonnet', effort: 'high' };
let bridgeSettings = { relayFallback: false, workers: WORKERS_DEFAULT };
try { bridgeSettings = { ...bridgeSettings, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) }; } catch {}
bridgeSettings.workers = { ...WORKERS_DEFAULT, ...bridgeSettings.workers };

// --- Reading a project's chat directly ---
// The claude CLI reads a cloud session's events from the API with its own login (it is how it
// shows a cloud session's history). The same read, made here, shows the coordinator's session:
// what it posted to the chat (its post_message calls) and what you wrote to it. It costs no model
// turn, so it replaces the relay thread's looks; the relay stays as the fallback when this read
// fails (the login expired, another account, or the API changed: it is not a documented API).
const directState = new Map(); // project id -> { session, seq, from, messages, at, ok, chanAt, busy, error, book }
// The question cards the coordinator has waiting on you (see decisions.js), as the watch shows them.
// Known only while the direct read works; none when it does not.
function waitingCards(id) {
  const st = id !== OTHER && directOf(id);
  return st && st.book ? st.book.pending() : [];
}
async function cloudGet(pathname, org) {
  const acct = accountOf(org) || (org ? null : accounts[0]);
  if (!acct) throw new Error(org ? 'the bridge is not signed in to this account' : 'the CLI account is not known yet');
  const login = accountLogin(acct);
  if (!login || !login.accessToken || (login.expiresAt || 0) < Date.now() + 60_000) {
    // The CLI renews its login on a model request: the usage check makes a small one, hourly at most.
    usageRefresh(acct).catch(() => {});
    throw new Error('the CLI login is not usable right now');
  }
  const r = await fetch('https://api.anthropic.com' + pathname, {
    headers: { Authorization: 'Bearer ' + login.accessToken, 'anthropic-version': '2023-06-01', 'anthropic-beta': 'ccr-byoc-2025-07-29,oauth-2025-04-20', 'x-organization-uuid': acct.org },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error('status ' + r.status);
  return r.json();
}

// Reads what the coordinator's session has said since the last look. True when the read worked.
async function directLook(id) {
  if (!PROJECT_ID_RE.test(id || '')) return false;
  const st = directState.get(id) || { session: '', seq: 0, from: 0, messages: [], at: 0, ok: false, chanAt: 0, busy: null, error: '', book: new DecisionBook() };
  directState.set(id, st);
  if (st.busy) return st.busy;
  st.busy = (async () => {
    const org = orgOfProject(id);
    try {
      // Which session the coordinator is now (it is restarted under a new one now and then).
      if (!st.session || Date.now() - st.chanAt > 60_000) {
        const ch = (await cloudGet('/v1/code/channels/' + encodeURIComponent(id), org)).channel || {};
        if (!CLOUD_ID_RE.test(ch.channel_session_id || '')) throw new Error('no coordinator session');
        if (ch.channel_session_id !== st.session) { st.session = ch.channel_session_id; st.seq = 0; st.book = new DecisionBook(); }
        st.chanAt = Date.now();
      }
      const lastLook = st.at;
      const later = st.seq > 0;
      // The first look takes the newest thousand events; later ones only what came after.
      for (let page = 0; page < 5; page++) {
        const j = await cloudGet('/v1/code/sessions/' + st.session + '/events?limit=1000&sort_order=' + (st.seq ? 'asc&cursor=' + st.seq : 'desc'), org);
        const data = (Array.isArray(j.data) ? j.data : []).sort((a, b) => Number(a.sequence_num) - Number(b.sequence_num));
        for (const e of data) {
          const time = Date.parse(e.created_at || '') || 0;
          if (time && (!st.from || time < st.from)) st.from = time;
          st.messages.push(...directLines(e));
          st.book.apply(e, foundAt(later, time, lastLook, Date.now()));
          st.seq = Math.max(st.seq, Number(e.sequence_num) || 0);
        }
        if (data.length < 1000) break;
      }
      if (st.messages.length > 300) st.messages = st.messages.slice(-300);
      if (!st.ok) console.log(`[${new Date().toISOString()}] reading ${id}'s chat directly (no relay turns)`);
      st.ok = true;
      st.error = '';
      st.at = Date.now();
    } catch (e) {
      const why = String((e && e.message) || e);
      if (st.ok || st.error !== why) console.log(`[${new Date().toISOString()}] direct read of ${id} failed (${why})`);
      st.ok = false;
      st.error = why;
    } finally {
      st.busy = null;
    }
    return st.ok;
  })();
  return st.busy;
}
// The direct read's state when it is working and no older than ten minutes.
const directOf = (id) => { const st = directState.get(id); return st && st.ok && Date.now() - st.at < 10 * 60_000 ? st : null; };
// Looks again when the last look is older than [maxAge], waiting at most four seconds for it.
async function directFresh(id, maxAge) {
  const st = directState.get(id);
  if (st && st.ok && Date.now() - st.at < maxAge) return true;
  return Promise.race([directLook(id), new Promise((r) => setTimeout(() => r(!!directOf(id)), 4000))]);
}

// What Claude has said since [since] (this clock) in any chat whose turn has ended, or has stopped to
// ask you: your sessions and quick chats, project threads on this computer, and each project's
// coordinator (its replies and its question cards). The phone
// asks every few minutes and the watch shows a notification for each.
const FOCUS_QUIET = Math.max(0, Number(process.env.CUFF_FOCUS_QUIET_SEC ?? 30)) * 1000;
const SCREEN_IDLE = Math.max(0, Number(process.env.CUFF_IDLE_SEC ?? 120)) * 1000;
// A chat whose turn was still going (or whose transcript was being written) at the last check is
// looked at again from the same point next time. The check moves its own point on every time, so a
// reply written while a turn was going on would otherwise fall behind it and never be found.
const newsHold = new Map(); // session id -> the time to look from
const NEWS_HOLD_MAX = 6 * 3600_000;
async function news(since) {
  // A few seconds of overlap, so a reply that was still settling is seen next time (the watch
  // shows each reply once).
  const now = Date.now() - 5000;
  if (!since) return { now, items: [] };
  // You're at this computer with the Claude app in front: the watch stays quiet about
  // everything, and what came in meanwhile counts as seen.
  const screen = await screenState();
  if (screen && /^claude$/i.test(screen.app) && screen.idle < SCREEN_IDLE) { newsHold.clear(); return { now, items: [] }; }
  const idx = sessionIndex();
  const all = [];
  for (const r of idx.top) all.push({ project: r.project, id: r.id, title: r.title || '', updated: r.updated });
  for (const p of idx.projects.values()) for (const r of p.threads) if (!isRelay(r)) all.push({ project: r.project, id: r.id, title: threadTitle(r), updated: r.updated });
  const known = new Set(idx.all.map((r) => r.id));
  // Sessions you had open in the Claude app shortly before (or after) the reply: you are
  // working there, so the watch stays quiet about them.
  const focused = new Map();
  for (const r of desktopRecords()) {
    known.add(r.id);
    if (r.focused) focused.set(r.id, r.focused);
  }
  for (const s of cliSessions(known)) all.push({ project: s.project, id: s.id, title: s.title, updated: s.updated });
  for (const s of sessionFiles(QUICK_ID).slice(0, 20)) all.push({ project: QUICK_ID, id: s.id, title: '', updated: Math.round(s.stat.mtimeMs) });
  const items = [];
  if (codex) {
    const chats = await codexSessions(undefined, false).catch(() => []);
    for (const c of chats) {
      const update = openCodex(c.project).update(c.id);
      if (update?.time > since) items.push({ project: c.project, session: c.id, title: c.title, ...update });
    }
    await Promise.all(chats.filter(c => (!c.busy || c.asking) && c.updated + 999 > since).slice(0, 40).map(async c => {
      const note = await openCodex(c.project).reply(c.id, since).catch(() => null);
      if (note) items.push({ project: c.project, session: c.id, title: c.title, ...note });
    }));
  }
  if (antigravity) {
    const chats = await antigravitySessions().catch(() => []);
    await Promise.all(chats.filter((c) => (!c.busy || c.asking) && c.updated + 999 > since).slice(0, 40).map(async (c) => {
      const note = await openAntigravity(c.project).reply(c.id, since).catch(() => null);
      if (note) items.push({ project: c.project, session: c.id, title: c.title, ...note });
    }));
  }
  for (const c of all) {
    let from = since;
    if (newsHold.has(c.id)) {
      from = Math.min(since, newsHold.get(c.id));
      if (hidden(c.id) || from < Date.now() - NEWS_HOLD_MAX) { newsHold.delete(c.id); from = since; }
    }
    if (c.updated <= from || hidden(c.id)) continue;
    try {
      const file = transcriptFile(c.project, c.id);
      const st = fs.statSync(file);
      // Stopped on a question for you. The turn goes on after it, so the chat is still held: its reply
      // is found later, and the question again until it is answered (it is told once, by its time).
      const asked = Date.now() - st.mtimeMs < 3000 ? null : askNews(c.id, file, st.mtimeMs);
      if (asked) {
        newsHold.set(c.id, from);
        if (asked.time > from && (focused.get(c.id) || 0) < asked.time - FOCUS_QUIET) items.push({ project: c.project, session: c.id, title: c.title || sessionMeta(file, st).title || 'Claude', ...asked });
        continue;
      }
      if (running.has(c.id) || Date.now() - st.mtimeMs < 3000 || sessionInTurn(c.project, c.id)) { newsHold.set(c.id, from); continue; }
      newsHold.delete(c.id);
      const last = listMessages(c.project, c.id, 6).filter((m) => m.role === 'assistant' && m.text).pop();
      if (!last || last.time <= from) continue;
      if ((focused.get(c.id) || 0) >= last.time - FOCUS_QUIET) continue;
      items.push({ project: c.project, session: c.id, title: c.title || sessionMeta(file, st).title || 'Claude', time: last.time, text: oneLine(last.text).slice(0, 240) });
    } catch {}
  }
  for (const [id, p] of idx.projects) {
    if (!PROJECT_ID_RE.test(id)) continue;
    let chat = [];
    if (await directFresh(id, 30_000)) chat = (directOf(id) || { messages: [] }).messages;
    else if (bridgeSettings.relayFallback && relayOf(p)) {
      // The fallback: one look by the relay thread, and a few seconds for it to read.
      const relay = relayOf(p);
      const asked = Date.now();
      if (await relayPing(id, relay).catch(() => false)) {
        for (let i = 0; i < 8 && relayRead(relay).readAt < asked; i++) await new Promise((r) => setTimeout(r, 1500));
      }
      chat = relayRead(relay).messages.map(chatLine).filter(Boolean);
    }
    const reply = chat.filter((m) => m.kind === 'reply' && m.time > since).sort((a, b) => a.time - b.time).pop();
    const cards = waitingCards(id);
    const note = coordinatorNote(reply, cards.filter((k) => k.found > since), cards.length);
    if (note) items.push({ project: id, session: id, title: p.name || 'Project', ...note });
  }
  return { now, items: items.sort((a, b) => a.time - b.time).slice(-6) };
}

// --- New replies pushed to the phone ---
// The phone keeps one request open here (GET /api/push); this computer does the checking,
// every minute while a phone is listening, and answers the request when there is news.
// Each item gets a number, and the phone asks for those after the last it has; [BOOT] tells
// it when the numbering started over.
const BOOT = crypto.randomBytes(4).toString('hex');
const PUSH_EVERY = Math.max(15, Number(process.env.CUFF_PUSH_SEC) || 60) * 1000;
const push = { waiters: new Set(), cursor: 0, seq: 0, items: [], busy: false, seen: new Set() };
function codexNotify(item) {
  if (hidden(item.session)) return;
  snippets.delete(item.session);
  const key = item.session + ':' + item.time;
  if (push.seen.has(key)) return;
  push.seen.add(key);
  if (push.seen.size > 500) push.seen.delete(push.seen.values().next().value);
  push.items.push({ title: 'Codex', ...item, seq: ++push.seq });
  if (push.items.length > 40) push.items.shift();
  for (const wake of [...push.waiters]) wake();
}
function antigravityNotify(item) {
  if (hidden(item.session)) return;
  snippets.delete(item.session);
  const key = item.session + ':' + item.time;
  if (push.seen.has(key)) return;
  push.seen.add(key);
  if (push.seen.size > 500) push.seen.delete(push.seen.values().next().value);
  push.items.push({ title: 'Antigravity', ...item, seq: ++push.seq });
  if (push.items.length > 40) push.items.shift();
  for (const wake of [...push.waiters]) wake();
}

function codexApproval(prompt, decide) {
  while (permissions.size >= MAX_PERMISSIONS) permissions.values().next().value.resolve('none');
  function publish(done) {
    push.items.push({ kind: 'permission', done, seq: ++push.seq, id: prompt.id, session: prompt.session,
      time: Date.now(), project: prompt.project, title: prompt.tool, text: prompt.summary });
    if (push.items.length > 40) push.items.shift();
    for (const wake of [...push.waiters]) wake();
  }
  permissions.set(prompt.id, { ...prompt, resolve: result => decide(result === 'allow') });
  publish(false);
  return () => { if (permissions.delete(prompt.id)) publish(true); };
}

async function pushTick() {
  if (push.busy || !push.waiters.size) return;
  push.busy = true;
  try {
    const r = await news(push.cursor || Date.now() - 5000);
    push.cursor = r.now;
    let added = 0;
    for (const item of r.items) {
      const key = item.session + ':' + item.time;
      if (push.seen.has(key)) continue; // found again in the overlap between checks
      push.seen.add(key);
      push.items.push({ ...item, seq: ++push.seq });
      added++;
    }
    if (push.items.length > 40) push.items = push.items.slice(-40);
    if (push.seen.size > 500) push.seen = new Set(push.items.map((i) => i.session + ':' + i.time));
    if (added) for (const wake of [...push.waiters]) wake();
  } catch (e) {
    console.error(e);
  } finally {
    push.busy = false;
  }
}
setInterval(pushTick, PUSH_EVERY).unref();

// --- Permission prompts answered from the watch ---
// Claude Code's PermissionRequest hook (hooks/permission-request.js) asks here when a session is about
// to show a permission prompt, and waits. The request goes to the watch like a new reply (the push
// link, then a notification with Allow and Deny); the answer comes back on POST /api/permission/answer.
// The prompt shows at the computer too; whichever answers first wins (the hook waits up to 8 hours).
const permissions = new Map(); // id -> { id, time, tool, summary, where, session, resolve }

function permissionSummary(input) {
  const i = input || {};
  const text = i.command || i.file_path || i.path || i.url || i.pattern || i.prompt || i.description || JSON.stringify(i);
  // Cut at 300 characters, and says so (with the full length) when it is: the watch shows this text as it is.
  return cutSummary(text, 300);
}

// Asks waiting for an answer at once. More than this and the oldest is let go (its prompt stays at the computer).
const MAX_PERMISSIONS = 50;

// --- Question dialogs answered from the watch ---
// An AskUserQuestion dialog also reaches the permission hook, as any prompt that waits on you does. It is
// not a permission: Allow would skip the question, so it gets no Allow/Deny notification and no place in
// `permissions`. The watch hears of it as a question (from the transcript, as ever: see kickQuestionNews
// for how soon) and answers with POST /api/session/answer, which hands the answer to the hook waiting
// here, and the hook returns it to Claude Code as the dialog's answer. Nothing answers it otherwise: with
// no hook that can carry an answer (an older one, or none) the watch says to answer at the computer; with
// no answer the hook prints nothing and the dialog stays at the computer, where it has been all along.
const questionWaits = new answerTools.QuestionWaits(20);
const answeredTools = new answerTools.Answered(200);

function questionAsk(body, req) {
  const session = UUID_RE.test(String(body.session_id || '')) ? String(body.session_id) : '';
  const qs = answerTools.questionsOf(body.tool_input);
  const id = crypto.randomBytes(6).toString('hex');
  const wait = Math.min(Math.max(Number(body.wait) || 90, 10), 8 * 3600) * 1000;
  return new Promise((resolve) => {
    let timer;
    let finished = false;
    const finish = (result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      questionWaits.remove(id);
      resolve(result);
    };
    timer = setTimeout(() => finish({ answer: 'none' }), wait);
    req.socket.once('close', () => finish({ answer: 'none' })); // the hook gave up, or the dialog was answered at the computer
    // Only a hook that knows how to carry answers back (hookVersion 2 or later) is offered one.
    questionWaits.add({ id, session, sig: qs ? answerTools.signature(qs) : '', canAnswer: !!session && !!qs && Number(body.hookVersion) >= 2, time: Date.now(), resolve: finish });
    kickQuestionNews();
    console.log(`[${new Date().toISOString()}] question asked in ${body.cwd ? path.basename(String(body.cwd)).slice(0, 80) : '?'}`);
  });
}

// The question is told to the watch the way any is (news(), from the transcript). That is looked at every
// minute, which would make this notification later than the Allow one it replaces: so when the dialog
// opens, one look is made a few seconds on (news() leaves a transcript alone for 3 s after its last write).
let questionKick = null;
function kickQuestionNews(tries = 0) {
  if (questionKick) return;
  questionKick = setTimeout(async () => {
    questionKick = null;
    if (push.busy && tries < 3) return kickQuestionNews(tries + 1);
    await pushTick();
  }, tries ? 1500 : 3300);
  questionKick.unref();
}

function permissionAsk(body, req) {
  if (body.tool_name === 'AskUserQuestion') return questionAsk(body, req);
  const id = crypto.randomBytes(6).toString('hex');
  const where = body.cwd ? path.basename(String(body.cwd)).slice(0, 80) : '';
  // The chat's project, as the watch names it: the folder its transcript is in.
  const project = body.transcript_path ? path.basename(path.dirname(String(body.transcript_path))).slice(0, 200) : '';
  // The "don't ask again" choices the prompt offers (permissions.js), offered only to a hook that can carry one
  // back (hookVersion 3 or later): an older one would take the answer for a plain Allow.
  const options = Number(body.hookVersion) >= 3 ? permissionOptions(body.permission_suggestions) : [];
  const p = { id, time: Date.now(), tool: String(body.tool_name || 'Tool').slice(0, 80), summary: permissionSummary(body.tool_input), where, session: String(body.session_id || '').slice(0, 80), project, options };
  while (permissions.size >= MAX_PERMISSIONS) permissions.values().next().value.resolve('none');
  const wait = Math.min(Math.max(Number(body.wait) || 90, 10), 8 * 3600) * 1000;
  return new Promise((resolve) => {
    let timer;
    // [suggestion]: with an allow, which of the hook's permission_suggestions goes with it (its place there).
    const done = (answer, suggestion) => {
      if (!permissions.has(id)) return;
      permissions.delete(id);
      clearTimeout(timer);
      resolve(Number.isInteger(suggestion) ? { answer, suggestion } : { answer });
      // However it ended (answered at the computer, in the chat on the watch, on the notification, or it
      // gave up): the notification comes off the watch. The chat shows it gone at its next look.
      push.items.push({ kind: 'permission', done: true, seq: ++push.seq, id, time: Date.now(), session: p.session, project: '', title: '', text: '' });
      if (push.items.length > 40) push.items = push.items.slice(-40);
      for (const wake of [...push.waiters]) wake();
    };
    p.resolve = done;
    timer = setTimeout(() => done('none'), wait);
    req.socket.once('close', () => done('none')); // the hook gave up, or the prompt was answered at the computer
    permissions.set(id, p);
    // To the watch through the push link, like a reply, marked as a permission request.
    push.items.push({ kind: 'permission', seq: ++push.seq, id, time: p.time, session: p.session, project: '', title: p.tool + (where ? ' · ' + where : ''), text: p.summary });
    if (push.items.length > 40) push.items = push.items.slice(-40);
    for (const wake of [...push.waiters]) wake();
    console.log(`[${new Date().toISOString()}] permission asked: ${p.tool} in ${where || '?'}`);
  });
}

// A prompt as the watch is shown it: the choices besides Allow and Deny without their place in the hook's list.
const permissionView = ({ resolve, options, ...p }) => ({ ...p, options: options.map(({ label, detail }) => ({ label, detail })) });

function permissionList() {
  return { items: [...permissions.values()].map(permissionView) };
}

// Whether a permission prompt of [session] is waiting: its chat then reads "Waiting for permission".
function permissionWaits(session) {
  if (!session) return false;
  for (const p of permissions.values()) if (p.session === session) return true;
  return false;
}

// The permission prompt [session] is blocked on, for its chat to show and answer: the oldest still waiting
// (Claude Code asks them one after another), with how many more wait behind it; null when none. Read from
// what the bridge holds, nothing on disk: a chat's look at it costs no time.
function sessionPermission(session) {
  let first = null;
  let count = 0;
  for (const p of permissions.values()) {
    if (p.session !== session) continue;
    count++;
    if (!first) first = p;
  }
  if (!first) return null;
  const { id, time, tool, summary, where, options } = permissionView(first);
  return { id, time, tool, text: summary, where, options, more: count - 1 };
}

// `option`: with "allow": true, which of the prompt's choices besides plain Allow (its place in `options`).
function permissionAnswer(body) {
  const p = permissions.get(String(body.id || ''));
  if (!p) throw httpError(404, 'Already answered, or it timed out');
  // Only a real true allows: "false", "no", 0 and the rest of what a truthy test lets through mean deny.
  const allow = body.allow === true;
  let suggestion;
  if (allow && body.option !== undefined && body.option !== null) {
    const o = Number.isInteger(body.option) ? p.options[body.option] : undefined;
    if (!o) throw httpError(400, 'No such choice');
    suggestion = o.n;
  }
  p.resolve(allow ? 'allow' : 'deny', suggestion);
  return { ok: true };
}

// The watch's answer to the question dialog a session waits on. It names the session and the call
// (`tool`, the tool_use id the chat gave); the dialog must still be waiting in the transcript right now,
// and a hook that can carry the answer back must be waiting for it. It can only ever reach a question
// dialog: permission prompts are another list (`permissions`), whose answers are Allow and Deny.
// `answers`: one {picks: [option numbers], other: text} for each question, in order (answers.js checks them).
// 409: that question no longer waits (answered at the computer, or already here), or it can only be
// answered at the computer; 400: the answer does not fit the question. Nothing of it is logged.
function answerQuestion(body) {
  const project = String(body.project || '');
  const session = String(body.session || '');
  checkIds(project, session);
  if (!session) throw httpError(400, 'Bad session');
  const tool = String(body.tool || '');
  if (!tool || tool.length > 100) throw httpError(400, 'Bad question');
  let file;
  let mtimeMs;
  try {
    file = transcriptFile(project, session);
    mtimeMs = fs.statSync(file).mtimeMs;
  } catch { throw httpError(404, 'No such chat'); }
  const st = asking(file, mtimeMs) ? turnState(file, mtimeMs) : null;
  if (!st || !st.askTool || st.askTool !== tool || answeredTools.has(tool)) throw httpError(409, 'That question is no longer waiting for an answer');
  if (!st.askQs || !questionWaits.answerable(session, st.askSig)) throw httpError(409, 'This question can only be answered at the computer');
  let answers;
  try {
    answers = answerTools.buildAnswers(st.askQs, body.answers);
  } catch (e) {
    if (e instanceof answerTools.AnswerError) throw httpError(400, e.message);
    throw e;
  }
  // Single use: the hook that carries it is let go, and the call is marked, so a second tap sends nothing.
  if (!questionWaits.deliver(session, st.askSig, answers)) throw httpError(409, 'This question can only be answered at the computer');
  answeredTools.add(tool);
  console.log(`[${new Date().toISOString()}] question answered from the watch (${st.askQs.length} ${st.askQs.length === 1 ? 'question' : 'questions'})`);
  // The chat's cached answer is out of date now: the next look finds the dialog gone.
  for (const [k, c] of syncSeen) if (!c.run && k.startsWith('/api/messages?') && k.includes('session=' + encodeURIComponent(session))) syncSeen.delete(k);
  // When, by this clock: the watch's wait for the reply counts from here, as from a message sent.
  return { ok: true, at: Date.now() };
}

// Held until there is an item after [after], [hold] seconds at most.
function pushWait(req, boot, after, hold) {
  // A first request, or one from before a restart: nothing older is news, start from here.
  if (boot !== BOOT) return { boot: BOOT, seq: push.seq, items: [] };
  const fresh = () => push.items.filter((i) => i.seq > after);
  if (fresh().length) return { boot: BOOT, seq: push.seq, items: fresh() };
  if (!push.waiters.size && !push.cursor) push.cursor = Date.now() - 5000;
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      push.waiters.delete(done);
      req.socket.removeListener('close', done);
      resolve({ boot: BOOT, seq: push.seq, items: fresh() });
    };
    const timer = setTimeout(done, Math.min(Math.max(hold || 0, 30), 1500) * 1000);
    push.waiters.add(done);
    req.socket.once('close', done); // the phone went away
  });
}

function projectDetail(id) {
  if (id !== OTHER && !PROJECT_ID_RE.test(id || '')) throw httpError(400, 'Bad project');
  const idx = sessionIndex();
  const found = idx.projects.get(id);
  if (!found) throw httpError(404, 'No threads of this project on this computer');
  // The relay is plumbing, not one of the project's working threads.
  const relay = relayOf(found);
  const p = relay ? { ...found, threads: found.threads.filter((r) => !isRelay(r)) } : found;
  if (!p.threads.length) p.threads = found.threads;
  const feed = [];
  let coordinator = { session: '', time: 0 };
  const kinds = { note: [], push: [], report: [], sent: [] };
  for (const r of p.threads) {
    const s = threadSignals(r.file);
    const ref = { thread: threadTitle(r), project: r.project, id: r.id, cloud: r.cloud };
    for (const n of s.notes) {
      kinds.note.push({ kind: 'note', time: n.time, text: n.text, ...ref });
      if (n.time > coordinator.time) coordinator = n;
    }
    for (const n of s.pushes) kinds.push.push({ kind: 'push', time: n.time, text: n.text, ...ref });
    for (const n of s.reports) kinds.report.push({ kind: 'report', time: n.time, text: n.text, ...ref });
  }
  for (const s of sentLog(id)) if (s.ok !== false) kinds.sent.push({ kind: 'sent', time: s.time, text: oneLine(String(s.text)).slice(0, 600), thread: '', project: '', id: '', cloud: '' });
  // The newest of each kind, so a chatty kind can't crowd out the others.
  for (const [k, max] of [['note', 25], ['push', 15], ['report', 25], ['sent', 20]]) {
    feed.push(...kinds[k].sort((a, b) => b.time - a.time).slice(0, max));
  }
  feed.sort((a, b) => b.time - a.time);
  // The coordinator's current session is the newest we have word of: one that relayed a note to a
  // thread here, the one the relay thread was told of, or the writer of the newest coordinator
  // message in the chat (never one of the project's own threads).
  const known = [coordinator];
  if (relay) {
    const read = relayRead(relay);
    const tail = (s) => String(s || '').replace(/^[a-z]+_/, '');
    const own = new Set(found.threads.map((r) => tail(r.cloud)));
    if (read.channel.session) known.push({ session: read.channel.session, time: read.channel.at });
    if (read.author.session && !own.has(tail(read.author.session))) known.push({ session: read.author.session, time: read.author.at });
  }
  const direct = directOf(id);
  if (direct) known.push({ session: direct.session, time: direct.chanAt });
  known.sort((a, b) => b.time - a.time);
  // The chat: read directly where that works, with what the relay thread read from before then.
  const since = Date.now() - 3 * 24 * 3600 * 1000;
  const relayed = relay ? relayRead(relay).messages.map(chatLine).filter((m) => m && m.time > since) : [];
  const chat = direct
    ? relayed.filter((m) => m.time < (direct.from || Date.now())).concat(direct.messages.filter((m) => m.time > since))
    : relayed;
  return {
    ...projectSummary(p),
    url: id === OTHER ? '' : `https://claude.ai/code/project/${id}`,
    coordinator: known[0].session,
    threadList: p.threads.slice(0, 60).map((r) => sessionItem(r, idx, true)),
    // note: coordinator -> thread; push: thread -> your phone; report: thread -> coordinator; sent: you -> coordinator.
    feed,
    // With a relay thread: the chat itself (sent: you; reply: the coordinator), last 3 days.
    relay: !!relay || !!direct,
    // Whether there is a Watch relay thread (for model changes and Stop), and when one was asked for.
    relayThread: !!relay,
    relayAsked: relayAsked.get(id) || 0,
    direct: !!direct,
    relayAt: direct ? direct.at : relay ? relayRead(relay).readAt : 0,
    chat: chat.sort((a, b) => a.time - b.time).slice(-30),
    // The coordinator's question cards waiting on you (oldest first), each with its options.
    // Answered with POST /api/project/answer.
    cards: waitingCards(id).map((c) => ({ id: c.id, question: c.question, options: c.options, recommended: c.recommended, time: c.time })),
  };
}

// Runs the claude CLI and resolves with its stdout (no shell: arguments go through as-is).
function runClaude(args, timeoutMs, acct) {
  if (!claudeEnabled) return Promise.resolve({ out: '', err: 'Claude is disabled', code: -1 });
  return new Promise((resolve) => {
    // windowsHide: without it each run can flash a console window (and this runs often: see rcRefresh).
    const child = spawn(CLAUDE_BIN, args, { cwd: QUICK_DIR, stdio: ['ignore', 'pipe', 'pipe'], env: accountEnv(acct), windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => child.kill(), timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ out, err: String(e.message || e) }); });
    child.on('close', () => { clearTimeout(timer); resolve({ out, err }); });
  });
}

// --- How full a chat's context window is, for the watch's inner ring ---
// Used: what the last model request of the transcript carried in. Window: the model's own, as
// the claude CLI reports it, capped by Claude Code's autoCompactWindow setting (overall or per
// model), which is how the Claude app sizes it.
const WINDOWS_FILE = path.join(STATE_DIR, 'windows.json');
const windows = { // as the CLI reported them on 2026-11-27; newer reports replace these
  'claude-fable-5-2': 1000000, 'claude-fable-5-1': 1000000, 'claude-opus-5-5': 1000000,
  'claude-sonnet-5-5': 1000000, 'claude-haiku-5-5': 1000000,
};
try { Object.assign(windows, JSON.parse(fs.readFileSync(WINDOWS_FILE, 'utf8'))); } catch {}

// A CLI result names each model's window (modelUsage.<model>.contextWindow).
function learnWindows(modelUsage) {
  let changed = false;
  for (const [model, u] of Object.entries(modelUsage || {})) {
    const w = u && Number(u.contextWindow);
    if (w > 0 && windows[model] !== w) { windows[model] = w; changed = true; }
  }
  if (changed) fs.writeFile(WINDOWS_FILE, JSON.stringify(windows), () => {});
}

const settingsCache = new Map(); // settings file -> { mtimeMs, json }
function readSettings(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = settingsCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.json;
  let json = null;
  try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  settingsCache.set(file, { mtimeMs: st.mtimeMs, json });
  return json;
}

// The autoCompactWindow in force for a model in a folder: the folder's settings over your own.
function compactWindow(model, cwd) {
  const files = [path.join(BASE_CONFIG, 'settings.json')];
  if (cwd) files.push(path.join(cwd, '.claude', 'settings.json'), path.join(cwd, '.claude', 'settings.local.json'));
  let cap = 0;
  for (const f of files) {
    const s = readSettings(f);
    if (!s) continue;
    const per = s.modelSettings && s.modelSettings[model] && s.modelSettings[model].autoCompactWindow;
    const v = Number(per || s.autoCompactWindow) || 0;
    if (v > 0) cap = v;
  }
  return cap;
}

// Percent of the window in use (0..100), or -1 when it can't be told.
const contextCache = new Map(); // transcript -> { mtimeMs, percent }
function contextOf(file) {
  let st;
  try { st = fs.statSync(file); } catch { return -1; }
  const hit = contextCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.percent;
  let percent = -1;
  const start = Math.max(0, st.size - 2 * 1024 * 1024);
  const lines = readChunk(file, start, st.size - start).split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.includes('"usage"') || !l.includes('"assistant"')) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const m = e.type === 'assistant' && !e.isSidechain && e.message;
    if (!m || !m.usage || m.model === '<synthetic>') continue;
    const used = (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0);
    if (!used) continue;
    const full = windows[m.model];
    if (full) {
      const cap = compactWindow(m.model, e.cwd);
      percent = Math.max(0, Math.min(100, Math.round(used * 100 / (cap ? Math.min(full, cap) : full))));
    }
    break;
  }
  contextCache.set(file, { mtimeMs: st.mtimeMs, percent });
  return percent;
}

// Weekly plan usage, for the tile's ring. The CLI reports it with every model request (a
// rate_limit_event line in its stream output), so reading it costs one small Haiku turn: at most
// once an hour, and only when the watch asks for the home screen.
const USAGE_FILE = path.join(STATE_DIR, 'usage.json');
// Per account (by organization): { usage: { weekly: 0..100, resets: ms, at: ms, fiveHour, fiveResets, fable, fableResets }, busy, tried, modelAt }
const usages = new Map();
try { for (const [org, u] of Object.entries(JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')).byOrg || {})) usages.set(org, { usage: u, busy: false, tried: 0, modelAt: 0 }); } catch {}
function usageState(acct) {
  const k = acct.org || '';
  if (!usages.has(k)) usages.set(k, { usage: null, busy: false, tried: 0, modelAt: 0 });
  return usages.get(k);
}
function usageSave(acct, u) {
  usageState(acct).usage = u;
  const byOrg = {};
  for (const [org, st] of usages) if (org && st.usage) byOrg[org] = st.usage;
  fs.writeFile(USAGE_FILE, JSON.stringify({ byOrg }), () => {});
}

// The weekly figure as Claude Code's /usage reads it: one request with the CLI's own login, no
// model call, so it costs nothing. Works while that login's access token is valid (the CLI
// renews it on its model requests); false when it can't be used, e.g. a Mac keeps it in the keychain.
async function usageFromAccount(acct) {
  const st = usageState(acct);
  // Why it can't be read, in the log once (until that changes): the figures then come from elsewhere, without Fable's.
  const no = (why) => {
    if (st.why !== why) console.log(`[${new Date().toISOString()}] usage of ${acct.base ? "this computer's login" : 'the login ' + path.basename(acct.dir)} not read: ${why}`);
    st.why = why;
    return false;
  };
  if (Date.now() < (st.waitUntil || 0)) return false; // asked to wait
  const login = accountLogin(acct);
  if (!login || !login.accessToken) return no('no login token');
  if ((login.expiresAt || 0) < Date.now() + 60_000) return no(USAGE_EXPIRED);
  try {
    const r = await fetch('https://api.anthropic.com/api/oauth/usage', {
      headers: { Authorization: 'Bearer ' + login.accessToken, 'anthropic-beta': 'oauth-2025-04-20' },
      signal: AbortSignal.timeout(10_000),
    });
    if (r.status === 429) {
      const after = Number(r.headers.get('retry-after')) * 1000 || 0;
      st.waitUntil = Date.now() + Math.min(60 * 60_000, Math.max(15 * 60_000, after));
    }
    if (!r.ok) return no('HTTP ' + r.status);
    const j = await r.json();
    const week = j.seven_day;
    if (!week || typeof week.utilization !== 'number') return no('no weekly figure in the answer');
    // The five-hour window: only on plans that have one (null otherwise).
    const five = j.five_hour && typeof j.five_hour.utilization === 'number' ? j.five_hour : null;
    // The weekly limit of the Fable models alone, where the plan reports one: an entry of `limits`
    // of kind weekly_scoped whose scope names the model (absent otherwise).
    const fable = Array.isArray(j.limits) ? j.limits.find((l) => l && l.kind === 'weekly_scoped' && typeof l.percent === 'number'
      && /fable/i.test(String((l.scope && l.scope.model && l.scope.model.display_name) || ''))) : null;
    usageSave(acct, {
      weekly: Math.max(0, Math.min(100, Math.round(week.utilization))), resets: Date.parse(week.resets_at || '') || 0, at: Date.now(),
      fiveHour: five ? Math.max(0, Math.min(100, Math.round(five.utilization))) : -1, fiveResets: five ? Date.parse(five.resets_at || '') || 0 : 0,
      fable: fable ? Math.max(0, Math.min(100, Math.round(fable.percent))) : -1, fableResets: fable ? Date.parse(fable.resets_at || '') || 0 : 0,
    });
    if (st.why) console.log(`[${new Date().toISOString()}] usage read again`);
    st.why = '';
    return true;
  } catch (e) {
    return no('no answer (' + (e.name || 'error') + ')');
  }
}
const USAGE_EXPIRED = 'its login has run out';

async function usageRefresh(acct = defaultAccount()) {
  if (!claudeEnabled) return;
  const st = usageState(acct);
  if (st.busy) return;
  st.busy = true;
  try {
    if (await usageFromAccount(acct)) return;
    // Fallback: one small Haiku turn, whose rate-limit event carries the figure (and which renews
    // the CLI's login, so the free read works again after it). At most once an hour.
    if (Date.now() - st.modelAt < 60 * 60_000) return;
    st.modelAt = Date.now();
    const { out } = await runClaude(['-p', 'Reply with just: ok', '--model', 'haiku', '--no-session-persistence', '--output-format', 'stream-json', '--verbose'], 60_000, acct);
    for (const line of out.split('\n')) {
      if (line.includes('"modelUsage"')) { try { learnWindows(JSON.parse(line).modelUsage); } catch {} }
      const u = usageOfLine(line);
      if (u) usageSave(acct, usageWith(st.usage, u));
    }
    // That turn renewed the login: the full figures can be read again.
    if (st.why === USAGE_EXPIRED) await usageFromAccount(acct);
  } finally {
    st.busy = false;
    st.tried = Date.now();
  }
}

// The Claude desktop app also notes the weekly figure now and then (about every 15 minutes
// while it runs) in plan-usage-history.json, per account: free to read, so it is used when newer.
const APP_USAGE_FILE = path.join(DESKTOP_DIR, 'plan-usage-history.json');
let appUsageCache = { mtimeMs: 0, samples: [] };
function appUsage(org) {
  let st;
  try { st = fs.statSync(APP_USAGE_FILE); } catch { return null; }
  if (st.mtimeMs !== appUsageCache.mtimeMs) {
    let samples = [];
    try { samples = JSON.parse(fs.readFileSync(APP_USAGE_FILE, 'utf8')).samples || []; } catch {}
    appUsageCache = { mtimeMs: st.mtimeMs, samples };
  }
  for (let i = appUsageCache.samples.length - 1; i >= 0; i--) {
    const s = appUsageCache.samples[i];
    if (!s || !s.u || typeof s.u.sd !== 'number' || (org && s.org !== org)) continue;
    return { weekly: Math.max(0, Math.min(100, Math.round(s.u.sd))), at: s.t || 0 };
  }
  return null;
}

// The newest figure there is: the CLI's own reading or the app's note.
function usageBest(acct) {
  const app = appUsage(acct.org);
  let best = usageState(acct).usage;
  // The app notes only the weekly figure: the five-hour one stays the CLI's reading.
  if (app && (!best || app.at > best.at)) best = { ...(best || {}), weekly: app.weekly, resets: best ? best.resets : 0, at: app.at };
  // Past the weekly reset a figure from before it no longer holds.
  if (!best || (best.resets && Date.now() > best.resets && best.at < best.resets)) return null;
  return best;
}

function usageNow(acct = defaultAccount()) {
  const best = usageBest(acct);
  if (Date.now() - Math.max(best ? best.at : 0, usageState(acct).tried) > 10 * 60_000) usageRefresh(acct).catch(() => {});
  return best;
}

// The figures as the watch is given them, of `best` (usageBest) for `acct`.
function usageFigures(acct, best) {
  return {
    account: acct.org || '',
    weekly: best ? best.weekly : -1, at: best ? best.at : 0,
    // -1 where the plan has no five-hour window; past its reset, the window starts again at 0.
    fiveHour: !best || typeof best.fiveHour !== 'number' || best.fiveHour < 0 ? -1 : best.fiveResets && Date.now() > best.fiveResets ? 0 : best.fiveHour,
    // The Fable models' own weekly figure: -1 where the plan reports none; past its reset, 0.
    fable: !best || typeof best.fable !== 'number' || best.fable < 0 ? -1 : best.fableResets && Date.now() > best.fableResets ? 0 : best.fable,
  };
}

// For the watch app's rings: a figure no older than maxMs, reading a new one first if need be
// (free with the CLI's login, else one small Haiku turn at most hourly). At most once a minute.
async function usageFresh(maxMs, acct = defaultAccount()) {
  let best = usageBest(acct);
  if (Date.now() - Math.max(best ? best.at : 0, usageState(acct).tried) > Math.max(60_000, maxMs)) {
    await Promise.race([usageRefresh(acct).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 25_000))]);
    best = usageBest(acct);
  }
  return best;
}

async function cloudSendOnce(session, text, acct) {
  const { out, err } = await runClaude(['-p', text, '--cloud', session, '--output-format', 'json'], 90_000, acct);
  try { return JSON.parse(out.trim().split('\n').pop()); } catch { return { ok: false, error: (err || out || 'claude gave no answer').trim().slice(-300) }; }
}

async function cloudSendAs(session, text, acct) {
  let r = await cloudSendOnce(session, text, acct);
  if (!r.ok && /401|revoked|expired/i.test(r.error || '')) {
    // The CLI refreshes a stale login token on a model request, not on a cloud send.
    await runClaude(['-p', 'Reply with just: ok', '--model', 'haiku', '--no-session-persistence', '--output-format', 'json'], 60_000, acct);
    r = await cloudSendOnce(session, text, acct);
  }
  return r;
}

// Sends with the login of the account [org] (by default, the one the app's records give the
// session); when that account can't see the session, with the others in turn.
async function cloudSendRetry(session, text, org) {
  let first = null;
  for (const acct of accountsFor(org || orgOfCloud(session))) {
    const r = await cloudSendAs(session, text, acct);
    if (r.ok) return r;
    if (!first) first = r;
    if (!/403|404|not found|forbidden|permission|access/i.test(r.error || '')) break;
  }
  return first;
}

// Queues a message in a cloud session (the documented `claude -p --cloud <id>`): the project's
// coordinator when [project] is given, else the session [session] (e.g. a thread's cse_… id).
// Sends to a project's coordinator, following it to its new session if it was restarted.
// Resolves with { ok, error, session }.
async function coordinatorSend(project, text) {
  let target = projectDetail(project).coordinator;
  if (!CLOUD_ID_RE.test(target || '')) return { ok: false, error: "Couldn't find this project's coordinator session yet", session: '' };
  const org = orgOfProject(project);
  let r = await cloudSendRetry(target, text, org);
  if (!r.ok && /archived|cannot accept/i.test(r.error || '')) {
    // The coordinator was restarted under a new session: ask the relay thread which, and send there.
    const now = await relayWho(project);
    if (CLOUD_ID_RE.test(now) && now !== target) {
      console.log(`[${new Date().toISOString()}] coordinator moved ${target} -> ${now}`);
      target = now;
      r = await cloudSendRetry(target, text, org);
    } else {
      r = { ok: false, error: 'The coordinator was restarted and its new session is not known yet. A "Watch relay" thread on this computer is needed to find it.' };
    }
  }
  return { ok: !!r.ok, error: r.error || '', session: target };
}

async function cloudSend({ project, session }, text, from = '') {
  let target = session;
  let r;
  // Typed on the watch (the header your CLAUDE.md's rule names), or relayed by an MCP client.
  const head = from ? relayMark(from) : WATCH_MARK + '\n' + WATCH_ACK;
  if (project) {
    r = await coordinatorSend(project, head + '\n' + text);
    target = r.session;
    if (!target) throw httpError(404, r.error);
  } else {
    if (!CLOUD_ID_RE.test(target || '')) throw httpError(400, 'Bad session');
    r = await cloudSendRetry(target, head + '\n' + text);
  }
  if (r.ok && project) {
    // The send itself shows the watch is on this chat.
    const state = relayState.get(project) || { busy: false, last: 0, follow: 0 };
    relayState.set(project, state);
    state.seen = Date.now();
    if (!directOf(project)) relayFollow(project, Date.now() - 5000).catch(() => {});
  }
  // (An answer to a question card ends with the card's id for the coordinator; the chat's log leaves it out, as chat-lines.js does.)
  const record = { target: project || target, session: target, text: text.replace(CARD_NOTE, ''), time: Date.now(), ok: !!r.ok, ...(from && { from }) };
  try { fs.appendFileSync(SENT_LOG, JSON.stringify(record) + '\n'); } catch {}
  console.log(`[${new Date().toISOString()}] cloud ${target} ${r.ok ? 'sent' : 'failed: ' + r.error}`);
  if (!r.ok) throw httpError(502, String(r.error || 'Not sent').slice(0, 300));
  return { ok: true, session: target };
}

function listHelpers(q) {
  const project = q.get('project');
  const session = q.get('session');
  checkIds(project, session);
  const idx = sessionIndex();
  const r = idx.all.find((x) => x.id === session && x.project === project);
  const started = r ? (idx.children.get(r.id) || []).map((c) => sessionItem(c, idx, false)) : [];
  const file = sessionFile(project, session);
  let st = null;
  try { st = fs.statSync(file); } catch {}
  const agents = st ? helperAgents({ project, id: session }) : [];
  return { sessions: started, agents: agents.slice(0, 60) };
}

const running = new Map(); // sessionId -> the bridge's run of it, while in a turn
const errors = new Map(); // sessionId -> last error text
const finished = new Map(); // sessionId -> when the bridge's own run of it ended
// sessionId -> when the bridge's process for it ended. A turn its transcript shows open from before
// then has nobody left to finish it (the process was cut off, timed out or was stopped), so it no
// longer reads as working on the watch.
const cutOff = new Map();

// A session someone is running outside the bridge (the desktop app, a terminal) writes to its
// transcript as it goes; treat recent writes as "working" so the watch doesn't reply mid-turn.
function activeElsewhere(projectId, sessionId) {
  if (rcSaved[sessionId]) return false; // a background session of the bridge's: its working state is what the service reports
  if (Date.now() - (finished.get(sessionId) || 0) < 20_000) return false; // that write was ours
  try {
    const mtime = fs.statSync(sessionFile(projectId, sessionId)).mtimeMs;
    // Written before the bridge's own process for it ended: by that process, on its way out.
    return Date.now() - mtime < 20_000 && !(mtime <= (cutOff.get(sessionId) || 0));
  } catch {
    return false;
  }
}

function sessionInTurn(projectId, sessionId) {
  const file = sessionFile(projectId, sessionId);
  try { return inTurn(file, fs.statSync(file).mtimeMs); } catch { return false; }
}

function sessionAsk(projectId, sessionId) {
  const file = sessionFile(projectId, sessionId);
  try { return asking(file, fs.statSync(file).mtimeMs); } catch { return ''; }
}

// --- Model and effort ---
// A session the Claude app holds has both in the app's session data, and only the app can change
// them: a Watch relay thread is asked to (its set_session_model / set_session_effort tools; the
// app may ask you to approve). A session the bridge runs itself takes them as flags on its next
// reply from the watch.
const MODEL_FILE = path.join(STATE_DIR, 'session-models.json');
let modelPrefs = {}; // session id -> { model, effort } for the bridge's own runs
try { modelPrefs = JSON.parse(fs.readFileSync(MODEL_FILE, 'utf8')) || {}; } catch {}
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// What a chat started from the watch begins on: a quick chat is a plain, light chat; a Claude
// Code session in a folder does real work.
const NEW_QUICK = { model: 'claude-haiku-5-5', effort: 'low', plain: true };
const NEW_CODE = { model: process.env.CUFF_NEW_MODEL || 'claude-opus-5-5', effort: process.env.CUFF_NEW_EFFORT || 'medium' };
// A quick chat is an ordinary conversation, not a coding session: its own system prompt, no file
// or shell tools, no connectors. It can still look things up on the web.
const PLAIN_PROMPT = 'You are Claude, made by Anthropic, in an ordinary chat with the user: answer questions, think things through and help with writing. '
  + 'You have no access to their files or computer here. You can search the web and read pages when that helps.';
const BASE_MODELS = ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'];
const modelRequests = new Map(); // session id -> { model, effort, at } asked of the app

function modelName(id) {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{6,})?(\[1m\])?$/.exec(id || '');
  if (!m) return id || '';
  return m[1][0].toUpperCase() + m[1].slice(1) + ' ' + m[2] + (m[3] ? '.' + m[3] : '') + (m[4] ? ' (1M)' : '');
}

// The models on offer: the current ones, and any other the app has sessions on lately.
function modelChoices(recs) {
  const ids = [...BASE_MODELS];
  const recent = Date.now() - 30 * 24 * 3600 * 1000;
  for (const r of recs) if (r.model && r.updated > recent && !ids.includes(r.model)) ids.push(r.model);
  return ids.sort((a, b) => a.replace(/\[.*$/, '').localeCompare(b.replace(/\[.*$/, '')) === 0 ? a.length - b.length : 0)
    .map((id) => ({ id, name: modelName(id) }));
}

// Use only the latest main-thread reply. Reported effort is display-only.
function transcriptModelAt(file) {
  try {
    const size = fs.statSync(file).size;
    const start = Math.max(0, size - CHUNK);
    const lines = readChunk(file, start, size - start).split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      if (!lines[i].includes('"assistant"')) continue;
      let row;
      try { row = JSON.parse(lines[i]); } catch { continue; }
      const model = row.message?.model;
      if (row.type !== 'assistant' || row.isSidechain || typeof model !== 'string' || !model || model.startsWith('<')) continue;
      return { model, at: Date.parse(row.timestamp) || 0, effort: EFFORTS.includes(row.effort) ? row.effort : '' };
    }
  } catch {}
  return { model: '', at: 0, effort: '' };
}
const modelSwitched = new Map(); // session id -> when a change from the watch took

// The thread that can switch another session in the app: a Watch relay, the session's own
// project's first.
function modelHelper(idx, rec) {
  const relays = [];
  for (const p of idx.projects.values()) {
    const relay = relayOf(p);
    if (relay && relay.id !== rec.id && CLOUD_ID_RE.test(relay.cloud || '') && relay.org === rec.org) relays.push({ relay, own: p.threads.includes(rec) });
  }
  relays.sort((a, b) => (b.own - a.own) || (b.relay.updated - a.relay.updated));
  return relays.length ? relays[0].relay : null;
}

// What became of a change asked of a relay thread: 'called' once it has made the app's call,
// 'declined' when its turn ended without one (it may not act on a request that isn't typed by you).
function modelOutcome(req) {
  let called = false, ended = false, failed = '', calledAt = 0;
  const ids = new Set(); // the set_session_* calls, to find their results
  try {
    const size = fs.statSync(req.file).size;
    const start = Math.max(0, size - CHUNK);
    for (const l of readChunk(req.file, start, size - start).split('\n')) {
      if (!l.includes('"type":"assistant"') && !l.includes('"tool_result"')) continue;
      let e;
      try { e = JSON.parse(l); } catch { continue; }
      const at = Date.parse(e.timestamp || '') || 0;
      const c = e.message && e.message.content;
      if (at < req.at || !Array.isArray(c)) continue;
      for (const b of c) {
        // The app's answer to the call: an error says why it didn't happen.
        if (b.type === 'tool_result' && ids.has(b.tool_use_id)) {
          const text = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join(' ');
          if (b.is_error || /\b(error|not found|unknown|invalid|cannot|can't|failed|denied)\b/i.test(text)) failed = oneLine(text).slice(0, 200) || 'the app refused it';
          continue;
        }
        if (e.type !== 'assistant') continue;
        if (b.type === 'tool_use' && /set_session_(model|effort)$/.test(b.name || '')) { called = true; calledAt = at; ids.add(b.id); }
        else if (b.type === 'tool_use' && /no_reply_needed$/.test(b.name || '')) ended = true;
        else if (b.type === 'text' && b.text && Date.now() - at > 15_000) ended = true;
      }
    }
  } catch {}
  return { state: failed ? 'failed' : called ? 'called' : ended ? 'declined' : '', detail: failed, at: calledAt };
}

function modelInfo(project, session) {
  const idx = sessionIndex();
  const rec = idx.all.find((r) => r.id === session);
  const own = modelPrefs[session] || {};
  const live = !!(rec && rec.cloud) && !bridgeRuns(session);
  const took = bridgeRuns(session) ? chatOptions(session) : null; // the app's chat, run by the bridge
  const latest = transcriptModelAt(transcriptFile(project, session));
  const model = live ? rec.model : (took && took.model) || own.model || latest.model || (rec && rec.model) || MODEL;
  const effort = live ? rec.effort : (took && took.effort) || own.effort || '';
  const asked = modelRequests.get(session);
  let waiting = live && asked && !asked.problem && Date.now() - asked.at < 10 * 60_000 && (asked.model !== rec.model || asked.effort !== rec.effort);
  if (waiting) {
    // The relay thread's answer: done, refused, declined, or nothing yet. Nothing for a minute and a
    // half: ask once more; nothing again, or a call that didn't take: say so, plainly.
    const out = modelOutcome(asked);
    const quiet = Date.now() - asked.at > 90_000;
    if (out.state === 'declined') {
      asked.problem = 'The Watch relay thread declined: it only switches a session when you ask it yourself. In the Claude app, tell that thread it may switch sessions when the watch asks, then try again.';
    } else if (out.state === 'failed') {
      asked.problem = 'Not changed: the Claude app said ' + out.detail;
    } else if (out.state === 'called' && Date.now() - out.at > 60_000) {
      asked.problem = 'The relay thread asked for it, but the Claude app still shows ' + [modelName(rec.model), rec.effort].filter(Boolean).join(' · ') + '. Change it in the app.';
    } else if (!out.state && quiet && !asked.retried && asked.resend) {
      asked.retried = true;
      asked.at = Date.now() - 2000;
      console.log(`[${new Date().toISOString()}] model change for ${rec.localId}: no answer from the relay thread, asking again`);
      asked.resend().catch(() => {});
    } else if (!out.state && quiet) {
      asked.problem = 'The Watch relay thread didn\'t act on it, twice. Ask the coordinator for a fresh Watch relay thread, or change it in the app.';
    }
    if (asked.problem) {
      waiting = false;
      console.log(`[${new Date().toISOString()}] model change for ${rec.localId} not made: ${asked.problem}`);
    }
  }
  let problem = waiting || !asked ? '' : asked.problem || '';
  // A background session at work (its turn, or a helper agent it started) is started over with the
  // new model or effort once it is idle: not yet in effect.
  if (!live && !problem && rcSigPending(session)) problem = 'Takes effect once Claude and its helpers are done: the chat restarts with it then.';
  if (asked && !waiting && !asked.problem) modelSwitched.set(session, Date.now());
  if (asked && !waiting && (!asked.problem || Date.now() - asked.at > 10 * 60_000)) modelRequests.delete(session);
  // What the app shows can be wrong (it has shown one model while replies came from another): the
  // transcript says which model wrote the latest reply.
  if (live && !problem) {
    const { model: actual, at } = latest;
    const family = (id) => modelName(id).split(' ')[0].toLowerCase();
    // A reply from before a change doesn't count.
    if (actual && at > (modelSwitched.get(session) || 0) && rec.model && family(actual) !== family(rec.model)) problem = 'The app shows ' + modelName(rec.model) + ', but the latest reply came from ' + modelName(actual) + '.';
  }
  return {
    model, name: modelName(model), effort,
    reportedEffort: !effort && model === latest.model && latest.at > (modelSwitched.get(session) || 0) ? latest.effort : '',
    // How a change is made: by the bridge on its own runs, through a relay thread, or only in the app.
    how: !live ? 'bridge' : modelHelper(idx, rec) ? 'relay' : 'app',
    // Whether the chat runs as a background session with Remote Control (shows in the Claude apps).
    rc: !live && rcWanted(project, session),
    // A Claude Project's thread: its project sets the rules for its helpers, not the worker limits.
    thread: !!(rec && rec.file && threadProject(rec.file, rec.size || 0)),
    models: modelChoices(idx.all), efforts: EFFORTS,
    asked: waiting ? { model: asked.model, name: modelName(asked.model), effort: asked.effort } : null,
    problem,
  };
}

// A session's details for the watch: name, folder, where it runs, account, model, and when.
function sessionDetails(project, session) {
  const file = transcriptFile(project, session);
  let st = null;
  try { st = fs.statSync(file); } catch {}
  const meta = st ? sessionMeta(file, st) : { title: '', cwd: '' };
  const rec = desktopRecords().find((r) => r.id === session);
  let started = rec && rec.created ? rec.created : 0;
  if (!started && st) {
    for (const e of readLines(file, st.size, false)) { const t = Date.parse(e.timestamp || ''); if (t) { started = t; break; } }
  }
  const acct = sessionAccount(project, session);
  const taken = bridgeRuns(session);
  const runs = rec && rec.cloud && !taken ? 'The Claude app' : project === QUICK_ID ? 'The bridge (quick chat)' : taken || modelPrefs[session] ? 'The bridge' : 'A terminal, or the bridge';
  return {
    title: (rec && rec.title) || meta.title || 'Untitled',
    folder: project === QUICK_ID ? '' : meta.cwd || projectCwd(project) || '',
    runs, account: acct.email || acct.name || '', model: modelLine(project, session),
    started, updated: st ? Math.round(st.mtimeMs) : 0,
    renamed: !!titles[session],
  };
}

// Renames a session: shown so on the watch at once, and written to its transcript as Claude Code's
// own rename does, so /resume shows it too. The Claude app keeps the name it shows itself.
function renameSession(project, session, title) {
  title = title.replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!title) throw httpError(400, 'A name is needed');
  const file = transcriptFile(project, session);
  if (!fs.existsSync(file)) throw httpError(404, 'Unknown session');
  titles[session] = title;
  try { fs.writeFileSync(TITLES_FILE, JSON.stringify(titles)); } catch {}
  try { fs.appendFileSync(file, JSON.stringify({ type: 'custom-title', customTitle: title, sessionId: session }) + '\n'); } catch {}
  metaCache.delete(file);
  console.log(`[${new Date().toISOString()}] ${session} renamed on the watch: ${title}`);
  return sessionDetails(project, session);
}

// What bridge/workers.js holds a chat's background workers to: its own limits, else the defaults.
function workersOf(session) {
  const own = (modelPrefs[session] || {}).workers;
  return { workers: { ...bridgeSettings.workers, ...(own || {}) }, own: !!own, defaults: bridgeSettings.workers };
}

async function setModel(project, session, model, effort) {
  const idx = sessionIndex();
  const rec = idx.all.find((r) => r.id === session);
  if (model && !modelChoices(idx.all).some((m) => m.id === model)) throw httpError(400, 'Unknown model');
  if (effort && !EFFORTS.includes(effort)) throw httpError(400, 'Unknown effort');
  if (!(rec && rec.cloud) || bridgeRuns(session)) {
    modelPrefs[session] = { ...(modelPrefs[session] || {}), model: model || (modelPrefs[session] || {}).model || '', effort: effort || (modelPrefs[session] || {}).effort || '' };
    try { fs.writeFileSync(MODEL_FILE, JSON.stringify(modelPrefs)); } catch {}
    // A chat held by a background session: started over with the new flags now if it is idle, else with its next message.
    if (rcSaved[session] && rcLive.has(session)) rcApply(project, session).catch((e) => console.log(`[${new Date().toISOString()}] ${session} model change: ${e.message}`));
    return modelInfo(project, session);
  }
  const helper = modelHelper(idx, rec);
  if (!helper) throw httpError(409, 'The Claude app has this session open, and there is no other Watch relay thread to switch it. Change it in the app.');
  const calls = [];
  if (model && model !== rec.model) calls.push(`set_session_model with session_id "${noteId(rec.localId)}" and model "${noteId(model)}"`);
  if (effort && effort !== rec.effort) calls.push(`set_session_effort with session_id "${noteId(rec.localId)}" and effort "${noteId(effort)}"`);
  if (!calls.length) return modelInfo(project, session);
  const sent = Date.now() - 2000;
  const ask = () => cloudSendRetry(helper.cloud, 'The watch is asking, for the user: switch the session "' + noteText(rec.title || 'untitled')
    + '" as they chose on the watch. Call ' + calls.join('; and ') + ' (these are Claude app session tools, mcp__ccd_session_mgmt__…; load them with ToolSearch first if they are deferred). '
    + 'Then call no_reply_needed with reason nothing_to_add. Write no text.');
  const r = await ask();
  console.log(`[${new Date().toISOString()}] model change for ${rec.localId} ${r.ok ? 'asked' : 'failed: ' + r.error}`);
  if (!r.ok) throw httpError(502, String(r.error || 'Not sent').slice(0, 300));
  modelRequests.set(session, { model: model || rec.model, effort: effort || rec.effort, at: sent, file: helper.file, resend: ask });
  return modelInfo(project, session);
}

// "Opus 5.5 · medium" for a chat's Model row; looked up at most every 30 s per session.
const modelLines = new Map(); // session id -> { at, line }
function modelLine(project, session) {
  const hit = modelLines.get(session);
  if (hit && Date.now() - hit.at < 30_000) return hit.line;
  let line = '';
  try { const i = modelInfo(project, session); line = [i.name, i.effort || i.reportedEffort].filter(Boolean).join(' · '); } catch {}
  modelLines.set(session, { at: Date.now(), line });
  return line;
}

// A message to a chat: through its background session (Remote Control), or the older way, a process of the bridge.
function send(projectId, sessionId, text, accountOrg) {
  if (rcWanted(projectId, sessionId, accountOrg)) return sendRc(projectId, sessionId, text, accountOrg);
  if (sessionId && rcLive.has(sessionId)) return rcRelease(sessionId).then(() => sendHeadless(projectId, sessionId, text, accountOrg));
  return sendHeadless(projectId, sessionId, text, accountOrg);
}

function sendHeadless(projectId, sessionId, text, accountOrg) {
  const cwd = projectCwd(projectId);
  if (!cwd || !fs.existsSync(cwd)) throw httpError(404, 'Unknown project');
  const isNew = !sessionId;
  const id = sessionId || crypto.randomUUID();
  // Its latest output first: a turn may just have begun (a background job reporting back).
  const prior = runs.get(id);
  if (prior) runRead(prior);
  // Mid-turn, with the chat's CLI process taking input: the message is queued, and Claude reads it
  // between steps (the transcript records it as a queued command) or once the turn ends.
  const open = live.get(id);
  if (running.has(id) && open && running.get(id) === open && open.input && open.input.writable && !open.adopted) {
    errors.delete(id);
    open.input.write(JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n');
    console.log(`[${new Date().toISOString()}] ${id} message queued mid-turn`);
    return id;
  }
  if (running.has(id)) {
    throw httpError(409, prior && prior.adopted
      ? 'Claude is still finishing what it started before the bridge restarted'
      : 'Claude is still working on this thread');
  }
  if (!isNew && activeElsewhere(projectId, id)) throw httpError(409, 'This thread is busy in another app');
  if (isNew) {
    modelPrefs[id] = { ...(projectId === QUICK_ID ? NEW_QUICK : NEW_CODE) };
    if (accountOf(accountOrg)) modelPrefs[id].account = accountOrg;
    try { fs.writeFileSync(MODEL_FILE, JSON.stringify(modelPrefs)); } catch {}
  }
  const own = { ...(modelPrefs[id] || {}), effort: chatOptions(id).effort };
  const model = chatOptions(id).model;
  const acct = sessionAccount(projectId, id);
  const sig = model + '|' + (own.effort || '') + '|' + acct.org;
  const transcript = sessionFile(projectId, id);
  const line = JSON.stringify({ type: 'user', message: { role: 'user', content: text } }) + '\n';

  errors.delete(id);
  // The chat's CLI process is still open: the message goes straight in. Not when the session moved
  // on somewhere else since (a terminal, the app), or when its model or effort changed; a change
  // waits for the next process while background work the open one started still runs.
  let run = live.get(id);
  if (run && (!run.input || !run.input.writable || movedOn(run) || (run.sig !== sig && !run.bg))) {
    liveEnd(run, true);
    run = null;
  }
  if (!run) {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'];
    if (own.plain) args.push('--system-prompt', PLAIN_PROMPT + ' ' + WATCH_HINT, '--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch,WebFetch', '--strict-mcp-config', '--disable-slash-commands');
    else args.push('--append-system-prompt', WATCH_HINT + ' ' + BACKGROUND_HINT, '--settings', workerHooks());
    args.push(isNew ? '--session-id' : '--resume', id);
    if (PERMISSION_MODE) args.push('--permission-mode', PERMISSION_MODE);
    if (model) args.push('--model', model);
    if (own.effort) args.push('--effort', own.effort);
    // The chat's model, for the worker hook: a fork runs on it, and a worker naming none inherits it.
    // A session whose transcript is in a worktree's folder resumes from that worktree.
    const runCwd = isNew ? cwd : resumeCwd(projectId, id, cwd);
    run = runStart({ id, project: projectId, cwd: runCwd, args, env: { ...accountEnv(acct), CUFF_CHAT_MODEL: model || '' }, sig, file: transcript });
    // Keep at most a few open: the one idle longest goes first.
    const idle = [...live.values()].filter((r) => !r.turn && !r.bg && r !== run).sort((a, b) => a.since - b.since);
    while (live.size > LIVE_MAX && idle.length) liveEnd(idle.shift());
  }
  turnBegin(run);
  run.input.write(line);
  return id;
}

// --- Chats the bridge runs ---
// Each chat runs the claude CLI in a process of its own, kept open between messages (LIVE_IDLE) so
// a reply doesn't wait for one to start. The process is detached from the bridge and writes its
// output to a file in runs/, which the bridge reads as it grows, so a bridge restart or crash
// doesn't take it down: its input closes with the bridge, and the CLI then finishes what it is
// doing (the turn, and background work it started), reports back in the transcript and exits.
// runs.json lists the processes, so the next bridge follows the ones still at work until they end.
// The CLI says when a turn starts and ends (session_state_changed: running, idle), counting
// background helper agents; it also lists background work (background_tasks_changed), which keeps
// the process open after the turn, because the CLI starts a turn of its own when that work ends.
const RUNS_DIR = path.join(STATE_DIR, 'runs');
const RUNS_FILE = path.join(STATE_DIR, 'runs.json');
const runs = new Map(); // session id -> each run whose process is alive (taking messages or not)
const live = new Map(); // session id -> the runs that take messages: input still open
const LIVE_IDLE = Number(process.env.CUFF_KEEP_OPEN_MIN || 10) * 60_000;
const LIVE_MAX = Number(process.env.CUFF_KEEP_OPEN_MAX || 3);
const READ_BUF = Buffer.allocUnsafe(256 * 1024);

function runNew(o) {
  return {
    ...o, child: null, input: null, fd: null, off: 0, dec: new StringDecoder('utf8'), buf: '',
    size: null, at: Date.now(), since: Date.now(), err: '', turn: false, timer: null, idle: null, watch: null,
    bg: 0, states: false, state: '', result: null, stopped: false, adopted: false, ended: false,
  };
}

function runStart({ id, project, cwd, args, env, sig, file }) {
  if (!claudeEnabled) throw httpError(404, 'Claude is disabled');
  fs.mkdirSync(RUNS_DIR, { recursive: true });
  // A name of its own: the run it replaces may still be writing to the last one.
  const base = path.join(RUNS_DIR, id + '.' + crypto.randomBytes(3).toString('hex'));
  const out = base + '.out';
  const errFile = base + '.err';
  const outFd = fs.openSync(out, 'w');
  const errFd = fs.openSync(errFile, 'w');
  let child;
  try {
    child = spawn(CLAUDE_BIN, args, {
      cwd, stdio: ['pipe', outFd, errFd], detached: true, windowsHide: true,
      env: { ...env, CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' },
    });
  } finally {
    fs.closeSync(outFd);
    fs.closeSync(errFd);
  }
  const run = runNew({ id, project, pid: child.pid || 0, out, errFile, sig, file });
  run.child = child;
  run.input = child.stdin;
  child.stdin.on('error', () => {});
  child.on('error', (e) => runExit(run, -1, e));
  child.on('exit', (code) => runExit(run, code));
  runs.set(id, run);
  live.set(id, run);
  runsSave();
  return run;
}

// What each run has written since the last look, a few times a second.
setInterval(() => { for (const r of runs.values()) runRead(r); }, 250).unref();
function runRead(run) {
  try {
    if (run.fd === null) run.fd = fs.openSync(run.out, 'r');
    let n;
    while ((n = fs.readSync(run.fd, READ_BUF, 0, READ_BUF.length, run.off)) > 0) {
      run.off += n;
      run.buf += run.dec.write(READ_BUF.subarray(0, n));
      let at;
      while ((at = run.buf.indexOf('\n')) >= 0) {
        const text = run.buf.slice(0, at);
        run.buf = run.buf.slice(at + 1);
        try { runLine(run, text); } catch (e) { console.error(e); }
      }
    }
  } catch {}
}

function runLine(run, text) {
  if (run.turn && !run.adopted) armTurnTimer(run); // still at work: the quiet limit starts over
  // The plan's usage, which the CLI reports with the chat's own model requests: the rings follow the
  // chat without a request of their own. (What only the account's own reading has is kept: Fable's figure.)
  const u = usageOfLine(text);
  if (u) {
    const acct = sessionAccount(run.project, run.id);
    usageSave(acct, usageWith(usageState(acct).usage, u));
    return;
  }
  if (text.includes('"subtype":"session_state_changed"')) {
    let state = '';
    try { state = JSON.parse(text).state || ''; } catch {}
    if (!state) return;
    run.states = true;
    run.state = state;
    if (run.adopted) return;
    if (state === 'idle') turnEnd(run, !!(run.result && run.result.failed), run.result ? run.result.detail : '');
    else if (!run.turn) turnBegin(run);
    return;
  }
  // Background work (a command, a monitor or a helper agent left running): the process must stay
  // open for it, and when it finishes the CLI starts a turn of its own to report back.
  if (text.includes('"subtype":"background_tasks_changed"')) {
    try { run.bg = (JSON.parse(text).tasks || []).length; } catch {}
    if (!run.turn && !run.adopted) idleArm(run);
    return;
  }
  // A CLI without the turn notices (an older one): a turn starts with its init or first message
  // and ends with its result.
  if (!run.turn && !run.states && !run.adopted && (text.includes('"subtype":"init"') || text.startsWith('{"type":"assistant"'))) turnBegin(run);
  if (!text.includes('"type":"result"')) return;
  let r;
  try { r = JSON.parse(text); } catch { return; }
  if (r.type !== 'result') return;
  learnWindows(r.modelUsage);
  run.result = { failed: !!r.is_error, detail: String(r.result || '') };
  if (!run.states && !run.adopted) turnEnd(run, run.result.failed, run.result.detail);
}

// A turn ends once the CLI has been quiet for TIMEOUT_MS, not after TIMEOUT_MS in all: long jobs,
// like a build or a batch of renders, keep going while each step reports back.
function armTurnTimer(run) {
  clearTimeout(run.timer);
  run.timer = setTimeout(() => { run.err += `\nTimed out (no output for ${Math.round(TIMEOUT_MS / 60_000)} minutes)`; liveEnd(run, true); }, TIMEOUT_MS);
}

function turnBegin(run) {
  clearTimeout(run.idle);
  run.turn = true;
  run.size = null;
  run.err = '';
  run.result = null;
  running.set(run.id, run);
  armTurnTimer(run);
}

// Closes an idle process after LIVE_IDLE, but not while background work it started is running.
function idleArm(run) {
  clearTimeout(run.idle);
  if (!run.bg && run.input) run.idle = setTimeout(() => liveEnd(run), LIVE_IDLE > 0 ? LIVE_IDLE : 0);
}

function turnEnd(run, failed, detail) {
  if (!run.turn) return;
  run.turn = false;
  clearTimeout(run.timer);
  if (running.get(run.id) === run) running.delete(run.id);
  finished.set(run.id, Date.now());
  // A turn you stopped is not a failure.
  if (failed && !run.stopped) errors.set(run.id, (detail || 'claude failed').slice(-500));
  console.log(`[${new Date().toISOString()}] ${run.id} ${run.stopped ? 'stopped' : failed ? 'failed' : 'done'}`);
  run.stopped = false;
  run.since = Date.now();
  // The transcript is written just after the turn: note its size once it has settled.
  setTimeout(() => { if (!run.turn) { try { run.size = fs.statSync(run.file).size; } catch {} } }, 1500);
  idleArm(run);
}

// Whether someone else (a terminal, the Claude app) carried the conversation on since this run's
// last turn: messages in its transcript that no bridge-run CLI wrote ("entrypoint":"sdk-cli").
// The run's own later writes (bookkeeping, a background job's report) don't count.
function movedOn(run) {
  if (run.size === null) return false;
  let size;
  try { size = fs.statSync(run.file).size; } catch { return false; }
  if (size === run.size) return false;
  if (size < run.size || size - run.size > 8 * 1024 * 1024) return true;
  return readChunk(run.file, run.size, size - run.size).split('\n')
    .some((l) => /"type":"(user|assistant)"/.test(l) && l.includes('"entrypoint":"') && !l.includes('"entrypoint":"sdk-cli"'));
}

// The process has ended (or, for one carried over a restart, is gone).
function runExit(run, code, spawnErr) {
  if (run.ended) return;
  run.ended = true;
  runRead(run);
  const rest = run.buf + run.dec.end();
  run.buf = '';
  if (rest.trim()) { try { runLine(run, rest); } catch {} }
  try { if (run.fd !== null) fs.closeSync(run.fd); } catch {}
  run.fd = null;
  clearTimeout(run.idle);
  clearTimeout(run.timer);
  clearInterval(run.watch);
  if (live.get(run.id) === run) live.delete(run.id);
  if (runs.get(run.id) === run) runs.delete(run.id);
  // A turn its transcript shows open now has nobody to finish it.
  cutOff.set(run.id, Date.now());
  let errText = '';
  try { const st = fs.statSync(run.errFile); errText = readChunk(run.errFile, Math.max(0, st.size - 2000), Math.min(st.size, 2000)).trim(); } catch {}
  if (run.adopted) {
    // Carried over a restart: done if its last turn ended, and with what result.
    if (running.get(run.id) === run) running.delete(run.id);
    finished.set(run.id, Date.now());
    const cut = run.states ? run.state !== 'idle' : !run.result;
    const failed = !run.stopped && (cut || !!(run.result && run.result.failed));
    if (failed) errors.set(run.id, (cut ? 'Stopped before it finished' + (errText ? ': ' + errText : '') : run.result.detail || 'claude failed').slice(-500));
    console.log(`[${new Date().toISOString()}] ${run.id} ${run.stopped ? 'stopped' : failed ? 'failed' : 'done'} (carried over a bridge restart)`);
  } else if (run.turn) {
    turnEnd(run, true, spawnErr ? String(spawnErr.message || spawnErr) : (errText + run.err).trim() || 'claude exited with code ' + code);
  }
  try { fs.unlinkSync(run.out); } catch {}
  try { fs.unlinkSync(run.errFile); } catch {}
  runsSave();
}

// Stops the turn a chat of the bridge's own is in: asks the CLI to interrupt it (the process and
// the conversation stay), and ends the process if it hasn't within a few seconds.
// Only watch and phone requests omit the relay sender.
function relayMark(from) {
  return from === 'codex' ? CODEX_MARK
    : from === 'chatgpt' ? CHATGPT_MARK
    : from === 'antigravity' ? ANTIGRAVITY_MARK
    : from === 'gemini' ? GEMINI_MARK
    : DUET_MARK;
}
// This limit is shared across senders. Reserve synchronously before a provider can start.
const relayStarts = [];
async function startRelay(body) {
  if (!body || typeof body !== 'object') throw httpError(400, 'Bad start request');
  const { project, folder, text } = body;
  if (typeof project !== 'string' || typeof text !== 'string' || !text.trim() || text.length > 8000 ||
      Object.keys(body).some(k => !['project', 'folder', 'text', 'from'].includes(k)))
    throw httpError(400, 'Bad start request');
  checkIds(project);
  const from = relayFrom(body, text);
  if (!from) throw httpError(400, 'Missing relay');
  if (String(configRead().CUFF_MCP_WRITES) !== '1' || (process.env.CUFF_MCP_STARTS || '1') !== '1')
    throw httpError(403, 'Relay starts disabled');
  const profile = isCodex(project) ? openCodex(project) : isAntigravity(project) ? openAntigravity(project) : null;
  if (!profile && folder !== undefined) throw httpError(400, 'Use project for the Claude folder');
  const dir = profile ? folder : project;
  if (dir !== undefined && (typeof dir !== 'string' || !listProjects().some(p => p.id === dir)))
    throw httpError(404, 'Unknown folder');
  const at = Date.now();
  while (relayStarts.length && at - relayStarts[0].at >= 3600000) relayStarts.shift();
  if (relayStarts.length >= 6 || relayStarts.some(s => s.project === project && at - s.at < 60000))
    throw httpError(429, 'Start limit reached. Reuse an existing session.');
  relayStarts.push({ project, at });
  const session = profile
    ? await profile.startRelay(text.trim(), relayMark(from), dir === undefined ? undefined : projectCwd(dir))
    : await sendChat(project, '', text.trim(), '', from);
  return { session, at };
}

function relayFrom(body, text = '') {
  if (body.from === undefined || body.from === '') return '';
  if (!['codex', 'duet', 'chatgpt', 'antigravity', 'gemini'].includes(body.from)) throw httpError(400, 'Bad from');
  const why = relayRefusal(text);
  if (why) throw httpError(400, why);
  return body.from;
}

async function stopTurn(project, session, from = '') {
  if (rcSaved[session] && rcLive.has(session)) return rcStopTurn(session);
  const run = runs.get(session);
  // A relay only interrupts a turn: it never ends a process (and the background jobs it started) outright.
  if (from && run && run.turn && !run.input) throw httpError(409, 'This turn can only be stopped by ending its process: only you can do that, on the watch.');
  if (run && run.turn && !run.input) {
    // Carried over a restart, or closing: it takes no more input, so it is ended outright.
    run.stopped = true;
    runKill(run);
    return { ok: true };
  }
  if (!run || !run.turn) {
    // A session the Claude app runs: only the app can stop it, so a Watch relay thread is asked to
    // (its stop_session tool), as for a model change.
    const idx = sessionIndex();
    const rec = idx.all.find((r) => r.id === session);
    if (!(rec && rec.cloud) || bridgeRuns(session)) {
      // Nothing runs it, yet its transcript reads mid-turn: what ran it was cut off. Clear that.
      if (!from && project && sessionInTurn(project, session)) {
        if (activeElsewhere(project, session)) throw httpError(409, 'This thread is busy in another app');
        cutOff.set(session, Date.now());
        runsSave();
        console.log(`[${new Date().toISOString()}] ${session} cleared: its turn had been cut off`);
        return { ok: true };
      }
      throw httpError(409, 'Nothing is running here');
    }
    // The relay thread is asked as for your own tap on the watch (the rule in your CLAUDE.md): not for a relay.
    if (from) throw httpError(409, 'The Claude app runs this session: only you can stop it, in the app or on the watch.');
    const helper = modelHelper(idx, rec);
    if (!helper) throw httpError(409, 'The Claude app runs this session, and there is no other Watch relay thread to stop it. Stop it in the app.');
    const r = await cloudSendRetry(helper.cloud, 'The watch is asking, for the user: stop the turn the session "' + noteText(rec.title || 'untitled')
      + '" is in, as they tapped Stop on the watch. Call stop_session with session_id "' + noteId(rec.localId) + '" (a Claude app session tool, mcp__ccd_session_mgmt__stop_session; load it with ToolSearch first if it is deferred). '
      + 'Then call no_reply_needed with reason nothing_to_add. Write no text.');
    console.log(`[${new Date().toISOString()}] stop for ${rec.localId} ${r.ok ? 'asked' : 'failed: ' + r.error}`);
    if (!r.ok) throw httpError(502, String(r.error || 'Not sent').slice(0, 300));
    return { ok: true, how: 'relay' };
  }
  run.stopped = true;
  try { run.input.write(JSON.stringify({ type: 'control_request', request_id: crypto.randomUUID(), request: { subtype: 'interrupt' } }) + '\n'); } catch {}
  // Still in the turn a few seconds on: the watch's Stop ends the process; a relay's leaves it be.
  if (!from) setTimeout(() => { if (run.turn && run.stopped) liveEnd(run, true); }, 4000);
  return { ok: true };
}

// Closes a run's input, so its CLI exits once it has nothing left to do; [now] (or a turn still
// going) ends the process at once, with everything it started.
function liveEnd(run, now) {
  if (live.get(run.id) === run) live.delete(run.id);
  clearTimeout(run.idle);
  try { if (run.input) run.input.end(); } catch {}
  run.input = null;
  if (now || run.turn) runKill(run);
  else setTimeout(() => runKill(run), 3000);
}

// Ends a run's process and what it started (a build, a background job), if it is still there.
function runKill(run) {
  if (run.ended || !run.pid) return;
  if (process.platform === 'win32') {
    try { spawn('taskkill', ['/PID', String(run.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); } catch {}
  } else {
    try { process.kill(-run.pid, 'SIGTERM'); } catch { try { process.kill(run.pid, 'SIGTERM'); } catch {} }
  }
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

// The process [pid] is there and is the claude CLI (not another program that got its number since).
function claudeAlive(pid) {
  if (!pidAlive(pid)) return false;
  const name = path.basename(CLAUDE_BIN).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
  try {
    const r = process.platform === 'win32'
      ? spawnSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 })
      : spawnSync('ps', ['-p', String(pid), '-o', 'comm='], { encoding: 'utf8', timeout: 10_000 });
    return String(r.stdout || '').toLowerCase().includes(name);
  } catch {
    return true;
  }
}

function runsSave() {
  const out = { runs: {}, cut: {} };
  for (const r of runs.values()) {
    if (r.pid) out.runs[r.id] = { pid: r.pid, project: r.project, out: r.out, err: r.errFile, sig: r.sig, at: r.at };
  }
  const old = Date.now() - 24 * 3600_000;
  for (const [id, t] of cutOff) if (t > old) out.cut[id] = t;
  try { fs.writeFileSync(RUNS_FILE, JSON.stringify(out)); } catch {}
}

// At start: follow the chats a previous bridge left at work, until they end. One that ended while
// no bridge was running leaves its turn cut off, so its transcript no longer reads as working.
function runsAdopt() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(RUNS_FILE, 'utf8')) || {}; } catch {}
  const now = Date.now();
  for (const [id, t] of Object.entries(saved.cut || {})) {
    if (UUID_RE.test(id) && Number.isFinite(t) && now - t < 24 * 3600_000) cutOff.set(id, t);
  }
  const inRuns = (f) => typeof f === 'string' && path.dirname(path.resolve(f)) === RUNS_DIR;
  for (const [id, s] of Object.entries(saved.runs || {})) {
    if (!UUID_RE.test(id) || !s || !Number.isInteger(s.pid) || !ID_RE.test(s.project || '') || !inRuns(s.out) || !inRuns(s.err)) continue;
    if (!fs.existsSync(s.out) || !claudeAlive(s.pid)) {
      cutOff.set(id, now);
      continue;
    }
    const run = runNew({ id, project: s.project, pid: s.pid, out: s.out, errFile: s.err, sig: s.sig || '', file: sessionFile(s.project, id) });
    run.at = s.at || now;
    run.adopted = true;
    run.turn = true; // working until it ends: it takes no more messages
    runs.set(id, run);
    running.set(id, run);
    runRead(run);
    run.watch = setInterval(() => { runRead(run); if (!pidAlive(run.pid)) runExit(run, null); }, 2000);
    console.log(`[${new Date().toISOString()}] ${id} still at work from before the restart (process ${s.pid}); following it`);
  }
  // Output files no run uses any more.
  try {
    const used = new Set([...runs.values()].flatMap((r) => [r.out, r.errFile]));
    for (const n of fs.readdirSync(RUNS_DIR)) {
      const f = path.join(RUNS_DIR, n);
      if (!used.has(f)) { try { fs.unlinkSync(f); } catch {} }
    }
  } catch {}
  runsSave();
}
runsAdopt();
// The bridge exiting leaves its chats' processes to finish what they are doing (see above).

// --- Chats as Claude Code background sessions, with Remote Control ---
// By default a chat the bridge runs is a background session of Claude Code's own service
// (`claude --bg --remote-control`), not a headless process of the bridge's: it is a normal
// interactive session that keeps running with no window, and with Remote Control on it also shows in
// the Claude mobile and desktop apps and on claude.ai/code. `claude --bg --resume <id>` turns an
// existing chat into one, same id and history. The service, not the bridge, keeps them alive, so a
// bridge restart finds them again in `claude agents --json`.
//   Messages: `claude attach <id>` run with its input piped is a window onto the session's
//     terminal: text typed there is the user's own message (queued if a turn is running), and Esc
//     interrupts the turn. The bridge opens one for a moment per message or Stop.
//   Working or not: the status `claude agents --json` reports (busy / idle), polled.
//   Replies: read from the transcript, as for every chat.
//   Model and effort: set when the session is started, so a change stops the session when it is idle
//     and starts it again with the new flags, same id and same Remote Control session. (Typing
//     /model or /effort into it would also overwrite the user's default model and effort.)
// CUFF_RC=0 turns all this off; a chat can opt out with rc:false in its model settings.
const RC_ON = !/^(0|false|off|no)$/i.test(process.env.CUFF_RC || '1');
const RC_PREFIX = process.env.CUFF_RC_PREFIX !== undefined ? process.env.CUFF_RC_PREFIX : 'Watch: ';
const RC_IDLE = Number(process.env.CUFF_RC_IDLE_HOURS || 24) * 3600_000; // 0: never stop an idle one
const RC_GRACE = 15_000;
const RC_FILE = path.join(STATE_DIR, 'rc.json');
let rcSaved = {}; // session id -> { short, project, cwd, sig, title, at }: the chats the bridge runs this way
try { rcSaved = JSON.parse(fs.readFileSync(RC_FILE, 'utf8')) || {}; } catch {}
const rcLive = new Map(); // session id -> its entry of `claude agents --json`: a background session that is up
const rcStale = new Map(); // session id -> a stopped one the service still lists
const rcOpen = new Map(); // session id -> the interactive sessions (a terminal, the app) that have it open
const rcRuns = new Map(); // session id -> { turn, sawBusy, sentAt, stopped, … }: working or not
const rcSigWaiting = new Set(); // sessions with a change of model or effort still to make
let rcAt = 0;
let rcPending = null;
let rcSentAt = 0;
let askedAt = Date.now(); // when the watch or phone last asked the bridge for anything
const rcSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rcSaveFile = () => { try { fs.writeFileSync(RC_FILE, JSON.stringify(rcSaved)); } catch {} };

// Whether a message to this chat goes to a background session: a new chat, or one the bridge ran
// before; not quick chats (plain, tool-less), a chat that opted out, or another account's.
function rcWanted(projectId, sessionId, accountOrg) {
  if (!RC_ON || projectId === QUICK_ID) return false;
  const own = modelPrefs[sessionId] || {};
  if (own.rc === false || own.plain) return false;
  if (sessionId && !modelPrefs[sessionId] && !rcSaved[sessionId] && !lent[sessionId]) return false; // not one of the bridge's
  return !!rcDirWanted(projectId, sessionId, accountOrg);
}
// The login folder a chat's background session should run in (null: none can).
function rcDirWanted(projectId, sessionId, accountOrg) {
  const acct = sessionId ? sessionAccount(projectId, sessionId) : accountOf(accountOrg) || defaultAccount();
  const own = acct && rcDirFor(acct.org);
  if (own) return own;
  // Its account not known from its records (yet): the folder its background session runs in.
  return (sessionId && rcSaved[sessionId] && rcSaved[sessionId].dir) || null;
}
// The login folder a chat's background session was started in (older entries: ~/.claude).
const rcDirOf = (id) => (rcSaved[id] && rcSaved[id].dir) || BASE_CONFIG;

// What the services report now: ~/.claude's (which also lists what is open in a terminal or the
// app) and each login folder's that runs chats of the bridge. Concurrent callers share one look.
const rcHomesExtra = new Set(); // folders to look in as well: a start in progress
function rcHomes() {
  if (!claudeEnabled) return [];
  const homes = new Set([BASE_CONFIG, ...rcHomesExtra]);
  for (const s of Object.values(rcSaved)) homes.add(s.dir || BASE_CONFIG);
  return [...homes].filter((d) => d === BASE_CONFIG || accountDirs().includes(d));
}
// Each look starts the claude CLI once per login folder. [only]: the folders that need a fresh look
// now (the ones with a chat mid-turn, asked about every second or so); the others are then asked
// only when what is known of them is older than 15 s, as when nothing is running. Without [only],
// every folder is asked.
const rcLists = new Map(); // login folder -> { list, at }: its service's list as last read
let rcPendingAll = false;
function rcRefresh(only) {
  if (rcPending) {
    if (rcPendingAll || only) return rcPending;
    return rcPending.then(() => rcRefresh()); // a look at some folders is under way: a full one after it
  }
  rcPendingAll = !only;
  rcPending = (async () => {
    const homes = rcHomes();
    const ask = homes.filter((d) => !only || only.has(d) || !rcLists.has(d) || Date.now() - rcLists.get(d).at > 15_000);
    const got = await Promise.all(ask.map(async (dir) => {
      const r = await runClaude(['agents', '--json', '--all'], 20_000, { dir, base: dir === BASE_CONFIG });
      let list;
      try { list = JSON.parse(r.out); } catch { return null; }
      return Array.isArray(list) ? list.map((a) => a && { ...a, dir }) : null;
    }));
    // One that didn't answer would read as its sessions having ended: keep what was known.
    if (got.some((l) => !l)) return false;
    ask.forEach((dir, i) => rcLists.set(dir, { list: got[i], at: Date.now() }));
    for (const dir of [...rcLists.keys()]) if (!homes.includes(dir)) rcLists.delete(dir);
    const lists = homes.map((dir) => (rcLists.get(dir) || { list: [] }).list);
    rcLive.clear(); rcStale.clear(); rcOpen.clear();
    for (const a of lists.flat()) {
      if (!a || !a.sessionId) continue;
      if (a.kind === 'interactive') rcOpen.set(a.sessionId, [...(rcOpen.get(a.sessionId) || []), a]);
      else if (a.status && a.pid) rcLive.set(a.sessionId, a);
      else if (!rcLive.has(a.sessionId)) rcStale.set(a.sessionId, a);
    }
    for (const id of rcLive.keys()) rcStale.delete(id);
    rcAt = Date.now();
    rcSync();
    return true;
  })().catch(() => false).finally(() => { rcPending = null; });
  return rcPending;
}

function rcRunFor(id) {
  let run = rcRuns.get(id);
  if (!run) {
    run = { id, rc: true, project: (rcSaved[id] || {}).project || '', turn: false, sawBusy: false, sentAt: 0, stopped: false, since: Date.now() };
    rcRuns.set(id, run);
  }
  return run;
}
const rcFile = (id) => sessionFile((rcSaved[id] || {}).project || '-', id);

function rcTurnBegin(run) {
  run.turn = true;
  run.sawBusy = false;
  running.set(run.id, run);
  errors.delete(run.id);
}

function rcTurnEnd(run, failed) {
  if (!run.turn) return;
  run.turn = false;
  if (running.get(run.id) === run) running.delete(run.id);
  finished.set(run.id, Date.now());
  if (failed && !run.stopped) errors.set(run.id, failed.slice(-500));
  console.log(`[${new Date().toISOString()}] ${run.id} ${run.stopped ? 'stopped' : failed ? 'failed' : 'done'} (background session)`);
  run.stopped = false;
  run.since = Date.now();
}

// Busy by the service's word, but nothing at work: the chat's turn is over (closed in the transcript,
// nothing just sent, and either Claude Code wrote the entry that ends a turn or it has been quiet for
// a while). The service keeps saying busy while one of the session's helper agents is open as a
// task, from its start until it ends (and longer, for one that reported but left background work of
// its own going), though the turn that started it answered long ago. The chat's reply is not held
// back for it: the watch reads a reply aloud once the chat stops working, and a message sent
// meanwhile goes in as a new turn, not as one queued mid-turn. A new turn (your message, a
// hand-back, a notice) writes to the transcript and starts one again.
// A turn Claude Code starts by itself (a notice, a hand-back) is open until it ends (its own
// turn_duration entry, a stop or an API error) in a transcript that has had turn_duration entries:
// the command line's sessions, which background sessions are. In one that never has (an older
// Claude Code) such a turn is judged as before: over once answered and quiet for a while.
const RC_STALE_QUIET = 45_000;
const marksCache = new Map(); // transcript -> { size, marks }
const durationSeen = new Set(); // transcripts that have had a turn_duration entry
function rcTurnMarks(file, st) {
  const hit = marksCache.get(file);
  if (hit && hit.size === st.size) return hit.marks;
  let marks = { closed: false, opened: false, seen: false };
  try {
    const start = Math.max(0, st.size - CHUNK);
    const lines = readChunk(file, start, st.size - start).split('\n');
    if (start > 0) lines.shift(); // cut mid-line
    marks = turnMarks(lines);
  } catch {}
  if (marks.seen) durationSeen.add(file);
  marksCache.set(file, { size: st.size, marks });
  return marks;
}
// Open by the transcript: the turn it ends on (turnOpen), or one Claude Code started by itself that
// has not ended (taken as abandoned after a long quiet, as inTurn does).
function rcTurnOpen(file, st, said, now) {
  if (turnOpen(file, st.mtimeMs)) return true;
  const marks = rcTurnMarks(file, st);
  return marks.opened && durationSeen.has(file) && now - said < TURN_QUIET_MAX;
}
function rcStaleBusy(id, run, now) {
  const file = rcFile(id);
  let st;
  try { st = fs.statSync(file); } catch { return false; }
  const said = lastSaid(file, st);
  return staleBusy({
    open: rcTurnOpen(file, st, said, now), ended: rcTurnMarks(file, st).closed, said, sentAt: run.sentAt, now,
    settleMs: RC_STALE_QUIET, graceMs: RC_GRACE,
  });
}

// Turns start and end by what the service reports, whoever started them (the watch, a phone, a
// background job reporting back), except that busy with nothing at work is no turn.
function rcSync() {
  const now = Date.now();
  for (const [id, a] of rcLive) {
    if (!rcSaved[id]) continue;
    const run = rcRunFor(id);
    if (a.status === 'busy') {
      if (rcStaleBusy(id, run, now)) {
        if (run.turn) rcTurnEnd(run);
        continue;
      }
      if (!run.turn) rcTurnBegin(run);
      run.sawBusy = true;
      continue;
    }
    if (!run.turn) continue;
    // Idle. It is over if it was seen working, or the transcript has since moved and closed the turn;
    // a message that left no trace in the transcript within a while never got in.
    let mtime = 0;
    try { mtime = fs.statSync(rcFile(id)).mtimeMs; } catch {}
    const settled = mtime > run.sentAt && !turnOpen(rcFile(id), mtime);
    if (run.sawBusy || settled) rcTurnEnd(run);
    else if (now - run.sentAt > RC_GRACE) rcTurnEnd(run, "The message didn't reach Claude");
  }
  for (const [id, run] of rcRuns) {
    if (rcLive.has(id)) continue;
    // The session is gone (stopped, or its process died): nobody finishes a turn it was in.
    if (run.turn) { cutOff.set(id, now); rcTurnEnd(run, run.stopped ? '' : 'The background session ended'); }
    rcRuns.delete(id);
  }
  // A change of model or effort asked for while the session was at work: made now that it is idle.
  for (const id of rcSigWaiting) {
    const a = rcLive.get(id);
    const run = rcRuns.get(id);
    if (!a || !rcSaved[id]) { rcSigWaiting.delete(id); continue; }
    if (a.status === 'busy' || (run && run.turn)) continue;
    rcSigWaiting.delete(id);
    const project = rcSaved[id].project;
    setImmediate(() => rcApply(project, id).catch((e) => console.log(`[${new Date().toISOString()}] ${id} model change: ${e.message}`)));
  }
  // A session left idle for a long time is stopped, so they don't pile up; the next message starts it again.
  if (RC_IDLE > 0) {
    for (const [id, a] of rcLive) {
      const run = rcRuns.get(id);
      if (!rcSaved[id] || a.status !== 'idle' || (run && run.turn)) continue;
      let mtime = now;
      try { mtime = fs.statSync(rcFile(id)).mtimeMs; } catch {}
      if (now - mtime > RC_IDLE) {
        console.log(`[${new Date().toISOString()}] ${id} idle for a long time: stopping its background session`);
        rcCli(['stop', a.id], undefined, undefined, a.dir).catch(() => {});
      }
    }
  }
}

setInterval(() => {
  if (!RC_ON || !Object.keys(rcSaved).length) return;
  const hot = [...rcRuns.values()].some((r) => r.turn) || Date.now() - rcSentAt < 60_000;
  // With no turn running: every 15 s while the watch or phone is asking for things, else once a
  // minute (each look starts the claude CLI). A request after a quiet spell looks at once.
  const idle = Date.now() - askedAt < 120_000 ? 15_000 : 60_000;
  // Mid-turn, only the login folders with a chat at work are asked each time; just after a message
  // went out (a session may be starting anywhere), all of them.
  let only;
  if (hot && Date.now() - rcSentAt >= 60_000) {
    only = new Set();
    for (const r of rcRuns.values()) if (r.turn) only.add(rcDirOf(r.id));
  }
  if (hot ? Date.now() - rcAt > 1200 : Date.now() - rcAt > idle) rcRefresh(only);
  else if (!hot && Date.now() - rcAt > 1200) {
    // A turn Claude Code started by itself (a notice, a hand-back) can be over before the next look:
    // its transcript says it has begun, so the service is asked at once and the turn is followed.
    const begun = rcBegun();
    if (begun.size) rcRefresh(begun);
  }
}, 500).unref();
// The login folders of background sessions not in a turn (idle, or busy only with helpers) whose
// transcript has grown since the last look and now has a turn open. Only the file's size is looked
// at until it changes.
const rcSizes = new Map(); // session id -> transcript size at the last look
function rcBegun() {
  const dirs = new Set();
  const now = Date.now();
  for (const [id, a] of rcLive) {
    const run = rcRuns.get(id);
    if (!rcSaved[id] || (run && run.turn)) continue;
    const file = rcFile(id);
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    const was = rcSizes.get(id);
    rcSizes.set(id, st.size);
    if (was === undefined || was === st.size) continue;
    if (rcTurnOpen(file, st, lastSaid(file, st), now)) dirs.add(a.dir || rcDirOf(id));
  }
  for (const id of rcSizes.keys()) if (!rcLive.has(id)) rcSizes.delete(id);
  return dirs;
}
if (RC_ON && Object.keys(rcSaved).length) rcRefresh(); // a restarted bridge finds them again, and what they are doing

// Runs a `claude` command and resolves with { out, err, code }.
// [dir]: the login folder whose background service it talks to (empty: ~/.claude).
function rcCli(args, cwd, timeoutMs, dir) {
  if (!claudeEnabled) return Promise.resolve({ out: '', err: 'Claude is disabled', code: -1 });
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let child;
    try { child = spawn(CLAUDE_BIN, args, { cwd: cwd || QUICK_DIR, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: homeEnv(dir) }); } catch (e) { resolve({ out, err: String(e.message || e), code: -1 }); return; }
    const timer = setTimeout(() => child.kill(), timeoutMs || 60_000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ out, err: String(e.message || e), code: -1 }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ out, err, code }); });
  });
}

// `claude attach <id>` with its input piped: the session's terminal. [steps] are [delay ms, keys].
function rcTerminal(short, cwd, steps, tail = 700, dir = '') {
  if (!claudeEnabled) return Promise.reject(httpError(404, 'Claude is disabled'));
  return new Promise((resolve, reject) => {
    let child;
    let err = '';
    let done = false;
    let started = false;
    const end = (e) => {
      if (done) return;
      done = true;
      clearTimeout(limit);
      try { child.kill(); } catch {}
      if (e) reject(httpError(502, e)); else resolve();
    };
    const limit = setTimeout(() => end("The background session didn't answer"), 20_000);
    try { child = spawn(CLAUDE_BIN, ['attach', short], { cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, env: homeEnv(dir) }); } catch (e) { end(String(e.message || e)); return; }
    child.stdin.on('error', () => {});
    child.stderr.on('data', (d) => { err = (err + d).slice(-500); });
    child.on('error', (e) => end(String(e.message || e)));
    child.on('exit', () => end(started ? '' : (err.trim() || 'Could not open the background session').slice(0, 200)));
    // Its first paint says the terminal is up; the keys go in a little after that (keys sent at once are lost, the Esc key especially).
    child.stdout.once('data', () => {
      child.stdout.on('data', () => {});
      started = true;
      let i = 0;
      const next = () => {
        if (done) return;
        if (i >= steps.length) { setTimeout(() => end(""), tail); return; }
        const [delay, keys] = steps[i++];
        setTimeout(() => { try { child.stdin.write(keys); } catch {} next(); }, delay);
      };
      setTimeout(next, 1500);
    });
  });
}

// The keys for a message: pasted (so newlines stay in it), then Enter. Control characters are
// dropped, so the text can't press keys; a leading / would run a slash command, so it is set apart.
// [command]: one of the bridge's own slash commands (/compact), which is meant to run.
function rcKeys(text, command = false) {
  let t = String(text).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
  if (/^[/!#]/.test(t) && !command) t = ' ' + t;
  return [[500, '\x1b[200~' + t + '\x1b[201~'], [400, '\r']];
}

const rcName = (title) => (RC_PREFIX + String(title || 'Cuff Code chat').replace(/\s+/g, ' ').trim()).slice(0, 60);

// Starts (or restarts) the chat as a background session. [prompt] goes in as its first message.
// Resolves with its entry of the service's list.
async function rcStart({ cwd, project, id, title, model, effort, prompt, dir }) {
  rcHomesExtra.add(dir);
  try { return await rcStartIn({ cwd, project, id, title, model, effort, prompt, dir }); } finally { rcHomesExtra.delete(dir); }
}
async function rcStartIn({ cwd, project, id, title, model, effort, prompt, dir }) {
  await rcRefresh();
  // A stopped one the service still lists keeps its own saved options, and flags then start a copy
  // of it: remove the listing first (the conversation stays).
  if (id && rcStale.has(id)) await rcCli(['rm', rcStale.get(id).id], cwd, undefined, rcStale.get(id).dir);
  // A chat stopped while in a worktree resumes from that worktree, so Claude Code finds its history.
  const startCwd = id ? resumeCwd(project || (rcSaved[id] || {}).project || "", id, cwd) : cwd;
  if (startCwd !== cwd) console.log(`[${new Date().toISOString()}] ${id} resuming in its worktree`);
  trustLike(dir, startCwd);
  const args = ['--bg'];
  if (id) args.push('--resume', id);
  args.push('--remote-control', rcName(title), '--append-system-prompt', WATCH_HINT + ' ' + BACKGROUND_HINT, '--settings', workerHooks());
  if (PERMISSION_MODE) args.push('--permission-mode', PERMISSION_MODE);
  if (model) args.push('--model', model);
  if (effort) args.push('--effort', effort);
  if (prompt) args.push('--', prompt);
  const r = await rcCli(args, startCwd, 90_000, dir);
  const m = /backgrounded\D{1,6}([0-9a-f]{8})/.exec(r.out);
  if (!m) throw httpError(502, ('Could not start the background session: ' + (r.err || r.out || 'no answer')).trim().slice(-300));
  for (let i = 0; i < 30; i++) {
    await rcRefresh();
    const a = id ? rcLive.get(id) : [...rcLive.values()].find((x) => x.id === m[1]);
    if (a) return a;
    await rcSleep(700);
  }
  throw httpError(502, 'The background session did not start (see claude logs ' + m[1] + ')');
}

async function rcStopSession(id) {
  const a = rcLive.get(id);
  if (!a) return;
  await rcCli(['stop', a.id], (rcSaved[id] || {}).cwd, undefined, a.dir);
  rcLive.delete(id);
  await rcRefresh();
}

// Refuses a chat that is open elsewhere. Not one the bridge runs for the app (see [lent]) that only sits
// idle there: the app starts its copy again by itself when the chat's Remote Control comes back.
function rcCheckOpen(id) {
  const inApp = (a) => {
    try { return JSON.parse(fs.readFileSync(path.join(BASE_CONFIG, 'sessions', Number(a.pid) + '.json'), 'utf8')).entrypoint === 'claude-desktop'; } catch { return false; }
  };
  const open = rcOpen.get(id);
  if (!lent[id] || !open.every(inApp)) throw httpError(409, 'This thread is open in a terminal or an app');
  if (open.some((a) => a.status !== 'idle')) throw httpError(409, 'This thread is busy in the Claude app');
}

// Sends a message to a chat through its background session, starting or restarting it as needed.
// Resolves with the chat's session id (new for a new chat).
async function sendRc(projectId, sessionId, text, accountOrg, command = false) {
  const cwd = projectCwd(projectId);
  if (!cwd || !fs.existsSync(cwd)) throw httpError(404, 'Unknown project');
  const isNew = !sessionId;
  await rcRefresh();
  let id = sessionId;
  if (id) {
    // The chat's old headless process: let it go if it is idle, else it is still at work.
    const old = runs.get(id);
    if (old) {
      if (old.turn || old.bg || old.adopted) throw httpError(409, 'Claude is still working on this thread');
      liveEnd(old, true);
      for (let i = 0; i < 20 && runs.has(id); i++) await rcSleep(250);
      await rcRefresh(); // it no longer lists the process that was just ended
    }
    // Open by someone else: a terminal or the Claude app (the bridge's own headless process was dealt with above).
    if (rcOpen.has(id)) rcCheckOpen(id);
    if (!rcLive.has(id) && activeElsewhere(projectId, id)) throw httpError(409, 'This thread is busy in another app');
  }
  const own = isNew ? NEW_CODE : chatOptions(id);
  const model = own.model || MODEL;
  const effort = own.effort || '';
  const sig = model + '|' + effort;
  const keys = rcKeys(text, command);
  let agent = id && rcLive.get(id);
  // The login folder for its account. One running in another (started while ~/.claude was on its
  // account, which the desktop app has since switched) is moved over once it is idle.
  const dir = rcDirWanted(projectId, id, accountOrg);
  if (!dir) throw httpError(409, "The bridge isn't signed in to this chat's account");
  if (agent && agent.dir !== dir) {
    const run = rcRuns.get(id);
    if (agent.status !== 'busy' && !(run && run.turn)) { await rcStopSession(id); agent = null; }
  }
  let title = '';
  if (id) {
    title = (titles[id] || (rcSaved[id] || {}).title || '');
    if (!title) { try { title = sessionMeta(rcFile2(projectId, id), fs.statSync(rcFile2(projectId, id))).title || ''; } catch {} }
  } else title = oneLine(text).slice(0, 40);
  rcSentAt = Date.now();
  // A change of model or effort is made by starting the session over; not while it is at work (its
  // turn, or a helper agent of it, which would be cut off). Then it is made once the session is idle.
  if (agent && rcSaved[id] && rcSaved[id].sig && rcSaved[id].sig !== sig) {
    const run = rcRuns.get(id);
    if (agent.status !== 'busy' && !(run && run.turn)) { await rcStopSession(id); agent = null; }
    else rcSigWaiting.add(id);
  }
  let withStart = false;
  // The options it runs with: the new ones only if it is started now.
  const runsSig = agent && rcSaved[id] && rcSaved[id].sig ? rcSaved[id].sig : sig;
  if (!agent) {
    // The first message goes in with the start when it is short enough for a command line.
    const prompt = text.length < 4000 && !/^[/!#]/.test(text) && !/[\x00-\x08\x0b-\x1f\x7f]/.test(text) ? text.trim() : '';
    agent = await rcStart({ cwd, project: projectId, id, title, model, effort, prompt, dir });
    withStart = !!prompt;
    id = agent.sessionId;
  }
  if (isNew) {
    modelPrefs[id] = { ...NEW_CODE };
    if (accountOf(accountOrg)) modelPrefs[id].account = accountOrg;
    try { fs.writeFileSync(MODEL_FILE, JSON.stringify(modelPrefs)); } catch {}
  }
  rcSaved[id] = { short: agent.id, project: projectId, cwd, sig: runsSig, title, at: Date.now(), dir: agent.dir || dir };
  rcSaveFile();
  const run = rcRunFor(id);
  run.project = projectId;
  const wasBusy = run.turn;
  run.sentAt = Date.now();
  if (!run.turn) rcTurnBegin(run);
  else run.sawBusy = false; // judged afresh from what the service reports next
  errors.delete(id);
  if (!withStart) {
    try { await rcTerminal(agent.id, cwd, keys, 700, agent.dir); } catch (e) { if (!wasBusy) rcTurnEnd(run); throw e; }
  }
  console.log(`[${new Date().toISOString()}] ${id} message ${wasBusy ? 'queued mid-turn' : 'sent'} (background session ${agent.id})`);
  return id;
}
const rcFile2 = (projectId, id) => sessionFile(projectId, id);

// Stop: Esc in the session's terminal interrupts the turn, as in a terminal; the session stays.
async function rcStopTurn(session) {
  const a = rcLive.get(session);
  const run = rcRunFor(session);
  if (!a) throw httpError(409, 'Nothing is running here');
  const cwd = (rcSaved[session] || {}).cwd;
  run.stopped = true;
  // Esc alone is waited out before the terminal closes: a lone Esc byte is only taken as the key after a pause.
  await rcTerminal(a.id, cwd, [[300, '\x1b']], 2500, a.dir);
  // Still going a few seconds on: once more.
  setTimeout(async () => {
    await rcRefresh();
    const b = rcLive.get(session);
    if (b && b.status === 'busy') rcTerminal(b.id, cwd, [[300, '\x1b']], 2500, b.dir).catch(() => {});
  }, 4000).unref();
  return { ok: true, how: 'interrupt' };
}

// A chat leaving background sessions (switched off, or it opted out) while its session is up: that
// one is stopped first, so two processes don't share the conversation.
async function rcRelease(id) {
  await rcRefresh();
  const a = rcLive.get(id);
  if (!a) return;
  const run = rcRuns.get(id);
  if (a.status === 'busy' || (run && run.turn)) throw httpError(409, 'Claude is still working on this thread');
  await rcStopSession(id);
}

// A model or effort change for a chat with an idle session: start it over now, so the apps show it.
// One at work (its turn, or a helper agent it started, which a restart would cut off) is started over
// once the service says it is idle (rcSync), or by its next message after that.
const rcWantedSig = (session) => { const own = chatOptions(session); return own.model + '|' + own.effort; };
// Whether a change of model or effort waits for the chat's session to be idle.
function rcSigPending(session) {
  const saved = rcSaved[session];
  const a = rcLive.get(session);
  if (!saved || !saved.sig || !a || saved.sig === rcWantedSig(session)) return false;
  const run = rcRuns.get(session);
  return a.status === 'busy' || !!(run && run.turn) || rcSigWaiting.has(session);
}
async function rcApply(project, session) {
  const own = chatOptions(session);
  const saved = rcSaved[session];
  const a = rcLive.get(session);
  const run = rcRuns.get(session);
  const sig = rcWantedSig(session);
  if (!saved || !a || saved.sig === sig) { rcSigWaiting.delete(session); return; }
  if (a.status === 'busy' || (run && run.turn)) { rcSigWaiting.add(session); return; }
  rcSigWaiting.delete(session);
  console.log(`[${new Date().toISOString()}] ${session} model or effort changed: starting its background session over`);
  await rcStopSession(session);
  const dir = a.dir || rcDirOf(session);
  const b = await rcStart({ cwd: saved.cwd, project: saved.project, id: session, title: saved.title, model: own.model, effort: own.effort, dir });
  rcSaved[session] = { ...saved, short: b.id, sig, at: Date.now(), dir };
  rcSaveFile();
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function authorized(req) {
  const got = Buffer.from(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(TOKEN);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function readBody(req, max = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    // Decoded as one stream: a character split across two network chunks stays whole.
    req.setEncoding('utf8');
    req.on('data', (d) => {
      body += d;
      if (body.length > max) { reject(httpError(413, 'Message too long')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(JSON.parse(body || '{}')); } catch { reject(httpError(400, 'Bad JSON')); }
    });
    req.on('error', reject);
  });
}

function checkIds(project, session) {
  if (!claudeEnabled && !isCodex(project) && !isAntigravity(project)) throw httpError(404, 'Claude is disabled');
  if (!ID_RE.test(project || '') || project.startsWith('.')) throw httpError(400, 'Bad project');
  if (session && !UUID_RE.test(session)) throw httpError(400, 'Bad session');
}

// The bridge's settings, the version it runs and how it is updated (channel: 'git' or 'release'). The apps
// compare that version with their own and say so when they differ, in words that fit the channel.
// Constants, so they add nothing to the time of a request.
function settingsReply() {
  return { ...bridgeSettings, version: BRIDGE_VERSION, candidate: BRIDGE_CANDIDATE, channel: BRIDGE_CHANNEL, apps: appVersions.versions(appsSeen) };
}

// The watch and phone apps' versions, as they last said them with a request (see app-versions.js): kept in
// apps.json, written only when one changes, so a request waits for nothing.
const APPS_FILE = path.join(STATE_DIR, 'apps.json');
let appsSeen = {};
try { appsSeen = appVersions.load(fs.readFileSync(APPS_FILE, 'utf8')); } catch {}
function noteApps(headers) {
  if (appVersions.note(appsSeen, headers)) fs.writeFile(APPS_FILE, JSON.stringify(appsSeen) + '\n', () => {});
}

async function route(req) {
  const url = new URL(req.url, 'http://x');
  const q = url.searchParams;
  const key = req.method + ' ' + url.pathname;
  if (key === 'GET /api/home') {
    try { relayPrefetch(); } catch {}
    return listHome(q.get('includeClaudeRuns') === '1');
  }
  if (key === 'GET /api/usage') {
    // What the rings show: weekly usage no older than `max` seconds, and a chat's context use.
    const max = Math.min(Math.max(Number(q.get('max')) || 3600, 60), 3600);
    const project = q.get('project') || '';
    const session = q.get('session') || '';
    if (session) checkIds(project, session);
    const target = project || q.get('account');
    if (isCodex(target)) return openCodex(target).usage(session, max * 1000);
    if (isAntigravity(target)) return openAntigravity(target).usage(session, max * 1000);
    // The ring is of the account the chat belongs to (the usual one where that is not known); with no chat, the app's.
    const acct = session ? sessionAccount(project, session) : accountOf(q.get('account')) || appAccount() || defaultAccount();
    const best = await usageFresh(max * 1000, acct);
    return { ...usageFigures(acct, best), context: session ? contextOf(transcriptFile(project, session)) : -1 };
  }
  if (key === 'GET /api/project') {
    // The chat is read directly when that works (free, about a second); else through the relay.
    const direct = await directFresh(q.get('id'), 4000);
    const detail = projectDetail(q.get('id'));
    if (detail.relay && !direct) relaySeen(q.get('id'), !!q.get('refresh'));
    detail.checking = !direct && detail.relay && relayChecking(q.get('id'), detail.relayAt);
    return detail;
  }
  if (key === 'GET /api/helpers') {
    const project = q.get('project');
    const session = q.get('session');
    checkIds(project, session);
    if (isAntigravity(project)) return openAntigravity(project).helpers(session);
    return listHelpers(q);
  }
  if (key === 'POST /api/project/answer') {
    // One option of a coordinator's question card, sent to the coordinator as your words (its card
    // tap is the Claude app's; this is the same send as a message from the watch).
    const body = await readBody(req);
    const project = String(body.project || '');
    if (!PROJECT_ID_RE.test(project)) throw httpError(400, 'Bad project');
    const card = waitingCards(project).find((c) => c.id === String(body.card || ''));
    if (!card) throw httpError(409, 'That question is no longer waiting for an answer');
    const index = Number(body.option);
    if (!Number.isInteger(index) || !card.options[index]) throw httpError(400, 'Unknown option');
    const from = relayFrom(body);
    const at = Date.now(); // the watch's wait for the coordinator's reply counts from here, as for a message
    const book = directOf(project).book;
    book.answer(card.id); // gone from the list at once (a second tap on it must not send twice)
    try {
      await cloudSend({ project }, answerText(card, index), from);
    } catch (e) {
      book.restore(card.id);
      throw e;
    }
    for (const [k, c] of syncSeen) if (!c.run && k.startsWith('/api/project?id=' + encodeURIComponent(project))) syncSeen.delete(k);
    return { ok: true, at, cards: waitingCards(project).length };
  }
  if (key === 'POST /api/cloud/send') {
    const body = await readBody(req);
    const text = String(body.text || '').trim();
    if (!text) throw httpError(400, 'Empty message');
    const from = relayFrom(body, text);
    const at = Date.now();
    // A watch that has the Remote Control id of a chat of the app's sends to that: the same chat.
    const tail = (id) => String(id || '').replace(/^[a-z]+_/, '');
    const chat = !body.project && body.session ? [...sessionIndex().chats.values()].find((r) => tail(r.cloud) === tail(body.session)) : null;
    if (chat) { await sendChat(chat.project, chat.id, text, '', from); return { ok: true, session: body.session, at }; }
    return { ...(await cloudSend({ project: body.project, session: body.session }, text, from)), at };
  }
  if (key === 'GET /api/projects') {
    const projects = listProjects();
    if (codex) {
      const chats = await codexSessions();
      projects.unshift(...[...codex.clients.values()].map(c => {
        const own = chats.filter(s => s.project === c.project);
        return { id: c.project, name: c.name + ' (Codex)', sessions: own.length, updated: own[0]?.updated || 0 };
      }));
    }
    if (antigravity) {
      const chats = await antigravitySessions().catch(() => []);
      projects.unshift({ id: antigravity.project, name: antigravity.name + ' (Gemini)', sessions: chats.length, updated: chats[0]?.updated || 0 });
    }
    return { projects };
  }
  if (key === 'POST /api/relay/setup') return relaySetup(String((await readBody(req)).project || ''));
  if (key === 'POST /api/stop') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    if (!body.session) throw httpError(400, 'Bad session');
    const from = relayFrom(body);
    if (isCodex(body.project)) return openCodex(body.project).stop(body.session, body.queueOnly === true, from);
    if (isAntigravity(body.project)) return openAntigravity(body.project).stop(body.session, from, body.queueOnly === true);
    return await stopTurn(body.project, body.session, from);
  }
  if (key === 'GET /api/archived') return { sessions: archivedList() };
  if (key === 'POST /api/archive') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    if (!body.session) throw httpError(400, 'Bad session');
    return archiveSet(body.project, body.session, body.on !== false);
  }
  if (key === 'GET /api/sessions') {
    checkIds(q.get('project'));
    return { sessions: isCodex(q.get('project')) ? await codexSessions(q.get('project')) : isAntigravity(q.get('project')) ? await antigravitySessions(q.get('project')) : listSessions(q.get('project')) };
  }
  if (key === 'GET /api/messages') {
    const project = q.get('project');
    const session = q.get('session');
    checkIds(project, session);
    if (!session) throw httpError(400, 'Bad session');
    const n = Math.min(Math.max(Number(q.get('n')) || 20, 1), 100);
    if (isCodex(project)) {
      const client = openCodex(project);
      const agent = q.get('agent');
      return agent ? client.helper(session, agent, n) : client.history(session, n);
    }
    if (isAntigravity(project)) {
      const client = openAntigravity(project);
      const agent = q.get('agent');
      return agent ? client.helper(session, agent, n) : client.history(session, n);
    }
    const agent = q.get('agent') || '';
    if (agent) {
      if (!/^[A-Za-z0-9]+$/.test(agent)) throw httpError(400, 'Bad helper');
      return { messages: listMessages(project, session, n, agent), busy: false, error: '', context: -1, model: helperModel({ project, id: session }, agent).line };
    }
    const reply = {
      messages: listMessages(project, session, n), busy: running.has(session) || activeElsewhere(project, session) || sessionInTurn(project, session),
      error: errors.get(session) || '', cloud: bridgeRuns(session) ? '' : threadCloudId(session), context: contextOf(transcriptFile(project, session)),
      // What it is waiting on you to answer, if anything (busy stays true so the watch keeps looking).
      ask: sessionAsk(project, session),
      model: modelLine(project, session),
    };
    // The rings' figures as the bridge has them (nothing is read for this): with a chat at work they are
    // the ones its own model requests reported, so the watch need not ask for them.
    const acct = sessionAccount(project, session);
    const figures = usageFigures(acct, usageBest(acct));
    delete figures.at; // when they were read is not news: the chat would count as changed
    reply.usage = figures;
    // A question dialog the watch can show as buttons (see answerQuestion); left out when there is none.
    try {
      const file = transcriptFile(project, session);
      const pending = pendingQuestion(session, file, fs.statSync(file).mtimeMs);
      if (pending) reply.pending = pending;
    } catch {}
    // The permission prompt it is blocked on, answered with POST /api/permission/answer; left out when none.
    const permission = sessionPermission(session);
    if (permission) reply.permission = permission;
    return reply;
  }
  // The chat's task list and the background jobs it started, read from its transcript
  // (bridge/tasks.js). The transcripts of all accounts' sessions are in the same place, as for messages.
  if (key === 'GET /api/tasks') {
    const project = q.get('project');
    const session = q.get('session');
    checkIds(project, session);
    if (!session) throw httpError(400, 'Bad session');
    if (isCodex(project)) return openCodex(project).tasks(session);
    if (isAntigravity(project)) return openAntigravity(project).tasks(session);
    const found = tasksOf(transcriptFile(project, session));
    // A helper agent's job opens that helper's own chat on the watch, and shows what it ran on.
    for (const j of found.jobs) {
      if (j.kind !== 'agent' || !/^[A-Za-z0-9]+$/.test(j.agent || '')) { delete j.agent; delete j.model; delete j.effort; continue; }
      const m = helperModel({ project, id: session }, j.agent, j);
      if (m.model) j.model = m.model; else delete j.model;
      if (m.effort) j.effort = m.effort; else delete j.effort;
    }
    return { ...found, busy: running.has(session) || activeElsewhere(project, session) || sessionInTurn(project, session) };
  }
  if (key === 'GET /api/news') return news(Number(q.get('since')) || 0);
  // The hook sends the whole tool input (a Write's content can be large); only its summary is kept.
  if (key === 'POST /api/permission/ask') return permissionAsk(await readBody(req, 8 * 1024 * 1024), req);
  if (key === 'GET /api/permissions') return permissionList();
  if (key === 'POST /api/permission/answer') return permissionAnswer(await readBody(req));
  if (key === 'POST /api/session/answer') {
    const body = await readBody(req);
    return isCodex(body.project) ? openCodex(body.project).answer(body) : answerQuestion(body);
  }
  if (key === 'GET /api/push') return pushWait(req, q.get('boot') || '', Number(q.get('after')) || 0, Number(q.get('hold')) || 0);
  if (key === 'GET /api/settings') return settingsReply();
  if (key === 'POST /api/settings') {
    const body = await readBody(req);
    if (typeof body.relayFallback === 'boolean') bridgeSettings.relayFallback = body.relayFallback;
    if (body.workers && typeof body.workers === 'object') {
      const w = { ...bridgeSettings.workers };
      if (Number.isInteger(body.workers.max) && body.workers.max >= 1 && body.workers.max <= 10) w.max = body.workers.max;
      if (['haiku', 'sonnet', 'opus', 'fable'].includes(body.workers.model)) w.model = body.workers.model;
      if (['low', 'medium', 'high', 'xhigh', 'max'].includes(body.workers.effort)) w.effort = body.workers.effort;
      bridgeSettings.workers = w;
      console.log(`[${new Date().toISOString()}] background workers: ${w.max} at once, up to ${w.model} at ${w.effort}`);
    }
    try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(bridgeSettings)); } catch {}
    console.log(`[${new Date().toISOString()}] Haiku relay fallback ${bridgeSettings.relayFallback ? 'on' : 'off'}`);
    return settingsReply();
  }
  if (key === 'GET /api/wait') {
    // Held until the turn that began after [since] (this clock) has ended, or has stopped to ask you
    // something, 45 s at most: the phone asks on the watch's behalf, to notify you of a reply.
    const project = q.get('project');
    const session = q.get('session');
    const since = Number(q.get('since')) || 0;
    const until = Date.now() + 45_000;
    // A project's coordinator (the session is the project's own id): done when it has posted
    // to the chat since. Each look is a direct read, or what the relay thread has read.
    if (PROJECT_ID_RE.test(project || '') && session === project) {
      for (;;) {
        await directFresh(project, 4000);
        const st = directOf(project);
        const chat = st ? st.messages : projectDetail(project).chat;
        // A little slack: the reply's time is the server's clock, [since] is this computer's.
        const reply = chat.filter((m) => m.kind === 'reply' && m.time > since - 2000).pop();
        // By when a card was posted, not found as in news(): one from before your message isn't the
        // answer to it, and would end this wait early. The push still tells you of it.
        const cards = waitingCards(project);
        const note = coordinatorNote(reply, cards.filter((k) => k.time > since), cards.length);
        if (note) return { done: true, ...note };
        if (Date.now() > until) return { done: false };
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
    checkIds(project, session);
    if (!session) throw httpError(400, 'Bad session');
    for (;;) {
      if (isCodex(project)) {
        const note = await openCodex(project).reply(session, since);
        if (note) return { done: true, ...note };
        if (Date.now() > until) return { done: false };
        await new Promise(resolve => setTimeout(resolve, 1500));
        continue;
      }
      if (isAntigravity(project)) {
        const note = await openAntigravity(project).reply(session, since);
        if (note) return { done: true, ...note };
        if (Date.now() > until) return { done: false };
        await new Promise(resolve => setTimeout(resolve, 1500));
        continue;
      }
      // Ended: no run of ours, the transcript's turn closed, and nothing written for a few seconds.
      let quiet = true;
      let asked = null;
      try {
        const file = transcriptFile(project, session);
        const { mtimeMs } = fs.statSync(file);
        quiet = Date.now() - mtimeMs > 3000;
        if (quiet) asked = askNews(session, file, mtimeMs);
      } catch {}
      if (asked && asked.time > since) return { done: true, ...asked };
      if (!running.has(session) && quiet && !sessionInTurn(project, session)) {
        const last = listMessages(project, session, 6).filter((m) => m.role === 'assistant' && m.text).pop();
        if (last && last.time > since) return { done: true, text: oneLine(last.text).slice(0, 240), time: last.time };
        if (errors.get(session)) return { done: true, text: 'Failed: ' + errors.get(session).slice(0, 200) };
      }
      if (Date.now() > until) return { done: false };
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (key === 'GET /api/picture') return picture(q.get('id') || '');
  if (key === 'POST /api/voice') {
    const body = await readBody(req);
    // The server may have gone away by itself (the distro was stopped, or it crashed).
    if (tts.state === 'ready' && !(await ttsUp())) { tts.state = 'off'; tts.proc = null; }
    if (body.on) ttsEnsure();
    // Conversation mode in use: get dictation's speech server loading too, so the microphone doesn't wait for it.
    if (body.on) sttEnsure();
    // Turned off on the watch: unload it now and not wait for the idle time.
    else if (body.on === false) {
      if (tts.state === 'off') tts.state = 'ready'; // so a server this bridge didn't start is ended too
      ttsStop('turned off on the watch');
    }
    return { state: tts.state, error: tts.error };
  }
  if (key === 'GET /api/voices') return voiceInfo();
  if (key === 'GET /api/setup') return setupInfo();
  if (key === 'POST /api/voices') {
    const body = await readBody(req);
    return voiceSet(String(body.voice || ''), String(body.style || ''), String(body.engine || ''));
  }
  if (key === 'POST /api/speech') return speechStart((await readBody(req)).text);
  if (key === 'GET /api/speech') return speechRead(q.get('id') || '', q.get('from'));
  if (key === 'GET /api/model') {
    checkIds(q.get('project'), q.get('session'));
    if (!q.get('session')) throw httpError(400, 'Bad session');
    if (isCodex(q.get('project'))) return openCodex(q.get('project')).model(q.get('session'));
    if (isAntigravity(q.get('project'))) return openAntigravity(q.get('project')).model(q.get('session'));
    return modelInfo(q.get('project'), q.get('session'));
  }
  if (key === 'GET /api/details') {
    checkIds(q.get('project'), q.get('session'));
    if (!q.get('session')) throw httpError(400, 'Bad session');
    if (isCodex(q.get('project'))) return openCodex(q.get('project')).details(q.get('session'));
    if (isAntigravity(q.get('project'))) return openAntigravity(q.get('project')).details(q.get('session'));
    return sessionDetails(q.get('project'), q.get('session'));
  }
  if (key === 'POST /api/rename') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    if (!body.session) throw httpError(400, 'Bad session');
    if (isCodex(body.project)) return openCodex(body.project).rename(body.session, String(body.title || ''));
    if (isAntigravity(body.project)) return openAntigravity(body.project).rename(body.session, String(body.title || ''));
    return renameSession(body.project, body.session, String(body.title || ''));
  }
  // A chat's own limits on background workers, over the defaults; only for chats the bridge runs.
  if (key === 'GET /api/workers') {
    checkIds(q.get('project'), q.get('session'));
    return workersOf(q.get('session') || '');
  }
  if (key === 'POST /api/workers') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    if (!body.session) throw httpError(400, 'Bad session');
    const prefs = { ...(modelPrefs[body.session] || {}) };
    if (body.workers === null) delete prefs.workers;
    else {
      const w = body.workers || {};
      const own = {};
      if (Number.isInteger(w.max) && w.max >= 1 && w.max <= 10) own.max = w.max;
      if (['haiku', 'sonnet', 'opus', 'fable'].includes(w.model)) own.model = w.model;
      if (['low', 'medium', 'high', 'xhigh', 'max'].includes(w.effort)) own.effort = w.effort;
      prefs.workers = own;
    }
    modelPrefs[body.session] = prefs;
    try { fs.writeFileSync(MODEL_FILE, JSON.stringify(modelPrefs)); } catch {}
    return workersOf(body.session);
  }
  if (key === 'POST /api/model') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    if (!body.session) throw httpError(400, 'Bad session');
    if (isCodex(body.project) && body.watchMode !== undefined)
      return openCodex(body.project).watchMode(body.session, body.watchMode);
    if (isCodex(body.project)) return openCodex(body.project).setModel(body.session, body.model, body.effort);
    if (isAntigravity(body.project)) return openAntigravity(body.project).setModel(body.session, body.model, body.effort);
    modelLines.delete(body.session);
    // Opt a chat out of (or back into) background sessions with Remote Control. Out: its session is
    // stopped, and its next message runs the older way.
    if (typeof body.rc === 'boolean') {
      const prefs = { ...(modelPrefs[body.session] || {}) };
      if (body.rc) delete prefs.rc; else prefs.rc = false;
      modelPrefs[body.session] = prefs;
      try { fs.writeFileSync(MODEL_FILE, JSON.stringify(modelPrefs)); } catch {}
      if (!body.rc) { await rcRelease(body.session); delete rcSaved[body.session]; rcSaveFile(); }
      if (!body.model && !body.effort) return modelInfo(body.project, body.session);
    }
    return setModel(body.project, body.session, String(body.model || ''), String(body.effort || ''));
  }
  // Compacts a chat (Claude Code's /compact): its conversation so far is summed up, which frees its
  // context. Only chats the bridge runs: the command is typed into the background session. Not while
  // it works, not a project's threads, and not a session the Claude app runs.
  if (key === 'POST /api/compact') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    if (!body.session) throw httpError(400, 'Bad session');
    if (isCodex(body.project)) return openCodex(body.project).compact(body.session);
    const idx = sessionIndex();
    for (const p of idx.projects.values()) if (p.threads.some((r) => r.id === body.session)) throw httpError(400, "A project's threads are compacted in the Claude app");
    const project = body.project;
    const session = body.session;
    // A session the Claude app runs takes a /compact sent through Remote Control as a message from
    // another session, not as the command (tried: it answers it in words): only the app can.
    if (await sendRoute(session)) throw httpError(400, 'The Claude app runs this chat: compact it there');
    if (running.has(session) || sessionInTurn(project, session) || (rcRuns.get(session) || {}).turn) throw httpError(409, 'Claude is working: compact once it has finished');
    if (!rcWanted(project, session)) throw httpError(400, "This chat can't be compacted from the watch");
    console.log(`[${new Date().toISOString()}] ${session} compact asked`);
    await sendRc(project, session, '/compact', '', true);
    return { ok: true, how: 'bridge' };
  }
  if (key === 'POST /api/relay/start') return startRelay(await readBody(req));
  if (key === 'POST /api/send' || key === 'POST /api/steer') {
    const body = await readBody(req);
    checkIds(body.project, body.session);
    const text = String(body.text || '').trim();
    if (!text) throw httpError(400, 'Empty message');
    const from = relayFrom(body, text);
    const command = key === 'POST /api/send' && !from && isCodex(body.project) && /^\/steer(?:\s|$)/i.test(text);
    if (command || key === 'POST /api/steer') {
      if (from || !isCodex(body.project) || !body.session || (!command && (typeof body.turn !== 'string' || !body.turn)))
        throw httpError(400, 'Choose an active Codex turn on the watch.');
      const at = Date.now();
      const message = command ? text.slice(6).trim() : text;
      if (!message) throw httpError(400, 'Add a message after /steer.');
      await openCodex(body.project).steer(body.session, command ? null : body.turn, message);
      snippets.delete(body.session);
      return { session: body.session, at };
    }
    // Only the dedicated start route can create a relay chat.
    if (from && !body.session) throw httpError(400, 'Bad session');
    // A session the desktop app holds takes the message there: a second copy started here would
    // answer on its own, without the app's tools or anyone to approve its commands.
    // (Unless the app is on another account than the session's: see sendRoute.)
    // [at]: this clock when the message came in, for telling the reply from what was there before.
    const at = Date.now();
    if (isCodex(body.project)) {
      const session = await openCodex(body.project).send(body.session, text, from ? relayMark(from) : WATCH_MARK, false, !from && body.queue === true);
      snippets.delete(session);
      return { session, at };
    }
    if (isAntigravity(body.project)) {
      const session = await openAntigravity(body.project).send(body.session, text, from ? relayMark(from) : WATCH_MARK);
      snippets.delete(session);
      return { session, at };
    }
    return { session: await sendChat(body.project, body.session || '', text, String(body.account || ''), from), at };
  }
  throw httpError(404, 'Not found');
}

// --- The setup page: http://localhost:<port>/setup, on this computer only ---
// Edits config.json, signs claude.ai accounts in and out, shows the pairing details and restarts
// the bridge. Only a browser on this computer reaches it (loopback address, localhost Host header),
// and its changes need a header a page on another site can't send. Being on this computer is not
// proof enough, though (any program there can send a request): every setup request also needs the
// cookie that opening the page from the tray icon, or with `node bridge/start.js --setup`, hands out
// (the key in that link is read from a file only you can read; see setup-guard.js), so no token is needed.
const CONFIG_FILE = path.join(STATE_DIR, 'config.json');
const setupGuard = createSetupGuard(path.join(STATE_DIR, 'setup-key'));
process.on('exit', () => setupGuard.remove());
const SETUP_KEYS = [
  ['CUFF_HOST', '127.0.0.1', 'Use your computer’s home network IP address. 0.0.0.0 listens on all interfaces.'],
  ['CUFF_PORT', '8477', 'Listen port.'],
  ['CUFF_CLAUDE', '1', '0 disables Claude discovery and accounts. Restart after changing.'],
  ['CUFF_CLAUDE_BIN', 'claude', 'The Claude Code CLI to run.'],
  ['CUFF_MODEL', '', "Model for bridge-run sessions that have no choice of their own (empty: Claude Code's default)."],
  ['CUFF_PERMISSION_MODE', '', 'Permission mode for bridge-run chats, e.g. acceptEdits.'],
  ['CUFF_TIMEOUT_MS', '900000', 'How long the bridge waits for output before stopping a turn, in milliseconds.'],
  ['CUFF_KEEP_OPEN_MIN', '10', "Minutes to keep a chat process running after the last message."],
  ['CUFF_KEEP_OPEN_MAX', '3', 'Maximum number of chat processes to keep open.'],
  ['CUFF_RC', '1', 'Use 1 for Remote Control sessions that appear in the Claude apps. Use 0 to run a separate local process for each chat.'],
  ['CUFF_RC_IDLE_HOURS', '24', 'Hours before an idle session stops. A new message restarts it. Set to 0 to keep sessions running.'],
  ['CUFF_RELAY_RENEW', '', "Set to 1 to request a new Watch relay thread when the current one reaches its token limit."],
  ['CUFF_RELAY_RENEW_AT', '500000', 'Token limit for renewing a Watch relay thread.'],
  ['CUFF_CODEX', '0', '1 enables Codex chats. Paired devices and all approved MCP readers can read them. Restart after changing.'],
  ['CUFF_CODEX_AUTO_STEER', '0', 'Set to 1 to steer a running watch turn with a spoken or typed reply. Use /queue to wait for the next turn. Restart the bridge after changing this setting.', { label: 'Steer with watch replies' }],
  ['CUFF_CODEX_DESKTOP_QUEUE', '0', 'Set to 1 to send watch messages to open Codex chats. These messages use the desktop chat’s permissions and approval settings, including any edit access. Restart the bridge after changing this setting.', { label: 'Send to open Codex chats' }],
  ['CUFF_CODEX_APPROVALS', '0', '1 enables one-time command approvals and the per-chat workspace edit switch on the watch. Review the command before allowing it. Restart after changing.'],
  ['CUFF_CODEX_BIN', 'codex', 'Path to the Codex executable.'],
  ['CUFF_CODEX_CWD', '', 'Folder for new Codex chats (default: your home folder).'],
  ['CUFF_ANTIGRAVITY', '0', '1 enables Google Antigravity and Gemini chats. Paired devices and all approved MCP readers can read them. Restart after changing.'],
  ['CUFF_ANTIGRAVITY_DIR', '', 'Antigravity App data folder containing brain/ transcripts (default: ~/.gemini/antigravity).'],
  ['CUFF_ANTIGRAVITY_CLI_DIR', '', 'Antigravity CLI data folder containing brain/ transcripts (default: ~/.gemini/antigravity-cli).'],
  ['CUFF_ANTIGRAVITY_BIN', 'agy', 'Path to the Antigravity CLI (agy) executable (auto-detected on Windows).'],
  ['CUFF_ANTIGRAVITY_BACKEND', 'auto', 'auto prefers the Antigravity Desktop App when connected (new chats appear in the App sidebar and wake via agentapi send-message) and falls back to agy CLI; set app or cli to force one.'],
  ['CUFF_ANTIGRAVITY_MODEL', 'gemini-4-neon', 'Default Gemini model for new Antigravity chats.'],
  ['CUFF_ANTIGRAVITY_EFFORT', 'high', 'Default thinking effort for new Antigravity chats (low, medium, high, xhigh).'],
  ['CUFF_ANTIGRAVITY_CWD', '', 'Folder for new Antigravity chats (default: your home folder).'],
  ['CUFF_CLAUDE_CONFIG_DIR', '', "Folder for Claude Code logins, settings and chats. Leave blank to use CLAUDE_CONFIG_DIR or the .claude folder in your profile."],
  ['CUFF_DESKTOP_DIR', '', "Claude desktop data folder. Leave blank to detect it automatically."],
  ['CUFF_TTS_DISTRO', 'tontaube', 'WSL distro holding the speech server.'],
  ['CUFF_TTS_BITRATE', '64k', "Opus bitrate of the computer's voice: 32k, 64k, 96k or 128k."],
  ['CUFF_TTS_BUFFER_SEC', '4.8', 'How much audio to buffer for Natural (GPU). Choose 0.4 to 6.0 seconds in steps of 0.4. A longer buffer delays playback but reduces interruptions.'],
  ['CUFF_TTS_CPU_BUFFER_SEC', '6.0', 'Audio buffer for Natural (CPU). Choose 0.4 to 6.0 seconds in steps of 0.4. The CPU generates speech at roughly playback speed.'],
  ['CUFF_TTS_WATCH_LEAD_SEC', '1.5', 'How much audio the watch buffers before starting or resuming playback (0.2 to 3.5 seconds).'],
  ['CUFF_TTS_LOAD_SEC', '150', 'Seconds to wait for Natural to load on the GPU before switching to Flash.'],
  ['CUFF_TTS_IDLE_MIN', '10', 'Minutes of silence before the bridge unloads Natural from the GPU.'],
  ['CUFF_TTS_CPUS', '', "Logical CPUs of the WSL VM that the read-aloud voice's server may use, e.g. 8-15 (ranges and commas; numbered inside WSL). Empty: all. This limits which and how many vCPUs it uses; Windows still decides which cores of this computer they run on.", { label: 'Read-aloud voice: CPUs (inside WSL)', cpus: 'wsl' }],
  ['CUFF_STT_CPUS', '', 'Logical CPUs the dictation and voice-match server may use, e.g. 8-15 or 2,5,9-11, to keep it off cores busy with builds. Empty: all.', { label: 'Dictation and voice match: CPUs', cpus: 'host' }],
  ['CUFF_STT_DEVICE', '', "Leave blank to use an NVIDIA GPU when available and switch to the CPU when the GPU is busy. Set cpu or cuda to use only that device."],
  ['CUFF_STT_LOG_TEXT', '', "Set to 1 to save dictated text in stt.log for troubleshooting. By default the log contains only lengths, timings and scores."],
  ['CUFF_LOG', '', '1 prints each request the bridge receives.'],
  ['node', '', 'Node.js for start.ps1, when it is not on the PATH.'],
];
function configRead() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; }
}
const SETUP_LINK_HELP = 'The setup page opens from a link only you can get: double-click the Cuff Code icon in the notification area, or run "node bridge/start.js --setup" (Windows: "bridge\\start.ps1 -Setup") on the bridge computer. A link works once.';
function setupLocal(req) {
  const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
  // From this computer, and arrived on its loopback address: a request that came in on the network
  // listener (listen.js) is refused even when it comes from this computer's own network address.
  return listen.isLoopbackAddress(req.socket.remoteAddress) && listen.isLoopbackAddress(req.socket.localAddress)
    && ['localhost', '127.0.0.1', '[::1]'].includes(host);
}
const ACCOUNT_NAME_RE = /^[A-Za-z0-9_-]{1,32}$/;
// --email for claude auth login: fills in that address on the sign-in page, so it is that account's.
// A strict ASCII allowlist (safe.js); terminal() also passes it on in an environment variable, never
// inside script text.
function loginEmail(v) {
  const e = String(v || '').trim();
  if (!e) return '';
  if (!validEmail(e)) throw httpError(400, 'That email address does not look right (letters, digits and . _ % + - only)');
  return e;
}
// A value in a command line shown for you to run on macOS or Linux: in single quotes, so nothing in it is expanded.
const shellQuote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
// The sign-in opens in a private window of your default browser, so claude.ai asks which account
// instead of approving the one the browser is already signed in to. The CLI opens its sign-in page
// with whatever BROWSER names (the URL its only argument): this writes a small launcher for it.
// Empty when the default browser is not one whose private window is known.
function privateBrowser() {
  if (process.platform !== 'win32') return '';
  const reg = (key, value) => {
    const r = spawnSync('reg.exe', ['query', key].concat(value ? ['/v', value] : ['/ve']), { encoding: 'utf8', windowsHide: true });
    const m = /REG_(?:EXPAND_)?SZ\s+(.*)/.exec(r.stdout || '');
    return m ? m[1].trim() : '';
  };
  const prog = reg('HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', 'ProgId');
  if (!prog) return '';
  const cmd = reg('HKCR\\' + prog + '\\shell\\open\\command', '');
  const m = /^"([^"]+\.exe)"|^(\S+\.exe)/i.exec(cmd);
  const exe = m ? m[1] || m[2] : '';
  if (!exe || !fs.existsSync(exe)) return '';
  const name = path.basename(exe).toLowerCase();
  const flag = name === 'msedge.exe' ? '--inprivate' : name === 'firefox.exe' ? '-private-window'
    : ['brave.exe', 'chrome.exe', 'chromium.exe', 'vivaldi.exe', 'opera.exe'].includes(name) ? '--incognito' : '';
  if (!flag) return '';
  // The path goes into a batch file between quotes: one with a quote or a % in it is not used.
  if (/["%\r\n]/.test(exe)) return '';
  const file = path.join(STATE_DIR, 'private-browser.cmd');
  fs.writeFileSync(file, ['@echo off', 'start "" "' + exe + '" ' + flag + ' "%~1"'].join('\r\n'));
  return file;
}

// The sign-in window for `claude auth login`, with the account's own folder. Nothing but fixed text
// is in the PowerShell script: the folder, the program, the browser launcher and the email travel in
// environment variables and are read there, so no character in them (a ' or a typographic quote
// that PowerShell reads as one) can end a string and run anything.
function terminal(dir, email) {
  // A console window of its own, so the sign-in can show its link and wait for the browser. Through
  // cmd's start, so it gets a console and keyboard of its own however the bridge was started; the
  // command goes encoded (base64 has no character cmd treats specially).
  let browser = '';
  try { browser = privateBrowser(); } catch {}
  const ps = "$Host.UI.RawUI.WindowTitle = 'Cuff Code account'; $env:CLAUDE_CONFIG_DIR = $env:CUFF_LOGIN_DIR; "
    + (browser ? '$env:BROWSER = $env:CUFF_LOGIN_BROWSER; ' : '')
    + (email ? '& $env:CUFF_LOGIN_BIN auth login --email $env:CUFF_LOGIN_EMAIL' : '& $env:CUFF_LOGIN_BIN auth login')
    + "; ''; 'Done. Press Refresh on the setup page, then close this window.'";
  const enc = Buffer.from(ps, "utf16le").toString("base64");
  const env = { ...process.env, CUFF_LOGIN_DIR: dir, CUFF_LOGIN_BIN: CLAUDE_BIN, CUFF_LOGIN_BROWSER: browser, CUFF_LOGIN_EMAIL: email };
  const child = spawn("cmd.exe", ["/d /s /c start \"Cuff Code account\" powershell.exe -NoProfile -NoExit -EncodedCommand " + enc],
    { stdio: "ignore", windowsHide: true, windowsVerbatimArguments: true, env });
  child.on('error', () => {});
  child.unref();
}
// The CPU count a setting is checked against: this computer's, or the WSL VM's (not knowable before it
// runs: its .wslconfig processors= line, else this computer's).
function cpuInfo(which) {
  if (which === 'wsl') {
    const w = wslCpuCount();
    return { count: w.count, where: 'the WSL VM', note: w.source === '.wslconfig' ? 'from processors= in the .wslconfig file' : "assumed equal to this computer's (WSL uses all of them unless .wslconfig says otherwise)" };
  }
  return { count: HOST_CPUS, where: 'This PC', note: '' };
}
function cpuCheck(key, value) {
  const k = SETUP_KEYS.find((e) => e[0] === key);
  if (!k || !(k[3] || {}).cpus) throw httpError(404, 'Not a CPU setting');
  const i = cpuInfo(k[3].cpus);
  const r = cpuTools.checkCpus(value, i.count, i.where);
  return { ok: r.ok, error: r.error, info: r.info, count: i.count, text: r.text, all: r.all, note: i.note };
}
async function setupState() {
  await accountsRefresh().catch(() => {});
  const cfg = configRead();
  const known = new Set(accounts.map((a) => a.dir));
  const standby = [...accountDupes].filter(([, v]) => v.standby);
  const pending = accountDirs().filter((d) => !known.has(d) && !(accountDupes.get(d) || {}).standby).map((d) => ({ dir: d, name: path.basename(d), base: d === BASE_CONFIG, same: accountDupes.get(d) || null }));
  // One row per account, under the name of its own folder; ~/.claude only where no folder has its account.
  const rows = accounts.map((a) => {
    const own = a.base ? standby.find(([, v]) => v.org === a.org) : null;
    const dir = own ? own[0] : a.dir;
    return { name: dir === BASE_CONFIG ? "This computer's login" : path.basename(dir), email: a.email, org: a.org, dir, base: dir === BASE_CONFIG, desktop: a.base, weekly: (usageBest(a) || {}).weekly ?? -1 };
  });
  const desktopLogin = accounts.find((a) => a.base);
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
  return {
    version: BRIDGE_VERSION, candidate: BRIDGE_CANDIDATE, channel: BRIDGE_CHANNEL, apps: appsSeen, host: HOST, port: PORT, ips, platform: process.platform, node: process.version,
    tls: TLS ? { pin: TLS.pin, until: TLS.notAfter, groups: TLS_GROUPS, replaced: TLS_REPLACED } : null,
    tlsError: TLS_ERROR,
    plainRefused: plainRefused.at ? { at: plainRefused.at, from: plainRefused.from, what: plainRefused.what, remoteAt: plainRefused.remoteAt } : null,
    cpus: { host: cpuInfo('host'), wsl: cpuInfo('wsl') },
    settings: SETUP_KEYS.map(([key, def, help, extra]) => ({ key, def, help, label: (extra || {}).label || '', cpus: (extra || {}).cpus || '', value: cfg[key] === undefined ? '' : String(cfg[key]), env: key !== 'node' && process.env[key] !== undefined && cfg[key] === undefined })),
    claudeEnabled,
    codex: codex ? await codex.rows(true) : null,
    antigravity: antigravity ? { ...(await antigravity.account(true)), pluginInstalled: fs.existsSync(path.join(antigravityPluginDir(), 'hooks.json')) } : null,
    accounts: rows,
    pending,
    desktopLogin: desktopLogin ? desktopLogin.email : '',
    desktop: fs.existsSync(DESKTOP_SESSIONS),
  };
}
// What pairs the watch: a link that holds the bridge's address, token and the pin of its https key,
// whatever the address (this computer's own, or one that reaches it another way: the route is the
// user's, and the key is checked on every one). The phone app takes it (scanned from the QR code,
// pasted, or opened) and passes it on to the watch over the Wear OS link. It is as secret as the token
// itself: only this page, on this computer, shows it.
function pairingLink(url, pin) {
  return 'cuffcode://pair?url=' + encodeURIComponent(url) + '&token=' + encodeURIComponent(TOKEN) + '&pin=' + encodeURIComponent(pin);
}
function setupPairing(req) {
  const ips = [];
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) ips.push(n.address);
  const given = new URL(req.url, 'http://x').searchParams.get('url') || '';
  const url = (given || 'https://' + (ips[0] || 'THIS-COMPUTER') + ':' + PORT).trim().replace(/\/+$/, '');
  // The phone and watch take https and nothing else: a code for a plain http address would not work.
  if (/^http:\/\//i.test(url)) throw httpError(400, 'The phone and watch reach the bridge over https only: use https://' + url.slice(7));
  if (!/^https:\/\/[^\s/?#]+$/i.test(url)) throw httpError(400, 'The address should look like https://192.168.1.20:' + PORT);
  if (!TLS) throw httpError(503, 'The bridge has no https key yet (see its log): the phone and watch cannot reach it');
  const pin = TLS.pin;
  const link = pairingLink(url, pin);
  return {
    url, link, pin, svg: qrSvg(link),
    // The watch takes the same pairing link, parsed as the phone app parses it; nothing else sets its
    // bridge. adb hands the command to the watch's shell, where the link's & signs need the single
    // quotes; the double quotes around them keep those through the computer's own shell.
    adb: 'adb shell am start -n dev.cuffcode/.MainActivity --es link "\'' + link + '\'"',
  };
}
async function setupRoute(req, key) {
  if (key === 'GET /setup/state') return setupState();
  if (key === 'GET /setup/pairing') return setupPairing(req);
  if (key === 'GET /setup/cpus') { const q = new URL(req.url, 'http://x').searchParams; return cpuCheck(q.get('key') || '', q.get('value') || ''); }
  if (req.method !== 'POST') throw httpError(404, 'Not found');
  if (req.headers['x-cuff-setup'] !== '1') throw httpError(403, 'Missing header');
  const body = await readBody(req);
  if (key === 'POST /setup/settings') {
    const cfg = configRead();
    // CPU lists are checked before anything is saved: a malformed or out-of-range one is refused, with
    // its reason. One already saved and left as it is passes (the bridge copes with it; the page warns).
    for (const [k, , , extra] of SETUP_KEYS) {
      if (!(extra || {}).cpus || !(k in (body.settings || {}))) continue;
      const v = String(body.settings[k]).trim();
      if (v === String(cfg[k] === undefined ? '' : cfg[k]).trim()) continue;
      const c = cpuCheck(k, v);
      if (!c.ok) throw httpError(400, extra.label + ': ' + c.error);
    }
    for (const [k] of SETUP_KEYS) {
      if (!(k in (body.settings || {}))) continue;
      const v = String(body.settings[k]).trim();
      if (v) cfg[k] = v; else delete cfg[k];
    }
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
    return { ok: true };
  }
  if (key.startsWith('POST /setup/codex/') && codex) return codex.manage(key.split('/').pop(), body);
  if (key === 'POST /setup/antigravity/plugin') {
    if (!antigravity) throw httpError(404, 'Antigravity is disabled');
    const installed = installAntigravityPlugin({ state: STATE_DIR, start: path.join(__dirname, 'start.js') });
    return { ok: true, ...installed };
  }
  if (!claudeEnabled && key.startsWith('POST /setup/account/')) throw httpError(404, 'Claude is disabled');
  if (key === 'POST /setup/account/add') {
    const name = String(body.name || '');
    const email = loginEmail(body.email);
    if (!ACCOUNT_NAME_RE.test(name)) throw httpError(400, 'Use letters, digits, - or _ for the name');
    const dir = path.join(ACCOUNTS_DIR, name);
    fs.mkdirSync(dir, { recursive: true });
    linkProjects(dir);
    if (process.platform !== 'win32') return { ok: true, command: 'CLAUDE_CONFIG_DIR=' + shellQuote(dir) + ' claude auth login' };
    terminal(dir, email);
    return { ok: true };
  }
  if (key === 'POST /setup/account/login' || key === 'POST /setup/account/remove') {
    const dir = path.resolve(String(body.dir || ''));
    if (!accountDirs().includes(dir)) throw httpError(404, 'Unknown account folder');
    if (key.endsWith('login')) {
      const email = loginEmail(body.email);
      if (process.platform !== 'win32') return { ok: true, command: 'CLAUDE_CONFIG_DIR=' + shellQuote(dir) + ' claude auth login' };
      terminal(dir, email);
      return { ok: true };
    }
    if (dir === BASE_CONFIG || path.dirname(dir) !== ACCOUNTS_DIR) throw httpError(400, 'Only an account added here can be removed here');
    await runClaude(['auth', 'logout'], 30_000, { dir, base: false });
    // Set aside, not deleted. Its projects link goes first, so nothing can reach the real transcripts.
    const link = path.join(dir, 'projects');
    try { if (fs.lstatSync(link).isSymbolicLink()) fs.unlinkSync(link); } catch {}
    const away = path.join(STATE_DIR, 'removed-accounts');
    fs.mkdirSync(away, { recursive: true });
    fs.renameSync(dir, path.join(away, path.basename(dir) + '-' + Date.now()));
    await accountsRefresh().catch(() => {});
    return { ok: true };
  }
  if (key === 'POST /setup/restart') {
    if (process.platform !== 'win32') {
      // start.js ends this process and starts a new one, so it runs apart from this one.
      spawn(process.execPath, [path.join(__dirname, 'start.js'), '--restart'], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
      return { ok: true };
    }
    spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'start.ps1'), '-Restart'], { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
    return { ok: true };
  }
  throw httpError(404, 'Not found');
}

// --- Speech to text for the watch's voice messages (bridge/stt/server.py: Whisper on the graphics card, or the CPU
// without one; a punctuation model and the voice-match speaker model on the CPU. docs/ARCHITECTURE.md).
// Started on first use and kept running; listens only on localhost. POST /api/transcribe streams audio
// in (16 kHz mono 16-bit, as the watch records it) and lines of JSON out: {partial} as you speak, then
// {text} or {error}. The phone app relays it to and from the watch.
const STT_PORT = Number(process.env.CUFF_STT_PORT || 8791);
const stt = { state: 'off', proc: null, error: '', foreignUntil: 0 }; // off | starting | ready
// The speech server's code is this version's (stt/server.py); its Python environment and downloaded models are
// in the speech home, which a release install keeps outside the version folders so that every update finds
// them (releases.js, speechHome). The server is told where it is (CUFF_STT_HOME) for its models.
const STT_HOME = speechHome(__dirname);
const STT_PY = path.join(STT_HOME, '.venv', 'Scripts', 'python.exe');
const STT_SERVER = path.join(__dirname, 'stt', 'server.py');

function sttUp() {
  return new Promise((resolve) => {
    const s = net.connect(STT_PORT, '127.0.0.1');
    s.setTimeout(800);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}

// The key of the speech server's current start. Every connection to it carries proof that the sender
// knows it (so a program that merely runs on this computer can't send audio or replace the voiceprint),
// and it proves the same to us. A new key is made each time the bridge starts the server; it is kept
// in stt-secret (this folder, only you can read it) so a later bridge can talk to the server this one
// left running. A missing or unreadable file makes a new key, and the server that doesn't know it is
// started again.
const STT_SECRET_FILE = path.join(STATE_DIR, 'stt-secret');
let sttSecret = '';
function sttSecretNew() {
  sttSecret = crypto.randomBytes(24).toString('hex');
  try { fs.writeFileSync(STT_SECRET_FILE, sttSecret + '\n', { mode: 0o600 }); try { fs.chmodSync(STT_SECRET_FILE, 0o600); } catch {} } catch (e) { console.log('Could not write ' + STT_SECRET_FILE + ': ' + e.message); }
  return sttSecret;
}
function sttKey() {
  if (sttSecret) return sttSecret;
  try { const s = fs.readFileSync(STT_SECRET_FILE, 'utf8').trim(); if (/^[0-9a-f]{32,}$/.test(s)) return (sttSecret = s); } catch {}
  return sttSecretNew();
}
const sttProof = (label, value) => crypto.createHmac('sha256', sttKey()).update(label + ':' + value).digest('hex');
/** What goes in the first line of every connection to the speech server: the time and the proof of the key for it. */
const sttSign = () => { const ts = Date.now(); return { ts, auth: sttProof('cuff-code-stt', ts) }; };
const sameText = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// The most audio one voice message may carry (16 kHz, 16-bit): twenty minutes, far more than dictation
// ever is. The speech server has the same limit; this one stops it at the door.
const STT_MAX_BYTES = 20 * 60 * 16000 * 2;

// Which speech server is listening: { pid, stamp (its server.py's time when it started), verified }, or
// null from one that doesn't say. [verified]: it proved it knows the key (so it is the server this
// bridge, or an earlier one on this computer, started), not just something that answers on the port.
function sttHello() {
  return new Promise((resolve) => {
    let out = '';
    const nonce = crypto.randomBytes(8).toString('hex');
    const s = net.connect(STT_PORT, '127.0.0.1');
    const done = (v) => { clearTimeout(timer); s.destroy(); resolve(v); };
    const timer = setTimeout(() => done(null), 1500);
    s.once('connect', () => s.write(JSON.stringify({ hello: true, nonce, ...sttSign() }) + '\n'));
    s.on('data', (d) => {
      out += d;
      if (!out.includes('\n')) return;
      try {
        const j = JSON.parse(out.split('\n')[0]);
        if (!Number.isInteger(j.pid)) return done(null);
        done({ ...j, verified: typeof j.proof === 'string' && sameText(j.proof, sttProof('server', nonce)) });
      } catch { done(null); }
    });
    s.once('error', () => done(null));
    s.once('close', () => done(null));
  });
}

// The process listening on the speech port, when it is a Python one (Windows; 0 when not found).
function sttListenerPid() {
  if (process.platform !== 'win32') return 0;
  try {
    const r = spawnSync('netstat', ['-ano', '-p', 'TCP'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    const m = new RegExp('^\\s*TCP\\s+127\\.0\\.0\\.1:' + STT_PORT + '\\s+\\S+\\s+LISTENING\\s+(\\d+)', 'm').exec(r.stdout || '');
    const pid = m ? Number(m[1]) : 0;
    if (!pid) return 0;
    const t = spawnSync('tasklist', ['/FI', 'PID eq ' + pid, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
    return /python/i.test(t.stdout || '') ? pid : 0;
  } catch { return 0; }
}

// Whether process [pid] was started on this bridge's own stt/server.py (its command line names it):
// the only other way, besides proving the key, that a listener on the speech port counts as ours.
// A program that merely listens there, and says any process number it likes, is not.
function sttIsOurs(pid) {
  if (process.platform !== 'win32' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
    const plain = (s) => String(s).toLowerCase().replace(/\//g, '\\');
    const cmd = plain(r.stdout || '');
    if (cmd.includes(plain(STT_SERVER))) return true;
    // After an update the server left running is the previous version's: <root>\versions\<v>\bridge\stt\server.py.
    const root = releaseRootOf(__dirname);
    return !!root && cmd.includes(plain(path.join(root, 'versions') + path.sep)) && /\\versions\\\d+\.\d+\.\d+\\bridge\\stt\\server\.py/.test(cmd);
  } catch { return false; }
}

// A speech server an earlier bridge left running is kept (it is loaded, so dictation starts at
// once) when it proves it knows the key, unless server.py has changed since it started or it has
// another CPU list than the setting now says: then it is ended and a new one started, so an update
// takes effect. One that doesn't prove the key (from before this check, or lost its key file) is
// ended only if its process verifiably runs this bridge's server.py. Anything else on the port is
// left alone. Answers 'keep', 'replaced' or 'foreign' (not ours: not touched, not used).
async function sttReplaceOld() {
  let stamp = 0;
  try { stamp = fs.statSync(STT_SERVER).mtimeMs; } catch {}
  const hello = await sttHello();
  const current = hello && stamp && Math.abs(hello.stamp * 1000 - stamp) < 2000 && (hello.cpus || '') === STT_PIN.text;
  if (hello && hello.verified && (current || !stamp)) return 'keep';
  let pid = 0;
  if (hello && hello.verified) pid = hello.pid; // it knows the key: the number it gave is its own
  else { const owner = sttListenerPid(); if (owner && sttIsOurs(owner)) pid = owner; }
  if (!pid) return 'foreign';
  console.log(`[${new Date().toISOString()}] the speech server (process ${pid}) is from before an update or a setting change: starting it again`);
  try { process.kill(pid); } catch { return 'foreign'; }
  for (let i = 0; i < 20 && (await sttUp()); i++) await new Promise((r) => setTimeout(r, 250));
  return 'replaced';
}

async function sttEnsure() {
  if (stt.state === 'ready' && (await sttUp())) return true;
  if (stt.state === 'starting') return false;
  // Something foreign on the port is not looked at again for a minute (the look takes a second or two).
  if (Date.now() < stt.foreignUntil && (await sttUp())) return false;
  if (await sttUp()) { // left running by an earlier bridge
    stt.state = 'starting'; // one look at a time
    let result = 'foreign';
    try { result = await sttReplaceOld(); } catch {}
    stt.state = 'off';
    if (result === 'keep') { stt.error = ''; stt.state = 'ready'; return true; }
    if (result === 'foreign') {
      stt.error = `Something other than the speech server is listening on port ${STT_PORT}: stop it, or set CUFF_STT_PORT to another port`;
      stt.foreignUntil = Date.now() + 60_000;
      return false;
    }
  }
  if (!fs.existsSync(STT_PY)) { stt.error = 'Speech to text is not set up (no ' + path.join(STT_HOME, '.venv') + ': install.ps1 -Dictation)'; return false; }
  stt.state = 'starting';
  stt.error = '';
  // Given the list as it fits this computer (empty: all), so the server needs no warning of its own,
  // and the key of this start.
  const proc = spawn(STT_PY, [STT_SERVER], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: withTelemetryOff({ ...process.env, CUFF_STT_HOME: STT_HOME, CUFF_STT_CPUS: STT_PIN.text, CUFF_STT_SECRET: sttSecretNew() }) });
  stt.proc = proc;
  proc.stdout.on('data', (d) => { if (String(d).includes('ready on')) stt.state = 'ready'; });
  proc.stderr.on('data', () => {});
  // Could not start at all (the program is missing, no permission): said, not a crash of the bridge.
  proc.on('error', (e) => { if (stt.proc === proc) { stt.proc = null; stt.state = 'off'; stt.error = 'The speech server could not start: ' + e.message; console.log(`[${new Date().toISOString()}] ${stt.error}`); } });
  proc.on('exit', (code) => { if (stt.proc === proc) { stt.proc = null; stt.state = 'off'; console.log(`[${new Date().toISOString()}] speech server exited (${code})`); } });
  return false;
}

/**
 * Whether an upload to /api/transcribe is a voice sample (for the voiceprint) rather than a message.
 * [marker]: its `sample` query value. A watch that knows it says so on every upload: "1" is a sample, "0"
 * a message, whatever else was asked. An older watch says nothing: then it is a sample only right after
 * POST /api/voicematch {record} ([armed]), as before.
 */
function sttIsSample(marker, armed) {
  if (marker === '1') return true;
  if (marker === '0') return false;
  return !!armed;
}

/** Pipes one voice message through to the speech server and its answers back, both as they come. */
async function sttStream(req, res) {
  for (let i = 0; i < 40 && !(await sttEnsure()) && Date.now() >= stt.foreignUntil; i++) await new Promise((r) => setTimeout(r, 500));
  if (stt.state !== 'ready') throw httpError(503, stt.error || 'The speech server is starting');
  const sock = net.connect(STT_PORT, '127.0.0.1');
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
  res.flushHeaders();
  sock.setNoDelay(true);
  // First line: the settings for this message (seconds of quiet that end a sentence, voice match), or,
  // right after the watch asked to record your voice, that this is the sample for the voiceprint.
  const params = new URL(req.url, 'http://x').searchParams;
  const pause = Math.min(Math.max(Number(params.get('pause')) || 2, 0.5), 10);
  const enrolling = sttIsSample(params.get('sample'), Date.now() < voiceMatch.enrollUntil);
  voiceMatch.enrollUntil = 0;
  sock.write(JSON.stringify({ ...(enrolling ? { enroll: true, file: VOICEPRINT_FILE } : { pause, match: voiceMatchInfo().on, level: voiceMatch.level }), ...sttSign() }) + '\n');
  if (enrolling) {
    // A sample's answer is "saved" or an error, never words. Saved: voice match goes on, as that's what the
    // sample was recorded for. Not saved: said once in this log, so a refused speaker model is not missed.
    let answer = '';
    sock.on('data', (d) => {
      if (answer.length < 4096) answer += String(d);
      if (String(d).includes('"saved"')) { try { voiceMatchSet(true); } catch {} }
    });
    sock.on('end', () => {
      let reply = null;
      try { reply = JSON.parse(answer.split('\n')[0]); } catch {}
      if (reply && reply.error) console.log(`[${new Date().toISOString()}] ERROR voice match: the voice sample was not saved: ${reply.error}`);
    });
  }
  req.pipe(sock); // ends (half-closes) the socket when the audio ends
  sock.pipe(res);
  // A message longer than any dictation: ended with an error, not passed on without end.
  let audioBytes = 0;
  req.on('data', (d) => {
    audioBytes += d.length;
    if (audioBytes <= STT_MAX_BYTES || res.writableEnded) return;
    req.unpipe(sock);
    sock.destroy();
    res.end(JSON.stringify({ error: 'That is more audio than one message can hold (20 minutes)' }) + '\n', () => req.socket.destroy());
  });
  const stop = () => { sock.destroy(); };
  req.on('aborted', stop);
  res.on('close', stop);
  sock.on('error', () => { if (!res.writableEnded) res.end(JSON.stringify({ error: 'The speech server stopped' }) + '\n'); });
}

// Voice match: the speech server keeps only your voice (a small speaker model on the CPU checks each
// half second against a voiceprint), so people talking nearby aren't written down and don't count as
// you talking for the watch's silence timers. Turned on from the watch, after recording a sample.
const VOICE_MATCH_FILE = path.join(STATE_DIR, 'voicematch.json');
const VOICEPRINT_FILE = path.join(STATE_DIR, 'voiceprint.npy');
// level: how alike to the voiceprint speech must be to count as you (lower lets more through).
const VOICE_MATCH_LEVELS = [0.55, 0.45, 0.38, 0.30]; // Strict, Normal, Loose, Very loose
const voiceMatch = { on: false, level: 0.45, enrollUntil: 0 };
try {
  const saved = JSON.parse(fs.readFileSync(VOICE_MATCH_FILE, 'utf8'));
  voiceMatch.on = !!saved.on;
  if (VOICE_MATCH_LEVELS.includes(saved.level)) voiceMatch.level = saved.level;
} catch {}
const voiceMatchInfo = () => ({ on: voiceMatch.on && fs.existsSync(VOICEPRINT_FILE), enrolled: fs.existsSync(VOICEPRINT_FILE), level: voiceMatch.level, levels: VOICE_MATCH_LEVELS });
const voiceMatchSave = () => { try { fs.writeFileSync(VOICE_MATCH_FILE, JSON.stringify({ on: voiceMatch.on, level: voiceMatch.level })); } catch {} };

function voiceMatchSet(on) {
  if (on && !fs.existsSync(VOICEPRINT_FILE)) throw httpError(400, 'Record your voice first');
  voiceMatch.on = !!on;
  voiceMatchSave();
  return voiceMatchInfo();
}

/**
 * POST /api/voicematch: {on} turns it on or off; {level} sets the strictness (one of VOICE_MATCH_LEVELS); {record: true} makes the next voice message (within
 * two minutes) the sample your voiceprint is made from, for an upload that doesn't say what it is (see sttIsSample). The sample comes the usual way, through the
 * phone, which only carries small requests otherwise.
 */
function voiceMatchPost(body) {
  if (body.record) {
    voiceMatch.enrollUntil = Date.now() + 120_000;
    sttEnsure();
    return voiceMatchInfo();
  }
  if (body.level !== undefined) {
    if (!VOICE_MATCH_LEVELS.includes(Number(body.level))) throw httpError(400, 'Unknown strictness');
    voiceMatch.level = Number(body.level);
    voiceMatchSave();
    return voiceMatchInfo();
  }
  return voiceMatchSet(body.on);
}

// ---- Sync: the bridge watches, the watch waits ----
// The watch does not ask again and again. It says once what it shows (POST /api/sync), and the
// bridge, which is on mains power, does the looking: it reads those same GET answers itself, as
// often as each kind is worth, and answers the held request only when one of them changed.
//   body: { focus: [{path, v}], rest: [{path, v}], every, hold, active }
//   focus: what is on the screen now, looked at as fast as its kind allows (a chat: under a second).
//   rest:  what should be ready when a screen opens, looked at every `every` seconds (10-600).
//   v:     the version the watch already has of that path ('' for none), as with ?v= on a GET.
//   hold:  how long to keep the request open with nothing to say (seconds, up to 300).
//   answer: { changed: [{path, v, data}], time }. A chat the watch already has comes as what to
//           keep of it and what is new: {path, v, base, data (without messages), messages: {drop,
//           keep, tail}}: drop that many from the front of the base's messages, keep the next
//           `keep`, add `tail`. A path that fails: {path, v, error, status}.
// The phone holds this for the watch (or the watch itself, on direct Wi-Fi) and hands on only what
// came back, so a watch with nothing new to show hears nothing.
const SYNC_PATHS = /^\/api\/(home|usage|project|projects|sessions|messages|tasks|helpers|archived|permissions|settings|voicematch)(\?[\x21-\x7e]*)?$/;
const syncSeen = new Map(); // path -> { at, v, data, failed, run }
const syncOld = new Map(); // path#v -> a chat's answer, to say what changed since
// How often a path is worth reading, by what reading it costs here and how fast it moves.
function syncGap(p) {
  const kind = p.slice(5).split('?')[0];
  if (kind === 'messages' || kind === 'tasks') return 700;
  if (kind === 'helpers' || kind === 'permissions') return 3000;
  if (kind === 'project') return 8000;
  // On the screen, the home list is looked at often: that a chat has finished should show soon.
  // It costs the watch nothing, since only a list that reads differently is sent (see syncVersion).
  if (kind === 'home') return 5000;
  if (kind === 'sessions') return 15_000;
  if (kind === 'usage') return 60_000;
  return 30_000;
}
const syncHash = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 16);
// The version of an answer: what the watch names to say which one it holds. The home list's leaves
// out what the watch doesn't show: the seconds of when each chat was last written to (it shows
// minutes; a chat at work writes all the time), and when the usage figures were read (reading the
// same figures again is not news). The list would otherwise count as changed, and be sent, at
// nearly every look.
function syncVersion(p, data) {
  if (p.split('?')[0] !== '/api/home') return syncHash(data);
  return syncHash(data
    .replace(/"(updated|resets)":(\d+)/g, (m, k, n) => '"' + k + '":' + Math.floor(Number(n) / 60_000))
    .replace(/"at":\d+,?/g, ''));
}
// The answer a GET of this path gives now, read once for everyone who waits on it and no more
// often than maxAge.
function syncRead(p, maxAge) {
  const c = syncSeen.get(p);
  if (c && c.run) return c.run;
  if (c && Date.now() - c.at < maxAge) return Promise.resolve(c);
  const run = (async () => {
    // Not before this call has noted the read as under way (below): a read that needs no waiting
    // (the home list) would otherwise finish first, and its answer be overwritten by that note,
    // which then stood for good: the home list was never read again.
    await null;
    let data;
    let v;
    let failed = false;
    try {
      // The home list is read as it is: looking through a project's relay thread for news (which a
      // GET of it sets off, and which can cost a turn) is for when someone opens the watch, see syncWait.
      const payload = p.split('?')[0] === '/api/voicematch' ? voiceMatchInfo() : p === '/api/home' ? await listHome()
        : await route({ method: 'GET', url: p, headers: {} });
      data = JSON.stringify(payload);
      v = syncVersion(p, data);
    } catch (e) {
      if (!e.status) console.error(e);
      failed = true;
      data = JSON.stringify({ error: e.status ? e.message : 'Bridge error', status: e.status || 500 });
      v = 'e' + syncHash(data).slice(1);
    }
    const next = { at: Date.now(), v, data, failed, run: null };
    syncSeen.delete(p);
    syncSeen.set(p, next);
    while (syncSeen.size > 80) syncSeen.delete(syncSeen.keys().next().value);
    if (!failed && p.startsWith('/api/messages')) {
      syncOld.set(p + '#' + v, data);
      while (syncOld.size > 40) syncOld.delete(syncOld.keys().next().value);
    }
    return next;
  })();
  syncSeen.set(p, { ...(c || { at: 0, v: '', data: '', failed: false }), run });
  return run;
}
function syncItem(p, c, had) {
  if (c.failed) return { path: p, v: c.v, ...JSON.parse(c.data) };
  const data = JSON.parse(c.data);
  const old = had && syncOld.get(p + '#' + had);
  if (old && Array.isArray(data.messages) && data.messages.length) {
    const was = JSON.parse(old).messages.map((m) => JSON.stringify(m));
    const now = data.messages.map((m) => JSON.stringify(m));
    const drop = was.indexOf(now[0]);
    let keep = 0;
    if (drop >= 0) while (keep < now.length && drop + keep < was.length && was[drop + keep] === now[keep]) keep++;
    if (keep > 0) {
      const tail = data.messages.slice(keep);
      delete data.messages;
      return { path: p, v: c.v, base: had, data, messages: { drop, keep, tail } };
    }
  }
  return { path: p, v: c.v, data };
}
async function syncWait(req, body) {
  const list = (x, focus) => (Array.isArray(x) ? x : []).slice(0, 24)
    .filter((i) => i && typeof i.path === 'string' && i.path.length < 300 && SYNC_PATHS.test(i.path))
    .map((i) => ({ path: i.path, v: String(i.v || ''), focus, due: 0 }));
  const items = [...list(body.focus, true), ...list(body.rest, false)];
  const every = Math.min(Math.max(Number(body.every) || 30, 10), 600) * 1000;
  const until = Date.now() + Math.min(Math.max(Number(body.hold) || 0, 0), 300) * 1000;
  // Someone is looking at the watch: what the app knows of the chats is kept fresh meanwhile.
  if (body.active || items.some((i) => i.focus)) {
    if (RC_ON && Date.now() - askedAt > 120_000 && Date.now() - rcAt > 15_000 && Object.keys(rcSaved).length) rcRefresh();
    askedAt = Date.now();
  }
  if (body.active && items.some((i) => i.focus && i.path === '/api/home')) { try { relayPrefetch(); } catch {} }
  let gone = false;
  let wake = null;
  const closed = () => { gone = true; if (wake) wake(); };
  req.socket.once('close', closed);
  // What is on the screen is waited for; the rest is read alongside and answered when it is in,
  // so a slow read of something not shown never holds up what is.
  const look = (i) => {
    const gap = i.focus ? syncGap(i.path) : Math.max(syncGap(i.path), every);
    i.run = syncRead(i.path, gap * 0.8).then((c) => {
      i.run = null;
      i.due = c.at + gap;
      i.got = c;
      if (wake) wake();
    });
  };
  try {
    for (;;) {
      for (const i of items) if (!i.run && i.due <= Date.now()) look(i);
      await Promise.all(items.filter((i) => i.focus && i.run).map((i) => i.run));
      const changed = items.filter((i) => i.got && i.got.v !== i.v);
      if (changed.length || gone || Date.now() >= until || !items.length) {
        return { changed: changed.map((i) => syncItem(i.path, i.got, i.v)), time: Date.now() };
      }
      if (items.some((i) => i.focus)) askedAt = Date.now();
      const next = Math.min(until, ...items.filter((i) => !i.run).map((i) => i.due));
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, Math.max(150, next - Date.now()));
        wake = () => { clearTimeout(timer); resolve(); };
      });
      wake = null;
    }
  } finally {
    req.socket.removeListener('close', closed);
  }
}

// What this computer's own tools ask for, the one thing plain http is for (and only from this computer:
// plainAllowed): the setup page (start.js, the tray icon), the hook's "are you the bridge?" and its
// permission question (hooks/permission-request.js), and doctor.js's identity check. The app API (all
// the phone and watch use) is https only, from anywhere: a request for it over plain http, even from
// this computer (a tunnel or proxy pointed at http://localhost), gets 426 and is never read.
function localTool(method, at) {
  return at === '/setup' || at.startsWith('/setup/') || (method === 'GET' && at === '/api/identity') || (method === 'POST' && at === '/api/permission/ask');
}

// One handler for every listener (see listen.js: a specific network address as the host adds 127.0.0.1).
const requestHandler = async (req, res) => {
  let status = 200;
  let payload;
  try {
    const at = new URL(req.url, 'http://x').pathname;
    if (!req.socket.encrypted && !localTool(req.method, at)) {
      noteRefused(req.socket.remoteAddress, 'the app API over plain http');
      status = 426;
      res.setHeader('Upgrade', 'TLS/1.2, HTTP/1.1');
      res.setHeader('Connection', 'close');
      throw httpError(426, PLAIN_REFUSED);
    }
    if (at === '/setup' || at.startsWith('/setup/')) {
      if (!setupLocal(req)) throw httpError(403, 'Open the setup page on the bridge computer itself, from the tray icon or with: node bridge/start.js --setup');
      // The link from the tray icon (or start.js --setup) carries the key once: it is traded for the
      // cookie, and the page opens without the key in its address.
      const key = at === '/setup' && req.method === 'GET' ? new URL(req.url, 'http://x').searchParams.get('key') : null;
      if (key !== null) {
        const id = setupGuard.redeem(key);
        if (!id) throw httpError(403, SETUP_LINK_HELP);
        const html = Buffer.from('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/setup"><title>Cuff Code setup</title><a href="/setup">Open the setup page</a>');
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Set-Cookie': setupGuard.setCookie(id), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end(html);
        return;
      }
      if (!setupGuard.allowed(req)) {
        if (at !== '/setup' || req.method !== 'GET') throw httpError(403, SETUP_LINK_HELP);
        const html = Buffer.from('<!doctype html><meta charset="utf-8"><title>Cuff Code setup</title><body style="font:16px system-ui;max-width:34em;margin:3em auto;padding:0 1em"><h1>Cuff Code setup</h1><p>' + SETUP_LINK_HELP + '</p>');
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Cache-Control': 'no-store' });
        res.end(html);
        return;
      }
      if (at === '/setup') {
        const html = fs.readFileSync(path.join(__dirname, 'setup.html'));
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': html.length, 'Content-Security-Policy': "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'" });
        res.end(html);
        return;
      }
      payload = await setupRoute(req, req.method + ' ' + at);
    } else if (at === '/api/identity' && req.method === 'GET') {
      // Before a hook hands over the token it asks: are you the bridge? The answer proves it knows the
      // token (an HMAC of the caller's own challenge) without saying it, so a program that took the
      // port while the bridge was down can't collect tokens.
      const challenge = new URL(req.url, 'http://x').searchParams.get('challenge') || '';
      if (!/^[0-9a-f]{16,64}$/.test(challenge)) throw httpError(400, 'Bad challenge');
      payload = { proof: crypto.createHmac('sha256', TOKEN).update('cuff-code-bridge:' + challenge).digest('hex') };
    } else {
    if (!authorized(req)) throw httpError(401, 'Bad token');
    if (at === '/api/codex/inbox' && req.method === 'POST') {
      const inbox = codex?.get('openai.codex').inbox;
      if (!inbox || !setupLocal(req)) throw httpError(404, 'Inbox unavailable');
      const body = await readBody(req, 2048);
      if (body.op === 'notice') payload = inbox.notice(body.thread, body.turn);
      else if (body.op === 'take') payload = await inbox.take(body.offer);
      else if (body.op === 'ack') payload = inbox.acknowledge(body.receipt);
      else throw httpError(400, 'Unknown inbox operation');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (at === '/api/antigravity/register' && req.method === 'POST') {
      if (!antigravity || !setupLocal(req)) throw httpError(404, 'Antigravity unavailable');
      const body = await readBody(req, 8192);
      payload = antigravity.register(body);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (at === '/api/antigravity/inbox' && req.method === 'POST') {
      if (!antigravity || !setupLocal(req)) throw httpError(404, 'Antigravity inbox unavailable');
      const body = await readBody(req, 4096);
      payload = antigravity.inboxHandle(body);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
      return;
    }
    noteApps(req.headers);
    // CUFF_LOG=1 prints each request, to see what the watch asks for and how often.
    if (process.env.CUFF_LOG === '1') console.log(`[${new Date().toISOString()}] ${req.method} ${String(req.url).slice(0, 90)}`);
    // The watch or phone is in use (the held push request and the hook's asks are not that).
    if (at !== '/api/push' && at !== '/api/sync' && !at.startsWith('/api/permission')) {
      if (RC_ON && Date.now() - askedAt > 120_000 && Date.now() - rcAt > 15_000 && Object.keys(rcSaved).length) rcRefresh();
      askedAt = Date.now();
    }
    if (at === '/api/transcribe' && req.method === 'POST') { await sttStream(req, res); return; }
    if (at === '/api/sync' && req.method === 'POST') payload = await syncWait(req, await readBody(req, 256 * 1024));
    else if (at === '/api/voicematch' && req.method === 'POST') payload = voiceMatchPost(await readBody(req));
    else if (at === '/api/voicematch') payload = voiceMatchInfo();
    else
    if (at === '/api/transcribe/ready') { sttEnsure(); payload = { ready: stt.state === 'ready', state: stt.state, error: stt.error }; }
    else payload = await route(req);
    }
  } catch (e) {
    status = e.status || 500;
    payload = { error: e.status ? e.message : 'Bridge error' };
    if (status === 426) payload.https = true;
    if (!e.status) console.error(e);
  }
  let data = JSON.stringify(payload);
  // A GET that names the version it already has (?v=, empty the first time) gets the answer marked
  // with its version, or just {same} when nothing changed: the watch asks for a chat every few
  // seconds while Claude works, over Bluetooth, and most answers are the one it already has.
  if (status === 200 && req.method === 'GET' && data.length > 2 && data[0] === '{') {
    const had = new URL(req.url, 'http://x').searchParams.get('v');
    if (had !== null) {
      const v = syncVersion(req.url, data);
      data = had === v ? '{"same":true,"v":"' + v + '"}' : '{"v":"' + v + '",' + data.slice(1);
    }
  }
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
};
// Both protocols on the one port (listen.js): https for anyone, with the bridge's own certificate;
// plain http only from this computer, and there only for its own tools (localTool). Nothing else
// changes for a request: the same handler and the same token check.
const TLS_GROUPS = listen.tlsGroups((groups) => { try { tls.createSecureContext({ ecdhCurve: groups }); return true; } catch { return false; } });
const plainServer = http.createServer(requestHandler);
// Session tickets (Node's default) let a phone that comes back resume without the full handshake.
// A handshake gets HANDSHAKE_MS (10 s, not Node's 120): a phone on a slow network completes it in well under that.
const tlsOptions = () => ({ key: TLS.key, cert: TLS.cert, minVersion: 'TLSv1.2', ecdhCurve: TLS_GROUPS });
const secureServer = TLS ? https.createServer({ ...tlsOptions(), handshakeTimeout: listen.HANDSHAKE_MS }, requestHandler) : null;
// The certificate is renewed (same key, same pin) at each start, and checked once a day while the
// bridge runs: a bridge that runs for years keeps a certificate in date.
if (secureServer) {
  setInterval(() => {
    try {
      const r = tlsCert.renewCert(STATE_DIR, TLS.key);
      if (!r.renewed) return;
      TLS.cert = r.cert;
      TLS.notAfter = r.notAfter;
      secureServer.setSecureContext(tlsOptions());
      console.log(`[${new Date().toISOString()}] Made a new https certificate for the same key: the pin, and paired phones, are unchanged.`);
    } catch (e) { console.error(`[${new Date().toISOString()}] Could not renew the https certificate: ${e.message}`); }
  }, 24 * 60 * 60 * 1000).unref();
}
// The phone and watch ask every few seconds while Claude works. A connection kept open between those
// requests saves a TCP and TLS handshake each time (Node's default closes it after 5 seconds idle).
if (secureServer) secureServer.keepAliveTimeout = 65_000;
const PLAIN_REFUSED = 'The bridge uses https now: pair the watch again (scan the code on the bridge\'s setup page with the phone app).';
// The last refusal, for the setup page; [remoteAt] is when one last came from another machine (an
// app from before https, which sent its token in plain http with it: the setup page says to change
// the token). Each address is logged at most once every ten minutes, and the log of that is pruned.
const plainRefused = { at: 0, from: '', what: '', remoteAt: 0, log: listen.refusalLog() };
function noteRefused(address, what) {
  const from = String(address || '').replace(/^::ffff:/, '');
  const now = Date.now();
  plainRefused.at = now;
  plainRefused.from = from;
  plainRefused.what = what;
  if (!listen.isLoopbackAddress(address)) plainRefused.remoteAt = now;
  if (plainRefused.log.shouldLog(from, now)) {
    console.log(`[${new Date(now).toISOString()}] Refused ${what} from ${from}: the phone and watch use https, held to this bridge's key. Pair the watch again (setup page, Pair the watch)` + (listen.isLoopbackAddress(address) ? '; a tunnel or proxy on this computer must pass https through to the bridge, not send it plain http.' : '. An app from before https sends its token in plain http with that request: once the apps are updated, change the token (delete the token file in the state folder, restart the bridge) and pair again.'));
  }
}
// Plain http from another machine: answered without reading a byte of the request.
function refusePlain(socket) {
  noteRefused(socket.remoteAddress, 'plain http');
  const body = JSON.stringify({ error: PLAIN_REFUSED, https: true });
  // Answered and closed within a fixed time, whatever the client keeps sending (listen.refuse).
  listen.refuse(socket, 'HTTP/1.1 426 Upgrade Required\r\nUpgrade: TLS/1.2, HTTP/1.1\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ' + Buffer.byteLength(body) + '\r\n\r\n' + body);
}
const plainAllowed = (socket) => listen.isLoopbackAddress(socket.remoteAddress);
const listener = () => listen.sniffing({ plain: plainServer, secure: secureServer, plainAllowed, refusePlain });
const server = listener();

// The setup page, the permission hook, the tray icon and start.js use 127.0.0.1: when the host is one
// specific network address, the bridge listens there too. If that fails the bridge carries on with the
// network listener (the phone and watch still work) and says what is missing.
let loopbackServer = null;
if (listen.needsLoopbackListener(HOST)) {
  loopbackServer = listener();
  loopbackServer.on('error', (e) => console.log(`[${new Date().toISOString()}] Could not also listen on 127.0.0.1:${PORT} (${e.code || e.message}): the setup page, the permission hook and the tray icon will not reach the bridge`));
  loopbackServer.listen(PORT, '127.0.0.1', () => console.log(`Also listening on 127.0.0.1:${PORT} (for this computer's setup page, hook and tray icon)`));
}

server.listen(PORT, HOST, () => {
  console.log(`Cuff Code bridge ${BRIDGE_VERSION}${BRIDGE_CANDIDATE ? '-' + BRIDGE_CANDIDATE : ''} listening on ${HOST}:${PORT}: ` + (TLS ? 'https for the phone and watch' : 'no https (see above), so not for the phone and watch') + ', plain http for this computer\'s own tools');
  console.log(`Setup page (on this computer): double-click the tray icon, or run: node bridge/start.js --setup`);
  // For the plugin's hooks (hooks/run-node.sh): the Node to run them with when a session's PATH has none.
  try { fs.writeFileSync(path.join(STATE_DIR, 'node-path'), process.execPath.replace(/\\/g, '/') + '\n'); } catch {}
  // For start.js (macOS, Linux): which process to stop.
  const pidFile = path.join(STATE_DIR, 'bridge.pid');
  try { fs.writeFileSync(pidFile, String(process.pid)); } catch {}
  process.on('exit', () => { try { if (fs.readFileSync(pidFile, 'utf8').trim() === String(process.pid)) fs.unlinkSync(pidFile); } catch {} });
  // For update.js: which copy runs (its health check after a restart, and so that it never deletes the running version).
  const runningFile = path.join(STATE_DIR, 'running.json');
  try { fs.writeFileSync(runningFile, JSON.stringify({ pid: process.pid, version: BRIDGE_VERSION, candidate: BRIDGE_CANDIDATE, channel: BRIDGE_CHANNEL, dir: __dirname }) + '\n'); } catch {}
  process.on('exit', () => { try { if (JSON.parse(fs.readFileSync(runningFile, 'utf8')).pid === process.pid) fs.unlinkSync(runningFile); } catch {} });
  // The icon in the notification area: shows the bridge runs, opens the setup page. CUFF_TRAY=0 turns it off.
  if (process.platform === "win32" && process.env.CUFF_TRAY !== "0") {
    try {
      spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-File", path.join(__dirname, "tray.ps1"), "-BridgePid", String(process.pid), "-Port", String(PORT), "-StateDir", STATE_DIR],
        { stdio: "ignore", windowsHide: true }).on("error", (e) => console.log("No tray icon: " + e.message)).unref();
    } catch (e) { console.log("No tray icon: " + e.message); }
  }
  // The token itself stays out of the log: it is in ~/.cuffcode/token, and the setup page shows the pairing code.
  console.log(`Access token: in ${path.join(STATE_DIR, 'token')}. To pair the watch, scan the pairing code on the setup page with the phone app.`);
});

#!/usr/bin/env node
// Restarts Claude Code's background services, the bridge, and the background sessions that were up,
// from outside any session. Use it when you need fresh services (a changed PATH, an updated plugin's
// hooks) and especially when the request comes from a background session itself: such a session
// runs inside the service it would stop, so `claude daemon stop` from there ends the session before
// it can start anything again, and nothing starts it again for it.
//
//   node bridge/restart-sessions.js              do it in the background and return at once
//   node bridge/restart-sessions.js --dry-run    only list what it would stop and resume
//   node bridge/restart-sessions.js --no-bridge  leave the bridge as it is
//   node bridge/restart-sessions.js --migrate    also move an install from before the rename (Claude
//                                                Watch, ~/.claude-watch) to Cuff Code: see below
//
// What it does, logged to ~/.cuffcode/restart-sessions.log (with --migrate, to ~/cuff-code-migration.log,
// because the folder is being moved, and copied into the new folder at the end):
//   1. Notes the background sessions that are up in each login folder (~/.claude and each account
//      folder under ~/.cuffcode/accounts, as the bridge finds them), and which are mid-turn.
//   2. Waits a few seconds, so the command that started it can return to its session.
//   3. Stops each folder's background service (`claude daemon stop --any`), which ends its sessions.
//   4. Restarts the bridge (node bridge/start.js --restart).
//   5. Resumes each noted session (`claude --bg --resume <id>`, which keeps its own saved options:
//      name, model, Remote Control) and tells each one that was mid-turn to carry on, so a session
//      that asked for the restart picks up where it was and reports back.
// With --migrate, between 3 and 4 it stops the bridge and runs bridge/migrate-from-claude-watch.js
// (what it moves and rewrites is listed there), then starts the bridge and resumes each session in its
// login folder's new place, ~/.cuffcode/accounts/<name>. If the migration refuses, nothing is moved:
// the sessions are resumed where they were, the bridge stays stopped, and the log says why.
// On Windows the PATH is read afresh from the registry first, so the new services, and every
// session they start, get the current PATH rather than the one the old service was started with.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const { stateDir, legacyState } = require('./legacy-state.js');
const { migrate } = require('./migrate-from-claude-watch.js');

let STATE_DIR = stateDir(); // until the migration has run, the old folder: it is where the login folders are
const args = process.argv.slice(2);
const DRY = args.includes('--dry-run');
const NO_BRIDGE = args.includes('--no-bridge');
const MIGRATE = args.includes('--migrate');
const SKIP_WINDOWS_NAMES = args.includes('--skip-windows-names'); // with --migrate: leave the firewall rule and task
// The folder is moved by --migrate, so its log lives beside it, and is copied in when it is done.
const HOME_LOG = path.join(os.homedir(), 'cuff-code-migration.log');
const LOG = MIGRATE ? HOME_LOG : path.join(STATE_DIR, 'restart-sessions.log');
const NOW = args.includes('--now'); // the detached run itself
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NOTE = 'Claude\'s background service was just restarted (bridge/restart-sessions.js), which cut off your last turn. Carry on where you left off; if you were the one restarting it, check that it worked and report back.';

// A session's own markers would make the services treat this as one of its commands (`claude attach`
// refuses to type into a session from its own commands). This script is nobody's child: drop them.
for (const k of Object.keys(process.env)) {
  if (/^(CLAUDECODE|CLAUDE_PID|CLAUDE_JOB_DIR|CLAUDE_EFFORT|CUFF_CHAT_MODEL|CLAUDE_CODE_(SESSION_ID|CHILD_SESSION|CHILD_NOTES_DIR|BRIDGE_SESSION_ID|MESSAGING_SOCKET|MESSAGING_TOKEN|SESSION_ATTENDED|ENTRYPOINT|EXECPATH|ALT_SCREEN_FULL_REPAINT|HOST_SHORT_TEMP_DIRS|EMIT_SESSION_STATE_EVENTS))$/.test(k)) delete process.env[k];
}

let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'config.json'), 'utf8').replace(/^﻿/, '')); } catch {}
// An install that is not migrated yet has the old key names in its config.json: read them as the new ones.
for (const k of Object.keys(config)) if (/^CLAUDE_WATCH_/.test(k) && config[k.replace(/^CLAUDE_WATCH_/, 'CUFF_')] === undefined) config[k.replace(/^CLAUDE_WATCH_/, 'CUFF_')] = config[k];
const CLAUDE_BIN = process.env.CUFF_CLAUDE_BIN || config.CUFF_CLAUDE_BIN || 'claude';

const logged = []; // what was logged, for --migrate to leave a copy in the moved folder
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  logged.push(line);
  console.log(line);
}

// The login folders, as the bridge's accountDirs() finds them.
const BASE_CONFIG = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
function loginDirs() {
  const dirs = [BASE_CONFIG];
  const acc = path.join(STATE_DIR, 'accounts');
  try {
    for (const n of fs.readdirSync(acc).sort()) {
      if (n.startsWith('.') || /\.(lock|tmp|temp|bak|old|backup)$/i.test(n)) continue;
      const d = path.join(acc, n);
      try { if (fs.statSync(d).isDirectory()) dirs.push(d); } catch {}
    }
  } catch {}
  for (const d of String(process.env.CUFF_ACCOUNTS || config.CUFF_ACCOUNTS || '').split(';').map((x) => x.trim()).filter(Boolean)) dirs.push(d);
  return [...new Set(dirs.map((d) => path.resolve(d)))];
}
const envFor = (dir) => (dir === BASE_CONFIG ? { ...process.env } : { ...process.env, CLAUDE_CONFIG_DIR: dir });

function claude(cliArgs, dir, cwd, timeoutMs = 60_000) {
  const r = spawnSync(CLAUDE_BIN, cliArgs, { cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(), env: envFor(dir), encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { out: r.stdout || '', err: (r.stderr || '') + (r.error ? String(r.error.message) : ''), code: r.status };
}

// Background sessions that are up in [dir]: { dir, short, sessionId, cwd, name, busy }.
function liveIn(dir) {
  const r = claude(['agents', '--json', '--all'], dir, null, 30_000);
  let list;
  try { list = JSON.parse(r.out); } catch { log(`could not read the session list of ${dir}: ${(r.err || r.out).trim().slice(0, 200)}`); return null; }
  return (Array.isArray(list) ? list : [])
    .filter((a) => a && a.kind !== 'interactive' && a.sessionId && a.pid && a.status)
    .map((a) => ({ dir, short: a.id, sessionId: a.sessionId, cwd: a.cwd, name: a.name || '', busy: a.status === 'busy' }));
}

// Windows: the PATH as it is set now (machine, then user), not as it was when whatever started us began.
function freshPath() {
  if (process.platform !== 'win32') return;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"], { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
  const p = (r.stdout || '').trim();
  if (p.length > 10) { process.env.Path = p; delete process.env.PATH; process.env.PATH = p; log('PATH read afresh from the registry'); }
}

// Types [text] into background session [short] as the user's own message (pasted, then Enter), the
// way the bridge does: `claude attach` with its input piped is the session's terminal.
function typeInto(s, text) {
  return new Promise((resolve) => {
    let done = false;
    const end = (ok) => { if (done) return; done = true; clearTimeout(limit); try { child.kill(); } catch {} resolve(ok); };
    const limit = setTimeout(() => end(false), 25_000);
    let child;
    try { child = spawn(CLAUDE_BIN, ['attach', s.short], { cwd: fs.existsSync(s.cwd) ? s.cwd : os.homedir(), env: envFor(s.dir), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch { end(false); return; }
    child.stdin.on('error', () => {});
    child.on('error', () => end(false));
    child.on('exit', () => end(false));
    child.stdout.once('data', () => {
      child.stdout.on('data', () => {});
      const t = String(text).replace(/[\x00-\x08\x0b-\x1f\x7f]/g, '');
      setTimeout(() => { try { child.stdin.write('\x1b[200~' + t + '\x1b[201~'); } catch {} }, 2000);
      setTimeout(() => { try { child.stdin.write('\r'); } catch {} }, 2400);
      setTimeout(() => end(true), 3200);
    });
  });
}

async function run() {
  if (!MIGRATE) fs.mkdirSync(STATE_DIR, { recursive: true });
  const dirs = loginDirs();
  const noted = [];
  for (const dir of dirs) {
    const live = liveIn(dir);
    if (live) noted.push(...live);
  }
  log(`login folders: ${dirs.join(', ')}`);
  log(noted.length ? `background sessions up: ${noted.map((s) => `${s.short} (${s.busy ? 'mid-turn' : 'idle'}, ${s.name || s.cwd})`).join('; ')}` : 'no background sessions up');
  if (MIGRATE) {
    log(legacyState(os.homedir()).status === 'pending' ? 'migration: the old folder would be moved to the new one:' : 'migration: the old folder is not waiting to be moved; what is left to do:');
    await migrate({ dryRun: true, skipRunningCheck: true, skipWindowsNames: SKIP_WINDOWS_NAMES, deps: { log } });
  }
  if (DRY) { log('dry run: nothing stopped'); return; }

  await sleep(4000); // let the command that started this return to its session first
  freshPath();
  for (const dir of dirs) {
    const r = claude(['daemon', 'stop', '--any'], dir, null, 60_000);
    log(`stopped the background service of ${dir}: ${(r.out + r.err).trim().replace(/\s+/g, ' ').slice(0, 200) || 'ok'}`);
  }
  // Wait until no session is listed as up any more.
  for (let i = 0; i < 30; i++) {
    const left = dirs.flatMap((d) => liveIn(d) || []);
    if (!left.length) break;
    if (i === 29) log(`still up after 30 s: ${left.map((s) => s.short).join(', ')}`);
    await sleep(1000);
  }

  const node = config.node && fs.existsSync(config.node) ? config.node : process.execPath;
  const startJs = (arg) => {
    const r = spawnSync(node, [path.join(__dirname, 'start.js'), arg], { encoding: 'utf8', windowsHide: true, timeout: 120_000 });
    return ((r.stdout || '') + (r.stderr || '')).trim().split(/\r?\n/).filter((l) => /Stopped|Started|not running|already running|Could not|not answering|still in|listening/.test(l)).join(' ');
  };
  let migrationFailed = false;
  let remap = (p) => p;
  if (MIGRATE) {
    if (!NO_BRIDGE) log(`bridge: ${startJs('--stop') || 'stop ran'}`);
    const r = await migrate({ skipWindowsNames: SKIP_WINDOWS_NAMES, deps: { log } });
    if (!r.ok) {
      migrationFailed = true;
      log('the migration did not run, so nothing was moved; the sessions are resumed where they were and the bridge stays stopped. Fix what it says, then run this again.');
    } else {
      const st = legacyState(os.homedir());
      const from = st.oldDir.toLowerCase();
      remap = (p) => (typeof p === 'string' && p.toLowerCase().startsWith(from) && /^[\\/]|^$/.test(p.slice(from.length)) ? st.newDir + p.slice(from.length) : p);
      STATE_DIR = st.newDir;
      for (const s of noted) s.dir = remap(s.dir);
      log('migration done: the login folders are now under ' + st.newDir);
    }
  }
  if (!NO_BRIDGE && !migrationFailed) log(`bridge: ${startJs('--restart') || 'restart ran'}`);

  for (const s of noted) {
    const r = claude(['--bg', '--resume', s.sessionId], s.dir, s.cwd, 90_000);
    if (!/backgrounded/i.test(r.out + r.err)) { log(`could not resume ${s.short}: ${(r.err || r.out).trim().slice(-300)}`); continue; }
    log(`resumed ${s.short}`);
    if (!s.busy) continue;
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(750); up = (liveIn(s.dir) || []).some((x) => x.sessionId === s.sessionId); }
    const ok = up && (await typeInto(s, NOTE));
    log(ok ? `told ${s.short} to carry on` : `${s.short} is resumed but could not be told to carry on`);
  }
  log('done');
  if (MIGRATE && !migrationFailed) {
    // The log was kept beside the folder while it moved; a copy goes in with the rest.
    try { fs.writeFileSync(path.join(STATE_DIR, 'restart-sessions.log'), logged.join('\n') + '\n'); } catch {}
  }
}

if (NOW || DRY) {
  run().catch((e) => { log('failed: ' + (e && e.stack || e)); process.exitCode = 1; });
} else {
  // Run detached, with its output in the log, so it outlives the session that started it.
  if (!MIGRATE) fs.mkdirSync(STATE_DIR, { recursive: true });
  const out = fs.openSync(LOG, 'w');
  const child = spawn(process.execPath, [__filename, '--now', ...args], { detached: true, stdio: ['ignore', out, out], windowsHide: true, cwd: os.homedir() });
  child.unref();
  console.log('Restarting the background services, the bridge and the background sessions in about 5 seconds, apart from this session.');
  console.log('A session that runs this is cut off and then resumed with a note to carry on. Log: ' + LOG);
}

'use strict';
// Run with: node --test bridge/
//
// A turn Claude Code starts by itself in a background session (a finished task's notice, a helper's
// hand-back) while nothing else is running. With no turn on, the bridge asks the service what its
// sessions are doing only every 15 s (every minute when nobody is asking), and a short turn can be
// over before it looks: never followed as a turn. So when an idle session's transcript grows and now
// has a turn open, the bridge asks at once. The transcript is looked at only when its size changes.
//
// The bridge runs for real, on another port, with its own state folder and a made-up Claude config
// folder. The `claude` command is played by a script that node preloads: `claude agents --json`
// answers with what the test says the service reports, and counts how often it was asked.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789';
const PROJECT = 'proj-test';
const SID = crypto.randomUUID();

let root;
let work;
let proc;
let file;
let asked; // the file the fake claude adds a line to each time the service is asked

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const looks = () => { try { return fs.readFileSync(asked, 'utf8').length; } catch { return 0; } };

const base = () => ({ parentUuid: null, isSidechain: false, uuid: crypto.randomUUID(), sessionKind: 'bg', userType: 'external', cwd: work, sessionId: SID, version: '2.1.332' });
const human = (text) => ({ ...base(), type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' } });
const reply = (text) => ({ ...base(), type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn' } });
const turnEnded = () => ({ ...base(), type: 'system', subtype: 'turn_duration', durationMs: 4000, isMeta: false });
const notice = () => ({
  ...base(), type: 'user',
  message: { role: 'user', content: '<task-notification>\n<task-id>bx1</task-id>\n<status>completed</status>\n<summary>Background command "Build" completed</summary>\n</task-notification>' },
  origin: { kind: 'task-notification', producer: 'session-task' },
  promptSource: 'system', turnOrigin: 'task_notification',
});
const stamp = (entries, ago) => entries.map((e, i) => JSON.stringify({ ...e, timestamp: new Date(Date.now() - ago - (entries.length - 1 - i) * 1500).toISOString() })).join('\n') + '\n';

const preload = `
if (/bridge\\.js$/.test(process.argv[1] || '')) return;
const a = process.argv.slice(1).map((x) => require('path').basename(x));
if (a[0] === 'agents') { require('fs').appendFileSync(process.env.FAKE_ASKED_FILE, 'x'); process.stdout.write(require('fs').readFileSync(process.env.FAKE_AGENTS_FILE, 'utf8')); }
process.exit(0);
`;

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-quick-'));
  work = path.join(root, 'work');
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(root, 'cfg', 'projects', PROJECT), { recursive: true });
  fs.mkdirSync(path.join(root, 'state'));
  fs.mkdirSync(path.join(root, 'desktop'));
  fs.writeFileSync(path.join(root, 'fake-claude.js'), preload);
  asked = path.join(root, 'asked.txt');
  file = path.join(root, 'cfg', 'projects', PROJECT, SID + '.jsonl');
  fs.writeFileSync(file, stamp([human('Start the build in the background.'), reply('Started.'), turnEnded()], 5 * 60_000));
  // Saved with the options it would be started with now (none), so nothing waits to start it over.
  fs.writeFileSync(path.join(root, 'state', 'rc.json'), JSON.stringify({ [SID]: { short: SID.slice(0, 8), project: PROJECT, cwd: work, sig: '|', title: 'Quick', at: Date.now(), dir: path.join(root, 'cfg') } }));
  fs.writeFileSync(path.join(root, 'agents.json'), JSON.stringify([{ pid: 4000, id: SID.slice(0, 8), cwd: work, kind: 'background', startedAt: Date.now() - 3600_000, sessionId: SID, name: 'Quick', status: 'idle', state: 'idle' }]));

  const port = await freePort();
  proc = spawn(process.execPath, [BRIDGE], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      NODE_OPTIONS: '--require ' + JSON.stringify(path.join(root, 'fake-claude.js').replace(/\\/g, '/')),
      FAKE_AGENTS_FILE: path.join(root, 'agents.json'),
      FAKE_ASKED_FILE: asked,
      CUFF_CLAUDE_BIN: process.execPath,
      CLAUDE_CONFIG_DIR: path.join(root, 'cfg'),
      CUFF_STATE_DIR: path.join(root, 'state'),
      CUFF_DESKTOP_DIR: path.join(root, 'desktop'),
      CUFF_HOST: '127.0.0.1',
      CUFF_PORT: String(port),
      CUFF_TOKEN: TOKEN,
      CUFF_TRAY: '0',
    },
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start')), 15000);
    proc.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge exited')); });
  });
  // Its first look, as it starts.
  const until = Date.now() + 15000;
  while (!looks()) {
    if (Date.now() > until) throw new Error('the bridge never looked at the service');
    await sleep(200);
  }
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

test('a notice starts a turn in an idle session: the bridge asks the service at once, not at its next look', async () => {
  // Quiet: no turn on, so no look for 15 s. Bookkeeping that opens no turn changes nothing.
  await sleep(2000);
  const before = looks();
  fs.appendFileSync(file, JSON.stringify({ type: 'queue-operation', operation: 'enqueue', sessionId: SID, content: '<task-notification>…' }) + '\n');
  await sleep(2500);
  assert.strictEqual(looks(), before, 'a queue entry alone is no reason to look');
  // The notice is taken and starts a turn.
  fs.appendFileSync(file, stamp([{ type: 'queue-operation', operation: 'dequeue', sessionId: SID }, notice()], 0));
  const until = Date.now() + 4000;
  while (looks() === before) {
    if (Date.now() > until) assert.fail('the bridge did not look until its next round');
    await sleep(100);
  }
});

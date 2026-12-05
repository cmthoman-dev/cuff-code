'use strict';
// Run with: node --test bridge/
//
// Turns that Claude Code starts by itself: a helper agent's hand-back, and the notice of a finished
// background task. The entries are synthetic, shaped like the ones Claude Code 2.1 writes:
//   - the hand-back is a user entry with isMeta and origin { kind: "peer", handback: true }, its
//     text "Another Claude session sent a message:\n<agent-message …>\n[Subagent hand-back] …",
//     preceded by a companion entry (isMeta) holding a <system-reminder>;
//   - the notice is a user entry, not meta, with origin { kind: "task-notification" } and a
//     <task-notification> text, written after the turn that handled it as often as before it;
//   - Claude's reply to either is an ordinary assistant entry, and the turn ends with a
//     system / turn_duration entry.
// The bridge runs for real, on another port, with its own state folder and a made-up Claude config
// folder holding these transcripts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { spawn } = require('child_process');
const { staleBusy, turnClosed } = require('./background.js');

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789';
const PROJECT = 'proj-test';
let SESSION; // each test has a session of its own (the bridge keeps what it read of a transcript, which only ever grows)

let root; // temp folder for everything
let work; // the session's cwd (must exist)
let proc;
let port;
let transcript;
let seq = 0;

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

function get(url) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: url, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-test-'));
  work = path.join(root, 'work');
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(root, 'cfg', 'projects', PROJECT), { recursive: true });
  fs.mkdirSync(path.join(root, 'state'));
  fs.mkdirSync(path.join(root, 'desktop'));
  port = await freePort();
  proc = spawn(process.execPath, [BRIDGE], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      CLAUDE_CONFIG_DIR: path.join(root, 'cfg'),
      CUFF_STATE_DIR: path.join(root, 'state'),
      CUFF_DESKTOP_DIR: path.join(root, 'desktop'),
      CUFF_HOST: '127.0.0.1',
      CUFF_PORT: String(port),
      CUFF_TOKEN: TOKEN,
      CUFF_TRAY: '0',
      CUFF_RC: '0',
      CUFF_FOCUS_QUIET_SEC: '0',
      CUFF_IDLE_SEC: '0', // or the test fails whenever it is run with the Claude app in front
    },
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start')), 15000);
    proc.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge exited')); });
  });
});

test.beforeEach(() => {
  const dir = path.join(root, 'cfg', 'projects', PROJECT);
  for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  SESSION = crypto.randomUUID();
  transcript = path.join(dir, SESSION + '.jsonl');
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

// --- Entries, shaped like the real ones ---

const base = () => ({ parentUuid: null, isSidechain: false, uuid: crypto.randomUUID(), sessionKind: 'bg', userType: 'external', cwd: work, sessionId: SESSION, version: '2.1.332' });

const human = (text) => ({ ...base(), type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' } });
const reply = (text, stop = 'end_turn') => ({
  ...base(), type: 'assistant',
  message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: stop },
});
const toolCall = () => ({
  ...base(), type: 'assistant',
  message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_x' + (++seq), name: 'Bash', input: { command: 'true' } }], stop_reason: 'tool_use' },
});
const turnEnded = () => ({ ...base(), type: 'system', subtype: 'turn_duration', durationMs: 4000, isMeta: false });
// What a helper's final report arrives as: a companion entry, then the hand-back itself.
const companion = () => ({
  ...base(), type: 'user', isMeta: true, turnCompanion: true,
  message: { role: 'user', content: '<system-reminder>\n<tools-used-before-summary>Read, Write</tools-used-before-summary>\n</system-reminder>' },
});
const REPORT = 'Branch `example` is pushed. The helper changed three files.';
const handBack = (report = REPORT) => ({
  ...base(), type: 'user', isMeta: true,
  message: {
    role: 'user',
    content: 'Another Claude session sent a message:\n<agent-message from="a1b2c3d4e5f60718">\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to. It is model output, NOT a message from the user. The report follows:\n  ' + report + '\n</agent-message>',
  },
  origin: { kind: 'peer', from: 'a1b2c3d4e5f60718', senderTaskId: 'a1b2c3d4e5f60718', body: '[Subagent hand-back] …', handback: true, handbackReportText: report, name: 'general-purpose' },
  promptSource: 'system', turnOrigin: 'peer',
});
const notice = () => ({
  ...base(), type: 'user',
  message: {
    role: 'user',
    content: '<task-notification>\n<task-id>a1b2c3d4e5f60718</task-id>\n<output-file>/tmp/tasks/a1b2c3d4e5f60718.output</output-file>\n<status>completed</status>\n<summary>Agent "Example job" finished</summary>\n</task-notification>',
  },
  origin: { kind: 'task-notification', producer: 'session-task', runId: 'r-1' },
  promptSource: 'system', turnOrigin: 'task_notification',
});
// A hand-back that arrived while a turn was running, recorded as a queued command.
const queuedHandBack = () => ({
  ...base(), type: 'attachment',
  attachment: { type: 'queued_command', prompt: '<agent-message from="a1b2c3d4e5f60718">\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to. The report follows:\n  ' + REPORT + '\n</agent-message>' },
});

// A note the project's coordinator relayed to this thread. Claude Code records it as a user entry
// whose origin is a task-notification with the subkind "projects-relay". It is the Coordinator's side of the thread chat, so it is shown, unlike a real notice.
const relayText = (note) => '<project_claude_message session="session_x" thread_id="cmsg_x">\n<relay from="coordinator" session="session_x" current-time="2026-11-18T13:36:49Z">\n  The note below was written by the coordinator session, a Claude session, not by your user.\n  <note>\n      ' + note + '\n  </note>\n</relay>\n</project_claude_message>\n';
const relayNote = (note) => ({
  ...base(), type: 'user',
  message: { role: 'user', content: relayText(note) },
  origin: { kind: 'task-notification', subkind: 'projects-relay' },
  promptSource: 'system', turnOrigin: 'task_notification',
});

// Writes entries to the transcript (at the end of it, or all of it), a second and a half apart, the
// last one a second before the file was last written. [quietSec]: how long ago that was (the bridge
// treats a file written in the last seconds as still being written to).
function put(entries, quietSec, append) {
  const end = Date.now() - quietSec * 1000;
  const lines = entries.map((e, i) => JSON.stringify({ ...e, sessionId: SESSION, timestamp: new Date(end - 1000 - (entries.length - 1 - i) * 1500).toISOString() }));
  (append ? fs.appendFileSync : fs.writeFileSync)(transcript, lines.join('\n') + '\n');
  fs.utimesSync(transcript, new Date(end), new Date(end));
}
const write = (entries, quietSec = 60) => put(entries, quietSec, false);
const append = (entries, quietSec = 60) => put(entries, quietSec, true);
const messages = () => get(`/api/messages?project=${PROJECT}&session=${SESSION}&n=50`);
function story(...more) {
  return [human('Start a helper to do the docs.'), reply('I have started a helper on the docs.'), turnEnded(), ...more];
}
const texts = (j) => j.messages.map((m) => m.role + ': ' + m.text);

test('a reply to a helper hand-back is shown, and the hand-back is not', async () => {
  write(story(companion(), handBack(), reply('The docs helper is done and pushed a branch.'), turnEnded()));
  const j = await messages();
  assert.deepStrictEqual(texts(j), [
    'user: Start a helper to do the docs.',
    'assistant: I have started a helper on the docs.',
    'assistant: The docs helper is done and pushed a branch.',
  ]);
  assert.strictEqual(j.busy, false);
});

test('a reply to a task notification is shown, and the notification is not', async () => {
  write(story(companion(), handBack(), reply('Report received.'), turnEnded(), notice(), reply('The job it ran has ended too.'), turnEnded()));
  const j = await messages();
  assert.deepStrictEqual(texts(j).slice(2), ['assistant: Report received.', 'assistant: The job it ran has ended too.']);
  assert.ok(!JSON.stringify(j).match(/task-notification|agent-message|Subagent hand-back|system-reminder/), 'no raw markup');
});

test('the coordinator\'s notes to a project thread are shown, though they carry a task-notification origin', async () => {
  write(story(
    relayNote('Plan approved; go on with item 2.'), reply('Starting item 2.'), turnEnded(),
    human('How far along?'), reply('On it.'), turnEnded(), relayNote('Hold the merge until I say.'), reply('Holding.'), turnEnded(),
    notice(), reply('The job ended.'), turnEnded(),
  ));
  const j = await messages();
  assert.deepStrictEqual(texts(j).slice(2), [
    'user: Plan approved; go on with item 2.',
    'assistant: Starting item 2.',
    'user: How far along?',
    'assistant: On it.',
    'user: Hold the merge until I say.',
    'assistant: Holding.',
    'assistant: The job ended.',
  ]);
  assert.deepStrictEqual(j.messages.filter((m) => m.label).map((m) => m.label), ['Coordinator', 'Coordinator']);
  assert.ok(!JSON.stringify(j).match(/task-notification|project_claude_message/), 'no raw markup');
});

test('a hand-back queued mid-turn is not shown as something you said', async () => {
  write(story(human('And the tests?'), toolCall(), queuedHandBack(), reply('Tests pass. The helper finished as well.'), turnEnded()));
  const j = await messages();
  assert.deepStrictEqual(texts(j).slice(2), ['user: And the tests?', 'assistant: Tests pass. The helper finished as well.']);
  assert.ok(!JSON.stringify(j).match(/agent-message|Subagent hand-back/));
});

test('busy: on from the hand-back until the reply ends the turn, then off', async () => {
  write(story(companion(), handBack()));
  assert.strictEqual((await messages()).busy, true, 'a hand-back started a turn');
  append([toolCall()], 50);
  assert.strictEqual((await messages()).busy, true, 'working on it');
  append([reply('Done with it.'), turnEnded()], 40);
  assert.strictEqual((await messages()).busy, false, 'the reply ended it');
});

test('busy: a task notice recorded after its turn does not start one', async () => {
  // The notice is written once the turn that handled it has ended; nothing follows it.
  write(story(companion(), handBack(), reply('Report received.'), turnEnded(), notice()));
  assert.strictEqual((await messages()).busy, false);
});

test('a chat asked for with the version held comes back as {same} until it changes', async () => {
  write(story(), 30);
  const url = `/api/messages?project=${PROJECT}&session=${SESSION}&n=50`;
  const first = await get(url + '&v=');
  assert.ok(first.v, 'the answer names its version');
  assert.strictEqual(first.messages.length, 2);
  assert.deepStrictEqual(await get(url + '&v=' + first.v), { same: true, v: first.v });
  // Asked without a version (an older watch app): the plain answer, unmarked.
  assert.strictEqual((await get(url)).v, undefined);
  write(story(human('And the tests?'), reply('They pass.'), turnEnded()), 30);
  const next = await get(url + '&v=' + first.v);
  assert.notStrictEqual(next.v, first.v);
  assert.strictEqual(next.messages.length, 4);
});

function post(url, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = http.request({ host: '127.0.0.1', port, path: url, method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json', 'Content-Length': data.length } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.end(data);
  });
}

test('sync: held until a watched answer changes, and a chat comes as what is new', async () => {
  write(story(), 30);
  const url = `/api/messages?project=${PROJECT}&session=${SESSION}&n=50`;
  // Nothing held yet: the whole answer, at once, with the version a GET would name.
  const first = await post('/api/sync', { focus: [{ path: url, v: '' }], hold: 20 });
  assert.strictEqual(first.changed.length, 1);
  assert.strictEqual(first.changed[0].path, url);
  assert.strictEqual(first.changed[0].data.messages.length, 2);
  assert.strictEqual(first.changed[0].v, (await get(url + '&v=')).v);
  const v = first.changed[0].v;
  // Nothing new: the request is held, then answered empty.
  const started = Date.now();
  assert.deepStrictEqual((await post('/api/sync', { focus: [{ path: url, v }], hold: 2 })).changed, []);
  assert.ok(Date.now() - started >= 1900, 'held for the time asked');
  // A change while held: answered then, with only what is new.
  const held = post('/api/sync', { focus: [{ path: url, v }], rest: [{ path: '/api/settings', v: '' }, { path: '/api/token', v: '' }], hold: 20 });
  const settings = await held; // the path not yet held answers first
  assert.deepStrictEqual(settings.changed.map((c) => c.path), ['/api/settings']);
  const waiting = post('/api/sync', { focus: [{ path: url, v }], rest: [{ path: '/api/settings', v: settings.changed[0].v }], hold: 20 });
  setTimeout(() => write(story(human('And the tests?'), reply('They pass.'), turnEnded()), 30), 300);
  const next = await waiting;
  assert.ok(Date.now() - started < 15_000, 'answered when it changed, not at the end of the hold');
  assert.strictEqual(next.changed.length, 1);
  const c = next.changed[0];
  assert.strictEqual(c.base, v);
  assert.strictEqual(c.data.messages, undefined);
  assert.deepStrictEqual([c.messages.drop, c.messages.keep, c.messages.tail.length], [0, 2, 2]);
  assert.strictEqual(c.v, (await get(url + '&v=')).v);
  // A path that fails says so once, and is then held like any other.
  const bad = `/api/messages?project=${PROJECT}&session=nope`;
  const failed = await post('/api/sync', { focus: [{ path: bad, v: '' }], hold: 5 });
  assert.strictEqual(failed.changed[0].status, 400);
  assert.deepStrictEqual((await post('/api/sync', { focus: [{ path: bad, v: failed.changed[0].v }], hold: 1 })).changed, []);
});

test('sync: the home list is read again while held, and a change in it is answered', async () => {
  write(story(), 30);
  const first = await post('/api/sync', { focus: [{ path: '/api/home', v: '' }], hold: 0 });
  assert.strictEqual(first.changed.length, 1);
  assert.strictEqual(first.changed[0].v, (await get('/api/home?v=')).v);
  const held = post('/api/sync', { focus: [{ path: '/api/home', v: first.changed[0].v }], hold: 40 });
  // The home list names how many quick chats there are: one more is a change in it.
  const quick = path.join(root, 'cfg', 'projects', (await get('/api/home')).quickId);
  fs.mkdirSync(quick, { recursive: true });
  fs.writeFileSync(path.join(quick, '11111111-2222-4333-8444-555555555555.jsonl'), JSON.stringify({ type: 'user', message: { role: 'user', content: 'hello' }, timestamp: new Date().toISOString() }) + '\n');
  const next = await held;
  assert.strictEqual(next.changed.length, 1, 'the changed home list is answered, not held to the end');
  assert.notStrictEqual(next.changed[0].v, first.changed[0].v);
});

// The bridge keeps its list of sessions for two seconds.
const indexAged = () => new Promise((resolve) => setTimeout(resolve, 2100));

test('home: a chat that has finished its turn is in "recent", with what it last said; one at work is not', async () => {
  write(story(companion(), handBack(), reply('The docs helper is done and pushed a branch.'), turnEnded()), 30);
  const done = (await get('/api/home')).recent.find((r) => r.id === SESSION);
  assert.ok(done, 'listed');
  assert.strictEqual(done.project, PROJECT);
  assert.strictEqual(done.needs, '');
  assert.strictEqual(done.text, 'The docs helper is done and pushed a branch.');
  assert.ok(Math.abs(done.updated - (Date.now() - 30_000)) < 10_000, 'when it was last written');
  await indexAged();
  write(story(human('And the tests?'), toolCall()), 5);
  assert.strictEqual((await get('/api/home')).recent.find((r) => r.id === SESSION), undefined, 'a turn still going is not an update');
});

test('home: a chat stopped on a question or a plan says so, with what it asks', async () => {
  const ask = (name, input) => ({
    ...base(), type: 'assistant',
    message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_a' + (++seq), name, input }], stop_reason: 'tool_use' },
  });
  await indexAged();
  write(story(human('Pick a style.'), ask('AskUserQuestion', { questions: [{ question: 'Which map style?', options: [{ label: 'Dark' }, { label: 'Light' }] }] })), 30);
  const q = (await get('/api/home')).recent.find((r) => r.id === SESSION);
  assert.strictEqual(q.needs, 'question');
  assert.match(q.text, /^Which map style\?/);
  await indexAged();
  write(story(human('Plan it.'), ask('ExitPlanMode', { plan: 'x' })), 30);
  const p = (await get('/api/home')).recent.find((r) => r.id === SESSION);
  assert.strictEqual(p.needs, 'plan');
});

test('home: a chat waiting on a permission prompt is listed first, though its turn is open', async () => {
  await indexAged();
  write(story(human('Run the tests.'), toolCall()), 5);
  const asked = post('/api/permission/ask', { session_id: SESSION, tool_name: 'Bash', tool_input: { command: 'npm test' }, cwd: work, wait: 30 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  const p = (await get('/api/home')).recent.find((r) => r.id === SESSION);
  assert.ok(p, 'listed');
  assert.strictEqual(p.needs, 'permission');
  assert.strictEqual(p.text, 'Allow Bash? npm test');
  const pending = (await get('/api/permissions')).items[0];
  await post('/api/permission/answer', { id: pending.id, allow: false });
  assert.deepStrictEqual(await asked, { answer: 'deny' });
});

test('push: the reply of a hand-back turn is news, with the transcript closed', async () => {
  write(story(companion(), handBack(), reply('The docs helper is done and pushed a branch.'), turnEnded()), 30);
  const since = Date.now() - 60_000; // before the reply
  const r = await get('/api/news?since=' + since);
  assert.strictEqual(r.items.length, 1);
  assert.strictEqual(r.items[0].session, SESSION);
  assert.strictEqual(r.items[0].text, 'The docs helper is done and pushed a branch.');
});

test('push: a question a session stopped on is news, cleaned; so is the reply after it', async () => {
  const askedAt = Date.now() - 30_000;
  const question = {
    ...base(), type: 'assistant', timestamp: new Date(askedAt).toISOString(),
    message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Which <b>map</b>\nstyle?', options: [{ label: 'Dark' }, { label: 'Light' }] }] } }], stop_reason: 'tool_use' },
  };
  write(story(human('Pick a style.'), question), 30);
  const since = askedAt - 30_000;
  const first = await get('/api/news?since=' + since);
  assert.strictEqual(first.items.length, 1);
  assert.strictEqual(first.items[0].session, SESSION);
  assert.strictEqual(first.items[0].text, 'Question: Which b map /b style? • Dark • Light');
  const waited = await get('/api/wait?project=' + PROJECT + '&session=' + SESSION + '&since=' + since);
  assert.deepStrictEqual(waited, { done: true, text: first.items[0].text, time: first.items[0].time }, 'the wait after a message ends on it too, with the same time');
  const answer = { ...base(), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_q1', content: 'Dark' }] } };
  append([answer, reply('Dark it is.'), turnEnded()], 10);
  const second = await get('/api/news?since=' + first.now);
  assert.deepStrictEqual(second.items.map((i) => i.text), ['Dark it is.']);
});

test('push: a session with a permission prompt waiting gets no second notification for its question', async () => {
  write(story(human('Plan it.'), {
    ...base(), type: 'assistant',
    message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_p1', name: 'ExitPlanMode', input: { plan: 'x' } }], stop_reason: 'tool_use' },
  }), 30);
  const since = Date.now() - 60_000;
  const asked = post('/api/permission/ask', { session_id: SESSION, tool_name: 'ExitPlanMode', tool_input: { plan: 'x' }, cwd: work, wait: 30 });
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.deepStrictEqual((await get('/api/news?since=' + since)).items, []);
  await post('/api/permission/answer', { id: (await get('/api/permissions')).items[0].id, allow: false });
  await asked;
  assert.deepStrictEqual((await get('/api/news?since=' + since)).items.map((i) => i.text), ['A plan is waiting for your approval.']);
});

test('push: a reply written while a turn was open is still found by the next check', async () => {
  // First check: the hand-back's turn is open, so nothing yet. The check moves its own point on;
  // the reply lands after that point, and the second check must still find it.
  write(story(companion(), handBack()), 30);
  const first = await get('/api/news?since=' + (Date.now() - 60_000));
  assert.deepStrictEqual(first.items, []);
  append([reply('Finished: the helper changed three files.'), turnEnded()], 10);
  const second = await get('/api/news?since=' + first.now);
  assert.strictEqual(second.items.length, 1);
  assert.strictEqual(second.items[0].text, 'Finished: the helper changed three files.');
  // And once offered, it is not offered again.
  const third = await get('/api/news?since=' + second.now);
  assert.deepStrictEqual(third.items, []);
});

test('staleBusy: busy by the service with nothing at work', () => {
  const now = 1_000_000;
  const o = { open: false, ended: false, said: now - 60_000, sentAt: 0, now, settleMs: 45_000, graceMs: 15_000 };
  assert.strictEqual(staleBusy(o), true, 'turn closed, quiet for a minute: the service is holding a helper open');
  assert.strictEqual(staleBusy({ ...o, open: true }), false, 'a turn is open (a hand-back, a tool call)');
  assert.strictEqual(staleBusy({ ...o, said: now - 5_000 }), false, 'the reply was a moment ago, and its turn is not closed yet');
  assert.strictEqual(staleBusy({ ...o, said: now - 2_000, ended: true }), true, 'the reply was a moment ago and Claude Code closed the turn: over at once');
  assert.strictEqual(staleBusy({ ...o, open: true, ended: true }), false, 'an open turn is never over');
  assert.strictEqual(staleBusy({ ...o, sentAt: now - 3_000 }), false, 'a message was just typed in and is not in the transcript yet');
  assert.strictEqual(staleBusy({ ...o, sentAt: now - 3_000, ended: true }), false, 'the same, after a closed turn');
  assert.strictEqual(staleBusy({ ...o, sentAt: now - 120_000 }), true, 'a message that left no trace for a long while');
  assert.strictEqual(staleBusy({ ...o, sentAt: o.said - 1000 }), true, 'a message already in the transcript, its turn over');
});

test('turnClosed: the turn_duration entry after the last message closes the turn, unless something was queued since', () => {
  const lines = (...entries) => entries.map((e) => JSON.stringify(e));
  const enqueue = { type: 'queue-operation', operation: 'enqueue', content: '<task-notification>…</task-notification>' };
  const dequeue = { type: 'queue-operation', operation: 'dequeue' };
  const remove = { type: 'queue-operation', operation: 'remove', content: '<task-notification>…</task-notification>' };
  const bookkeeping = { type: 'data-flow-records' };
  assert.strictEqual(turnClosed(lines(human('Hi.'), reply('Hello.'), turnEnded())), true);
  assert.strictEqual(turnClosed(lines(human('Hi.'), reply('Hello.'), turnEnded(), bookkeeping, { type: 'pr-link' })), true, 'bookkeeping after it changes nothing');
  assert.strictEqual(turnClosed(lines(human('Hi.'), reply('Hello.'))), false, 'answered, not closed yet');
  assert.strictEqual(turnClosed(lines(reply('Hello.'), turnEnded(), human('And?'))), false, 'a new turn');
  assert.strictEqual(turnClosed(lines(reply('Hello.'), turnEnded(), handBack())), false, 'a hand-back starts a turn');
  assert.strictEqual(turnClosed(lines(reply('Hello.'), turnEnded(), enqueue)), false, 'a notice queued to start the next turn');
  assert.strictEqual(turnClosed(lines(reply('Hello.'), turnEnded(), enqueue, remove)), true, 'and removed again');
  assert.strictEqual(turnClosed(lines(enqueue, reply('Hello.'), dequeue, turnEnded())), true, 'one queued during the turn and taken');
  assert.strictEqual(turnClosed(lines(reply('Hello.'), turnEnded(), { ...human('Side note.'), isSidechain: true })), true, "a helper's entries are not the chat's");
  assert.strictEqual(turnClosed(lines(reply('Hello.'), turnEnded(), queuedHandBack())), false, 'a queued command');
  assert.strictEqual(turnClosed([]), false);
});

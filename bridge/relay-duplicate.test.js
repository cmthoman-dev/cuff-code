'use strict';
// Run with: node --test bridge/
//
// A message sent from the watch to a project's coordinator showed twice in the coordinator chat:
// once as you typed it (the bridge's own log of what it sent) and once with the bridge's header
// ("[Typed by the user on their watch, relayed by the Cuff Code bridge]" and the line that asks
// for an acknowledgement), which is how the coordinator's session records the same single delivery.
// The chat must show what you said once, without the header, and keep out the bridge's requests to
// the "Watch relay" thread ("The watch is asking ..."), which only carry model, effort and stop.
//
// The entries below are made up, shaped like the real ones: session events as the API returns them
// (event_type, payload.message, created_at) and the messages the relay thread's chat read returns.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const { spawn } = require('child_process');
const { WATCH_MARK, OLD_WATCH_MARK, WATCH_ACK, unmark, chatLine, directLines } = require('./chat-lines.js');

const marked = (text) => WATCH_MARK + '\n' + WATCH_ACK + '\n' + text;
const when = '2026-11-30T20:20:19.463Z';
const userEvent = (content, extra) => ({ event_type: 'user', created_at: when, sequence_num: 7, payload: { message: { role: 'user', content }, ...extra } });
const posted = (text) => ({
  event_type: 'assistant', created_at: when, sequence_num: 8,
  payload: { message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__hearthbot__post_message', input: { text } }] } },
});

// What the watch's chat view makes of the two records of one send (the app's projectChat compares
// the first 60 characters of each without spaces and shows a "sent" entry of the log only when the
// chat has none like it).
const gist = (s) => s.replace(/\s+/g, '').slice(0, 60);
const shown = (feedSent, chat) => {
  const have = new Set(chat.filter((m) => m.kind === 'sent').map((m) => gist(m.text)));
  return chat.concat(feedSent.filter((m) => !have.has(gist(m.text))));
};

test('the coordinator session records a watch message with the header: shown as typed', () => {
  const lines = directLines(userEvent(marked('Go with Option A.')));
  assert.deepStrictEqual(lines.map((l) => [l.kind, l.text]), [['sent', 'Go with Option A.']]);
});

test('the same, when the session records the message as a list of text blocks', () => {
  const lines = directLines(userEvent([{ type: 'text', text: marked('Give me a short status update.') }]));
  assert.deepStrictEqual(lines.map((l) => [l.kind, l.text]), [['sent', 'Give me a short status update.']]);
});

test('a message sent from the watch shows once: the log of what was sent and the session record are one entry', () => {
  const typed = 'For the deferred pass, leave it as a plan.   But not now:\nthe other work comes first.';
  const chat = directLines(userEvent(marked(typed)));
  const log = [{ kind: 'sent', time: Date.parse(when) - 1000, text: typed.replace(/\s+/g, ' '), thread: '', project: '', id: '', cloud: '' }];
  const view = shown(log, chat);
  assert.strictEqual(view.length, 1);
  assert.ok(!view[0].text.includes('Typed by the user'));
  assert.ok(!view[0].text.includes('acknowledging'));
});

test('a message typed in the Claude app has no header and is left as it is', () => {
  assert.deepStrictEqual(directLines(userEvent('Please look at the build.')).map((l) => l.text), ['Please look at the build.']);
});

test('the relay thread read of the chat: your message is shown as typed, the coordinator\'s as it is', () => {
  const sent = chatLine({ author: 'user', body: marked('Go with Option A.'), created_at: when });
  assert.strictEqual(sent.kind, 'sent');
  assert.strictEqual(sent.text, 'Go with Option A.');
  const reply = chatLine({ author: 'agent', body: 'Going with **A**.', created_at: when });
  assert.deepStrictEqual([reply.kind, reply.text], ['reply', 'Going with A.']);
});

test('a request to the Watch relay thread is not a chat message', () => {
  const ask = 'The watch is asking. In ONE response, call these tools together (in parallel): read_project_chat, and no_reply_needed.';
  assert.strictEqual(chatLine({ author: 'user', body: ask, created_at: when }), null);
  assert.strictEqual(chatLine({ author: 'user', body: marked(ask), created_at: when }), null);
  assert.deepStrictEqual(directLines(userEvent(ask)), []);
});

test('only your own lines are touched: a reply that mentions the header or the relay stays', () => {
  const r = chatLine({ author: 'agent', body: 'The watch is asking for a model change, done.', created_at: when });
  assert.strictEqual(r.text, 'The watch is asking for a model change, done.');
  assert.strictEqual(unmark('Plain text'), 'Plain text');
  assert.strictEqual(unmark(WATCH_MARK + '\nNo acknowledgement line'), 'No acknowledgement line');
});

test('the coordinator\'s posts, the app\'s own cards and the session\'s notes are as before', () => {
  assert.deepStrictEqual(directLines(posted('Starting the lead now.')).map((l) => [l.kind, l.text]), [['reply', 'Starting the lead now.']]);
  assert.deepStrictEqual(directLines(posted('{"type":"thread_created","title":"x"}')), []);
  assert.deepStrictEqual(directLines(userEvent('<task-notification>done</task-notification>')), []);
  assert.deepStrictEqual(directLines(userEvent(marked('x'), { isSynthetic: true })), []);
  assert.deepStrictEqual(directLines(userEvent(marked('x'), { inbound_origin: 'peer' })), []);
});

// --- A project thread's chat, read from its transcript, through the bridge ---

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789';
const PROJECT = 'proj-test';
let root;
let proc;
let port;
let sid;

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const get = (url) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: url, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
    let b = '';
    res.on('data', (d) => { b += d; });
    res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
  }).on('error', reject);
});

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-dup-'));
  const work = path.join(root, 'work');
  for (const d of ['work', 'state', 'desktop', path.join('cfg', 'projects', PROJECT)]) fs.mkdirSync(path.join(root, d), { recursive: true });
  // `claude agents --json` answers with no sessions.
  fs.writeFileSync(path.join(root, 'fake-claude.js'), `
if (/bridge\\.js$/.test(process.argv[1] || '')) return;
const a = process.argv.slice(1).map((x) => require('path').basename(x));
if (a[0] === 'agents') process.stdout.write('[]');
process.exit(0);
`);
  sid = crypto.randomUUID();
  const base = { parentUuid: null, isSidechain: false, sessionId: sid, cwd: work, version: '2.1.332', userType: 'external' };
  const t = (i) => new Date(Date.now() - 600_000 + i * 1500).toISOString();
  const entries = [
    // A message from the watch, as the Claude app delivers it to a thread: a note from another session.
    { ...base, type: 'user', message: { role: 'user', content: 'Another Claude session sent a message:\n' + marked('Do the first thing.') + '\n\nThis came from another Claude session, not typed by your user.' }, origin: { kind: 'peer', from: 'watch' } },
    { ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'On it.' }], stop_reason: 'end_turn' } },
    // The same message recorded as plain text of the user.
    { ...base, type: 'user', message: { role: 'user', content: marked('Do the second thing.') } },
    { ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' } },
    // And queued while the thread was busy.
    { ...base, type: 'attachment', attachment: { type: 'queued_command', prompt: marked('Then the third.') } },
    { ...base, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Will do.' }], stop_reason: 'end_turn' } },
  ].map((e, i) => JSON.stringify({ ...e, uuid: crypto.randomUUID(), timestamp: t(i) }));
  const file = path.join(root, 'cfg', 'projects', PROJECT, sid + '.jsonl');
  fs.writeFileSync(file, entries.join('\n') + '\n');
  const old = new Date(Date.now() - 300_000);
  fs.utimesSync(file, old, old);

  port = await freePort();
  proc = spawn(process.execPath, [BRIDGE], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      NODE_OPTIONS: '--require ' + JSON.stringify(path.join(root, 'fake-claude.js').replace(/\\/g, '/')),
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
    const timer = setTimeout(() => reject(new Error('the bridge did not start')), 15000);
    proc.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(timer); resolve(); } });
    proc.on('exit', () => { clearTimeout(timer); reject(new Error('the bridge exited')); });
  });
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

test('a thread\'s chat shows what you sent from the watch as typed, however the transcript records it', async () => {
  const j = await get(`/api/messages?project=${PROJECT}&session=${sid}&n=20`);
  const yours = j.messages.filter((m) => m.role === 'user').map((m) => m.text);
  assert.deepStrictEqual(yours, ['Do the first thing.', 'Do the second thing.', 'Then the third.']);
  assert.ok(!JSON.stringify(j.messages).includes('Typed by the user'));
});

test('a chat written before the rename (the Claude Watch header) still shows what you said', () => {
  assert.strictEqual(OLD_WATCH_MARK, '[Typed by the user on their watch, relayed by the Claude Watch bridge]');
  assert.notStrictEqual(OLD_WATCH_MARK, WATCH_MARK);
  assert.strictEqual(unmark(OLD_WATCH_MARK + '\n' + WATCH_ACK + '\nhello'), 'hello');
  assert.strictEqual(unmark(OLD_WATCH_MARK + '\nno ack line'), 'no ack line');
  assert.strictEqual(chatLine({ author: 'user', body: OLD_WATCH_MARK + '\n' + WATCH_ACK + '\nhello', created_at: when }).text, 'hello');
  assert.deepStrictEqual(directLines(userEvent(OLD_WATCH_MARK + '\n' + WATCH_ACK + '\nhello')).map((l) => [l.kind, l.text]), [['sent', 'hello']]);
});

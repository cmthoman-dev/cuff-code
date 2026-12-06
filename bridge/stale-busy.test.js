'use strict';
// Run with: node --test bridge/
//
// A background session that the service reports as busy, with nothing at work. Claude Code keeps
// saying "busy" while one of the session's helper agents is open as a task: from its start until it
// ends, and longer for a helper that has handed in its report but stopped with background work of its
// own still running (the notice then says "is waiting on its own background work"). The chat's own
// turn is what counts: once it is over the chat stops working, so the watch reads the reply aloud and
// a message sent meanwhile goes in as a new turn, not one queued mid-turn, whatever its helpers do.
//
// The bridge runs for real, on another port, with its own state folder and a made-up Claude config
// folder. The `claude` command is played by a script that node preloads (CUFF_CLAUDE_BIN is
// node itself, so it works the same on every system): `claude agents --json` answers with what the
// test says the service reports. One bridge serves all the scenarios, each a session of its own,
// which the bridge looks at when it starts.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const testHttps = require('./test-https.js'); // the app API is https only, held to the bridge's key
const { spawn } = require('child_process');

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789';
const PROJECT = 'proj-test';

let root;
let work;
let proc;
let port;
let log = ''; // what the bridge printed
const sessions = {}; // scenario -> session id
const AGO = 5 * 60_000; // everything in the transcripts happened this long ago, or earlier

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

function get(url) {
  return new Promise((resolve, reject) => {
    testHttps.get(path.join(root, 'state'), { host: '127.0.0.1', port, path: url, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

// --- Entries, shaped like the real ones ---

let seq = 0;
const base = (sid) => ({ parentUuid: null, isSidechain: false, uuid: crypto.randomUUID(), sessionKind: 'bg', userType: 'external', cwd: work, sessionId: sid, version: '2.1.332' });
const human = (sid, text) => ({ ...base(sid), type: 'user', message: { role: 'user', content: text }, origin: { kind: 'human' } });
const reply = (sid, text) => ({
  ...base(sid), type: 'assistant',
  message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn' },
});
const turnEnded = (sid) => ({ ...base(sid), type: 'system', subtype: 'turn_duration', durationMs: 4000, isMeta: false });
const launch = (sid, agent, description) => {
  const id = 'toolu_x' + (++seq);
  return [
    { ...base(sid), type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'Agent', input: { description, prompt: 'p', run_in_background: true } }], stop_reason: 'tool_use' } },
    {
      ...base(sid), type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'Async agent launched successfully.\nagentId: ' + agent + ' (internal ID)' }] }] },
      toolUseResult: { isAsync: true, status: 'async_launched', agentId: agent, description },
    },
  ];
};
const handBack = (sid, agent) => ({
  ...base(sid), type: 'user', isMeta: true,
  message: { role: 'user', content: 'Another Claude session sent a message:\n<agent-message from="' + agent + '">\n[Subagent hand-back] The text below is the final report of a subagent this session delegated to.\n  Done.\n</agent-message>' },
  origin: { kind: 'peer', from: agent, handback: true },
  promptSource: 'system', turnOrigin: 'peer',
});
// The notice of a helper that reported but stopped with background work of its own still running.
// [turn]: Claude Code gave it a turn (turnOrigin); mostly it only records it (queueTranscriptOnly).
const waitingNotice = (sid, agent, turn = true) => ({
  ...base(sid), type: 'user',
  message: { role: 'user', content: `<task-notification>\n<task-id>${agent}</task-id>\n<status>completed</status>\n<summary>Agent "Helper" is waiting on its own background work</summary>\n<note>This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports.</note>\n</task-notification>` },
  origin: { kind: 'task-notification', producer: 'session-task' },
  promptSource: 'system', resultEndsInWaitingNote: true,
  ...(turn ? { turnOrigin: 'task_notification' } : { queueTranscriptOnly: true, queueSkipAttachments: true }),
});
// A helper's notice that it has finished, which starts a turn.
const notice = (sid, agent) => ({
  ...base(sid), type: 'user',
  message: { role: 'user', content: `<task-notification>\n<task-id>${agent}</task-id>\n<status>completed</status>\n<summary>Agent "Helper" finished</summary>\n</task-notification>` },
  origin: { kind: 'task-notification', producer: 'session-task' },
  promptSource: 'system', turnOrigin: 'task_notification',
});
const enqueue = (sid, content = '<task-notification>…') => ({ type: 'queue-operation', operation: 'enqueue', sessionId: sid, content });
const dequeue = (sid) => ({ type: 'queue-operation', operation: 'dequeue', sessionId: sid });
const toolCall = (sid) => ({ ...base(sid), type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'toolu_x' + (++seq), name: 'Bash', input: { command: 'make' } }], stop_reason: 'tool_use' } });
const interrupted = (sid) => ({ ...base(sid), type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } });
const apiError = (sid) => ({
  ...base(sid), type: 'assistant', isApiErrorMessage: true,
  message: { role: 'assistant', model: '<synthetic>', content: [{ type: 'text', text: 'API Error: 529 Overloaded' }], stop_reason: 'stop_sequence' },
});

// A scenario's transcript: its entries a second and a half apart, the last AGO ago (or [ago]).
function transcript(name, build, mtimeAgo = AGO, ago = AGO) {
  const sid = crypto.randomUUID();
  sessions[name] = sid;
  const entries = build(sid);
  const end = Date.now() - ago;
  const lines = entries.map((e, i) => JSON.stringify({ ...e, timestamp: new Date(end - (entries.length - 1 - i) * 1500).toISOString() }));
  const file = path.join(root, 'cfg', 'projects', PROJECT, sid + '.jsonl');
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const t = new Date(Date.now() - mtimeAgo);
  fs.utimesSync(file, t, t);
  return { sid, file };
}

const preload = `
if (/bridge\\.js$/.test(process.argv[1] || '')) return;
// node takes the first word after its options ("agents") as a script to run, and makes it a path.
const a = process.argv.slice(1).map((x) => require('path').basename(x));
if (a[0] === 'agents') { process.stdout.write(require('fs').readFileSync(process.env.FAKE_AGENTS_FILE, 'utf8')); }
// "claude attach": a terminal that paints once and takes keys until the bridge closes it.
if (a[0] === 'attach') { require('module').runMain = () => {}; process.stdout.write('ready'); process.stdin.resume(); setTimeout(() => process.exit(0), 30000); return; }
process.exit(0);
`;

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-stale-'));
  work = path.join(root, 'work');
  fs.mkdirSync(work);
  fs.mkdirSync(path.join(root, 'cfg', 'projects', PROJECT), { recursive: true });
  fs.mkdirSync(path.join(root, 'state'));
  fs.mkdirSync(path.join(root, 'desktop'));
  fs.writeFileSync(path.join(root, 'fake-claude.js'), preload);

  // 1. The helper reported (hand-back), the turn that answered it is over, and the service goes on
  //    saying busy: the finished chat read as working. Not working.
  transcript('reported', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'The helper is done.'), turnEnded(s)]);
  // 2. The same with the notice that says the helper still had background work of its own.
  transcript('waiting-notice', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'The helper is done.'), turnEnded(s), waitingNotice(s, 'agA'), reply(s, 'It has reported.'), turnEnded(s)]);
  // 3. Several helpers, all reported. Not working.
  transcript('all-reported', (s) => [
    human(s, 'Start three helpers.'), ...launch(s, 'agA', 'One'), ...launch(s, 'agB', 'Two'), ...launch(s, 'agC', 'Three'), reply(s, 'Started.'), turnEnded(s),
    handBack(s, 'agB'), reply(s, 'Two is done.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'One is done.'), turnEnded(s), handBack(s, 'agC'), reply(s, 'Three is done.'), turnEnded(s),
  ]);
  // 4. A helper still at work (the turn that started it is over, quiet for minutes). Not working:
  //    the helper is at work, not the chat.
  transcript('helper-at-work', (s) => [human(s, 'Start two helpers.'), ...launch(s, 'agA', 'One'), ...launch(s, 'agB', 'Two'), reply(s, 'Started.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'One is done.'), turnEnded(s)]);
  // 5. A turn that is open (its last entry is your message). Working.
  transcript('open-turn', (s) => [human(s, 'Hello.'), reply(s, 'Hi.'), turnEnded(s), human(s, 'Do the thing.')]);
  // 6. A helper that reported, but whose own transcript is being written (it resumed by itself). Not
  //    working: its next hand-back starts a turn of the chat's own.
  const resumed = transcript('resumed', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'The helper is done.'), turnEnded(s)]);
  fs.mkdirSync(path.join(resumed.file.replace(/\.jsonl$/, ''), 'subagents'), { recursive: true });
  fs.writeFileSync(path.join(resumed.file.replace(/\.jsonl$/, ''), 'subagents', 'agent-agA.jsonl'), '{}\n'); // written just now
  // 7. A helper reported, then was sent another message: at work again, the chat's turn over. Not working.
  transcript('messaged-again', (s) => {
    const id = 'toolu_x' + (++seq);
    return [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'Done.'), turnEnded(s),
      human(s, 'Ask it to do one more thing.'),
      { ...base(s), type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'SendMessage', input: { to: 'agA', summary: 'More', message: 'One more thing' } }], stop_reason: 'tool_use' } },
      { ...base(s), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Message queued for delivery' }] } },
      reply(s, 'I have asked it.'), turnEnded(s)];
  });

  // 8. The turn that started a helper has just answered, and Claude Code has closed it: not working
  //    at once, so the reply is read aloud now, not when the helper is done (or 45 seconds on).
  transcript('just-answered', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s)], 0, 0);
  // 9. A later turn, the hand-back of one helper with another still at work, has just been answered. Not working.
  transcript('handback-answered', (s) => [human(s, 'Start two helpers.'), ...launch(s, 'agA', 'One'), ...launch(s, 'agB', 'Two'), reply(s, 'Started.'), turnEnded(s), handBack(s, 'agA'), reply(s, 'One is done.'), turnEnded(s)], 0, 0);
  // 10. Just answered, but the entry that closes the turn is not written yet: working for a while still.
  //     Only the service's word makes it working, so it also tells when the bridge has looked.
  transcript('answer-not-closed', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.')], 0, 0);
  // 11. A hand-back turn closed, but a notice was taken from the queue while its reply was being
  //     written (so before turn_duration in the file), and the notice's own entry, the start of the
  //     next turn, is not written yet: working.
  transcript('queued-after', (s) => [human(s, 'Start two helpers.'), ...launch(s, 'agA', 'One'), ...launch(s, 'agB', 'Two'), reply(s, 'Started.'), turnEnded(s),
    enqueue(s, '<agent-message from="agA">…'), dequeue(s), handBack(s, 'agA'), enqueue(s), dequeue(s), reply(s, 'One is done.'), turnEnded(s)], 0, 0);
  // 12. A helper at work and the turn over, and you send a message: it goes in as a new turn.
  transcript('send-while-helper', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s)]);
  // 13. A notice started a turn a minute ago, and Claude is still writing its first reply (nothing
  //     after the notice yet): working, though nothing has been said for a while.
  transcript('notice-turn', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s),
    enqueue(s), dequeue(s), notice(s, 'agA')], 60_000, 60_000);
  // 14. The same in a transcript of an older Claude Code, which writes no turn_duration entries: over
  //     once quiet for a while, as before.
  transcript('notice-turn-old', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), notice(s, 'agA')], 60_000, 60_000);
  // 15. Stopped (Esc) a moment ago, with a helper still at work: no turn_duration entry follows a
  //     stop, and it is over at once.
  transcript('interrupted', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s),
    human(s, 'Build it.'), toolCall(s), interrupted(s)], 0, 0);
  // 16. An error from the API a moment ago, with a helper still at work: over at once.
  transcript('api-error', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s),
    human(s, 'Build it.'), apiError(s)], 0, 0);
  // 17. A helper's interim notice ("waiting on its own background work") a moment ago, which Claude
  //     Code only records: no turn, so not working, and a message sent now goes in as a new turn.
  transcript('waiting-now', (s) => [human(s, 'Start a helper.'), ...launch(s, 'agA', 'Docs'), reply(s, 'Started.'), turnEnded(s),
    enqueue(s), dequeue(s), waitingNotice(s, 'agA', false)], 0, 0);
  // 18. At work on your message (busy, an open turn), when you change its model and effort.
  transcript('model-busy', (s) => [human(s, 'Hello.'), reply(s, 'Hi.'), turnEnded(s), human(s, 'Do the thing.'), toolCall(s)]);
  // 19. Another chat, sent messages to make the bridge look at the service again.
  transcript('poke', (s) => [human(s, 'Hello.'), reply(s, 'Hi.'), turnEnded(s)]);

  const saved = {};
  const agents = [];
  for (const [name, sid] of Object.entries(sessions)) {
    saved[sid] = { short: sid.slice(0, 8), project: PROJECT, cwd: work, sig: 'claude-opus-5-5|medium', title: name, at: Date.now(), dir: path.join(root, 'cfg') };
    agents.push({ pid: 4000 + agents.length, id: sid.slice(0, 8), cwd: work, kind: 'background', startedAt: Date.now() - 3600_000, sessionId: sid, name, status: 'busy', state: 'working' });
  }
  fs.writeFileSync(path.join(root, 'state', 'rc.json'), JSON.stringify(saved));
  fs.writeFileSync(path.join(root, 'agents.json'), JSON.stringify(agents));

  port = await freePort();
  proc = spawn(process.execPath, [BRIDGE], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...process.env,
      NODE_OPTIONS: '--require ' + JSON.stringify(path.join(root, 'fake-claude.js').replace(/\\/g, '/')),
      FAKE_AGENTS_FILE: path.join(root, 'agents.json'),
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
    proc.stdout.on('data', (d) => { log += d; if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge exited')); });
  });
  // The bridge asks the service as it starts, and takes all the answers in at once: once the session
  // that is working for no other reason than the service's word shows working, they all have been.
  const until = Date.now() + 15000;
  for (;;) {
    const j = await get(`/api/messages?project=${PROJECT}&session=${sessions['answer-not-closed']}&n=5`);
    if (j.busy) break;
    if (Date.now() > until) throw new Error('the bridge never looked at the service');
    await new Promise((r) => setTimeout(r, 200));
  }
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

function post(url, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const req = testHttps.request(path.join(root, 'state'), { host: '127.0.0.1', port, path: url, method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json', 'Content-Length': data.length } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.end(data);
  });
}

const busy = async (name) => (await get(`/api/messages?project=${PROJECT}&session=${sessions[name]}&n=5`)).busy;

test('busy by the service, the helper reported and the turn is over: not working', async () => {
  assert.strictEqual(await busy('reported'), false);
});

test('busy by the service, the helper reported with background work of its own still going: not working', async () => {
  assert.strictEqual(await busy('waiting-notice'), false);
});

test('busy by the service, several helpers and all of them reported: not working', async () => {
  assert.strictEqual(await busy('all-reported'), false);
});

test('busy by the service, a helper still at work and the turn over: not working', async () => {
  assert.strictEqual(await busy('helper-at-work'), false);
});

test('busy by the service, a turn open in the transcript: working', async () => {
  assert.strictEqual(await busy('open-turn'), true);
});

test('busy by the service, a helper that reported is writing again: not working (its hand-back starts a turn)', async () => {
  assert.strictEqual(await busy('resumed'), false);
});

test('busy by the service, a helper that reported was sent another message and the turn is over: not working', async () => {
  assert.strictEqual(await busy('messaged-again'), false);
});

test('a turn that started a helper, just answered and closed: not working at once, so the reply is read aloud', async () => {
  assert.strictEqual(await busy('just-answered'), false);
});

test('a hand-back turn just answered, another helper still at work: not working, so that reply is read aloud too', async () => {
  assert.strictEqual(await busy('handback-answered'), false);
});

test('an answer a moment ago whose turn Claude Code has not closed yet: still working', async () => {
  assert.strictEqual(await busy('answer-not-closed'), true);
});

test('a turn closed with a notice queued after it: still working', async () => {
  assert.strictEqual(await busy('queued-after'), true);
});

test('a message sent while a helper works and the turn is over goes in as a new turn, not queued mid-turn', async () => {
  const sid = sessions['send-while-helper'];
  const r = await post('/api/send', { project: PROJECT, session: sid, text: 'Anything else?' });
  assert.strictEqual(r.session, sid);
  const line = log.split('\n').find((l) => l.includes(sid + ' message'));
  assert.ok(line, 'the bridge says how the message went in');
  assert.match(line, /message sent \(background session/);
});

test('a turn a notice started, its first reply still being written a minute on: working', async () => {
  assert.strictEqual(await busy('notice-turn'), true);
});

test('the same in a transcript with no turn_duration entries (an older Claude Code): over once quiet', async () => {
  assert.strictEqual(await busy('notice-turn-old'), false);
});

test('stopped a moment ago while a helper works: not working at once', async () => {
  assert.strictEqual(await busy('interrupted'), false);
});

test('an API error a moment ago while a helper works: not working at once', async () => {
  assert.strictEqual(await busy('api-error'), false);
});

test("a helper's interim notice a moment ago, only recorded: not working, and a message then is a new turn", async () => {
  const sid = sessions['waiting-now'];
  assert.strictEqual(await busy('waiting-now'), false);
  const r = await post('/api/send', { project: PROJECT, session: sid, text: 'Anything else?' });
  assert.strictEqual(r.session, sid);
  const line = log.split('\n').find((l) => l.includes(sid + ' message'));
  assert.ok(line, 'the bridge says how the message went in');
  assert.match(line, /message sent \(background session/);
});

test('a model or effort change while the session works waits until it is idle, and the watch is told', async () => {
  const sid = sessions['model-busy'];
  const savedSig = () => JSON.parse(fs.readFileSync(path.join(root, 'state', 'rc.json'), 'utf8'))[sid].sig;
  assert.strictEqual(await busy('model-busy'), true);
  const m = await post('/api/model', { project: PROJECT, session: sid, model: 'claude-opus-5-5', effort: 'high' });
  assert.strictEqual(m.effort, 'high');
  assert.match(m.problem, /Takes effect once/, 'the watch says the change is still to come');
  // A message meanwhile goes into the session as it runs, which keeps its old options.
  await post('/api/send', { project: PROJECT, session: sid, text: 'And this.' });
  assert.strictEqual(savedSig(), 'claude-opus-5-5|medium', 'the session still runs with what it was started with');
  assert.ok(!log.includes(sid + ' model or effort changed'), 'not started over while at work');
  // The service says it is idle: started over with the new options.
  const agentsFile = path.join(root, 'agents.json');
  const agents = JSON.parse(fs.readFileSync(agentsFile, 'utf8'));
  for (const a of agents) if (a.sessionId === sid) a.status = 'idle';
  fs.writeFileSync(agentsFile, JSON.stringify(agents));
  const until = Date.now() + 20_000;
  while (!log.includes(sid + ' model or effort changed')) {
    if (Date.now() > until) assert.fail('the change was never made');
    await post('/api/send', { project: PROJECT, session: sessions.poke, text: 'Hello again.' }).catch(() => {}); // the bridge looks at the service
    await new Promise((r) => setTimeout(r, 500));
  }
});

'use strict';
// Run with: node --test bridge/
//
// Answering a session's AskUserQuestion dialog from the watch: the questions and answers themselves
// (answers.js), then a real bridge on a free port with a state folder of its own, a made-up transcript
// holding the dialog, and the real permission hook standing in for Claude Code's side. Nothing of the
// running bridge is touched. Every time here is the clock's own, none is a fixed date.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const testHttps = require('./test-https.js'); // the app API is https only, held to the bridge's key
const http = require('http');
const { spawn } = require('child_process');
const answers = require('./answers.js');

const BRIDGE = path.join(__dirname, 'bridge.js');
const HOOK = path.join(__dirname, '..', 'hooks', 'permission-request.js');
const TOKEN = 'answer-test-token-0123456789';

// --- The questions and answers themselves ---

const ask = (extra = {}) => ({
  questions: [
    { question: 'Which style?', header: 'Style', multiSelect: false, options: [{ label: 'Plain', description: 'No frills' }, { label: 'Fancy', description: 'All the frills' }] },
    { question: 'Which extras?', header: 'Extras', multiSelect: true, options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }, { label: 'C', description: 'c' }] },
  ],
  ...extra,
});

test('questions: read as they are, or left to the computer when the watch cannot answer them', () => {
  const qs = answers.questionsOf(ask());
  assert.strictEqual(qs.length, 2);
  assert.strictEqual(qs[0].question, 'Which style?');
  assert.strictEqual(qs[1].multiSelect, true);
  assert.deepStrictEqual(qs[0].options.map((o) => o.label), ['Plain', 'Fancy']);
  for (const bad of [null, {}, { questions: 'x' }, { questions: [] }, { questions: [null] }]) assert.strictEqual(answers.questionsOf(bad), null);
  const q = (over) => ({ questions: [{ question: 'Q?', options: [{ label: 'A' }, { label: 'B' }], ...over }] });
  assert.ok(answers.questionsOf(q({})), 'no description, no header and no multiSelect is fine');
  assert.strictEqual(answers.questionsOf(q({ question: '' })), null);
  assert.strictEqual(answers.questionsOf(q({ question: 'x'.repeat(1001) })), null);
  assert.strictEqual(answers.questionsOf(q({ options: [] })), null);
  assert.strictEqual(answers.questionsOf(q({ options: [{ label: '' }] })), null);
  assert.strictEqual(answers.questionsOf(q({ options: Array.from({ length: 7 }, (_, i) => ({ label: 'o' + i })) })), null);
  assert.strictEqual(answers.questionsOf({ questions: Array.from({ length: 5 }, (_, i) => ({ question: 'Q' + i, options: [{ label: 'A' }] })) }), null);
  assert.strictEqual(answers.questionsOf({ questions: [{ question: 'Same?', options: [{ label: 'A' }] }, { question: 'Same?', options: [{ label: 'B' }] }] }), null, 'two alike would share one answer');
});

test('signature: the same dialog in two copies agrees; a changed question or option does not', () => {
  const a = answers.questionsOf(ask());
  assert.strictEqual(answers.signature(a), answers.signature(answers.questionsOf(JSON.parse(JSON.stringify(ask())))));
  const other = ask();
  other.questions[0].options[1].label = 'Fancier';
  assert.notStrictEqual(answers.signature(a), answers.signature(answers.questionsOf(other)));
  const reworded = ask();
  reworded.questions[1].question = 'Which extra?';
  assert.notStrictEqual(answers.signature(a), answers.signature(answers.questionsOf(reworded)));
});

test('view: cleaned of controls and angle brackets, cut, and carries every label and description', () => {
  const v = answers.viewOf(answers.questionsOf({ questions: [{ question: 'Use <b>bold</b>?\n\u001b[31m', header: 'H', multiSelect: true, options: [{ label: 'x'.repeat(100), description: 'd'.repeat(300) }, { label: 'Two' }] }] }));
  assert.ok(!/[<>\u001b\n]/.test(v[0].question));
  assert.strictEqual(v[0].multiSelect, true);
  assert.ok(v[0].options[0].label.length <= 60 && v[0].options[0].description.length <= 160);
  assert.strictEqual(v[0].options[1].description, '');
});

test('answers: one pick or some text for a single question, any picks and text for a multiple one', () => {
  const qs = answers.questionsOf(ask());
  const built = (given) => ({ ...answers.buildAnswers(qs, given) });
  assert.deepStrictEqual(built([{ picks: [1] }, { picks: [2, 0] }]), { 'Which style?': 'Fancy', 'Which extras?': 'A, C' });
  assert.deepStrictEqual(built([{ other: 'Something else' }, { picks: [1], other: 'and D' }]), { 'Which style?': 'Something else', 'Which extras?': 'B, and D' });
  assert.deepStrictEqual(built([{ picks: [0] }, { other: 'only text' }]), { 'Which style?': 'Plain', 'Which extras?': 'only text' });
  const bad = (given, text) => assert.throws(() => answers.buildAnswers(qs, given), (e) => e instanceof answers.AnswerError && e.status === 400 && text.test(e.message), JSON.stringify(given));
  bad([{ picks: [0] }], /One answer for each/);
  bad('x', /One answer for each/);
  bad([{ picks: [0] }, { picks: [0] }, { picks: [0] }], /One answer for each/);
  bad([{ picks: [2] }, { picks: [0] }], /Unknown option/);
  bad([{ picks: [-1] }, { picks: [0] }], /Unknown option/);
  bad([{ picks: [0.5] }, { picks: [0] }], /Unknown option/);
  bad([{ picks: ['0'] }, { picks: [0] }], /Unknown option/);
  bad([{ picks: [0, 1] }, { picks: [0] }], /takes one answer/);
  bad([{ picks: [0], other: 'both' }, { picks: [0] }], /takes one answer/);
  bad([{ picks: [0] }, { picks: [1, 1] }], /same option twice/);
  bad([{ picks: [] }, { picks: [0] }], /Nothing chosen/);
  bad([{ other: '   ' }, { picks: [0] }], /Nothing chosen/);
  bad([{ picks: [0] }, null], /Bad answer/);
  bad([{ picks: 'x' }, { picks: [0] }], /Bad choice/);
  bad([{ other: 5 }, { picks: [0] }], /Bad text/);
});

test('answers: free text is cleaned and capped', () => {
  const qs = answers.questionsOf({ questions: [{ question: 'Q?', options: [{ label: 'A' }, { label: 'B' }] }] });
  const text = { ...answers.buildAnswers(qs, [{ other: 'say "hi" <script>\n\u001b[2Jnow' + 'x'.repeat(2000) }]) }['Q?'];
  assert.ok(text.length <= answers.MAX_ANSWER_CHARS, text.length);
  assert.ok(!/[<>"\n\u001b]/.test(text), text);
  assert.ok(text.startsWith("say 'hi'"));
  assert.deepStrictEqual(Object.keys(answers.buildAnswers(qs, [{ picks: [0] }])), ['Q?']);
  const proto = answers.questionsOf({ questions: [{ question: '__proto__', options: [{ label: 'A' }] }] });
  assert.deepStrictEqual(Object.keys(answers.buildAnswers(proto, [{ picks: [0] }])), ['__proto__']);
});

test('waits: only a hook that can carry an answer is offered one; one answer reaches them once; the list is bounded', () => {
  const waits = new answers.QuestionWaits(3);
  const got = [];
  const w = (id, over = {}) => ({ id, session: 's1', sig: 'sig', canAnswer: true, time: 1, resolve: (r) => got.push([id, r]), ...over });
  waits.add(w('a', { canAnswer: false }));
  assert.strictEqual(waits.answerable('s1', 'sig'), false, 'an older hook cannot');
  waits.add(w('b'));
  assert.strictEqual(waits.answerable('s1', 'sig'), true);
  assert.strictEqual(waits.answerable('s2', 'sig'), false);
  assert.strictEqual(waits.answerable('s1', 'other'), false);
  assert.strictEqual(waits.deliver('s1', 'sig', { Q: 'A' }), true);
  assert.deepStrictEqual(got, [['b', { answer: 'answers', answers: { Q: 'A' } }]]);
  assert.strictEqual(waits.deliver('s1', 'sig', { Q: 'A' }), false, 'single use');
  assert.strictEqual(waits.size, 1);
  waits.add(w('c', { session: 's3' }));
  waits.add(w('d', { session: 's4' }));
  waits.add(w('e', { session: 's5' }));
  assert.strictEqual(waits.size, 3);
  assert.deepStrictEqual(got[1], ['a', { answer: 'none' }], 'the oldest is let go, answering nothing');
});

test('answered: remembers a bounded number of calls', () => {
  const done = new answers.Answered(3);
  for (const id of ['t1', 't2', 't3', 't4']) done.add(id);
  assert.strictEqual(done.has('t1'), false);
  assert.strictEqual(done.has('t4'), true);
});

// --- A real bridge ---

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

async function startBridge(env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ans-'));
  for (const d of ['state', 'cfg/projects', 'desktop']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'token'), TOKEN + '\n');
  const port = await freePort();
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const full = {
    ...own,
    CUFF_CLAUDE_BIN: process.execPath,
    CLAUDE_CONFIG_DIR: path.join(root, 'cfg'),
    CUFF_STATE_DIR: path.join(root, 'state'),
    CUFF_DESKTOP_DIR: path.join(root, 'desktop'),
    CUFF_HOST: '127.0.0.1',
    CUFF_PORT: String(port),
    CUFF_TOKEN: TOKEN,
    CUFF_TRAY: '0',
    ...env,
  };
  const proc = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: full });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const b = { root, port, proc, state: path.join(root, 'state'), output: () => out, stop() { proc.kill(); try { fs.rmSync(root, { recursive: true, force: true }); } catch {} } };
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start: ' + out)), 15000);
    proc.stdout.on('data', () => { if (out.includes('listening')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => { clearTimeout(t); resolve(); });
  });
  return b;
}

function api(b, method, url, body, token = TOKEN) {
  return new Promise((resolve, reject) => {
    const req = testHttps.request(b.state, { host: '127.0.0.1', port: b.port, path: url, method, headers: { Host: 'localhost:' + b.port, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, body: text, json }); });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('never happened: ' + what);
    await sleep(50);
  }
}

const SID = '5d1a6f52-0c47-4a43-9d5a-7a1b6a0c1e11';
const PROJECT = 'proj-ask';

/** A session whose last turn has stopped on an AskUserQuestion call (id [tool]). */
function writeAsking(b, input, tool = 'toolu_ask1', sid = SID, ageMs = 20_000) {
  const dir = path.join(b.root, 'cfg', 'projects', PROJECT);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(b.root, 'work'), { recursive: true }); // (a chat of a folder that is gone is not listed)
  const base = { parentUuid: null, isSidechain: false, sessionId: sid, cwd: path.join(b.root, 'work'), version: '2.1.334' };
  const lines = [
    { ...base, uuid: crypto.randomUUID(), type: 'user', timestamp: new Date(Date.now() - ageMs - 1000).toISOString(), message: { role: 'user', content: 'Ask me something.' } },
    { ...base, uuid: crypto.randomUUID(), type: 'assistant', timestamp: new Date(Date.now() - ageMs).toISOString(), message: { role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: tool, name: 'AskUserQuestion', input }] } },
  ];
  const file = path.join(dir, sid + '.jsonl');
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  // Settled by default: written more than the few seconds the bridge leaves a transcript alone for.
  const old = new Date(Date.now() - ageMs);
  fs.utimesSync(file, old, old);
  return file;
}

/** The dialog answered at the computer: its result is written to the transcript. */
function writeAnswered(file, tool = 'toolu_ask1') {
  const line = { parentUuid: null, isSidechain: false, sessionId: SID, uuid: crypto.randomUUID(), type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: 'The user answered.' }] } };
  fs.appendFileSync(file, JSON.stringify(line) + '\n');
}

/** What Claude Code gives the hook, run as it runs it; resolves with what the hook printed once it ends. */
function runHook(b, input, { session = SID, tool = 'AskUserQuestion', wait = 30, env = {} } = {}) {
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const p = spawn(process.execPath, [HOOK], { env: { ...own, CUFF_STATE_DIR: b.state, CUFF_PORT: String(b.port), CUFF_PERMISSION_WAIT: String(wait), ...env }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const done = new Promise((resolve) => p.on('exit', () => resolve(out)));
  p.stdin.end(JSON.stringify({ hook_event_name: 'PermissionRequest', tool_name: tool, tool_input: input, session_id: session, cwd: path.join(b.root, 'work') }));
  return { done, kill: () => p.kill() };
}

const messages = (b, sid = SID) => api(b, 'GET', `/api/messages?project=${PROJECT}&session=${sid}&n=10`);
const answerBody = (over = {}) => ({ project: PROJECT, session: SID, tool: 'toolu_ask1', answers: [{ picks: [1] }, { picks: [0, 2] }], ...over });

test('a dialog with no hook waiting is shown but cannot be answered from the watch', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    const got = (await messages(b)).json;
    assert.ok(got.ask.startsWith('Which style?'), 'the plain text is still there');
    assert.strictEqual(got.pending.tool, 'toolu_ask1');
    assert.strictEqual(got.pending.answerable, false);
    assert.strictEqual(got.pending.questions.length, 2);
    assert.deepStrictEqual(got.pending.questions[0], { question: 'Which style?', header: 'Style', multiSelect: false, options: [{ label: 'Plain', description: 'No frills' }, { label: 'Fancy', description: 'All the frills' }] });
    assert.strictEqual(got.pending.questions[1].multiSelect, true);
    const r = await api(b, 'POST', '/api/session/answer', answerBody());
    assert.strictEqual(r.status, 409);
    assert.match(r.json.error, /only be answered at the computer/);
    // A plan to approve, or a call the watch can't make buttons of, has no `pending` at all.
    writeAsking(b, { questions: [{ question: 'Too many?', options: Array.from({ length: 9 }, (_, i) => ({ label: 'o' + i })) }] });
    assert.strictEqual((await messages(b)).json.pending, undefined);
  } finally { b.stop(); }
});

test('the token is needed, and the route reads only what it should', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody(), 'wrong-token-0123456789')).status, 401);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ project: '../x' }))).status, 400);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ session: 'not-a-session' }))).status, 400);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ session: '' }))).status, 400);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ tool: '' }))).status, 400);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ session: crypto.randomUUID() }))).status, 404);
  } finally { b.stop(); }
});

test('a hook that can carry it: the watch answers once, the hook returns it as the dialog\'s answers, and no permission prompt is involved', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    const hook = runHook(b, ask());
    const pending = await until(async () => { const p = (await messages(b)).json.pending; return p && p.answerable ? p : null; }, 'the question to become answerable');
    assert.strictEqual(pending.tool, 'toolu_ask1');
    // It is a question, not a permission prompt: nothing to Allow.
    assert.deepStrictEqual((await api(b, 'GET', '/api/permissions')).json.items, []);
    assert.strictEqual((await api(b, 'POST', '/api/permission/answer', { id: 'anything', allow: true })).status, 404);
    // A wrong call id, a wrong option, a wrong count: refused, and the dialog is still there to answer.
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ tool: 'toolu_other' }))).status, 409);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ answers: [{ picks: [5] }, { picks: [0] }] }))).status, 400);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ answers: [{ picks: [0, 1] }, { picks: [0] }] }))).status, 400);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ answers: [{ picks: [0] }] }))).status, 400);
    assert.strictEqual((await messages(b)).json.pending.answerable, true);
    const ok = await api(b, 'POST', '/api/session/answer', answerBody({ answers: [{ picks: [1] }, { picks: [0, 2], other: 'and "more"' }] }));
    assert.strictEqual(ok.status, 200, ok.body);
    assert.match(JSON.stringify(ok), /at\\*":\d{13}/, 'when, for the wait for the reply');
    const printed = JSON.parse(await hook.done);
    assert.strictEqual(printed.hookSpecificOutput.hookEventName, 'PermissionRequest');
    const decision = printed.hookSpecificOutput.decision;
    assert.strictEqual(decision.behavior, 'allow');
    assert.deepStrictEqual(decision.updatedInput.answers, { 'Which style?': 'Fancy', 'Which extras?': "A, C, and 'more'" });
    assert.deepStrictEqual(decision.updatedInput.questions, ask().questions, 'the dialog\'s own input comes back with the answers added');
    // Single use: a second tap on the same question finds nothing waiting.
    const again = await api(b, 'POST', '/api/session/answer', answerBody());
    assert.strictEqual(again.status, 409);
    assert.match(again.json.error, /no longer waiting/);
    assert.ok(!/Fancy|Which style|more/.test(b.output()), 'what was asked and answered is not in the log');
  } finally { b.stop(); }
});

test('answered at the computer first: the question no longer waits, and the watch cannot answer it', async () => {
  const b = await startBridge();
  try {
    const file = writeAsking(b, ask());
    const hook = runHook(b, ask());
    await until(async () => { const p = (await messages(b)).json.pending; return p && p.answerable; }, 'answerable');
    writeAnswered(file);
    const r = await api(b, 'POST', '/api/session/answer', answerBody());
    assert.strictEqual(r.status, 409);
    assert.match(r.json.error, /no longer waiting/);
    assert.strictEqual((await messages(b)).json.pending, undefined);
    hook.kill();
    await hook.done;
  } finally { b.stop(); }
});

test('the hook gave up (the dialog was answered at the computer, or it was cut off): nothing is left to answer', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    const hook = runHook(b, ask());
    await until(async () => { const p = (await messages(b)).json.pending; return p && p.answerable; }, 'answerable');
    hook.kill();
    await hook.done;
    await until(async () => (await messages(b)).json.pending.answerable === false, 'the waiting hook to be forgotten');
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody())).status, 409);
  } finally { b.stop(); }
});

test('a hook from before answers existed (it does not say so) is never offered one, and never sees an answer', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    // As the older hook asks: the whole input, a wait, and no hookVersion.
    const old = http.request({ host: '127.0.0.1', port: b.port, path: '/api/permission/ask', method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' } }, () => {});
    old.on('error', () => {});
    old.end(JSON.stringify({ tool_name: 'AskUserQuestion', tool_input: ask(), session_id: SID, cwd: b.root, wait: 30 }));
    await sleep(500);
    const got = (await messages(b)).json;
    assert.strictEqual(got.pending.answerable, false);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody())).status, 409);
    assert.deepStrictEqual((await api(b, 'GET', '/api/permissions')).json.items, [], 'and no Allow for it either');
    old.destroy();
  } finally { b.stop(); }
});

test('a hook for another dialog of the session does not make this one answerable', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    const elsewhere = ask();
    elsewhere.questions[0].options[0].label = 'Different';
    const hook = runHook(b, elsewhere);
    await sleep(700);
    assert.strictEqual((await messages(b)).json.pending.answerable, false);
    const other = runHook(b, ask(), { session: crypto.randomUUID() });
    await sleep(700);
    assert.strictEqual((await messages(b)).json.pending.answerable, false, 'nor does the same dialog of another session');
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody())).status, 409);
    hook.kill(); other.kill();
    await Promise.all([hook.done, other.done]);
  } finally { b.stop(); }
});

test('a permission prompt can never be answered as a question, and a question never as a permission', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    // The session also has a permission prompt waiting (a Bash command): it is listed for Allow and Deny.
    const bash = runHook(b, { command: 'ls' }, { tool: 'Bash' });
    const item = await until(async () => (await api(b, 'GET', '/api/permissions')).json.items.find((x) => x.session === SID), 'the permission prompt');
    assert.strictEqual(item.tool, 'Bash');
    // Naming the permission's id, or the session while only a permission waits, answers nothing.
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody({ tool: item.id }))).status, 409);
    assert.strictEqual((await api(b, 'POST', '/api/session/answer', answerBody())).status, 409);
    assert.strictEqual((await api(b, 'GET', '/api/permissions')).json.items.length, 1, 'the prompt still waits');
    // And the question's hook is not in that list for Allow to skip it.
    const q = runHook(b, ask());
    await until(async () => (await messages(b)).json.pending.answerable, 'the question');
    assert.deepStrictEqual((await api(b, 'GET', '/api/permissions')).json.items.map((x) => x.tool), ['Bash']);
    await api(b, 'POST', '/api/permission/answer', { id: item.id, allow: true });
    assert.deepStrictEqual(JSON.parse(await bash.done).hookSpecificOutput.decision, { behavior: 'allow' });
    assert.strictEqual((await messages(b)).json.pending.answerable, true, 'the question was untouched');
    q.kill();
    await q.done;
  } finally { b.stop(); }
});

test('the hook: an answer that does not fit the dialog, or an Allow for it, prints nothing and leaves the dialog at the computer', async () => {
  const b = await startBridge();
  try {
    // A stand-in bridge: proves itself (the hook asks first), then answers however the test says.
    for (const reply of [
      { answer: 'allow' },
      { answer: 'deny' },
      { answer: 'answers', answers: { 'Which style?': 'Fancy' } },
      { answer: 'answers', answers: { 'Which style?': 'Fancy', 'Which extras?': 'A', 'Another?': 'x' } },
      { answer: 'answers', answers: { 'Which style?': 'Fancy', 'Which extras?': 7 } },
      { answer: 'answers', answers: [] },
      { answer: 'answers' },
      { answer: 'none' },
    ]) {
      const fake = http.createServer((req, res) => {
        if (req.url.startsWith('/api/identity')) {
          const challenge = new URL(req.url, 'http://x').searchParams.get('challenge');
          res.end(JSON.stringify({ proof: crypto.createHmac('sha256', TOKEN).update('cuff-code-bridge:' + challenge).digest('hex') }));
        } else { req.resume(); req.on('end', () => res.end(JSON.stringify(reply))); }
      });
      const port = await freePort();
      await new Promise((r) => fake.listen(port, '127.0.0.1', r));
      try {
        const hook = runHook({ ...b, port }, ask());
        assert.strictEqual(await hook.done, '', JSON.stringify(reply));
      } finally { fake.close(); }
    }
  } finally { b.stop(); }
});

test('the hook: a full set of answers is returned as the dialog\'s answers; a permission prompt works as before', async () => {
  const b = await startBridge();
  try {
    const stand = (reply) => {
      const fake = http.createServer((req, res) => {
        if (req.url.startsWith('/api/identity')) {
          const challenge = new URL(req.url, 'http://x').searchParams.get('challenge');
          res.end(JSON.stringify({ proof: crypto.createHmac('sha256', TOKEN).update('cuff-code-bridge:' + challenge).digest('hex') }));
        } else {
          let body = '';
          req.on('data', (d) => { body += d; });
          req.on('end', () => { fake.seen = JSON.parse(body); res.end(JSON.stringify(reply)); });
        }
      });
      return fake;
    };
    const port = await freePort();
    const fake = stand({ answer: 'answers', answers: { 'Which style?': 'Fancy', 'Which extras?': 'A, B' } });
    await new Promise((r) => fake.listen(port, '127.0.0.1', r));
    const printed = JSON.parse(await runHook({ ...b, port }, ask()).done);
    assert.deepStrictEqual(printed.hookSpecificOutput.decision.updatedInput.answers, { 'Which style?': 'Fancy', 'Which extras?': 'A, B' });
    assert.strictEqual(fake.seen.hookVersion, 3, 'it says it can carry answers (2), and the choices a permission prompt offers (3)');
    fake.close();
    const port2 = await freePort();
    const fake2 = stand({ answer: 'deny' });
    await new Promise((r) => fake2.listen(port2, '127.0.0.1', r));
    assert.deepStrictEqual(JSON.parse(await runHook({ ...b, port: port2 }, { command: 'ls' }, { tool: 'Bash' }).done).hookSpecificOutput.decision, { behavior: 'deny', message: 'Denied from the watch.' });
    fake2.close();
  } finally { b.stop(); }
});

test('with no answer the hook is never the one holding the session up: it waits only as long as asked, then prints nothing', async () => {
  const b = await startBridge();
  try {
    writeAsking(b, ask());
    const started = Date.now();
    // The bridge lets the wait go after at least 10 s; the hook's own request ends then, printing nothing.
    const hook = runHook(b, ask(), { wait: 10 });
    await until(async () => (await messages(b)).json.pending.answerable, 'answerable');
    assert.strictEqual(await hook.done, '');
    assert.ok(Date.now() - started >= 9000);
    assert.strictEqual((await messages(b)).json.pending.answerable, false);
  } finally { b.stop(); }
}, { timeout: 40000 });

test('so many waiting hooks at once: the oldest is let go, the bridge stays up', async () => {
  const b = await startBridge();
  try {
    const hooks = [];
    for (let i = 0; i < 24; i++) hooks.push(runHook(b, ask(), { session: crypto.randomUUID() }));
    await sleep(2500);
    const stillUp = await api(b, 'GET', '/api/permissions');
    assert.strictEqual(stillUp.status, 200);
    for (const h of hooks) h.kill();
    await Promise.all(hooks.map((h) => h.done));
  } finally { b.stop(); }
}, { timeout: 40000 });

test('the question reaches the push link soon after the dialog opens, once, and not as a permission prompt', async () => {
  // (Always looked at, whatever is in front on the computer running the test; looked at every 15 s at most.)
  const b = await startBridge({ CUFF_IDLE_SEC: '0', CUFF_PUSH_SEC: '15' });
  try {
    // The phone listens (a first request makes the bridge note it; the next is held).
    const first = (await api(b, 'GET', '/api/push?boot=none&after=0&hold=30')).json;
    const held = api(b, 'GET', `/api/push?boot=${first.boot}&after=${first.seq}&hold=60`);
    await sleep(300);
    // The dialog opens: its call is written, then the hook asks.
    writeAsking(b, ask(), 'toolu_ask1', SID, 1500);
    const opened = Date.now();
    const hook = runHook(b, ask());
    const got = (await held).json;
    assert.ok(Date.now() - opened < 8_000, "told within seconds, not at the next minute's look");
    const items = got.items;
    assert.ok(items.length >= 1, JSON.stringify(got));
    assert.ok(items.every((i) => i.kind !== 'permission'), 'no Allow notification');
    const q = items.find((i) => i.session === SID);
    assert.ok(q && q.text.startsWith('Question: Which style?'), JSON.stringify(items));
    // Not again at the next minute's look.
    const next = await api(b, 'GET', `/api/push?boot=${first.boot}&after=${got.seq}&hold=30`);
    assert.strictEqual(next.json.items.filter((i) => i.session === SID).length, 0);
    hook.kill();
    await hook.done;
  } finally { b.stop(); }
}, { timeout: 120000 });

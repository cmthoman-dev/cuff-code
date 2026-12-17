'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { make } = require('./test-bridge.js');
const { DUET_MARK } = require('./chat-lines.js');
const { PROJECT: project } = require('./codex.js');

const { fixture, session, next } = require('./test-codex.js');

test('Claude starts a marked Codex conversation through the dedicated route', async t => {
  const b = make();
  t.after(() => b.stop());
  b.fake({});
  const dir = b.at('work');
  b.transcript(dir, session);
  fs.writeFileSync(b.at('state', 'config.json'), JSON.stringify({ CUFF_MCP_WRITES: '1' }));
  await b.start({ ...fixture(b), TEST_START_DIR: dir });
  const start = body => b.ask('POST', '/api/relay/start', { project, from: 'duet', text: 'Hello Codex', ...body });
  assert.equal((await start({ folder: 'missing' })).status, 404);
  const opened = await start({ folder: b.encodeCwd(dir) });
  assert.equal(opened.status, 200, JSON.stringify(opened.json));
  assert.equal(opened.json.session, next);
  const chat = (await b.ask('GET', '/api/messages?project=' + project + '&session=' + next)).json;
  assert.equal(chat.messages[0].text, DUET_MARK + '\nHello Codex');
});

test('explicitly disabling starts blocks a relay even with writes enabled', async t => {
  const b = make();
  t.after(() => b.stop());
  fs.writeFileSync(b.at('state', 'config.json'), JSON.stringify({ CUFF_MCP_WRITES: '1', CUFF_MCP_STARTS: '0' }));
  await b.start(fixture(b));
  assert.equal((await b.ask('POST', '/api/relay/start', { project, from: 'duet', text: 'hello' })).status, 403);
});

test('Claude and watch messages reach Codex, replies reach chat, wait and phone news', async t => {
  const b = make();
  t.after(() => b.stop());
  b.fake({});
  // Keep notification checks independent of which desktop window is focused.
  await b.start({ ...fixture(b), CUFF_IDLE_SEC: '0' });
  const get = async path => (await b.ask('GET', '/api/' + path)).json;
  const post = body => b.ask('POST', '/api/send', { project, ...body });
  const q = '?project=' + project + '&session=' + session;
  assert.equal((await get('home')).sessions[0].id, session);
  assert.equal((await get('projects')).projects[0].id, project);
  assert.equal((await get('details' + q)).account, 'home@example.test');
  assert.equal((await post({ text: 'no', from: 'duet' })).status, 400);
  assert.equal((await b.ask('POST', '/api/relay/start', { project, from: 'duet', text: 'no' })).status, 403);
  assert.equal((await post({ session: next, text: 'no', from: 'duet' })).status, 404);
  const since = Date.now() - 1000;
  assert.equal((await post({ session, text: 'Hello Codex', from: 'duet' })).status, 200);
  const chat = await get('messages' + q);
  assert.deepEqual(chat.messages.map(m => m.text), [DUET_MARK + '\nHello Codex', 'Hello Claude']);
  assert.equal(chat.context, 35);
  assert.equal(chat.usage.weekly, 25);
  assert.equal(chat.messages[1].label, 'Codex');
  assert.equal((await get('home')).recent.find(r => r.id === session).text, 'Hello Claude');
  assert.equal((await get('wait' + q + '&since=' + since)).text, 'Hello Claude');
  assert.equal((await get('news?since=' + since)).items[0].session, session);
  assert.equal((await post({ text: 'wait' })).json.session, next);
  assert.ok((await get('home')).sessions.some(s => s.id === next));
  const watch = await get('messages' + q.replace(session, next));
  assert.equal(watch.messages[0].text, 'wait');
  assert.equal(watch.busy, true);
  assert.equal((await post({ session: next, text: 'again' })).status, 409);
  assert.equal((await b.ask('POST', '/api/stop', { project, session: next })).status, 200);
  assert.equal((await get('messages' + q.replace(session, next))).busy, false);
  assert.equal((await b.ask('POST', '/api/compact', { project, session })).status, 200);
  assert.equal((await b.ask('POST', '/api/rename', { project, session, title: 'Updated' })).json.title, 'Codex - Updated');
  assert.equal((await b.ask('POST', '/api/archive', { project, session })).status, 200);
  assert.ok(!(await get('home')).sessions.some(s => s.id === session));
});

test('Codex is opt-in and a stale watch cannot start Claude under its project id', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ CUFF_CODEX: '0' });
  assert.equal((await b.ask('GET', '/api/home')).json.codex, undefined);
  assert.equal((await b.ask('POST', '/api/send', { project, text: 'hi' })).status, 404);
  assert.equal(b.calls().some(c => c.args.includes('-p')), false);
});

test('multiple ChatGPT profiles own their usage, sessions, models and turns', async t => {
  const b = make();
  t.after(() => b.stop());
  fs.mkdirSync(b.at('state', 'codex-accounts', 'work'), { recursive: true });
  await b.start(fixture(b));
  const get = async url => (await b.ask('GET', '/api/' + url)).json;
  const home = await get('home');
  const chatgpt = home.accounts.filter(a => a.provider === 'codex');
  assert.deepEqual(chatgpt.map(a => [a.email, a.usage.weekly, a.usage.fiveHour]), [
    ['home@example.test', 25, 12], ['work@example.test', 73, -1],
  ]);
  const work = chatgpt[1].id;
  assert.equal((await get('usage?account=' + work)).weekly, 73);
  const { id } = (await get('sessions?project=' + work)).sessions[0];
  const target = { project: work, session: id };
  const q = '?' + new URLSearchParams(target);
  assert.equal((await b.ask('GET', '/api/messages?project=' + project + '&session=' + id)).status, 404);
  assert.equal((await get('details' + q)).account, 'work@example.test');
  const before = await get('model' + q);
  assert.equal(before.effort, 'low');
  assert.deepEqual(before.efforts, ['low', 'medium']);
  const set = (model, effort) => b.ask('POST', '/api/model', { ...target, model, effort });
  assert.equal((await set('fake', 'low')).status, 400);
  assert.equal((await set('gpt-b', 'low')).status, 400);
  assert.equal((await set('gpt-b', 'xhigh')).status, 200);
  assert.equal((await get('model' + q)).effort, 'xhigh');
  assert.equal((await b.ask('POST', '/api/send', { ...target, text: 'wait' })).status, 200);
  assert.deepEqual(JSON.parse(fs.readFileSync(b.at('fake', 'turns.jsonl'), 'utf8')), { model: 'gpt-b', effort: 'xhigh', work: true });
  const m = await get('messages' + q);
  assert.equal(m.context, 35);
  assert.equal(m.usage.account, work);
  assert.equal(m.usage.weekly, 73);
  assert.match(m.model, /GPT-b.*xhigh/);
  assert.equal((await set('gpt-a', 'low')).status, 409);
  assert.equal((await get('model?project=' + project + '&session=' + session)).effort, 'low');
});

test('saved context uses the last token count and ignores paths outside the profile', t => {
  const b = make();
  t.after(() => b.stop());
  const { savedMetrics } = require('./codex-metrics.js');
  fs.mkdirSync(b.at('work', 'sessions'));
  const file = b.at('work', 'sessions', 'rollout-' + session + '.jsonl');
  fs.writeFileSync(file, JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: {
    last_token_usage: { total_tokens: 11000 }, model_context_window: 100000,
  } } }) + '\n');
  const thread = { path: file, id: session };
  assert.equal(savedMetrics(b.at('work'), thread).context, 11);
  assert.deepEqual(savedMetrics(b.at('state'), thread), {});
});

test('local setup adds a profile, signs it in and sets it aside without changing the default', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start(fixture(b));
  const base = 'http://127.0.0.1:' + b.port;
  const page = await fetch(base + '/setup?key=' + fs.readFileSync(b.at('state', 'setup-key'), 'utf8').trim());
  const cookie = page.headers.get('set-cookie').split(';')[0];
  const setup = (action, body) => fetch(base + '/setup/' + action, {
    method: body ? 'POST' : 'GET', headers: { Cookie: cookie, 'X-Cuff-Setup': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const rows = async () => (await (await setup('state')).json()).codex;
  assert.equal((await rows()).length, 1);
  const name = 'new-profile', id = project + '.' + name;
  assert.equal((await setup('codex/add', { name: 'invalid/name' })).status, 400);
  const login = await setup('codex/add', { name });
  assert.equal((await login.json()).url, 'https://example.test/sign-in');
  assert.equal((await rows()).find(a => a.id === id).signedIn, true);
  assert.equal((await setup('codex/add', { name })).status, 409);
  assert.equal((await setup('codex/remove', { id: project })).status, 400);
  assert.equal((await setup('codex/remove', { id })).status, 200);
  assert.deepEqual((await rows()).map(a => a.id), [project]);
  assert.equal(fs.readdirSync(b.at('state', 'removed-codex-accounts')).length, 1);
});

test('model choices survive a restart and stay in their own profile', async t => {
  const b = make();
  t.after(() => b.stop());
  const { metrics } = require('./codex-metrics.js');
  const call = async () => ({ data: [{ model: 'gpt-b', supportedReasoningEfforts: [{ reasoningEffort: 'high' }] }] });
  const build = project => metrics({ project, home: b.at('work'), state: b.at('state'), call });
  const thread = { id: session, model: 'gpt-a', reasoningEffort: 'low' };
  await build(project).set(thread, 'gpt-b', 'high');
  const restarted = build(project);
  assert.equal((await restarted.info(thread)).model, 'gpt-b');
  restarted.observe({ ...thread, model: 'gpt-b', reasoningEffort: 'high' });
  assert.equal((await build(project).info(thread)).model, 'gpt-a');
  assert.equal((await build(project + '.work').info(thread)).model, 'gpt-a');
});

test('watch tasks include the plan, running terminal and linked read-only helpers', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start(fixture(b));
  const q = '?' + new URLSearchParams({ project, session });
  const send = text => b.ask('POST', '/api/send', { project, session, text });
  assert.equal((await send('workflow')).status, 200);
  await b.until('live plan', async () => (await b.ask('GET', '/api/tasks' + q)).json.tasks?.length === 3);
  const result = (await b.ask('GET', '/api/tasks' + q)).json;
  assert.deepEqual(result.tasks.map(x => x.state), [2, 1, 0]);
  assert.ok(result.jobs.some(j => j.agent === 'child' && j.effort === 'high'));
  assert.ok(result.jobs.some(j => j.text === 'npm test' && j.state === 'running'));
  assert.equal((await b.ask('GET', '/api/messages' + q + '&agent=child')).json.messages[0].text, 'Reviewed');
  assert.equal((await b.ask('GET', '/api/messages' + q + '&agent=other')).status, 404);
});

test('watch questions, permission decisions and push notifications use the right thread', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), CUFF_CODEX_APPROVALS: '1' });
  const q = '?' + new URLSearchParams({ project, session });
  const chat = async () => (await b.ask('GET', '/api/messages' + q)).json;
  const send = text => b.ask('POST', '/api/send', { project, session, text });
  const boot = (await b.ask('GET', '/api/push')).json.boot;
  await send('question');
  await b.until('question', async () => !!(await chat()).pending);
  const tool = (await chat()).pending.tool;
  assert.equal((await b.ask('GET', '/api/home')).json.recent[0].needs, 'question');
  const answer = { project, session, tool, answers: [{ picks: [0] }] };
  assert.equal((await b.ask('POST', '/api/session/answer', { ...answer, session: next })).status, 409);
  assert.equal((await b.ask('POST', '/api/session/answer', answer)).status, 200);
  assert.equal((await b.ask('POST', '/api/session/answer', answer)).status, 409);
  await b.until('answer', async () => (await chat()).messages.at(-1).text.includes('Blue'));
  await send('permission');
  await b.until('permission', async () => !!(await chat()).permission);
  const { id, text } = (await chat()).permission;
  assert.equal(text, 'npm test');
  assert.equal((await b.ask('POST', '/api/permission/answer', { id, allow: true })).status, 200);
  await b.until('decision', async () => (await chat()).messages.at(-1).text.includes('accept'));
  const pushed = async () => (await b.ask('GET', '/api/push?boot=' + boot)).json.items;
  await b.until('pushed reply', async () => (await pushed()).some(x => x.text.includes('accept')));
  const items = await pushed();
  assert.ok(items.some(x => x.text === 'Which color?'));
  assert.deepEqual(items.filter(x => x.id === id).map(x => x.done), [false, true]);
});

test('explicit queue drains in order after a watch turn and blocks relay injection', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start(fixture(b));
  const send = args => b.ask('POST', '/api/send', { project, session, ...args });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  await send({ text: 'queue first' });
  assert.equal((await chat()).canQueue, true);
  assert.equal((await send({ text: 'not queued', queue: true, from: 'duet' })).status, 409);
  for (const text of ['second', 'third']) assert.equal((await send({ text, queue: true })).status, 200);
  assert.equal((await chat()).queued, 2);
  await b.until('drain', async () => (await chat()).messages[0]?.text === 'third');
  assert.equal((await chat()).queued, 0);
});

test('Codex goals, helper updates and background completion use public status fields', () => {
  const notes = [];
  const activity = require('./codex-activity').activity(project, note => notes.push(note));
  const event = (method, p) => activity.event(method, { threadId: session, ...p });
  event('thread/goal/updated', { goal: { objective: 'Test it', status: 'active' } });
  const agent = { type: 'subAgentActivity', kind: 'started', agentThreadId: 'child', agentPath: 'Review' };
  event('item/started', { item: agent });
  event('item/completed', { item: { ...agent, kind: 'completed' } });
  const view = activity.snapshot(session, [], [], false);
  assert.equal(view.tasks[0].state, 1);
  assert.equal(view.jobs[0].state, 'done');
  assert.equal(notes[0].session, session);
  assert.match(notes[0].text, /Review/);
  activity.terminalDone(session, { itemId: 'bg', command: 'npm test' });
  assert.match(activity.update(session).text, /command ended/);
  event('thread/goal/cleared', {});
  assert.equal(activity.snapshot(session, [], [], false).tasks.length, 0);
});

test('Codex requests expire with the turn, decline untrusted commands and omit secret questions', () => {
  const activity = require('./codex-activity').activity(project, () => {}, () => assert.fail('unexpected approval'));
  const results = [];
  const ask = (method, params, allowed = true) => activity.request({ method, id: 3, params: { threadId: session, ...params } }, r => results.push(r), allowed);
  ask('item/commandExecution/requestApproval', { command: 'test' }, false);
  ask('item/commandExecution/requestApproval', { command: 'test', additionalPermissions: {} });
  assert.deepEqual(results.map(r => r.decision), ['decline', 'decline']);
  const question = { id: 'answer', question: 'Answer?', options: null };
  ask('item/tool/requestUserInput', { questions: [{ ...question, isSecret: true }] });
  assert.deepEqual(results.at(-1), { answers: {} });
  ask('item/tool/requestUserInput', { questions: [question] });
  const { tool, questions } = activity.question(session).pending;
  assert.equal(questions[0].freeText, true);
  activity.answer({ tool, session, answers: [{ picks: [], other: 'OK' }] });
  assert.deepEqual(results.at(-1).answers.answer.answers, ['OK']);
  ask('item/tool/requestUserInput', { questions: [question] });
  activity.event('turn/completed', { threadId: session });
  assert.deepEqual(activity.question(session), {});
});

test('Home still returns accounts when Codex stalls listing threads', async t => {
  const b = make();
  t.after(() => b.stop());
  b.fake({});
  await b.start({ ...fixture(b), TEST_STALL_LIST: '1' });
  const start = Date.now();
  const home = (await b.ask('GET', '/api/home')).json;
  assert.ok(Date.now() - start < 12000);
  assert.ok(home.accounts.some(a => a.id === project));
  assert.ok(!home.sessions.some(s => s.id === session));
});

test('Codex-only home omits existing Claude history and never invokes Claude', async t => {
  const b = make();
  t.after(() => b.stop());
  b.fake({ who: { [b.at('cfg')]: 'example' } });
  b.transcript(b.at('work'), next);
  await b.start({ ...fixture(b), CUFF_CLAUDE: '0' });
  const home = (await b.ask('GET', '/api/home')).json;
  assert.deepEqual(home.accounts.map(a => a.id), [project]);
  assert.deepEqual(home.sessions.map(s => s.id), [session]);
  assert.equal((await b.ask('POST', '/api/send', { project: home.quickId, text: 'no' })).status, 404);
  assert.equal((await b.ask('POST', '/api/send', { project, text: 'wait' })).status, 200);
  assert.deepEqual(b.calls(), []);
});

const inputs = b => fs.readFileSync(b.at('fake', 'inputs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));

test('desktop queue survives a temporary read error and delivers once in order', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WRITER: '1', TEST_TRANSIENT: '1', CUFF_CODEX_DESKTOP_QUEUE: '1' });
  const send = args => b.ask('POST', '/api/send', { project, session, ...args });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  assert.equal((await send({ text: 'first' })).status, 200);
  assert.equal((await chat()).queued, 1);
  assert.equal((await chat()).busy, true);
  assert.equal((await send({ text: 'relay', from: 'duet' })).status, 409);
  for (const from of ['duet', 'chatgpt']) {
    for (const queueOnly of [true, false]) {
      assert.equal((await b.ask('POST', '/api/stop', { project, session, from, queueOnly })).status, 409);
    }
  }
  assert.equal((await chat()).queued, 1);
  assert.equal((await send({ text: 'second', queue: true })).status, 200);
  await b.until('desktop writer released', async () => (await chat()).messages[0]?.text === 'second');
  assert.deepEqual(inputs(b).map(i => i.text.split('\n').at(-1)), ['first', 'second']);
});

test('stopping a desktop queue cancels delivery without interrupting desktop', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_ACTIVE: '1', CUFF_CODEX_APPROVALS: '0' });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  assert.equal((await chat()).canQueue, true);
  assert.equal((await chat()).desktop, true);
  assert.equal((await b.ask('POST', '/api/model', { project, session, watchMode: 'workspace-write' })).status, 400);
  assert.equal((await b.ask('POST', '/api/send', { project, session, text: 'later', queue: true })).status, 200);
  assert.equal((await chat()).queued, 1);
  assert.equal((await b.ask('POST', '/api/stop', { project, session, queueOnly: true })).status, 200);
  assert.equal((await chat()).queued, 0);
  assert.equal((await b.ask('POST', '/api/stop', { project, session, queueOnly: true })).status, 409);
  assert.equal((await chat()).busy, true);
});

test('workspace mode requires opt-in, applies only to watch turns and can be cleared', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), CUFF_CODEX_APPROVALS: '1' });
  const mode = watchMode => b.ask('POST', '/api/model', { project, session, watchMode });
  const send = from => b.ask('POST', '/api/send', { project, session, text: 'test', from });
  assert.equal((await mode('read-only')).json.watchFolder, 'work');
  assert.equal((await mode('full')).status, 400);
  assert.equal((await mode('workspace-write')).json.watchMode, 'workspace-write');
  assert.equal((await send()).status, 200);
  assert.equal((await send('duet')).status, 200);
  assert.equal((await mode('read-only')).json.watchMode, 'read-only');
  assert.equal((await send()).status, 200);
  assert.deepEqual(inputs(b).map(i => i.policy.type), ['workspaceWrite', 'readOnly', 'readOnly']);
  assert.ok(inputs(b).every(i => !i.policy.networkAccess));
});

test('a failed queued start stays visible until the next send, without replay', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WRITER: '1', TEST_START_FAIL: '1' });
  const send = text => b.ask('POST', '/api/send', { project, session, text });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  assert.equal((await send('fail me')).status, 200);
  await b.until('queue error', async () => (await chat()).queueFailed);
  const failure = await chat();
  assert.match(failure.error, /Failed to start/);
  assert.ok(failure.queueFailedAt > 0);
  assert.equal((await chat()).queueFailedAt, failure.queueFailedAt);
  assert.equal((await chat()).queued, 0);
  const since = Date.now() - 10;
  assert.equal((await b.ask('POST', '/api/send', { project, session, text: 'relay', from: 'duet' })).status, 200);
  const wait = await b.ask('GET', '/api/wait?' + new URLSearchParams({ project, session, since }));
  assert.equal(wait.json.text, 'Hello Claude');
  assert.equal((await chat()).queueFailed, true);
  assert.equal(inputs(b).length, 1);
});

test('a watch retry clears stale failure before the slow resume completes', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WRITER: '1', TEST_START_FAIL: '1', TEST_SLOW_RESUME: '1' });
  const send = text => b.ask('POST', '/api/send', { project, session, text });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  await send('fail me');
  await b.until('failure', async () => (await chat()).queueFailed);
  const retry = send('retry');
  await b.until('resuming', async () => (await chat()).busy);
  assert.equal((await chat()).queueFailed, false);
  assert.equal((await chat()).queueFailedAt, 0);
  assert.equal((await retry).status, 200);
  assert.equal((await chat()).error, '');
  assert.equal(inputs(b).length, 1);
});

test('failed turn reports its cause alongside undelivered queued messages', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_TURN_ERROR: '1' });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  await b.ask('POST', '/api/send', { project, session, text: 'queue first' });
  await b.ask('POST', '/api/send', { project, session, text: 'later', queue: true });
  await b.until('failed turn', async () => (await chat()).queueFailed);
  assert.match((await chat()).error, /Usage limit.*Queued messages were not sent/);
});

for (const from of ['duet', 'chatgpt', '']) test('queued watch delivery after stop by ' + (from || 'watch'), async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start(fixture(b));
  const boot = (await b.ask('GET', '/api/push')).json.boot;
  const send = args => b.ask('POST', '/api/send', { project, session, ...args });
  const stop = queueOnly => b.ask('POST', '/api/stop', { project, session, from, queueOnly });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  assert.equal((await send({ text: 'wait' })).status, 200);
  assert.equal((await send({ text: 'later', queue: true })).status, 200);
  assert.equal((await stop(true)).status, 409);
  assert.equal((await chat()).queued, 1);
  assert.equal((await stop(false)).status, 200);
  const result = await chat();
  assert.equal(result.queued, 0);
  assert.equal(result.queueFailed, !!from);
  assert.equal(inputs(b).length, 1);
  if (from) {
    assert.match(result.error, /Queued messages were not sent/);
    const pushed = await b.ask('GET', '/api/push?boot=' + boot);
    assert.ok(pushed.json.items.some(i => i.session === session && i.text === result.error));
  }
});

test('clipped watch prompt survives a rolling sync without changing reused rows', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WINDOW: require('./chat-lines.js').WATCH_MARK + '\n Caf\u00e9 \u{1f600} ' });
  const path = '/api/messages?' + new URLSearchParams({ project, session, n: 30 });
  const sync = async (count, v = '') => {
    fs.writeFileSync(b.at('fake', 'count'), String(count));
    return (await b.ask('POST', '/api/sync', { focus: [{ path, v }], hold: 5 })).json.changed[0];
  };
  const initial = await sync(29);
  assert.equal(initial.data.messages.length, 30);
  assert.equal(initial.data.clippedPrompt, undefined);
  let v = initial.v;
  for (const count of [30, 31]) {
    const update = await sync(count, v);
    assert.deepEqual(update.data.clippedPrompt, { hash: 'OyYTXPUfgEW5243P-h8wI3LeFwDDEZUow447rzhgLZ4', time: 1000 });
    assert.equal(update.messages.keep, 29);
    assert.equal(update.messages.tail.length, 1);
    v = update.v;
  }
  assert.equal((await sync(29, v)).data.clippedPrompt, undefined);
});

test('a clipped relay prompt has no watch voice boundary', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WINDOW: DUET_MARK + '\ncontinue' });
  fs.writeFileSync(b.at('fake', 'count'), '31');
  const { json } = await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session, n: 30 }));
  assert.equal(json.messages.length, 30);
  assert.equal(json.clippedPrompt, undefined);
});

for (const active of [true, false]) test('watch delivers to the native Codex queue while desktop is ' + (active ? 'active' : 'idle'), async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WRITER: '99', TEST_ACTIVE: active ? '1' : '', TEST_NATIVE: '1', CUFF_CODEX_DESKTOP_QUEUE: '1', CUFF_CODEX_AUTO_STEER: '1' });
  const send = args => b.ask('POST', '/api/send', { project, session, ...args });
  const chat = async () => (await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }))).json;
  const clear = from => b.ask('POST', '/api/stop', { project, session, queueOnly: true, from });
  assert.equal((await send({ text: 'relay', from: 'duet' })).status, 409);
  assert.equal((await send({ text: 'first', queue: active })).status, 200);
  assert.equal((await send({ text: 'second', queue: true })).status, 200);
  const entries = fs.readFileSync(b.at('fake', 'native.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(entries.map(x => x.input[0].text), ['first','second'].map(text => require('./chat-lines.js').WATCH_MARK + '\n' + text));
  assert.notEqual(entries[0].clientUserMessageId, entries[1].clientUserMessageId);
  assert.equal((await chat()).queued, 2);
  assert.equal((await clear('duet')).status, 409);
  if (active) assert.equal((await clear('')).status, 200);
  else fs.writeFileSync(b.at('fake', 'consumed'), '');
  const after = await chat();
  assert.equal(after.queued, 0);
  assert.equal(after.busy, active);
  assert.equal(fs.existsSync(b.at('fake', 'inputs.jsonl')), false);
});

test('unknown desktop queue delivery is never replayed', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_WRITER: '1', TEST_NATIVE: 'ambiguous', CUFF_CODEX_DESKTOP_QUEUE: '1' });
  const result = await b.ask('POST', '/api/send', { project, session, text: 'once' });
  assert.equal(result.status, 502);
  const chat = await b.ask('GET', '/api/messages?' + new URLSearchParams({ project, session }));
  assert.equal(chat.json.queued, 0);
  assert.equal(chat.json.busy, false);
});

test('a startup check reconnects a failed Codex process without restarting the bridge', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_CHECK_HOOK: '1' });
  await b.until('bridge ready', () => fs.existsSync(b.at('state', 'bridge.pid')));
  const pid = fs.readFileSync(b.at('state', 'bridge.pid'), 'utf8');
  fs.writeFileSync(b.at('state', 'codex-check'), '');
  await b.until('startup check recovered', () => b.out.includes('Codex startup check passed.'), 20000);
  assert.equal(fs.readFileSync(b.at('fake', 'checks'), 'utf8'), 'check\ncheck\n');
  assert.equal(fs.readFileSync(b.at('state', 'bridge.pid'), 'utf8'), pid);
  const r = await b.ask('GET', '/api/sessions?project=' + project);
  assert.equal(r.json.sessions[0].id, session);
});

test('Home hides only exec runs inside Claude worktrees and preserves folder and MCP history', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), TEST_REVIEW: '1' });
  const get = async path => (await b.ask('GET', '/api/' + path)).json;
  for (const path of ['home?includeClaudeRuns=1', 'home', 'sessions?project=' + project, 'home']) {
    const list = await get(path);
    assert.ok(list.sessions.some(s => s.id === session));
    assert.ok(list.sessions.some(s => s.id === next.slice(0, -1) + '5'));
    for (const id of [next, next.slice(0, -1) + '4']) assert.equal(list.sessions.some(s => s.id === id), path !== 'home');
    if (path === 'home') assert.ok(!list.recent.some(s => s.id === next));
  }
});

test('watch steers the exact running turn once and preserves its queue', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start(fixture(b));
  const post = (path, body) => b.ask('POST', '/api/' + path, { project, session, ...body });
  const get = async () => (await b.ask('GET', '/api/messages?project=' + project + '&session=' + session)).json;
  const update = { text: 'Change direction', turn: 'stale' };
  assert.equal((await post('steer', update)).status, 409);
  assert.equal((await post('send', { text: 'wait' })).status, 200);
  const turn = (await get()).steerTurn;
  assert.ok(turn);
  assert.equal((await post('send', { text: 'later', queue: true })).status, 200);
  assert.equal((await post('steer', update)).status, 409);
  assert.equal((await post('steer', { ...update, turn, from: 'duet' })).status, 400);
  assert.equal((await post('steer', { ...update, turn })).status, 200);
  const current = await get();
  assert.equal(current.steerTurn, turn);
  assert.equal(current.queued, 1);
  assert.deepEqual(current.messages.map(m => m.text), ['wait', update.text]);
  await post('stop', {});
  assert.equal((await post('steer', { ...update, turn })).status, 409);
});

test('RC3 /steer goes directly to a watch turn and never queues or starts a new turn', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start(fixture(b));
  const send = (text, extra = {}) => b.ask('POST', '/api/send', { project, session, text, queue: true, ...extra });
  assert.equal((await send('/steer too early')).status, 409);
  assert.equal((await send('wait')).status, 200);
  assert.equal((await send('/steer')).status, 400);
  assert.equal((await send('/steer no', { from: 'duet' })).status, 409);
  assert.equal((await send('/steer focus on tests')).status, 200);
  const h = (await b.ask('GET', '/api/messages?project=' + project + '&session=' + session)).json;
  assert.equal(h.queued, 0);
  assert.ok(h.steerTurn);
  assert.deepEqual(h.messages.map(m => m.text), ['wait', 'focus on tests']);
});

test('ordinary RC3 conversation replies steer immediately and explicit /queue waits', async t => {
  const b = make();
  t.after(() => b.stop());
  await b.start({ ...fixture(b), CUFF_CODEX_AUTO_STEER: '1' });
  const send = (text, extra = {}) => b.ask('POST', '/api/send', { project, session, text, queue: true, ...extra });
  const get = async () => (await b.ask('GET', '/api/messages?project=' + project + '&session=' + session)).json;
  assert.equal((await send('wait', { queue: false })).status, 200);
  const turn = (await get()).steerTurn;
  assert.ok(turn);
  assert.equal((await send('change plans')).status, 200);
  assert.equal((await send('also check this', { queue: false })).status, 200);
  assert.equal((await send('relay', { from: 'duet' })).status, 409);
  assert.equal((await get()).queued, 0);
  assert.equal((await send('/queue later')).status, 200);
  const current = await get();
  assert.equal(current.steerTurn, turn);
  assert.equal(current.queued, 1);
  assert.equal(current.autoSteer, true);
  assert.deepEqual(current.messages.map(m => m.text), ['wait', 'change plans', 'also check this']);
});

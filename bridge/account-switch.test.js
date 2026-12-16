'use strict';
// Run with: node --test bridge/
//
// The Claude app runs one account's chats at a time. A chat of the other account's is then run by the
// bridge, under its own account, and handed back once the app is on that account again.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const { make } = require('./test-bridge.js');

const [A, ORG_A, B, ORG_B, C, ORG_C] = Array.from({ length: 6 }, () => crypto.randomUUID());
const ids = { old: crypto.randomUUID(), now: crypto.randomUUID(), none: crypto.randomUUID(), shut: crypto.randomUUID() };
let b;
let project;
let work;
const ARCHIVED = { ok: false, error: 'Session is archived and cannot accept new messages' };
const fake = (o = {}) => b.fake({ who: { [b.at('cfg')]: ORG_B, [b.at('state', 'accounts', 'first')]: ORG_A }, ...o });
const send = (session, text = 'Carry on') => b.ask('POST', '/api/send', { project, session, text });
const bg = () => b.calls().filter((c) => c.args[0] === '--bg');
const cloud = () => b.calls().filter((c) => c.args.includes('--cloud'));
const home = async (id) => (await b.ask('GET', '/api/home')).json.sessions.find((s) => s.id === id);

test.before(async () => {
  b = make();
  work = b.at('work');
  project = b.encodeCwd(work);
  fs.mkdirSync(b.at('state', 'accounts', 'first'));
  const chat = (account, org, n, id) => {
    b.transcript(work, id);
    b.record(account, org, n, { cliSessionId: id, cwd: work, model: 'claude-sonnet-5-5', effort: 'high', bridgeSessionIds: ['session_' + n] });
  };
  chat(A, ORG_A, 'old', ids.old);
  chat(B, ORG_B, 'now', ids.now);
  chat(B, ORG_B, 'shut', ids.shut);
  chat(C, ORG_C, 'none', ids.none);
  b.app(B);
  fake({ plan: "Max" });
  await b.start({ CUFF_LENT_MS: '300' });
  await b.until('both accounts known', async () => (await b.ask('GET', '/api/home')).json.accounts.length === 2);
  assert.strictEqual((await b.ask("GET", "/api/home")).json.accounts[0].plan, "Max");
});
test.after(() => b.stop());
test.beforeEach(() => { b.clearCalls(); fake(); });

test('the chat of the account the app is on goes to the app', async () => {
  assert.strictEqual((await send(ids.now)).status, 200);
  assert.deepStrictEqual(cloud()[0].args.slice(-3, -2), ['session_now']);
  assert.strictEqual(bg().length, 0);
});

test('the other account\'s chat is run by the bridge, on that account, with its model and effort', async () => {
  assert.strictEqual((await home(ids.old)).paused, '', 'it can be answered: not paused');
  assert.strictEqual((await home(ids.old)).cloud, '');
  assert.strictEqual((await send(ids.old)).status, 200);
  const [run] = bg();
  assert.strictEqual(run.dir, b.at('state', 'accounts', 'first'));
  for (const [flag, value] of [['--resume', ids.old], ['--model', 'claude-sonnet-5-5'], ['--effort', 'high']]) assert.strictEqual(run.args[run.args.indexOf(flag) + 1], value);
  assert.strictEqual(cloud().length, 0);
});

test('a watch that has the chat\'s Remote Control id reaches it too', async () => {
  const r = await b.ask('POST', '/api/cloud/send', { session: 'session_old', text: 'And this' });
  assert.strictEqual(r.status, 200);
  assert.ok(r.json.at);
  assert.strictEqual(cloud().length, 0);
  assert.ok(b.calls().some((c) => c.args[0] === 'attach' && c.text.includes('And this')));
});

test('an account the bridge is not signed in to: said plainly, and not run on another one', async () => {
  const r = await send(ids.none);
  assert.strictEqual(r.status, 409);
  assert.match(r.json.error, /isn't signed in to this chat's account/);
  assert.strictEqual(bg().length + cloud().length, 0);
  assert.match((await home(ids.none)).paused, /^Paused/);
});

test('the app back on the account: the bridge lets the chat go, and it is the app\'s again', async () => {
  await b.until('its turn is over', async () => !(await home(ids.old)).busy, 30000);
  b.app(A);
  await b.until('given back', () => b.out.includes(ids.old + ' given back'));
  assert.ok(b.calls().some((c) => c.args[0] === 'stop'), 'the bridge\'s own session is stopped first');
  assert.strictEqual((await send(ids.old)).status, 200);
  assert.strictEqual(cloud().length, 1);
  assert.strictEqual(bg().length, 0);
  b.app(B);
});

test('a chat the app has closed is run by the bridge until it is opened in the app', async () => {
  fake({ cloud: ARCHIVED });
  assert.strictEqual((await send(ids.shut)).status, 200);
  assert.strictEqual(bg().length, 1);
  await b.until('its turn is over', async () => !(await home(ids.shut)).busy, 30000);
  b.clearCalls();
  fake();
  assert.strictEqual((await send(ids.shut, 'More')).status, 200);
  assert.strictEqual(cloud().length, 0, 'not tried again: no wait for the same answer');
  await b.until('its turn is over', async () => !(await home(ids.shut)).busy, 30000);
  // The app starts its own copy of the chat again by itself, once the bridge has answered there.
  const idle = () => b.until('its turn is over', async () => !(await home(ids.shut)).busy, 30000);
  b.open(ids.shut, 'idle');
  const r = await send(ids.shut, 'And more');
  assert.strictEqual(r.status, 200, JSON.stringify(r.json));
  assert.ok(b.calls().some((c) => c.args[0] === 'attach' && c.text.includes('And more')), 'the bridge\'s session has it');
  await idle();
  b.open(ids.shut, 'busy');
  assert.strictEqual((await send(ids.shut, 'Not now')).status, 409, 'at work in the app');
  b.open(ids.shut, 'idle', 'cli');
  assert.strictEqual((await send(ids.shut, 'Not there')).status, 409, 'open in a terminal');
  // With Remote Control on, the open copy takes it: at work, or in a terminal, it makes no difference.
  for (const [status, where] of [['busy', 'claude-desktop'], ['idle', 'cli']]) {
    b.clearCalls();
    b.open(ids.shut, status, where, 'session_open');
    const sent = await send(ids.shut, 'Through Remote Control');
    assert.strictEqual(sent.status, 200, JSON.stringify(sent.json));
    assert.deepStrictEqual(cloud()[0].args.slice(-3, -2), ['session_open']);
    assert.strictEqual(bg().length, 0);
  }
  // Its Remote Control closed after all: the bridge runs the chat, and doesn't ask it again.
  b.clearCalls();
  b.open(ids.shut, 'idle', 'claude-desktop', 'session_open');
  fake({ cloud: ARCHIVED });
  assert.strictEqual((await send(ids.shut, 'Anyone')).status, 200);
  assert.strictEqual(bg().length, 1);
  await idle();
  b.clearCalls();
  assert.strictEqual((await send(ids.shut, 'Again')).status, 200);
  assert.strictEqual(cloud().length, 0);
  fake();
  await idle();
  b.open(ids.shut, null);
  b.record(B, ORG_B, 'shut', { cliSessionId: ids.shut, cwd: work, bridgeSessionIds: ['session_shut'], lastFocusedAt: Date.now() + 1000 });
  await b.until('given back', () => b.out.includes(ids.shut + ' given back'));
});

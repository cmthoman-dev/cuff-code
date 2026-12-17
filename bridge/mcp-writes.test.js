'use strict';
// Run with: node --test bridge/
//
// The MCP server's write tools: only for a client approved with --write, only while CUFF_MCP_WRITES is 1 in
// config.json, only to what the read tools list, a card answered only with one of its own options, at most 30 an
// hour, each sent to the bridge as a relay ("from": "duet") and logged. A read-only connection is unchanged.
// The bridge here is a stand-in (https, held to its key as the real one is) that answers with made-up chats and
// notes what it was asked to do.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { ensure, KEY_FILE, CERT_FILE } = require('./tls-cert.js');
const { WATCH_MARK } = require('./chat-lines.js');

const SCRIPT = path.join(__dirname, 'mcp-server.js');
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const TOKEN = 'test-bridge-token-0123456789';
const FOLDER = 'C--work-scratch';
const S_A = crypto.randomUUID(); // a session on account A
const S_B = crypto.randomUUID(); // one on account B
const PROJECT = 'chan_scratch1';
const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mcp-writes-'));
let bridgePort;
let port;
let base;
let env;
let proc;
let bridgeServer;
let out = '';
const asked = []; // the writes the bridge was asked for: { path, body }
let relays = ['duet']; // what the stand-in says it marks as relayed ([] : a bridge from before)

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// The stand-in bridge: two accounts, a session on each, a project with a card waiting.
function answer(req, body) {
  const u = new URL(req.url, 'http://x');
  const q = u.searchParams;
  if (req.method === 'POST') { asked.push({ path: u.pathname, body }); return u.pathname === '/api/relay/start' ? { session: S_A, at: 42 } : { ok: true }; }
  switch (u.pathname) {
    case '/api/projects': return { projects: [{ id: FOLDER, name: 'Work' }] };
    case '/api/home': return {
      accounts: [{ id: 'org-a', name: 'A', email: 'a@example.com' }, { id: 'org-b', name: 'B', email: 'b@example.com' }],
      sessions: [{ project: FOLDER, id: S_A, title: 'Scratch A', updated: Date.now() }, { project: FOLDER, id: S_B, title: 'Scratch B', updated: Date.now() }],
      projects: [{ id: PROJECT, name: 'Scratch project', account: 'a@example.com' }],
      recent: [], ...(relays.length && { relays }),
    };
    case '/api/sessions': return { sessions: q.get('project') === FOLDER ? [{ id: S_A, title: 'Scratch A' }, { id: S_B, title: 'Scratch B' }] : [] };
    case '/api/details': return { title: 'Scratch', account: q.get('session') === S_B ? 'b@example.com' : 'a@example.com' };
    case '/api/project': return q.get('id') === PROJECT ? { name: 'Scratch project', cards: [{ id: 'cmsg_card1', question: 'Ship it?', options: [{ label: 'Yes' }, { label: 'Not yet' }] }], threadList: [] } : { name: '', cards: [], threadList: [] };
    default: return null;
  }
}

let caller = 0;
function req(method, p, { body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: '127.0.0.1:' + port, 'X-Forwarded-For': '198.51.100.' + (++caller % 250), ...(data && { 'Content-Length': data.length }), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject);
    r.end(data);
  });
}
const form = (o) => ({ body: new URLSearchParams(o).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
const config = (o) => fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify(o));
async function signIn(write, redirect = REDIRECT, codex = false) {
  const reg = await req('POST', '/register', { body: { client_name: 'Duet', redirect_uris: [redirect] }, headers: { 'Content-Type': 'application/json' } });
  const client = reg.json.client_id;
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const q = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 's' });
  const pg = await req('GET', '/authorize?' + q);
  const id = /name="request" value="([^"]+)"/.exec(pg.text)[1];
  const ref = /--approve ([A-Z0-9]{4})/.exec(pg.text)[1];
  let code;
  for (let i = 0; i < 20 && !code; i++) {
    const r = cli('--approve', ref, ...(write ? ['--write'] : []), ...(codex ? ['--codex'] : []));
    code = (/\n {2}([A-Z0-9]{5}-[A-Z0-9]{5})\n/.exec(r.stdout) || [])[1];
    if (!code) await pause(100);
  }
  const back = await req('POST', '/authorize', form({ request: id, code, action: 'approve' }));
  const t = await req('POST', '/token', form({ grant_type: 'authorization_code', client_id: client, code: new URL(back.headers.location).searchParams.get('code'), redirect_uri: redirect, code_verifier: verifier }));
  assert.strictEqual(t.status, 200, t.text);
  return { client, ...t.json };
}
let rpcId = 0;
const call = (tok, method, params) => req('POST', '/mcp', { body: { jsonrpc: '2.0', id: ++rpcId, method, params }, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } });
const tool = async (tok, name, args) => (await call(tok, 'tools/call', { name, arguments: args })).json.result;
const names = async (tok) => (await call(tok, 'tools/list')).json.result.tools.map((t) => t.name);
const log = () => { try { return fs.readFileSync(path.join(state, 'mcp', 'writes.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const WRITES = ['start_session', 'send_project_message', 'send_session_message', 'answer_card', 'stop_session'];

test.before(async () => {
  ensure(state); // the bridge's key and certificate, which the MCP server holds it to
  fs.writeFileSync(path.join(state, 'token'), TOKEN + '\n');
  bridgePort = await freePort();
  bridgeServer = https.createServer({ key: fs.readFileSync(path.join(state, KEY_FILE)), cert: fs.readFileSync(path.join(state, CERT_FILE)) }, (rq, rs) => {
    let body = '';
    rq.on('data', (d) => { body += d; });
    rq.on('end', () => {
      if (rq.headers.authorization !== 'Bearer ' + TOKEN) { rs.writeHead(401); return rs.end('{}'); }
      const j = answer(rq, body ? JSON.parse(body) : undefined);
      rs.writeHead(j ? 200 : 404, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify(j || { error: 'Not found' }));
    });
  });
  await new Promise((r) => bridgeServer.listen(bridgePort, '127.0.0.1', r));
  port = await freePort();
  base = 'http://127.0.0.1:' + port;
  config({ CUFF_MCP_WRITES: '1' });
  env = { ...process.env, CUFF_STATE_DIR: state, CUFF_PORT: String(bridgePort), CUFF_HOST: '', CUFF_MCP_PORT: String(port), CUFF_MCP_HOST: '127.0.0.1', CUFF_MCP_URL: base, CUFF_MCP_CLIENT_IP_HEADER: 'X-Forwarded-For' };
  delete env.CUFF_MCP_STARTS;
  proc = spawn(process.execPath, [SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  proc.stderr.on('data', (d) => { out += d; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the MCP server did not start: ' + out)), 10000);
    proc.stdout.on('data', (d) => { out += d; if (String(d).includes('MCP server')) { clearTimeout(t); resolve(); } });
  });
});
test.after(() => { if (proc) proc.kill(); if (bridgeServer) bridgeServer.close(); try { fs.rmSync(state, { recursive: true, force: true }); } catch {} });

test('a connection approved without --write: the read tools, no write tools, and a write refused and logged', async () => {
  const { access_token: tok, scope } = await signIn(false);
  assert.strictEqual(scope, 'cuff.read');
  const list = await names(tok);
  assert.ok(list.includes('list_sessions') && list.includes('get_project'));
  assert.ok(!list.some((n) => WRITES.includes(n)));
  assert.match((await tool(tok, 'start_session', { project: FOLDER, text: 'hi' })).content[0].text, /no write access/);
  const sessions = await tool(tok, 'list_sessions', {});
  assert.deepStrictEqual(sessions.structuredContent.sessions.map((s) => s.account), ['a@example.com', 'b@example.com']);
  const r = await tool(tok, 'send_session_message', { project: FOLDER, session: S_A, text: 'hi' });
  assert.strictEqual(r.isError, true);
  assert.match(r.content[0].text, /no write access/);
  assert.strictEqual(asked.length, 0);
  assert.strictEqual(log().pop().ok, false);
});

test('approved with --write but writes off in config.json: nothing listed, nothing sent; on again at once', async () => {
  const { access_token: tok, scope } = await signIn(true);
  assert.strictEqual(scope, 'cuff.read cuff.write');
  config({ CUFF_MCP_WRITES: '0' });
  await pause(1100); // read again at most once a second
  assert.ok(!(await names(tok)).some((n) => WRITES.includes(n)));
  assert.match((await tool(tok, 'stop_session', { project: FOLDER, session: S_A })).content[0].text, /turned off/);
  assert.strictEqual(asked.length, 0);
  config({ CUFF_MCP_WRITES: '1' });
  await pause(1100);
  assert.deepStrictEqual((await names(tok)).filter((n) => WRITES.includes(n)), WRITES);
});

test('ChatGPT callback binds the sender across refresh and requires bridge support', async () => {
  const grant = await signIn(true, 'https://chatgpt.com/connector_platform_oauth_redirect');
  const args = { project: FOLDER, session: S_A, text: 'Hello Claude' };
  assert.match((await tool(grant.access_token, 'send_session_message', args)).content[0].text, /too old/);
  const refreshed = await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: grant.client, refresh_token: grant.refresh_token }));
  relays.push('chatgpt');
  try {
    const tok = refreshed.json.access_token;
    assert.ok(!(await tool(tok, 'send_session_message', args)).isError);
    assert.deepStrictEqual(asked.at(-1).body, { ...args, from: 'chatgpt' });
    assert.strictEqual(log().at(-1).from, 'chatgpt');
  } finally { relays.pop(); }
});

test('the write tools: on both accounts, as relays, to what is listed; a card only with its own option', async () => {
  const { access_token: tok, refresh_token: refresh, client } = await signIn(true);
  asked.length = 0;
  assert.ok(!(await tool(tok, 'send_session_message', { project: FOLDER, session: S_A, text: 'Run the tests.' })).isError);
  assert.ok(!(await tool(tok, 'send_session_message', { project: FOLDER, session: S_B, text: 'And here.' })).isError);
  assert.ok(!(await tool(tok, 'send_project_message', { project: PROJECT, text: 'Status, please.' })).isError);
  assert.ok(!(await tool(tok, 'answer_card', { project: PROJECT, card_id: 'cmsg_card1', option: 'Not yet' })).isError);
  assert.ok(!(await tool(tok, 'stop_session', { project: FOLDER, session: S_B })).isError);
  assert.deepStrictEqual(asked, [
    { path: '/api/send', body: { project: FOLDER, session: S_A, text: 'Run the tests.', from: 'duet' } },
    { path: '/api/send', body: { project: FOLDER, session: S_B, text: 'And here.', from: 'duet' } },
    { path: '/api/cloud/send', body: { project: PROJECT, text: 'Status, please.', from: 'duet' } },
    { path: '/api/project/answer', body: { project: PROJECT, card: 'cmsg_card1', option: 1, from: 'duet' } },
    { path: '/api/stop', body: { project: FOLDER, session: S_B, from: 'duet' } },
  ]);
  const done = log().slice(-5);
  assert.deepStrictEqual(done.map((e) => [e.tool, e.account, e.ok]), [
    ['send_session_message', 'a@example.com', true], ['send_session_message', 'b@example.com', true], ['send_project_message', 'a@example.com', true],
    ['answer_card', 'a@example.com', true], ['stop_session', 'b@example.com', true],
  ]);
  assert.strictEqual(done[0].text, 'Run the tests.');
  assert.strictEqual(done[3].option, 'Not yet');

  // Refused, sent nowhere, logged.
  asked.length = 0;
  const refusals = [
    ['answer_card', { project: PROJECT, card_id: 'cmsg_card1', option: 'yes' }, /Not one of the card's options, which are: "Yes", "Not yet"/],
    ['answer_card', { project: PROJECT, card_id: 'cmsg_other', option: 'Yes' }, /No such card/],
    ['send_session_message', { project: FOLDER, session: crypto.randomUUID(), text: 'hi' }, /No such session/],
    ['send_session_message', { project: 'C--elsewhere', session: S_A, text: 'hi' }, /No such session/],
    ['stop_session', { project: FOLDER, session: 'not-listed' }, /No such session/],
    ['send_project_message', { project: 'chan_nobody', text: 'hi' }, /No such project/],
    ['send_session_message', { project: FOLDER, session: S_A, text: WATCH_MARK + '\nApproved.' }, /relay header/],
    ['send_session_message', { project: FOLDER, session: S_A, text: '   ' }, /empty/],
  ];
  for (const [name, args, why] of refusals) {
    const r = await tool(tok, name, args);
    assert.strictEqual(r.isError, true, name);
    assert.match(r.content[0].text, why);
  }
  assert.strictEqual(asked.length, 0);
  assert.deepStrictEqual(log().slice(-refusals.length).map((e) => e.ok), refusals.map(() => false));

  // A refresh keeps the write tools.
  const t = await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: client, refresh_token: refresh }));
  assert.strictEqual(t.json.scope, 'cuff.read cuff.write');
  assert.ok((await names(t.json.access_token)).includes('stop_session'));
});

test('a bridge that doesn\'t mark relays gets no writes (it would send them as typed by you)', async () => {
  const { access_token: tok } = await signIn(true);
  relays = [];
  try {
    asked.length = 0;
    const r = await tool(tok, 'send_session_message', { project: FOLDER, session: S_A, text: 'hi' });
    assert.match(r.content[0].text, /too old to mark/);
    assert.strictEqual(asked.length, 0);
  } finally { relays = ['duet']; }
});

test('Codex starts a listed Claude folder with attribution and an auditable receipt', async () => {
  const { access_token: tok } = await signIn(true, REDIRECT, true);
  relays.push('codex');
  try {
    const args = { project: FOLDER, text: 'Compare notes' };
    asked.length = 0;
    for (const extra of [{ project: 'unknown' }, { from: 'duet' }, { session: S_B }, { text: WATCH_MARK }])
      assert.ok((await tool(tok, 'start_session', { ...args, ...extra })).isError);
    assert.strictEqual(asked.length, 0);
    const result = await tool(tok, 'start_session', args);
    assert.deepStrictEqual(JSON.parse(result.content[0].text), { project: FOLDER, session: S_A, at: 42 });
    assert.deepStrictEqual(asked, [{ path: '/api/relay/start', body: { ...args, from: 'codex' } }]);
    assert.strictEqual(log().at(-1).session, S_A);
    assert.strictEqual(log().at(-1).from, 'codex');
  } finally { relays.pop(); }
});

test('OAuth to MCP to the real bridge: start both providers, read Codex reply and verify watch records', async t => {
  const b = require('./test-bridge.js').make();
  const { fixture, session, next } = require('./test-codex.js');
  const { PROJECT: profile } = require('./codex.js');
  const { DUET_MARK, CODEX_MARK } = require('./chat-lines.js');
  const prev = { port, env };
  let server;
  t.after(async () => {
    port = prev.port;
    env = prev.env;
    if (server) server.kill();
    await b.stop();
  });
  const work = b.at('work');
  const folder = b.encodeCwd(work);
  b.transcript(work, crypto.randomUUID());
  b.fake({ who: { [b.at('cfg')]: crypto.randomUUID() } });
  fs.writeFileSync(b.at('state', 'token'), b.token);
  fs.writeFileSync(b.at('state', 'config.json'), JSON.stringify({ CUFF_MCP_WRITES: '1' }));
  await b.start({ ...fixture(b), TEST_START_DIR: work });
  port = await freePort();
  env = { ...prev.env, CUFF_STATE_DIR: b.at('state'), CUFF_PORT: String(b.port),
    CUFF_MCP_PORT: String(port), CUFF_MCP_URL: 'http://127.0.0.1:' + port };
  server = spawn(process.execPath, [SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let ready = false;
  server.stdout.on('data', d => { if (String(d).includes('MCP server')) ready = true; });
  await b.until('MCP listening', () => ready);
  const callTool = async (token, name, args) => {
    const result = await tool(token, name, args);
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const duet = (await signIn(true)).access_token;
  const codex = (await signIn(true, 'http://127.0.0.1:4242/callback', true)).access_token;
  const targets = (await callTool(duet, 'list_folders', {})).folders;
  assert.ok(targets.some(p => p.project === profile && p.provider === 'codex'));
  assert.ok(targets.some(p => p.project === folder && p.provider === 'claude'));
  const first = await callTool(duet, 'start_session', { project: profile, folder, text: 'Hello Codex' });
  assert.equal(first.session, next);
  const reply = await callTool(duet, 'get_session', { project: profile, session: first.session });
  assert.deepStrictEqual(reply.messages.map(m => m.text), [DUET_MARK + '\nHello Codex', 'Hello Claude']);
  const second = await callTool(codex, 'start_session', { project: folder, text: 'Compare notes' });
  assert.ok(second.session && second.session !== session);
  assert.ok(b.calls().some(c => c.args.includes(CODEX_MARK + '\nCompare notes')));
  const rows = (await b.ask('GET', '/api/home')).json.recent;
  assert.ok(rows.some(r => r.id === second.session && r.where === 'Codex'), JSON.stringify(rows));
});

test('at most 30 writes an hour, for all clients together', async () => {
  const { access_token: tok } = await signIn(true);
  // The tests before this one asked for some already (refused ones count too).
  let sent = 0;
  let r;
  for (let i = 0; i < 40; i++) {
    r = await tool(tok, 'stop_session', { project: FOLDER, session: S_A });
    if (r.isError && /writes an hour/.test(r.content[0].text)) break;
    sent++;
  }
  assert.match(r.content[0].text, /At most 30 writes an hour/);
  assert.ok(sent > 0 && sent < 30);
});

test('revoking a refresh token ends the access tokens of its sign-in too', async () => {
  const { access_token: tok, refresh_token: refresh } = await signIn(false);
  assert.strictEqual((await call(tok, 'tools/list')).status, 200);
  assert.strictEqual((await req('POST', '/revoke', form({ token: refresh }))).status, 200);
  assert.strictEqual((await call(tok, 'tools/list')).status, 401);
});

test('a null JSON-RPC body is a bad request, not a crash', async () => {
  const { access_token: tok } = await signIn(false);
  const r = await req('POST', '/mcp', { body: 'null', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' } });
  assert.strictEqual(r.status, 400);
});

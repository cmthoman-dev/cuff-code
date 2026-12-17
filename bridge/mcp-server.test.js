'use strict';
// Run with: node --test bridge/
//
// The remote MCP server (mcp-server.js): nothing without OAuth, a sign-in needs the one-time code made on the
// computer for that very sign-in page, tokens are bound to PKCE and rotate, someone else's failures never lock
// you out, and what it reads comes from a test bridge of its own.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { make } = require('./test-bridge.js');

const SCRIPT = path.join(__dirname, 'mcp-server.js');
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
let b;
let proc;
let port;
let base;
let env;
let out = '';
const session = crypto.randomUUID();
let project;

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

let caller = 0;
function req(method, p, { body, headers = {}, host, ip } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    // Each request comes from a caller of its own unless told (limits are per caller, as the proxy names them (the last X-Forwarded-For entry)).
    const from = ip || '198.51.100.' + (++caller % 250);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers: { Host: host || '127.0.0.1:' + port, 'X-Forwarded-For': '192.0.2.99, ' + from, ...(data && { 'Content-Length': data.length }), ...headers } }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on('error', reject);
    r.end(data);
  });
}
const form = (o, ip) => ({ body: new URLSearchParams(o).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, ip });
const cli = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: 'utf8' });
// The page list reaches --approve a moment after the page opens (written at most every 200 ms).
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const approve = async (ref, ...flags) => {
  let r;
  for (let i = 0; i < 20; i++) {
    r = cli('--approve', ref, ...flags);
    const m = /\n {2}([A-Z0-9]{5}-[A-Z0-9]{5})\n/.exec(r.stdout);
    if (m) return m[1];
    await pause(100);
  }
  assert.fail(r.stdout + r.stderr);
};
const pkce = () => {
  const verifier = crypto.randomBytes(32).toString('base64url');
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
};
async function registerClient(uris = [REDIRECT]) {
  const r = await req('POST', '/register', { body: { client_name: 'Test client', redirect_uris: uris }, headers: { 'Content-Type': 'application/json' } });
  assert.strictEqual(r.status, 201, r.text);
  return r.json.client_id;
}
// A sign-in page: its secret id (in the form) and the reference it shows.
async function open(client, challenge, state = 'st8') {
  const q = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state, resource: base + '/mcp' });
  const r = await req('GET', '/authorize?' + q);
  assert.strictEqual(r.status, 200, r.text);
  return { id: /name="request" value="([^"]+)"/.exec(r.text)[1], ref: /--approve ([A-Z0-9]{4})/.exec(r.text)[1], page: r };
}
const submit = (page, code, action = 'approve', ip) => req('POST', '/authorize', form({ request: page.id, code, action }, ip));
// The whole sign-in, as a connector does it: register, open the page, approve it on the computer, trade for tokens.
async function signIn(...flags) {
  const client = await registerClient();
  const { verifier, challenge } = pkce();
  const p = await open(client, challenge);
  const r = await submit(p, (await approve(p.ref, ...flags)));
  assert.strictEqual(r.status, 302, r.text);
  const back = new URL(r.headers.location);
  assert.strictEqual(back.origin + back.pathname, REDIRECT);
  assert.strictEqual(back.searchParams.get('state'), 'st8');
  assert.strictEqual(back.searchParams.get('iss'), base);
  const t = await req('POST', '/token', form({ grant_type: 'authorization_code', client_id: client, code: back.searchParams.get('code'), redirect_uri: REDIRECT, code_verifier: verifier }));
  assert.strictEqual(t.status, 200, t.text);
  return { client, ...t.json };
}
let rpcId = 0;
const call = (tok, method, params, extra = {}) => req('POST', '/mcp', { body: { jsonrpc: '2.0', id: ++rpcId, method, params }, headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18', ...extra } });

test.before(async () => {
  b = make();
  const work = b.at('work');
  project = b.encodeCwd(work);
  b.fake({ replyFile: b.transcript(work, session) });
  await b.start(require('./test-codex.js').fixture(b));
  fs.writeFileSync(b.at('state', 'token'), b.token + '\n'); // the bridge took its token from CUFF_TOKEN
  port = await freePort();
  base = 'http://127.0.0.1:' + port;
  env = { ...process.env, CUFF_STATE_DIR: b.at('state'), CUFF_PORT: String(b.port), CUFF_MCP_PORT: String(port), CUFF_MCP_HOST: '127.0.0.1', CUFF_MCP_URL: base, CUFF_MCP_CLIENT_IP_HEADER: 'X-Forwarded-For' };
  proc = spawn(process.execPath, [SCRIPT], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  proc.stderr.on('data', (d) => { out += d; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the MCP server did not start: ' + out)), 10000);
    proc.stdout.on('data', (d) => { out += d; if (String(d).includes('MCP server')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => reject(new Error('the MCP server exited: ' + out)));
  });
});
test.after(() => { if (proc) proc.kill(); b.stop(); });

test('nothing is served without a token', async () => {
  for (const [method, p] of [['POST', '/mcp'], ['GET', '/mcp'], ['DELETE', '/mcp']]) {
    const r = await req(method, p, { body: method === 'POST' ? { jsonrpc: '2.0', id: 1, method: 'tools/list' } : undefined });
    assert.strictEqual(r.status, 401, method + ' ' + p);
    assert.match(r.headers['www-authenticate'], /resource_metadata="http:\/\/127\.0\.0\.1:\d+\/\.well-known\/oauth-protected-resource"/);
    assert.ok(!/list_|tools/.test(r.text));
  }
  for (const tok of ['nope', 'x'.repeat(43), crypto.randomBytes(32).toString('base64url')]) {
    assert.strictEqual((await call(tok, 'tools/list')).status, 401);
  }
  for (const p of ['/', '/api/home', '/api/messages', '/setup', '/.well-known/openid-configuration']) {
    assert.strictEqual((await req('GET', p)).status, 404, p);
  }
});

test('a request addressed to another name gets nothing at all', async () => {
  for (const p of ['/mcp', '/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource', '/register', '/authorize', '/token']) {
    const r = await req('GET', p, { host: '198.51.100.20:' + port });
    assert.strictEqual(r.status, 421, p);
    assert.strictEqual(r.text, '');
  }
  assert.strictEqual((await req('GET', '/mcp', { host: 'evil.example' })).status, 421);
});

test('discovery documents name this server', async () => {
  const pr = await req('GET', '/.well-known/oauth-protected-resource');
  assert.deepStrictEqual([pr.json.resource, pr.json.authorization_servers], [base + '/mcp', [base]]);
  const as = await req('GET', '/.well-known/oauth-authorization-server');
  assert.strictEqual(as.json.issuer, base);
  assert.deepStrictEqual(as.json.code_challenge_methods_supported, ['S256']);
  assert.strictEqual(as.json.authorization_response_iss_parameter_supported, true);
});

test('registration: public clients that send you back only to approved callbacks or localhost', async () => {
  for (const uris of [[], ['https://chatgpt.com/connector_platform_oauth_redirect?x=1'], ['https://evil.example/cb'], ['https://claude.ai/cb'], ['https://claude.ai/share/x'], [REDIRECT + '?x=1'], [REDIRECT + '/'], ['https://claude.ai.evil.example/api/mcp/auth_callback'], ['https://claude.ai:8443/api/mcp/auth_callback'], ['http://claude.ai/api/mcp/auth_callback'], ['http://client.example/cb'], ['javascript:alert(1)'], [REDIRECT + '#x'], REDIRECT]) {
    assert.strictEqual((await req('POST', '/register', { body: { redirect_uris: uris } })).status, 400, JSON.stringify(uris));
  }
  assert.strictEqual((await req('POST', '/register', { body: { redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' } })).status, 400);
  for (const ok of [[REDIRECT], ['https://claude.com/api/mcp/auth_callback'], ['http://localhost:6274/oauth/callback'], ['http://127.0.0.1:33418/callback']]) {
    assert.strictEqual((await req('POST', '/register', { body: { redirect_uris: ok } })).status, 201, ok[0]);
  }
  const r = await req('POST', '/register', { body: { client_name: 'Claude‮\u0007 evil', redirect_uris: [REDIRECT] } });
  assert.strictEqual(r.json.client_name, 'Claude evil');
});

test('authorize: a bad request is shown on a page, never redirected', async () => {
  const client = await registerClient();
  const { challenge } = pkce();
  const good = { response_type: 'code', client_id: client, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' };
  for (const bad of [{ client_id: 'cuff_nobody' }, { client_id: '__proto__' }, { client_id: 'constructor' }, { redirect_uri: 'https://claude.ai/other' }, { code_challenge: '' }, { code_challenge_method: 'plain' }, { response_type: 'token' }, { resource: 'https://other.example/mcp' }, { state: 'x'.repeat(600) }]) {
    const r = await req('GET', '/authorize?' + new URLSearchParams({ ...good, ...bad }));
    assert.strictEqual(r.status, 400, JSON.stringify(bad));
    assert.strictEqual(r.headers.location, undefined);
  }
  const p = await open(client, challenge);
  assert.strictEqual(p.page.headers['x-frame-options'], 'DENY');
  assert.match(p.page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(p.page.headers['content-security-policy'], /form-action 'self' https:\/\/claude\.ai;/);
  assert.ok(!/<script/i.test(p.page.text));
});

test('the approval code works only for the sign-in it was made for', async () => {
  const client = await registerClient();
  const { challenge } = pkce();
  const mine = await open(client, challenge);
  const theirs = await open(client, challenge);
  await pause(300);
  const listed = cli('--approve');
  assert.strictEqual(listed.status, 1, 'without a reference it only lists');
  assert.match(listed.stderr, /The sign-ins waiting/);
  assert.match(listed.stderr, /client registered just now/);
  assert.ok(listed.stderr.includes(mine.ref) && listed.stderr.includes(theirs.ref));
  assert.ok(!/[A-Z0-9]{5}-[A-Z0-9]{5}/.test(listed.stderr + listed.stdout));
  const code = (await approve(mine.ref));
  const r = await submit(theirs, code);
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /No approval code has been made for/);
  assert.strictEqual((await submit(mine, code)).status, 302);
});

test('a client keeps its two newest pages; one you approved is never pushed out', async () => {
  const client = await registerClient();
  const { challenge } = pkce();
  const first = await open(client, challenge);
  const code = await approve(first.ref);
  const second = await open(client, challenge);
  await open(client, challenge); // pushes out the second (no code made for it), not the first
  assert.strictEqual((await submit(second, 'AAAAA-AAAAA')).status, 400);
  assert.strictEqual((await submit(first, code)).status, 302);
});

test('someone else\'s wrong codes never burn yours; five wrong ones end that sign-in', async () => {
  const client = await registerClient();
  const { challenge } = pkce();
  const mine = await open(client, challenge);
  const theirs = await open(client, challenge);
  const code = (await approve(mine.ref));
  (await approve(theirs.ref));
  let r;
  for (let i = 0; i < 5; i++) r = await submit(theirs, 'BBBBB-BBBB' + i);
  assert.strictEqual(r.status, 302);
  assert.strictEqual(new URL(r.headers.location).searchParams.get('error'), 'access_denied');
  assert.strictEqual((await submit(theirs, 'BBBBB-BBBBB')).status, 400, 'that sign-in has ended');
  assert.strictEqual((await submit(mine, code)).status, 302);
});

test('no code made, or a wrong one: no sign-in', async () => {
  const client = await registerClient();
  const p = await open(client, pkce().challenge);
  let r = await submit(p, 'AAAAA-AAAAA');
  assert.strictEqual(r.status, 200);
  assert.match(r.text, /No approval code has been made/);
  (await approve(p.ref));
  r = await submit(p, 'AAAAA-AAAAA');
  assert.match(r.text, /That is not the code/);
});

test('deny goes back with access_denied and no code', async () => {
  const client = await registerClient();
  const p = await open(client, pkce().challenge);
  const r = await submit(p, (await approve(p.ref)), 'deny');
  const back = new URL(r.headers.location);
  assert.strictEqual(back.searchParams.get('error'), 'access_denied');
  assert.strictEqual(back.searchParams.get('code'), null);
});

test('the code is traded once, by its client, with the right verifier and redirect; a replay signs out', async () => {
  const first = await signIn();
  const client = await registerClient();
  const { verifier, challenge } = pkce();
  const get = async () => {
    const p = await open(client, challenge);
    return new URL((await submit(p, (await approve(p.ref)))).headers.location).searchParams.get('code');
  };
  const trade = (o) => req('POST', '/token', form({ grant_type: 'authorization_code', client_id: client, redirect_uri: REDIRECT, code_verifier: verifier, ...o }));
  assert.strictEqual((await trade({ code: await get(), code_verifier: pkce().verifier })).json.error, 'invalid_grant');
  assert.strictEqual((await trade({ code: await get(), client_id: first.client })).json.error, 'invalid_grant');
  assert.strictEqual((await trade({ code: await get(), redirect_uri: 'https://claude.ai/other' })).json.error, 'invalid_grant');
  const code = await get();
  const t = await trade({ code });
  assert.strictEqual(t.status, 200);
  assert.strictEqual((await call(t.json.access_token, 'tools/list')).status, 200);
  assert.strictEqual((await trade({ code })).json.error, 'invalid_grant', 'a code works once');
  assert.strictEqual((await call(t.json.access_token, 'tools/list')).status, 401, 'and its replay ends what it gave');
  assert.strictEqual((await call(first.access_token, 'tools/list')).status, 200, 'another client is untouched');
  assert.strictEqual((await req('POST', '/token', form({ grant_type: 'authorization_code', client_id: await registerClient(), code: 'x', redirect_uri: REDIRECT, code_verifier: verifier }))).status, 401, 'an unapproved client gets nothing');
});

test('signed in: the tools are read-only and read the bridge', async () => {
  const { access_token: tok } = await signIn();
  const init = await call(tok, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.strictEqual(init.json.result.protocolVersion, '2025-06-18');
  assert.strictEqual((await req('POST', '/mcp', { body: { jsonrpc: '2.0', method: 'notifications/initialized' }, headers: { Authorization: 'Bearer ' + tok } })).status, 202);
  assert.strictEqual((await call(tok, 'tools/list', undefined, { 'MCP-Protocol-Version': '1999-01-01' })).status, 400);
  const list = (await call(tok, 'tools/list')).json.result.tools;
  assert.ok(list.length >= 8);
  for (const t of list) assert.strictEqual(t.annotations.readOnlyHint, true, t.name);
  assert.ok(!list.some((t) => /send|stop|answer|approve|rename|archive|set_|compact/.test(t.name)));
  const sessions = (await call(tok, 'tools/call', { name: 'list_sessions', arguments: {} })).json.result;
  assert.ok(!sessions.isError, JSON.stringify(sessions));
  assert.ok(sessions.structuredContent.sessions.some((s) => s.session === session));
  const one = (await call(tok, 'tools/call', { name: 'get_session', arguments: { project, session, messages: 5 } })).json.result;
  assert.ok(!one.isError, JSON.stringify(one));
  assert.deepStrictEqual(one.structuredContent.messages.map((m) => m.text), ['Hello there', 'Hi.']);
  assert.ok(Array.isArray((await call(tok, 'tools/call', { name: 'list_accounts', arguments: {} })).json.result.structuredContent.accounts));
  assert.strictEqual((await call(tok, 'tools/call', { name: 'get_session', arguments: { project, session, extra: 1 } })).json.result.isError, true);
  assert.strictEqual((await call(tok, 'tools/call', { name: 'get_session', arguments: { project, session, __proto__: 1, constructor: 1 } })).json.result.isError, true);
  assert.strictEqual((await call(tok, 'tools/call', { name: 'get_session', arguments: { project: '../..', session: '../../api/send' } })).json.result.isError, true);
  assert.strictEqual((await call(tok, 'tools/call', { name: 'send_message', arguments: {} })).json.error.code, -32602);
  assert.strictEqual((await call(tok, 'nope')).json.error.code, -32601);
  assert.strictEqual((await req('POST', '/mcp', { body: [{ jsonrpc: '2.0', id: 1, method: 'tools/list' }], headers: { Authorization: 'Bearer ' + tok } })).status, 400);
});

test('a browser page from another origin is turned away even with a token', async () => {
  const { access_token: tok } = await signIn();
  assert.strictEqual((await call(tok, 'tools/list', undefined, { Origin: 'https://evil.example' })).status, 403);
  assert.strictEqual((await call(tok, 'tools/list', undefined, { Origin: 'http://localhost:6274' })).status, 200);
});

test('refresh tokens rotate; one used twice signs the client out', async () => {
  const first = await signIn();
  const refresh = (t) => req('POST', '/token', form({ grant_type: 'refresh_token', client_id: first.client, refresh_token: t }));
  const second = await refresh(first.refresh_token);
  assert.strictEqual(second.status, 200);
  assert.notStrictEqual(second.json.refresh_token, first.refresh_token);
  assert.strictEqual((await call(second.json.access_token, 'tools/list')).status, 200);
  // Used again, even at once: it was copied (a thief's first use leaves the client with the old one), so the client
  // and every copy of its tokens are signed out.
  assert.strictEqual((await refresh(first.refresh_token)).json.error, 'invalid_grant');
  assert.strictEqual((await call(second.json.access_token, 'tools/list')).status, 401, 'signed out');
  assert.strictEqual((await refresh(second.json.refresh_token)).json.error, 'invalid_grant');
});

test('a flood of bad token requests never stops a good refresh', async () => {
  const mine = await signIn();
  const flood = '203.0.113.9';
  let last;
  for (let i = 0; i < 40; i++) last = await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: mine.client, refresh_token: 'junk' + i }, flood));
  assert.strictEqual(last.status, 429);
  const r = await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: mine.client, refresh_token: mine.refresh_token }, flood));
  assert.strictEqual(r.status, 200, 'even from the same caller');
});

test('tokens are kept only as hashes', async () => {
  const { access_token: tok, refresh_token: ref } = await signIn();
  const kept = fs.readFileSync(b.at('state', 'mcp', 'store.json'), 'utf8');
  assert.ok(!kept.includes(tok) && !kept.includes(ref));
});

test('registrations are limited per caller, and never push an approved client out', async () => {
  const { access_token: tok } = await signIn();
  let last;
  for (let i = 0; i < 12; i++) last = await req('POST', '/register', { body: { redirect_uris: [REDIRECT] }, ip: '203.0.113.50' });
  assert.strictEqual(last.status, 429);
  assert.strictEqual((await req('POST', '/register', { body: { redirect_uris: [REDIRECT] }, ip: '203.0.113.51' })).status, 201, 'another caller still can');
  assert.strictEqual((await call(tok, 'tools/list')).status, 200);
});

test('a flood of pages and registrations from many callers pushes out its own, never your sign-in', async () => {
  const client = await registerClient();
  const { verifier, challenge } = pkce();
  const mine = await open(client, challenge);
  // 15 callers (IPv6, each its own /48), each registering clients and opening every page it may.
  for (let c = 0; c < 15; c++) {
    const ip = `2001:db8:${(c + 1).toString(16)}::1`;
    for (let i = 0; i < 10; i++) {
      const r = await req('POST', '/register', { body: { redirect_uris: [REDIRECT] }, ip });
      if (r.status !== 201) continue;
      const q = new URLSearchParams({ response_type: 'code', client_id: r.json.client_id, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' });
      await req('GET', '/authorize?' + q, { ip });
    }
  }
  const code = await approve(mine.ref);
  const r = await submit(mine, code);
  assert.strictEqual(r.status, 302, r.text);
  const t = await req('POST', '/token', form({ grant_type: 'authorization_code', client_id: client, code: new URL(r.headers.location).searchParams.get('code'), redirect_uri: REDIRECT, code_verifier: verifier }));
  assert.strictEqual(t.status, 200, 'your client was not pushed out');
});

test('refreshes are limited per client', async () => {
  let cur = await signIn();
  let r;
  for (let i = 0; i < 12; i++) {
    r = await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: cur.client, refresh_token: cur.refresh_token }));
    if (r.status !== 200) break;
    cur = { client: cur.client, ...r.json };
  }
  assert.strictEqual(r.status, 429);
  assert.strictEqual((await call(cur.access_token, 'tools/list')).status, 200, 'and what it has keeps working');
});

test('two MCP sign-ins exchange messages through the bridge with the approved sender on each hop', async () => {
  fs.writeFileSync(b.at('state', 'config.json'), JSON.stringify({ CUFF_MCP_WRITES: '1' }));
  const claude = await signIn('--write');
  const codex = await signIn('--write', '--chatgpt');
  const tool = async (who, name, args) => {
    const { result } = (await call(who.access_token, 'tools/call', { name, arguments: args })).json;
    assert.ok(!result.isError, JSON.stringify(result));
    return result.structuredContent;
  };
  const account = (await tool(claude, 'list_accounts', {})).accounts.find(a => a.provider === 'codex');
  assert.equal((await tool(claude, 'get_usage', { account: account.id })).weekly, 25);
  const [target] = (await tool(claude, 'list_sessions', { account: account.id })).sessions;
  assert.equal(target.effort, 'low');
  const chat = { project: target.project, session: target.session };
  await tool(claude, 'send_session_message', { ...chat, text: 'Hello Codex' });
  const { messages } = await tool(claude, 'get_session', chat);
  assert.deepStrictEqual(messages.map(m => m.text), ['[Relayed by Claude Duet, not typed by the user]\nHello Codex', 'Hello Claude']);
  await tool(codex, 'send_session_message', { project, session, text: messages[1].text });
  await b.until('the Claude prompt includes the ChatGPT header', () => b.calls().some(c =>
    c.text === '[Relayed by ChatGPT, not typed by the user]\nHello Claude'));
  const transcript = await tool(codex, 'get_session', { project, session });
  assert.ok(transcript.messages.some(m => m.text === 'Received by Claude.'));
});

test('--revoke <client> signs that one client out, and the others stay in', async () => {
  const gone = await signIn();
  const kept = await signIn();
  assert.strictEqual((await call(gone.access_token, 'tools/list')).status, 200);
  assert.strictEqual(cli('--revoke', 'cuff_nosuchclient').status, 1, 'an unknown client is refused');
  assert.strictEqual(cli('--revoke', gone.client).status, 0);
  await new Promise((r) => setTimeout(r, 1100)); // the server looks at revokes once a second at most
  assert.strictEqual((await call(gone.access_token, 'tools/list')).status, 401);
  assert.strictEqual((await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: gone.client, refresh_token: gone.refresh_token }))).status, 401);
  assert.strictEqual((await call(kept.access_token, 'tools/list')).status, 200, 'the other client still works');
  const r = await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: kept.client, refresh_token: kept.refresh_token }));
  assert.strictEqual(r.status, 200, 'and still refreshes');
  const status = cli('--status').stdout;
  assert.doesNotMatch(status, new RegExp(gone.client));
  assert.match(status, new RegExp(kept.client));
});

test('--revoke signs every client out at once, and a running server cannot write them back', async () => {
  const a = await signIn();
  const c = await signIn();
  assert.strictEqual((await call(a.access_token, 'tools/list')).status, 200);
  await new Promise((r) => setTimeout(r, 5));
  cli('--revoke');
  await new Promise((r) => setTimeout(r, 1100)); // the server looks at the revoke once a second at most
  assert.strictEqual((await call(a.access_token, 'tools/list')).status, 401);
  assert.strictEqual((await req('POST', '/token', form({ grant_type: 'refresh_token', client_id: c.client, refresh_token: c.refresh_token }))).status, 401);
  assert.match(cli('--status').stdout, /No client is approved/);
  const fresh = await signIn(); // and a new sign-in works after it
  assert.strictEqual((await call(fresh.access_token, 'tools/list')).status, 200);
});

test('its own certificate, and no proxy header: https on the public name, and no per-caller limit made up', async () => {
  // A certificate of its own (any PEM pair; here one made as the bridge makes its own), in a folder of its own.
  const dir = fs.mkdtempSync(path.join(b.root, 'cert-'));
  const { KEY_FILE, CERT_FILE, ensure } = require('./tls-cert.js');
  ensure(dir);
  const p2 = await freePort();
  const base2 = 'https://localhost:' + p2;
  const env2 = { ...env, CUFF_MCP_PORT: String(p2), CUFF_MCP_URL: base2, CUFF_MCP_CLIENT_IP_HEADER: '', CUFF_MCP_CERT: path.join(dir, CERT_FILE), CUFF_MCP_KEY: path.join(dir, KEY_FILE) };
  const second = spawn(process.execPath, [SCRIPT], { env: env2, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  try {
    await new Promise((resolve, reject) => {
      let o = '';
      const t = setTimeout(() => reject(new Error('did not start: ' + o)), 10000);
      second.stdout.on('data', (d) => { o += d; if (String(d).includes('MCP server')) { clearTimeout(t); resolve(); } });
      second.stderr.on('data', (d) => { o += d; });
    });
    const https = require('https');
    const { pinned } = require('./test-https.js'); // held to that certificate's key, as the watch holds the bridge's
    const get = (p, extra = {}) => new Promise((resolve, reject) => {
      const data = extra.body ? Buffer.from(JSON.stringify(extra.body)) : null;
      const r = https.request({ host: '127.0.0.1', port: p2, path: p, method: extra.method || 'GET', ...pinned(dir), headers: { Host: 'localhost:' + p2, ...(data && { 'Content-Type': 'application/json', 'Content-Length': data.length }), ...(extra.headers || {}) } }, (res) => { let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, text: t })); });
      r.on('error', reject);
      r.end(data);
    });
    assert.strictEqual((await get('/mcp')).status, 401, 'served over https with that certificate');
    // From this computer (a private address, so a proxy as far as the server can tell) with no header named, the
    // registrations are not counted per caller: one caller can't use up a limit everyone shares.
    for (let i = 0; i < 12; i++) assert.strictEqual((await get('/register', { method: 'POST', body: { redirect_uris: [REDIRECT] } })).status, 201, 'registration ' + i);
    // And a header nobody named is not believed.
    for (let i = 0; i < 3; i++) assert.strictEqual((await get('/register', { method: 'POST', body: { redirect_uris: [REDIRECT] }, headers: { 'X-Forwarded-For': '203.0.113.77' } })).status, 201);
  } finally { second.kill(); }
});

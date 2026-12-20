'use strict';
// Run with: node --test bridge/antigravity.test.js
//
// End-to-end and unit tests for the Google Antigravity / Gemini provider,
// ConversationService Connect HTTP+JSON integration, transcript.jsonl parsing,
// hook-based inbox delivery, and bidirectional MCP communication between
// Antigravity and Claude/Codex accounts.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { make } = require('./test-bridge.js');
const { lsModelId, parseModel, parseAgyUsage, extractRelayedSystemMessage, parseTranscript, parseLoopbackAddress, PROJECT } = require('./antigravity.js');
const { WATCH_MARK, ANTIGRAVITY_MARK, GEMINI_MARK, DUET_MARK, relayRefusal } = require('./chat-lines.js');
const { duetRows } = require('./recent.js');

const MCP_SCRIPT = path.join(__dirname, 'mcp-server.js');
const ANTIGRAVITY_REDIRECT = 'https://antigravity.google/oauth-callback';
const CLAUDE_REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

function writeAntigravityTranscript(appDataDir, convId, entries) {
  const dir = path.join(appDataDir, 'brain', convId, '.system_generated', 'logs');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'transcript.jsonl');
  fs.writeFileSync(file, entries.map((e) => JSON.stringify(e)).join('\n') + '\n');
  return file;
}

test('parseModel handles Gemini 4 IDs, human labels, orchestrators, and unknown future models', () => {
  assert.deepStrictEqual(parseModel('gemini-4-neon-high'), {
    id: 'gemini-4-neon', name: 'Gemini 4 Neon', effort: 'high', line: 'Gemini 4 Neon \u00b7 high', contextWindow: 1_000_000,
  });
  assert.deepStrictEqual(parseModel('gemini-4-carbon-medium'), {
    id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', effort: 'medium', line: 'Gemini 4 Carbon \u00b7 medium', contextWindow: 1_000_000,
  });
  assert.deepStrictEqual(parseModel('gemini-4-hydrogen-xhigh'), {
    id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', effort: 'xhigh', line: 'Gemini 4 Hydrogen \u00b7 xhigh', contextWindow: 1_000_000,
  });
  assert.deepStrictEqual(parseModel('Gemini Neon (High)'), {
    id: 'gemini-4-neon', name: 'Gemini 4 Neon', effort: 'high', line: 'Gemini 4 Neon \u00b7 high', contextWindow: 1_000_000,
  });
  assert.strictEqual(parseModel('orchestrator-neon').name, 'Orchestrator (Neon)');
  assert.strictEqual(parseModel('gemini-5-pro-low').line, 'Gemini 5 Pro \u00b7 low');
  assert.strictEqual(lsModelId('gemini-4-neon', 'high'), 'gemini-4-neon-high');
  assert.strictEqual(lsModelId('gemini-4-carbon', ''), 'gemini-4-carbon-medium');
  assert.strictEqual(lsModelId('gemini-4-neon-xhigh', 'low'), 'gemini-4-neon-xhigh');
  assert.strictEqual(lsModelId('orchestrator-neon', ''), 'gemini-pro-orchestrator-neon');
  assert.strictEqual(lsModelId('pro', 'high'), 'pro');
  assert.strictEqual(parseModel('gemini-helium-high').line, 'Gemini Helium \u00b7 high');
});

test('parseAgyUsage converts Remaining percentages to Used percentages and parses reset timestamps', () => {
  const sample = [
    'Gemini Models\tWeekly Limit Remaining\t90%\t2026-12-26T23:42:16Z',
    'Gemini Models\tFive Hour Limit Remaining\t62%\t2026-12-20T04:42:16Z',
    'Claude and GPT models\tWeekly Limit Remaining\t100%\t',
  ].join('\n');
  const u = parseAgyUsage(sample, 1000);
  assert.strictEqual(u.weekly, 10);
  assert.strictEqual(u.fiveHour, 38);
  assert.strictEqual(u.resets, Date.parse('2026-12-26T23:42:16Z'));
  assert.strictEqual(u.fiveResets, Date.parse('2026-12-20T04:42:16Z'));
});

test('extractRelayedSystemMessage unwraps watch and relay agentapi messages while ignoring internal notices', () => {
  const relayed = 'Header\n\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-20T02:01:10Z sender=abc priority=MESSAGE_PRIORITY_HIGH content=[Relayed by Claude Duet, not typed by the user]\nHello from Duet\n</SYSTEM_MESSAGE>';
  assert.strictEqual(extractRelayedSystemMessage(relayed), '[Relayed by Claude Duet, not typed by the user]\nHello from Duet');
  const watchMsg = '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-20T02:01:10Z sender=abc priority=MESSAGE_PRIORITY_HIGH content=' + WATCH_MARK + '\nHi from watch\n</SYSTEM_MESSAGE>';
  assert.strictEqual(extractRelayedSystemMessage(watchMsg), 'Hi from watch');
  const internal = '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-20T02:01:10Z sender=task-1 priority=MESSAGE_PRIORITY_HIGH content=Task finished\n</SYSTEM_MESSAGE>';
  assert.strictEqual(extractRelayedSystemMessage(internal), '');
});

test('parseLoopbackAddress accepts only loopback host:port pairs', () => {
  assert.deepStrictEqual(parseLoopbackAddress('localhost:54321'), { host: 'localhost', port: 54321, raw: 'localhost:54321' });
  assert.deepStrictEqual(parseLoopbackAddress('127.0.0.1:8080'), { host: '127.0.0.1', port: 8080, raw: '127.0.0.1:8080' });
  assert.deepStrictEqual(parseLoopbackAddress('[::1]:9000'), { host: '::1', port: 9000, raw: '[::1]:9000' });
  for (const bad of ['192.168.1.5:54321', 'example.com:443', 'localhost:0', 'localhost:99999', 'http://localhost:54321', '']) {
    assert.strictEqual(parseLoopbackAddress(bad), null, bad);
  }
});

test('parseTranscript extracts user turns, replies, context, tasks, subagents, and pending questions', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-agy-tr-'));
  try {
    const id = crypto.randomUUID();
    const file = writeAntigravityTranscript(dir, id, [
      {
        step_index: 0,
        type: 'USER_INPUT',
        created_at: '2026-12-19T23:00:00Z',
        content: `<USER_REQUEST>\n${WATCH_MARK}\nBuild Gemini support\n</USER_REQUEST>\n<ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>`,
      },
      {
        step_index: 1,
        type: 'PLANNER_RESPONSE',
        created_at: '2026-12-19T23:00:05Z',
        model: 'gemini-4-neon-high',
        input_tokens: 120_000,
        cache_read_tokens: 80_000,
        content: 'Starting the bridge work now.',
        tool_calls: [
          { name: 'update_steps', args: { steps: JSON.stringify([{ title: 'Add provider', status: 'done' }, { title: 'Add tests', status: 'in_progress' }]) } },
          { name: 'invoke_subagent', args: { Role: '"Code Researcher"', TypeName: '"research"' } },
          { name: 'ask_question', args: { questions: JSON.stringify([{ question: 'Include CLI fallback?', is_multi_select: false, options: ['Yes', 'No'] }]) } },
        ],
      },
    ]);
    const parsed = parseTranscript(file, 20);
    assert.strictEqual(parsed.messages.length, 2);
    assert.strictEqual(parsed.messages[0].role, 'user');
    assert.strictEqual(parsed.messages[0].text, 'Build Gemini support');
    assert.strictEqual(parsed.messages[1].role, 'assistant');
    assert.strictEqual(parsed.messages[1].text, 'Starting the bridge work now.');
    assert.strictEqual(parsed.model.line, 'Gemini 4 Neon \u00b7 high');
    assert.strictEqual(parsed.context, 20);
    assert.deepStrictEqual(parsed.tasks, [
      { text: 'Add provider', state: 2, owner: '', blocked: false },
      { text: 'Add tests', state: 1, owner: '', blocked: false },
    ]);
    assert.strictEqual(parsed.jobs.length, 1);
    assert.strictEqual(parsed.jobs[0].kind, 'agent');
    assert.strictEqual(parsed.jobs[0].text, 'Code Researcher');
    assert.strictEqual(parsed.ask, 'Include CLI fallback?');
    assert.strictEqual(parsed.pending.questions[0].options.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('relayRefusal and duetRows cover Antigravity and Gemini headers', () => {
  assert.ok(relayRefusal(ANTIGRAVITY_MARK + '\nHi'));
  assert.ok(relayRefusal(GEMINI_MARK + '\nHi'));
  assert.ok(relayRefusal('sneaky [relayed by anti\u200bgravity]'));
  const now = 2_000_000_000_000;
  const rows = duetRows([
    { time: now - 1000, ok: true, from: 'antigravity', tool: 'send_session_message', project: 'p', session: 's1', text: 'Check tests' },
    { time: now - 2000, ok: true, from: 'gemini', tool: 'start_session', project: 'p', session: 's2', text: 'New chat' },
  ], now);
  assert.strictEqual(rows[0].where, 'Antigravity');
  assert.strictEqual(rows[0].text, 'Antigravity sent: Check tests');
  assert.strictEqual(rows[1].where, 'Gemini');
  assert.strictEqual(rows[1].text, 'Gemini started: New chat');
});

test('bridge + fake ConversationService + standalone MCP server: bidirectional Claude <-> Antigravity communication', async () => {
  const b = make();
  const appDataDir = b.at('antigravity-data');
  const work = b.at('work');
  const claudeProject = b.encodeCwd(work);
  const claudeSession = crypto.randomUUID();
  const agyExisting = crypto.randomUUID();
  const agyCreated = crypto.randomUUID();
  const csrf = 'csrf-test-' + crypto.randomBytes(8).toString('hex');
  const ORG = crypto.randomUUID();
  const APP = crypto.randomUUID();

  // Seed one Claude session and one existing Antigravity transcript.
  b.transcript(work, claudeSession);
  b.record(APP, ORG, 'claude-chat', { cliSessionId: claudeSession, cwd: work, bridgeSessionIds: ['session_claude1'] });
  b.app(APP);
  b.fake({ who: { [b.at('cfg')]: ORG } });

  writeAntigravityTranscript(appDataDir, agyExisting, [
    { step_index: 0, type: 'USER_INPUT', created_at: new Date(Date.now() - 20_000).toISOString(), content: '<USER_REQUEST>\nReview bridge\n</USER_REQUEST>' },
    { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date(Date.now() - 10_000).toISOString(), model: 'gemini-4-neon-high', input_tokens: 50_000, content: 'Bridge looks good.' },
  ]);

  // Fake local Antigravity Language Server implementing ConversationService.
  const lsCalls = [];
  const conversations = new Map();
  conversations.set(agyExisting, {
    id: agyExisting,
    metadata: { createTime: new Date(Date.now() - 30_000).toISOString(), projectId: 'proj_test_1' },
    annotations: { title: 'Bridge review', archived: false },
    state: { summary: 'Review bridge', runState: 'RUN_STATE_RUNNING', updateTime: new Date(Date.now() - 5_000).toISOString() },
  });

  const lsPort = await freePort();
  const lsServer = http.createServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      if (req.headers['x-antigravity-csrf-token'] !== csrf) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ message: 'Forbidden' }));
      }
      const method = req.url.split('/').pop();
      const body = raw ? JSON.parse(raw) : {};
      lsCalls.push({ method, body });
      if (method === 'ListConversations') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ conversations: [...conversations.values()] }));
      }
      if (method === 'GetConversation') {
        const c = conversations.get(body.conversationId);
        if (!c) { res.writeHead(404); return res.end('{}'); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ conversation: c }));
      }
      if (method === 'CreateConversation') {
        const promptText = body.prompt?.[0]?.text || '';
        const nowIso = new Date().toISOString();
        const conv = {
          id: agyCreated,
          metadata: { createTime: nowIso, projectId: body.projectId || 'proj_test_1', tags: body.tags || [] },
          annotations: { title: body.title || 'Relayed task', archived: false },
          state: { summary: 'Relayed task', runState: 'RUN_STATE_IDLE', updateTime: nowIso },
        };
        conversations.set(agyCreated, conv);
        writeAntigravityTranscript(appDataDir, agyCreated, [
          { step_index: 0, type: 'USER_INPUT', created_at: nowIso, content: `<USER_REQUEST>\n${promptText}\n</USER_REQUEST>` },
          { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date(Date.now() + 100).toISOString(), model: 'gemini-4-neon-high', input_tokens: 10_000, content: 'Received from Claude via MCP.' },
        ]);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ conversation: conv }));
      }
      if (method === 'UpdateConversation') {
        const c = conversations.get(body.conversationId);
        if (!c) { res.writeHead(404); return res.end('{}'); }
        c.annotations = { ...c.annotations, ...(body.annotations || {}) };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ conversation: c }));
      }
      res.writeHead(404);
      res.end('{}');
    });
  });

  let mcpProc = null;
  try {
    await new Promise((r) => lsServer.listen(lsPort, '127.0.0.1', r));
    fs.writeFileSync(b.at('state', 'token'), 'test-token-0123456789\n');
    fs.writeFileSync(b.at('state', 'config.json'), JSON.stringify({ CUFF_MCP_WRITES: '1' }));
    await b.start({
      CUFF_ANTIGRAVITY: '1',
      CUFF_ANTIGRAVITY_DIR: appDataDir,
      CUFF_ANTIGRAVITY_CLI_DIR: b.at('antigravity-cli-empty'),
      CUFF_ANTIGRAVITY_BIN: '',
      CUFF_ANTIGRAVITY_AGENTAPI: '',
    });
    await b.until('claude account ready', async () => (await b.ask('GET', '/api/home')).json.accounts.some((a) => a.id === ORG));

    // Reject non-loopback LS address (SSRF guard).
    const badReg = await b.ask('POST', '/api/antigravity/register', { address: '192.168.1.99:54321', csrfToken: csrf });
    assert.strictEqual(badReg.status, 400);

    // Register local Antigravity Language Server and active conversation metadata.
    const reg = await b.ask('POST', '/api/antigravity/register', {
      address: `127.0.0.1:${lsPort}`,
      csrfToken: csrf,
      appDataDir,
      projectId: 'proj_test_1',
      conversationId: agyExisting,
      cwd: work,
      modelName: 'gemini-4-neon-high',
    });
    assert.strictEqual(reg.status, 200);
    assert.strictEqual(reg.json.connected, true);

    // Start the real standalone MCP server against this bridge.
    const mcpPort = await freePort();
    const mcpBase = 'http://127.0.0.1:' + mcpPort;
    const mcpEnv = {
      ...process.env,
      CUFF_STATE_DIR: b.at('state'),
      CUFF_PORT: String(b.port),
      CUFF_HOST: '',
      CUFF_MCP_PORT: String(mcpPort),
      CUFF_MCP_HOST: '127.0.0.1',
      CUFF_MCP_URL: mcpBase,
      CUFF_MCP_CLIENT_IP_HEADER: 'X-Forwarded-For',
    };
    delete mcpEnv.CUFF_MCP_STARTS;
    let mcpOut = '';
    mcpProc = spawn(process.execPath, [MCP_SCRIPT], { env: mcpEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    mcpProc.stderr.on('data', (d) => { mcpOut += d; });
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('MCP server did not start: ' + mcpOut)), 10_000);
      mcpProc.stdout.on('data', (d) => { mcpOut += d; if (String(d).includes('MCP server')) { clearTimeout(t); resolve(); } });
    });

    let callerN = 0;
    const mcpReq = (method, p, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
      const data = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      const r = http.request({
        host: '127.0.0.1', port: mcpPort, path: p, method,
        headers: { Host: '127.0.0.1:' + mcpPort, 'X-Forwarded-For': '198.51.100.' + (++callerN % 250), ...(data && { 'Content-Length': data.length }), ...headers },
      }, (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (d) => { text += d; });
        res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, text, json }); });
      });
      r.on('error', reject);
      r.end(data);
    });
    const form = (o) => ({ body: new URLSearchParams(o).toString(), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
    const cli = (...args) => spawnSync(process.execPath, [MCP_SCRIPT, ...args], { env: mcpEnv, encoding: 'utf8' });

    async function oauthSignIn(redirect, extraApproveArgs = []) {
      const r1 = await mcpReq('POST', '/register', { body: { client_name: 'TestClient', redirect_uris: [redirect] }, headers: { 'Content-Type': 'application/json' } });
      assert.strictEqual(r1.status, 201, r1.text);
      const client = r1.json.client_id;
      const verifier = crypto.randomBytes(32).toString('base64url');
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      const q = new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'st' });
      const pg = await mcpReq('GET', '/authorize?' + q);
      const id = /name="request" value="([^"]+)"/.exec(pg.text)[1];
      const ref = /--approve ([A-Z0-9]{4})/.exec(pg.text)[1];
      let code;
      for (let i = 0; i < 20 && !code; i++) {
        const res = cli('--approve', ref, '--write', ...extraApproveArgs);
        code = (/\n {2}([A-Z0-9]{5}-[A-Z0-9]{5})\n/.exec(res.stdout) || [])[1];
        if (!code) await pause(100);
      }
      assert.ok(code, 'got approval code');
      const back = await mcpReq('POST', '/authorize', form({ request: id, code, action: 'approve' }));
      const t = await mcpReq('POST', '/token', form({ grant_type: 'authorization_code', client_id: client, code: new URL(back.headers.location).searchParams.get('code'), redirect_uri: redirect, code_verifier: verifier }));
      assert.strictEqual(t.status, 200, t.text);
      return { client, ...t.json };
    }

    let rpcId = 0;
    const tool = async (tok, name, args = {}) => (await mcpReq('POST', '/mcp', {
      body: { jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } },
      headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' },
    })).json.result;

    // 1. Sign in an Antigravity client via the official Antigravity OAuth callback (auto-selects 'antigravity').
    const agyTok = await oauthSignIn(ANTIGRAVITY_REDIRECT);
    // 2. Sign in a Claude Duet client.
    const claudeTok = await oauthSignIn(CLAUDE_REDIRECT);

    // Claude lists accounts and filters Antigravity sessions by "Google" / "Antigravity" / "Gemini".
    const accts = (await tool(claudeTok.access_token, 'list_accounts')).structuredContent.accounts;
    assert.ok(accts.some((a) => a.id === PROJECT && a.provider === 'antigravity'), JSON.stringify(accts));
    for (const filter of ['Google', 'Antigravity', 'Gemini', PROJECT]) {
      const list = (await tool(claudeTok.access_token, 'list_sessions', { account: filter })).structuredContent.sessions;
      assert.strictEqual(list.length, 1, 'filter=' + filter);
      assert.strictEqual(list[0].session, agyExisting);
    }

    // Claude checks list_folders sees google.antigravity with provider 'antigravity'.
    const folders = (await tool(claudeTok.access_token, 'list_folders')).structuredContent.folders;
    assert.ok(folders.some((f) => f.project === PROJECT && f.provider === 'antigravity'), JSON.stringify(folders));

    // Claude starts a new Antigravity conversation via MCP start_session!
    const started = await tool(claudeTok.access_token, 'start_session', {
      project: PROJECT,
      folder: claudeProject,
      text: 'Please review PR 65',
    });
    assert.ok(!started.isError, JSON.stringify(started));
    assert.strictEqual(started.structuredContent.session, agyCreated);
    const createCall = lsCalls.find((c) => c.method === 'CreateConversation');
    assert.ok(createCall, 'CreateConversation called');
    assert.strictEqual(createCall.body.projectId, 'proj_test_1');
    assert.strictEqual(createCall.body.model, 'gemini-4-neon-high');
    assert.strictEqual(createCall.body.prompt[0].text, DUET_MARK + '\nPlease review PR 65');

    // Claude reads the new Antigravity conversation's reply via get_session!
    const got = (await tool(claudeTok.access_token, 'get_session', { project: PROJECT, session: agyCreated })).structuredContent;
    assert.strictEqual(got.messages.at(-1).text, 'Received from Claude via MCP.');
    assert.strictEqual(got.model, 'Gemini 4 Neon \u00b7 high');

    // Claude sends a follow-up to the RUNNING Antigravity conversation -> queued in hook inbox!
    const queuedRes = await tool(claudeTok.access_token, 'send_session_message', {
      project: PROJECT,
      session: agyExisting,
      text: 'Also check tests',
    });
    assert.ok(!queuedRes.isError, JSON.stringify(queuedRes));
    const taken = await b.ask('POST', '/api/antigravity/inbox', { op: 'take', conversationId: agyExisting });
    assert.strictEqual(taken.status, 200);
    assert.strictEqual(taken.json.messages.length, 1);
    assert.strictEqual(taken.json.messages[0].text, DUET_MARK + '\nAlso check tests');

    // Antigravity sends a message to the Claude session -> arrives under ANTIGRAVITY_MARK!
    b.clearCalls();
    const toClaude = await tool(agyTok.access_token, 'send_session_message', {
      project: claudeProject,
      session: claudeSession,
      text: 'Tests look green on Gemini side.',
    });
    assert.ok(!toClaude.isError, JSON.stringify(toClaude));
    const claudeCloudCall = b.calls().find((c) => c.args.includes('--cloud'));
    assert.ok(claudeCloudCall, 'Claude cloud send invoked');
    assert.strictEqual(claudeCloudCall.args[1], ANTIGRAVITY_MARK + '\nTests look green on Gemini side.');

    // Model switching & rename on Antigravity session via bridge API.
    const mRes = await b.ask('POST', '/api/model', { project: PROJECT, session: agyExisting, model: 'gemini-4-carbon', effort: 'high' });
    assert.strictEqual(mRes.status, 200);
    assert.strictEqual(mRes.json.model, 'gemini-4-carbon');
    assert.strictEqual(mRes.json.effort, 'high');

    const rRes = await b.ask('POST', '/api/rename', { project: PROJECT, session: agyExisting, title: 'Renamed Gemini Chat' });
    assert.strictEqual(rRes.status, 200);
    assert.strictEqual(rRes.json.title, 'Antigravity - Renamed Gemini Chat');
    assert.ok(lsCalls.some((c) => c.method === 'UpdateConversation' && c.body.annotations.title === 'Renamed Gemini Chat'));

    // Idle Antigravity conversation without agy CLI returns 409 rather than lying about delivery.
    const idleSend = await b.ask('POST', '/api/send', { project: PROJECT, session: agyCreated, text: 'Wake up' });
    assert.strictEqual(idleSend.status, 409);

    // Watch /api/messages returns usage + canQueue, and subagent helpers drill-down works via /api/helpers & /api/messages?agent=...
    const subId = '44444444-4444-4444-4444-444444444444';
    conversations.set(subId, {
      id: subId,
      metadata: { createTime: new Date().toISOString(), parentConversationId: agyExisting },
      annotations: { title: 'Research subagent' },
      state: { summary: 'Research subagent', runState: 'RUN_STATE_IDLE', updateTime: new Date().toISOString() },
    });
    writeAntigravityTranscript(appDataDir, subId, [
      { step_index: 0, type: 'USER_INPUT', created_at: new Date().toISOString(), content: '<USER_REQUEST>\nInspect files\n</USER_REQUEST>' },
      { step_index: 1, type: 'PLANNER_RESPONSE', created_at: new Date().toISOString(), model: 'gemini-4-carbon-medium', content: 'Found 3 files.' },
    ]);
    const histRes = await b.ask('GET', `/api/messages?project=${encodeURIComponent(PROJECT)}&session=${agyExisting}&n=10`);
    assert.strictEqual(histRes.status, 200);
    assert.ok(histRes.json.usage && histRes.json.usage.account === PROJECT, JSON.stringify(histRes.json));
    assert.strictEqual(histRes.json.canQueue, true);

    const helpersRes = await b.ask('GET', `/api/helpers?project=${encodeURIComponent(PROJECT)}&session=${agyExisting}`);
    assert.strictEqual(helpersRes.status, 200);
    assert.strictEqual(helpersRes.json.agents.length, 1);
    assert.strictEqual(helpersRes.json.agents[0].agent, subId);

    const helperHist = await b.ask('GET', `/api/messages?project=${encodeURIComponent(PROJECT)}&session=${agyExisting}&agent=${subId}&n=10`);
    assert.strictEqual(helperHist.status, 200);
    assert.strictEqual(helperHist.json.messages.at(-1).text, 'Found 3 files.');
    assert.strictEqual(helperHist.json.model, 'Gemini 4 Carbon \u00b7 medium');

    // Unrelated conversation cannot be read through ?agent=
    const badHelper = await b.ask('GET', `/api/messages?project=${encodeURIComponent(PROJECT)}&session=${agyExisting}&agent=${agyCreated}&n=10`);
    assert.strictEqual(badHelper.status, 404);
  } finally {
    if (mcpProc) mcpProc.kill();
    lsServer.close();
    await b.stop();
  }
});

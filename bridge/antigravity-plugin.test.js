'use strict';
// Run with: node --test bridge/antigravity-plugin.test.js
//
// Tests for bridge/antigravity-plugin.js and bridge/antigravity-hook.js:
// plugin layout (root hooks.json, plugin.json, optional mcp_config.json),
// security boundaries (no secrets in plugin dir, HTTPS-only MCP URL),
// and hook lifecycle execution against a pinned local HTTPS bridge.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build } = require('./antigravity-plugin.js');
const { runHook } = require('./antigravity-hook.js');
const { make } = require('./test-bridge.js');

test('antigravity-plugin builds plugin.json, root hooks.json, and optional mcp_config.json without secrets', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-agy-plug-'));
  try {
    const state = path.join(tmp, 'state');
    const dest = path.join(tmp, 'plugin');
    const start = path.join(__dirname, 'start.js');
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, 'token'), 'secret-bridge-token-do-not-copy\n');
    fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ CUFF_MCP_URL: 'https://mcp.example.test' }));

    const res = build({ state, start, dest });
    assert.strictEqual(res.mcpConfigured, true);

    const manifest = JSON.parse(fs.readFileSync(path.join(dest, 'plugin.json'), 'utf8'));
    assert.strictEqual(manifest.name, 'cuff-code');

    const mcp = JSON.parse(fs.readFileSync(path.join(dest, 'mcp_config.json'), 'utf8'));
    assert.deepStrictEqual(mcp, { mcpServers: { 'cuff-code': { url: 'https://mcp.example.test/mcp' } } });

    const hooks = JSON.parse(fs.readFileSync(path.join(dest, 'hooks.json'), 'utf8'));
    assert.ok(Array.isArray(hooks['cuff-code'].SessionStart));
    assert.ok(Array.isArray(hooks['cuff-code'].PreInvocation));
    assert.ok(Array.isArray(hooks['cuff-code'].Stop));
    assert.ok(hooks['cuff-code'].SessionStart[0].command.includes('session-start'));
    assert.ok(hooks['cuff-code'].PreInvocation[0].command.includes('pre-invocation'));
    assert.ok(hooks['cuff-code'].Stop[0].command.includes('stop'));

    // Ensure no bridge secret leaked into the plugin directory.
    for (const f of fs.readdirSync(dest)) {
      const content = fs.readFileSync(path.join(dest, f), 'utf8');
      assert.ok(!content.includes('secret-bridge-token'), f + ' must not contain bridge token');
    }

    // Rebuilding without CUFF_MCP_URL removes mcp_config.json.
    fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({}));
    const res2 = build({ state, start, dest });
    assert.strictEqual(res2.mcpConfigured, false);
    assert.ok(!fs.existsSync(path.join(dest, 'mcp_config.json')));

    // Non-HTTPS CUFF_MCP_URL is rejected.
    assert.throws(() => build({ state, start, dest, mcpUrl: 'http://mcp.example.test' }), /HTTPS/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('antigravity-hook registers LS endpoint and delivers inbox messages on PreInvocation and Stop', async () => {
  const b = make();
  const convId = crypto.randomUUID();
  const appDataDir = b.at('agy-data');
  fs.mkdirSync(path.join(appDataDir, 'brain', convId, '.system_generated', 'logs'), { recursive: true });
  fs.writeFileSync(
    path.join(appDataDir, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl'),
    JSON.stringify({ step_index: 0, type: 'USER_INPUT', created_at: new Date().toISOString(), content: '<USER_REQUEST>\nHello\n</USER_REQUEST>' }) + '\n',
  );

  const savedEnv = {
    ANTIGRAVITY_LS_ADDRESS: process.env.ANTIGRAVITY_LS_ADDRESS,
    ANTIGRAVITY_CSRF_TOKEN: process.env.ANTIGRAVITY_CSRF_TOKEN,
    ANTIGRAVITY_APP_DATA_DIR: process.env.ANTIGRAVITY_APP_DATA_DIR,
    ANTIGRAVITY_PROJECT_ID: process.env.ANTIGRAVITY_PROJECT_ID,
    ANTIGRAVITY_CONVERSATION_ID: process.env.ANTIGRAVITY_CONVERSATION_ID,
  };

  try {
    await b.start({ CUFF_ANTIGRAVITY: '1', CUFF_ANTIGRAVITY_DIR: appDataDir, CUFF_ANTIGRAVITY_CLI_DIR: b.at('agy-cli-empty'), CUFF_ANTIGRAVITY_BIN: '', CUFF_ANTIGRAVITY_AGENTAPI: '' });
    fs.writeFileSync(b.at('state', 'token'), 'test-token-0123456789\n');
    fs.writeFileSync(b.at('state', 'config.json'), JSON.stringify({ CUFF_PORT: String(b.port) }));

    process.env.ANTIGRAVITY_LS_ADDRESS = '127.0.0.1:59999';
    process.env.ANTIGRAVITY_CSRF_TOKEN = 'hook-csrf-token';
    process.env.ANTIGRAVITY_APP_DATA_DIR = appDataDir;
    process.env.ANTIGRAVITY_PROJECT_ID = 'proj_hook_1';
    process.env.ANTIGRAVITY_CONVERSATION_ID = convId;

    // SessionStart registers conversation metadata and LS address.
    const startOut = await runHook('session-start', {
      conversationId: convId,
      cwd: b.at('work'),
      workspacePaths: [b.at('work')],
      modelName: 'gemini-4-neon-high',
    }, { state: b.at('state') });
    assert.deepStrictEqual(startOut, {});

    // Queue a message while the conversation is active (fresh hook registration).
    const sent = await b.ask('POST', '/api/send', { project: 'google.antigravity', session: convId, text: 'Watch follow-up' });
    assert.strictEqual(sent.status, 200);

    // PreInvocation pops the queued message as an injectSteps userMessage.
    const preOut = await runHook('pre-invocation', { conversationId: convId }, { state: b.at('state') });
    assert.strictEqual(preOut.injectSteps.length, 1);
    assert.ok(preOut.injectSteps[0].userMessage.includes('Watch follow-up'));

    // Queue another message and verify Stop returns { decision: 'continue', reason }.
    const sent2 = await b.ask('POST', '/api/send', { project: 'google.antigravity', session: convId, text: 'One more check' });
    assert.strictEqual(sent2.status, 200);

    // Stop on USER_CANCELED must NOT consume or force continuation.
    const cancelOut = await runHook('stop', { conversationId: convId, terminationReason: 'USER_CANCELED' }, { state: b.at('state') });
    assert.deepStrictEqual(cancelOut, {});

    // Stop on NO_TOOL_CALL consumes and continues.
    const stopOut = await runHook('stop', { conversationId: convId, terminationReason: 'NO_TOOL_CALL' }, { state: b.at('state') });
    assert.strictEqual(stopOut.decision, 'continue');
    assert.ok(stopOut.reason.includes('One more check'));
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await b.stop();
  }
});

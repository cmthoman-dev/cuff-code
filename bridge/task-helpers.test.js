'use strict';
// Run with: node --test bridge/
//
// A helper agent's job on GET /api/tasks: the agent id the watch opens read-only, and the model and
// effort it ran on, as the bridge works them out (the helper's own transcript, else its meta file,
// else what the Agent call asked for; left out when none says). The same line heads the helper's
// chat on GET /api/messages?agent=. The bridge runs for real, on another port, with its own state
// folder and a made-up Claude config folder holding these transcripts.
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
const SESSION = crypto.randomUUID();

let root;
let proc;
let port;

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

function get(url) {
  return new Promise((resolve, reject) => {
    testHttps.get(path.join(root, 'state'), { host: '127.0.0.1', port, path: url, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(b) }); } catch (e) { reject(e); } });
    }).on('error', reject);
  });
}

const t0 = Date.now() - 600_000;
let n = 0;
const ts = () => new Date(t0 + 1000 * n++).toISOString();
const line = (o) => JSON.stringify({ isSidechain: false, userType: 'external', sessionId: SESSION, timestamp: ts(), ...o });
const launch = (id, agent, input) => [
  line({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name: 'Agent', input: { prompt: 'p', run_in_background: true, ...input } }] } }),
  line({
    type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Async agent launched successfully.\nagentId: ' + agent, is_error: false }] },
    toolUseResult: { isAsync: true, status: 'async_launched', agentId: agent },
  }),
];
// A helper's own transcript: its brief, then replies from [model] with [effort] recorded beside them.
const helperTranscript = (agent, model, effort) => [
  JSON.stringify({ isSidechain: true, agentId: agent, type: 'user', message: { role: 'user', content: 'Check the docs.' }, timestamp: ts() }),
  JSON.stringify({ isSidechain: true, agentId: agent, type: 'assistant', message: { role: 'assistant', model, content: [{ type: 'text', text: 'Looking at the docs now.' }] }, ...(effort ? { effort } : {}), timestamp: ts() }),
].join('\n') + '\n';

test.before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-test-'));
  const projectDir = path.join(root, 'cfg', 'projects', PROJECT);
  const subs = path.join(projectDir, SESSION, 'subagents');
  fs.mkdirSync(subs, { recursive: true });
  fs.mkdirSync(path.join(root, 'state'));
  fs.mkdirSync(path.join(root, 'desktop'));
  // Five helpers: the transcript says both; the transcript says the model and the meta file is
  // older; only the meta file says a model; only the Agent call says (an alias); nothing says.
  fs.writeFileSync(path.join(subs, 'agent-ag1.jsonl'), helperTranscript('ag1', 'claude-opus-5-5', 'high'));
  fs.writeFileSync(path.join(subs, 'agent-ag1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Check the docs', model: 'claude-sonnet-5-5' }));
  fs.writeFileSync(path.join(subs, 'agent-ag2.jsonl'), helperTranscript('ag2', 'claude-haiku-5-5', ''));
  fs.writeFileSync(path.join(subs, 'agent-ag3.jsonl'), JSON.stringify({ isSidechain: true, type: 'user', message: { role: 'user', content: 'Brief.' }, timestamp: ts() }) + '\n');
  fs.writeFileSync(path.join(subs, 'agent-ag3.meta.json'), JSON.stringify({ agentType: 'Explore', model: 'claude-sonnet-5-5' }));
  fs.writeFileSync(path.join(subs, 'agent-ag4.jsonl'), JSON.stringify({ isSidechain: true, type: 'user', message: { role: 'user', content: 'Brief.' }, timestamp: ts() }) + '\n');
  fs.writeFileSync(path.join(subs, 'agent-ag5.jsonl'), JSON.stringify({ isSidechain: true, type: 'user', message: { role: 'user', content: 'Brief.' }, timestamp: ts() }) + '\n');
  fs.writeFileSync(path.join(projectDir, SESSION + '.jsonl'), [
    ...launch('a1', 'ag1', { description: 'Check the docs', model: 'haiku' }), // the helper's own transcript wins over the call
    ...launch('a2', 'ag2', { description: 'Skim the tests' }),
    ...launch('a3', 'ag3', { description: 'Explore the code' }),
    ...launch('a4', 'ag4', { description: 'Asked for Opus at max', model: 'opus', effort: 'max' }),
    ...launch('a5', 'ag5', { description: 'Nobody says' }),
    line({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'sleep 9', description: 'Wait a bit', run_in_background: true, model: 'opus' } }] } }),
    line({
      type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'Command running in background with ID: bg1.', is_error: false }] },
      toolUseResult: { backgroundTaskId: 'bg1' },
    }),
  ].join('\n') + '\n');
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
    },
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start')), 15000);
    proc.stdout.on('data', (d) => { if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge exited')); });
  });
});

test.after(() => {
  if (proc) proc.kill();
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
});

test('/api/tasks: each helper job has its agent id, model and effort; what is not known is left out', async () => {
  const { status, body } = await get(`/api/tasks?project=${PROJECT}&session=${SESSION}`);
  assert.strictEqual(status, 200);
  const by = Object.fromEntries(body.jobs.map((j) => [j.text, j]));
  const pick = (j) => [j.agent, j.model, j.effort];
  assert.deepStrictEqual(pick(by['Check the docs']), ['ag1', 'Opus 5.5', 'high']); // the helper's transcript, not the call's "haiku"
  assert.deepStrictEqual(pick(by['Skim the tests']), ['ag2', 'Haiku 5.5', undefined]); // no effort anywhere
  assert.deepStrictEqual(pick(by['Explore the code']), ['ag3', 'Sonnet 5.5', undefined]); // from the meta file
  assert.deepStrictEqual(pick(by['Asked for Opus at max']), ['ag4', 'Opus', 'max']); // from the Agent call
  assert.deepStrictEqual(pick(by['Nobody says']), ['ag5', undefined, undefined]);
  assert.ok(!('model' in by['Nobody says']) && !('effort' in by['Nobody says']));
  // A command has no helper chat and no model, whatever its call said.
  assert.ok(!('agent' in by['Wait a bit']) && !('model' in by['Wait a bit']) && !('effort' in by['Wait a bit']));
});

test('/api/messages?agent=: the helper\'s chat comes with its model line; a chat has its own', async () => {
  const h = await get(`/api/messages?project=${PROJECT}&session=${SESSION}&agent=ag1`);
  assert.strictEqual(h.status, 200);
  assert.strictEqual(h.body.model, 'Opus 5.5 · high');
  assert.deepStrictEqual(h.body.messages.map((m) => m.text), ['Check the docs.', 'Looking at the docs now.']);
  assert.strictEqual((await get(`/api/messages?project=${PROJECT}&session=${SESSION}&agent=ag2`)).body.model, 'Haiku 5.5');
  assert.strictEqual((await get(`/api/messages?project=${PROJECT}&session=${SESSION}&agent=ag5`)).body.model, '');
  assert.strictEqual((await get(`/api/messages?project=${PROJECT}&session=${SESSION}&agent=..%2Fx`)).status, 400);
});

'use strict';
// Run with: node --test bridge/
//
// Permission prompts in the chat they belong to: the bridge reports the prompt a chat is blocked on with
// the chat's messages, says "waiting for permission" of it in the home list, takes the answer (Allow, Deny,
// or one of the "don't ask again" choices the prompt offers), and has the watch's notification taken down
// however it was answered. First the choices alone (permissions.js), then a real bridge on a free
// port with a separate state folder, made-up chats, and the plugin's real hook.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const testHttps = require('./test-https.js');
const { permissionOptions } = require('./permissions.js');

const BRIDGE = path.join(__dirname, 'bridge.js');
const HOOK = path.join(__dirname, '..', 'hooks', 'permission-request.js');
const TOKEN = 'test-token-perm-0123456789';
const PROJECT = 'proj-perm';

// What Claude Code offers for a Bash command: keep allowing it in this project.
const RULE = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' };
const EDITS = { type: 'setMode', mode: 'acceptEdits', destination: 'session' };

// --- The choices ---

test('options: the choices the prompt offers, said plainly, each naming its place in the hook\'s list', () => {
  assert.deepStrictEqual(permissionOptions([RULE]), [{ label: 'Always allow', detail: 'Bash(npm test:*) · this project', n: 0 }]);
  assert.deepStrictEqual(permissionOptions([{ ...RULE, destination: 'session' }]), [{ label: 'Allow this session', detail: 'Bash(npm test:*)', n: 0 }]);
  assert.deepStrictEqual(permissionOptions([{ ...RULE, destination: 'userSettings', rules: [{ toolName: 'WebFetch' }] }]), [{ label: 'Always allow', detail: 'WebFetch · everywhere', n: 0 }]);
  assert.deepStrictEqual(permissionOptions([EDITS]), [{ label: 'Allow all edits', detail: 'this session', n: 0 }]);
  assert.deepStrictEqual(permissionOptions([{ type: 'addDirectories', directories: ['/work/notes/'], destination: 'session' }]), [{ label: 'Allow this session', detail: 'files in notes', n: 0 }]);
});

test('options: what can\'t be said plainly, or would do more than allow, is not offered', () => {
  const odd = [
    null, 'x', [RULE],
    { ...RULE, behavior: 'deny' }, { ...RULE, behavior: 'ask' }, { ...RULE, destination: 'somewhere' }, { ...RULE, rules: [] },
    { ...RULE, rules: [{ toolName: 'Bash' }, { ruleContent: 'no tool' }] },
    { type: 'replaceRules', rules: RULE.rules, behavior: 'allow', destination: 'session' },
    { type: 'removeRules', rules: RULE.rules, behavior: 'deny', destination: 'session' },
    { ...EDITS, mode: 'bypassPermissions' }, { ...EDITS, mode: 'plan' },
    { type: 'addDirectories', directories: [], destination: 'session' },
  ];
  assert.deepStrictEqual(permissionOptions(odd), []);
  assert.deepStrictEqual(permissionOptions(undefined), []);
  assert.deepStrictEqual(permissionOptions({}), []);
  // Among others, a good one keeps its place in the list; and no more than three.
  assert.deepStrictEqual(permissionOptions([{ ...RULE, behavior: 'deny' }, EDITS]).map((o) => o.n), [1]);
  assert.strictEqual(permissionOptions([RULE, RULE, RULE, RULE, RULE]).length, 3);
});

// --- A real bridge ---

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

let b; // { root, port, state, proc }

test.before(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-perm-'));
  for (const d of ['state', 'cfg/projects/' + PROJECT, 'desktop', 'work']) fs.mkdirSync(path.join(root, d), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'token'), TOKEN + '\n');
  const port = await freePort();
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const proc = spawn(process.execPath, [BRIDGE], {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
    env: {
      ...inherited,
      CUFF_CLAUDE_BIN: process.execPath,
      CLAUDE_CONFIG_DIR: path.join(root, 'cfg'),
      CUFF_STATE_DIR: path.join(root, 'state'),
      CUFF_DESKTOP_DIR: path.join(root, 'desktop'),
      CUFF_HOST: '127.0.0.1',
      CUFF_PORT: String(port),
      CUFF_TOKEN: TOKEN,
      CUFF_TRAY: '0',
      CUFF_RC: '0',
      CUFF_IDLE_SEC: '0',
    },
  });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start: ' + out)), 15000);
    proc.stdout.on('data', () => { if (out.includes('listening')) { clearTimeout(t); resolve(); } });
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge exited: ' + out)); });
  });
  b = { root, port, proc, state: path.join(root, 'state'), output: () => out };
});

test.after(() => {
  if (!b) return;
  b.proc.kill();
  try { fs.rmSync(b.root, { recursive: true, force: true }); } catch {}
});

function api(method, url, body) {
  return new Promise((resolve, reject) => {
    const req = testHttps.request(b.state, { host: '127.0.0.1', port: b.port, path: url, method, headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' } }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json }); });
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

/** A chat mid-turn on a Bash call (the call a permission prompt is about), written a moment ago. */
function writeChat(sid) {
  const cwd = path.join(b.root, 'work');
  const base = { parentUuid: null, isSidechain: false, sessionId: sid, cwd, version: '2.1.334' };
  const lines = [
    { ...base, uuid: crypto.randomUUID(), type: 'user', timestamp: new Date(Date.now() - 6000).toISOString(), message: { role: 'user', content: 'Run the trail tests.' } },
    { ...base, uuid: crypto.randomUUID(), type: 'assistant', timestamp: new Date(Date.now() - 5000).toISOString(), message: { role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'toolu_b' + sid.slice(0, 4), name: 'Bash', input: { command: 'npm test' } }] } },
  ];
  const file = path.join(b.root, 'cfg', 'projects', PROJECT, sid + '.jsonl');
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  const old = new Date(Date.now() - 5000);
  fs.utimesSync(file, old, old);
}

/** The plugin's hook, run as Claude Code runs it for a permission prompt; [done] resolves with what it printed. */
function runHook(sid, input, suggestions) {
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const p = spawn(process.execPath, [HOOK], { env: { ...inherited, CUFF_STATE_DIR: b.state, CUFF_PORT: String(b.port), CUFF_PERMISSION_WAIT: '30' }, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  const done = new Promise((resolve) => p.on('exit', () => resolve(out)));
  const body = { hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: input, session_id: sid, cwd: path.join(b.root, 'work'), transcript_path: path.join(b.root, 'cfg', 'projects', PROJECT, sid + '.jsonl') };
  if (suggestions) body.permission_suggestions = suggestions;
  p.stdin.end(JSON.stringify(body));
  return { done, kill: () => p.kill() };
}

const chat = async (sid) => (await api('GET', `/api/messages?project=${PROJECT}&session=${sid}&n=10`)).json;
const decisionOf = async (hook) => JSON.parse(await hook.done).hookSpecificOutput.decision;

test('a chat blocked on a prompt carries it with its messages, and is "waiting for permission" in the home list', async () => {
  const sid = crypto.randomUUID();
  writeChat(sid);
  assert.strictEqual((await chat(sid)).permission, undefined, 'nothing before the prompt');
  const hook = runHook(sid, { command: 'npm test' }, [RULE]);
  const got = await until(async () => (await chat(sid)).permission, 'the prompt in the chat');
  assert.strictEqual(got.tool, 'Bash');
  assert.strictEqual(got.text, 'npm test');
  assert.strictEqual(got.where, 'work');
  assert.strictEqual(got.more, 0);
  assert.match(got.id, /^[0-9a-f]{12}$/);
  assert.deepStrictEqual(got.options, [{ label: 'Always allow', detail: 'Bash(npm test:*) · this project' }]);
  // The home list: the chat says it waits on a permission (the tile and the list read it from here).
  const home = (await api('GET', '/api/home')).json;
  const row = home.sessions.find((s) => s.id === sid);
  assert.ok(row, 'listed: ' + JSON.stringify(home.sessions));
  assert.strictEqual(row.permission, true);
  const other = home.sessions.find((s) => s.id !== sid && !s.permission);
  if (other) assert.strictEqual(other.permission, false);
  await api('POST', '/api/permission/answer', { id: got.id, allow: false });
  assert.deepStrictEqual(await decisionOf(hook), { behavior: 'deny', message: 'Denied from the watch.' });
  assert.strictEqual((await chat(sid)).permission, undefined, 'gone from the chat once answered');
  assert.strictEqual((await api('GET', '/api/home')).json.sessions.find((s) => s.id === sid).permission, false);
});

test('"always allow" from the chat: the hook hands Claude Code the suggestion from the hook\'s input with the allow', async () => {
  const sid = crypto.randomUUID();
  writeChat(sid);
  const other = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm run lint:*' }], behavior: 'deny', destination: 'localSettings' };
  // The deny rule is not offered: the one offered is the hook's second suggestion, and the hook must pick that one.
  const hook = runHook(sid, { command: 'npm test' }, [other, EDITS]);
  const got = await until(async () => (await chat(sid)).permission, 'the prompt');
  assert.deepStrictEqual(got.options, [{ label: 'Allow all edits', detail: 'this session' }]);
  // A choice it does not have is refused, and the prompt still waits.
  assert.strictEqual((await api('POST', '/api/permission/answer', { id: got.id, allow: true, option: 1 })).status, 400);
  assert.strictEqual((await api('POST', '/api/permission/answer', { id: got.id, allow: true, option: '0' })).status, 400);
  assert.ok((await chat(sid)).permission, 'still waiting');
  assert.strictEqual((await api('POST', '/api/permission/answer', { id: got.id, allow: true, option: 0 })).status, 200);
  assert.deepStrictEqual(await decisionOf(hook), { behavior: 'allow', updatedPermissions: [EDITS] });
});

test('a hook from before the choices (no hookVersion 3) is offered none, and a plain Allow still works', async () => {
  const sid = crypto.randomUUID();
  writeChat(sid);
  // As the older hook asks: hookVersion 2, the suggestions in the input all the same.
  const old = api('POST', '/api/permission/ask', { tool_name: 'Bash', tool_input: { command: 'npm test' }, session_id: sid, cwd: b.root, permission_suggestions: [RULE], wait: 30, hookVersion: 2 });
  const got = await until(async () => (await chat(sid)).permission, 'the prompt');
  assert.deepStrictEqual(got.options, []);
  assert.strictEqual((await api('POST', '/api/permission/answer', { id: got.id, allow: true, option: 0 })).status, 400);
  assert.strictEqual((await api('POST', '/api/permission/answer', { id: got.id, allow: true })).status, 200);
  assert.deepStrictEqual((await old).json, { answer: 'allow' });
});

test('two prompts at once: the oldest shows, with how many more wait, and the next follows once it is answered', async () => {
  const sid = crypto.randomUUID();
  writeChat(sid);
  const first = runHook(sid, { command: 'npm test' });
  await until(async () => (await chat(sid)).permission, 'the first');
  const second = runHook(sid, { command: 'npm run build' });
  const both = await until(async () => { const p = (await chat(sid)).permission; return p && p.more === 1 ? p : null; }, 'the second behind it');
  assert.strictEqual(both.text, 'npm test');
  await api('POST', '/api/permission/answer', { id: both.id, allow: true });
  assert.deepStrictEqual(await decisionOf(first), { behavior: 'allow' });
  const next = (await chat(sid)).permission;
  assert.strictEqual(next.text, 'npm run build');
  assert.strictEqual(next.more, 0);
  await api('POST', '/api/permission/answer', { id: next.id, allow: false });
  await second.done;
});

test('answered anywhere, the watch is told to take its notification down', async () => {
  const start = (await api('GET', '/api/push?boot=none')).json; // a first request: the numbering it goes by
  const pushed = async (after) => (await api('GET', `/api/push?boot=${start.boot}&after=${after}&hold=0`)).json.items;
  for (const [how, answer] of [['in the chat (or on the notification)', (id) => api('POST', '/api/permission/answer', { id, allow: true })], ['at the computer (the hook stops waiting)', null]]) {
    const sid = crypto.randomUUID();
    writeChat(sid);
    const hook = runHook(sid, { command: 'npm test' });
    const got = await until(async () => (await chat(sid)).permission, 'the prompt');
    const asked = await until(async () => (await pushed(start.seq)).find((i) => i.id === got.id && !i.done), 'the prompt pushed');
    assert.strictEqual(asked.kind, 'permission');
    if (answer) await answer(got.id); else hook.kill();
    const gone = await until(async () => (await pushed(asked.seq)).find((i) => i.id === got.id && i.done), 'the notification taken down, ' + how);
    assert.strictEqual(gone.kind, 'permission');
    await hook.done;
    assert.strictEqual((await chat(sid)).permission, undefined, how);
  }
});

// Self-check for bridge/workers.js (the limit on background helpers), run as the hooks run it: a
// fresh node process per call, the hook input on stdin, state in a temporary folder.
// Run: node --test bridge/workers.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const WORKERS = path.join(__dirname, 'workers.js');
let n = 0;
const ts = () => new Date(Date.now() - 600_000 + n++ * 1000).toISOString();
const use = (name, input, id) => JSON.stringify({ type: 'assistant', timestamp: ts(), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, content, toolUseResult) => JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: false }] }, toolUseResult });
const launch = (id, agent) => [
  use('Agent', { description: 'Helper ' + agent, prompt: 'p', run_in_background: true, isolation: 'worktree' }, id),
  result(id, [{ type: 'text', text: 'Async agent launched successfully.\nagentId: ' + agent + ' (internal ID)' }], { isAsync: true, status: 'async_launched', agentId: agent }),
];
const handBack = (agent) => JSON.stringify({
  type: 'user', isMeta: true, timestamp: ts(),
  message: { role: 'user', content: 'Another Claude session sent a message:\n<agent-message from="' + agent + '">\n[Subagent hand-back] The text below is the final report of a subagent.\n  Done.\n</agent-message>' },
  origin: { kind: 'peer', from: agent, handback: true },
});
const stopped = (agent, id) => [
  use('TaskStop', { task_id: agent }, id),
  result(id, '{"message":"Successfully stopped task: ' + agent + '","task_id":"' + agent + '"}'),
];

// A state folder and a transcript for one test. run(mode, extra) calls the hook with the session's
// input; denied() says whether the answer was a refusal.
function setup(lines, settings) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-workers-'));
  const transcript = path.join(dir, 'session.jsonl');
  if (lines) fs.writeFileSync(transcript, lines.join('\n') + '\n');
  if (settings) fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(settings));
  const env = { ...process.env, CUFF_STATE_DIR: dir };
  delete env.CUFF_CHAT_MODEL;
  const run = (mode, extra) => {
    const input = { session_id: 'sess-1', transcript_path: transcript, tool_name: 'Agent', tool_input: { description: 'New helper', prompt: 'p', run_in_background: true }, ...extra };
    const r = spawnSync(process.execPath, [WORKERS, mode, 'plugin'], { input: JSON.stringify(input), env, encoding: 'utf8' });
    return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
  };
  const stateFile = path.join(dir, 'workers', 'sess-1.json');
  return { dir, transcript, run, stateFile, clean: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const decision = (o) => o && o.permissionDecision;

test('three helpers started, two handed back: the limit of 3 lets a new one start', () => {
  const s = setup([...launch('a1', 'ag1'), ...launch('a2', 'ag2'), ...launch('a3', 'ag3'), handBack('ag1'), handBack('ag2')]);
  try {
    // The hooks' own list says 3 are running (no SubagentStop ever came): the transcript wins.
    fs.mkdirSync(path.dirname(s.stateFile), { recursive: true });
    fs.writeFileSync(s.stateFile, JSON.stringify([Date.now() - 5 * 60_000, Date.now() - 4 * 60_000, Date.now() - 3 * 60_000]));
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'new1' })), 'allow');
  } finally { s.clean(); }
});

test('three helpers running: the fourth is refused, saying 3 are running', () => {
  const s = setup([...launch('a1', 'ag1'), ...launch('a2', 'ag2'), ...launch('a3', 'ag3')]);
  try {
    const o = s.run('pre', { tool_use_id: 'new1' });
    assert.strictEqual(decision(o), 'deny');
    assert.match(o.permissionDecisionReason, /at most 3 .* 3 are running/);
  } finally { s.clean(); }
});

test('a helper stopped with TaskStop is not counted', () => {
  const s = setup([...launch('a1', 'ag1'), ...launch('a2', 'ag2'), ...launch('a3', 'ag3')]);
  try {
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'x' })), 'deny');
    fs.appendFileSync(s.transcript, stopped('ag2', 's1').join('\n') + '\n');
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'y' })), 'allow');
  } finally { s.clean(); }
});

test('the limit is the chat\'s own: a lower one in session-models.json counts the same way', () => {
  const s = setup([...launch('a1', 'ag1'), handBack('ag1'), ...launch('a2', 'ag2')]);
  try {
    fs.writeFileSync(path.join(s.dir, 'session-models.json'), JSON.stringify({ 'sess-1': { workers: { max: 1 } } }));
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'x' })), 'deny');
  } finally { s.clean(); }
});

test('a worker allowed a moment ago, not in the transcript yet, still counts; once its launch is there it is not counted twice', () => {
  const s = setup([...launch('a1', 'ag1'), ...launch('a2', 'ag2')]);
  try {
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'a3' })), 'allow'); // 3rd, launch not written yet
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'a4' })), 'deny');
    fs.appendFileSync(s.transcript, launch('a3', 'ag3').join('\n') + '\n');
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'a4' })), 'deny'); // 3 running, no more
    fs.appendFileSync(s.transcript, handBack('ag3') + '\n');
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'a4' })), 'allow'); // ag3 reported: 2 running
  } finally { s.clean(); }
});

test('SubagentStop does nothing while the transcript can be read', () => {
  const s = setup([...launch('a1', 'ag1'), ...launch('a2', 'ag2')]);
  try {
    s.run('pre', { tool_use_id: 'a3' });
    s.run('stop', { hook_event_name: 'SubagentStop' });
    assert.strictEqual(JSON.parse(fs.readFileSync(s.stateFile, 'utf8')).length, 1);
  } finally { s.clean(); }
});

test('transcript missing: the hooks\' own list is the count (pre adds, SubagentStop subtracts)', () => {
  const s = setup(null);
  try {
    const gone = { transcript_path: path.join(s.dir, 'missing.jsonl') };
    for (const id of ['a', 'b', 'c']) assert.strictEqual(decision(s.run('pre', { ...gone, tool_use_id: id })), 'allow');
    assert.strictEqual(decision(s.run('pre', { ...gone, tool_use_id: 'd' })), 'deny');
    s.run('stop', gone);
    assert.strictEqual(decision(s.run('pre', { ...gone, tool_use_id: 'e' })), 'allow');
    // No transcript path at all: the same.
    assert.strictEqual(decision(s.run('pre', { transcript_path: undefined, tool_use_id: 'f' })), 'deny');
    // A list written by an earlier version (bare start times) is still read.
    fs.writeFileSync(s.stateFile, JSON.stringify([Date.now() - 60_000]));
    assert.strictEqual(decision(s.run('pre', { ...gone, tool_use_id: 'g' })), 'allow');
  } finally { s.clean(); }
});

test('a Claude Project thread is left alone, whatever is running', () => {
  const project = JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: 'Project: "Demo" (id: `chan_abc123`)' } });
  const lines = [project, ...launch('a1', 'ag1'), ...launch('a2', 'ag2'), ...launch('a3', 'ag3')];
  // The mark is matched in the raw text, as the bridge's threadProject does.
  const s = setup(null);
  try {
    fs.writeFileSync(s.transcript, lines.join('\n') + '\n');
    assert.strictEqual(s.run('pre', { tool_use_id: 'x' }), null);
  } finally { s.clean(); }
});

test('the model ceiling is unchanged: a worker above it is lowered', () => {
  const s = setup([...launch('a1', 'ag1')], { workers: { model: 'sonnet', effort: 'high' } });
  try {
    const o = s.run('pre', { tool_use_id: 'x', tool_input: { description: 'Big', prompt: 'p', model: 'opus', effort: 'max' } });
    assert.strictEqual(decision(o), 'allow');
    assert.strictEqual(o.updatedInput.model, 'sonnet');
    assert.strictEqual(o.updatedInput.effort, 'high');
  } finally { s.clean(); }
});

// The hook as both copies run it in a background session the bridge starts: the bridge's (no
// "plugin") and the plugin's, which can't tell it is in a bridge chat there. Started together.
function both(s, extra) {
  const { spawn } = require('child_process');
  const input = JSON.stringify({ session_id: 'sess-1', transcript_path: s.transcript, tool_name: 'Agent', tool_input: { description: 'New helper', prompt: 'p', run_in_background: true }, ...extra });
  const env = { ...process.env, CUFF_STATE_DIR: s.dir };
  delete env.CUFF_CHAT_MODEL;
  const one = (args) => new Promise((resolve) => {
    const p = spawn(process.execPath, [WORKERS, ...args], { env });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('close', () => resolve(out ? JSON.parse(out).hookSpecificOutput : null));
    p.stdin.end(input);
  });
  return Promise.all([one(['pre']), one(['pre', 'plugin'])]);
}
const refused = (id) => JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'The user allows at most 3 background workers at once, and 3 are running.', is_error: true }] } });

test('the hook run twice for one call (bridge and plugin copies) counts that call once', () => {
  const s = setup([...launch('a1', 'ag1')]);
  try {
    // One running; two Agent calls in one message, each seen by both copies of the hook in turn.
    for (const id of ['b1', 'b2']) {
      assert.strictEqual(decision(s.run('pre', { tool_use_id: id })), 'allow', id + ', first copy');
      assert.strictEqual(decision(s.run('pre', { tool_use_id: id })), 'allow', id + ', second copy');
    }
    // Now three: 1 running and 2 just allowed. The next is refused, saying 3, not more.
    const o = s.run('pre', { tool_use_id: 'b3' });
    assert.strictEqual(decision(o), 'deny');
    assert.match(o.permissionDecisionReason, /and 3 are running/);
    const ids = JSON.parse(fs.readFileSync(s.stateFile, 'utf8')).map((x) => x.id);
    assert.deepStrictEqual(ids, ['b1', 'b2']);
  } finally { s.clean(); }
});

test('four Agent calls in one message, both hook copies at once for each: three allowed, the fourth refused', async () => {
  const s = setup([]);
  try {
    const got = [];
    for (const id of ['c1', 'c2', 'c3', 'c4']) {
      const [a, b] = await both(s, { tool_use_id: id });
      assert.strictEqual(decision(a), decision(b), id + ': both copies decide the same');
      got.push(decision(a));
    }
    assert.deepStrictEqual(got, ['allow', 'allow', 'allow', 'deny']);
  } finally { s.clean(); }
});

test('two Agent calls in one message, all four hook runs at once: both allowed, each counted once', async () => {
  const s = setup([...launch('a1', 'ag1')]);
  try {
    const all = (await Promise.all([both(s, { tool_use_id: 'd1' }), both(s, { tool_use_id: 'd2' })])).flat();
    assert.deepStrictEqual(all.map(decision), ['allow', 'allow', 'allow', 'allow']);
    const ids = JSON.parse(fs.readFileSync(s.stateFile, 'utf8')).map((x) => x.id).sort();
    assert.deepStrictEqual(ids, ['d1', 'd2']);
  } finally { s.clean(); }
});

test('a call the transcript shows refused is not counted, even if the hooks\' list kept it', () => {
  const s = setup([...launch('a1', 'ag1'), ...launch('a2', 'ag2'),
    use('Agent', { description: 'Refused', prompt: 'p', run_in_background: true }, 'r1'), refused('r1')]);
  try {
    // Left by an earlier version: one copy allowed r1 and saved it while the other refused it.
    fs.mkdirSync(path.dirname(s.stateFile), { recursive: true });
    fs.writeFileSync(s.stateFile, JSON.stringify([{ t: Date.now() - 5000, id: 'r1' }]));
    assert.strictEqual(decision(s.run('pre', { tool_use_id: 'n1' })), 'allow'); // 2 running
  } finally { s.clean(); }
});

// Self-check for bridge/tasks.js (task list and background jobs from a transcript).
// Run: node --test bridge/tasks.test.js   (or: node bridge/tasks.test.js)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { newState, feedLine, view, tasksOf, helpersRunning } = require('./tasks.js');

let n = 0;
const ts = () => new Date(Date.UTC(2026, 10, 30, 12, 0, n++)).toISOString();
// The clock the jobs below are looked at by: an hour after their timestamps (the real clock, once half a day past them, shows every job as lost).
const AT = Date.UTC(2026, 10, 30, 13, 0, 0);
const use = (name, input, id) => JSON.stringify({ type: 'assistant', timestamp: ts(), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, content, toolUseResult) => JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: false }] }, toolUseResult });
const note = (taskId, useId, status) => JSON.stringify({
  type: 'queue-operation', operation: 'enqueue', timestamp: ts(),
  content: `<task-notification>\n<task-id>${taskId}</task-id>\n<tool-use-id>${useId}</tool-use-id>\n<status>${status}</status>\n<summary>x</summary>\n</task-notification>`,
});
const feed = (st, lines) => lines.forEach((l) => feedLine(st, l));

test('TodoWrite: the newest full list wins', () => {
  const st = newState();
  feed(st, [
    use('TodoWrite', { todos: [{ content: 'A', status: 'in_progress', activeForm: 'Doing A' }, { content: 'B', status: 'pending', activeForm: 'B' }] }, 't1'),
    use('TodoWrite', { todos: [{ content: 'A', status: 'completed', activeForm: 'A' }, { content: 'B', status: 'in_progress', activeForm: 'B' }, { content: 'C', status: 'pending', activeForm: 'C' }] }, 't2'),
  ]);
  const v = view(st);
  assert.deepStrictEqual(v.tasks.map((t) => [t.text, t.state]), [['B', 1], ['C', 0], ['A', 2]]); // in progress, waiting, done
});

test('TaskCreate/TaskUpdate: ids from results, status, owner, blockedBy, delete', () => {
  const st = newState();
  feed(st, [
    use('TaskCreate', { subject: 'Write parser', description: 'd', activeForm: 'Writing' }, 'c1'),
    result('c1', 'Task #1 created successfully: Write parser', { task: { id: '1', subject: 'Write parser' } }),
    use('TaskCreate', { subject: 'Test parser', description: 'd' }, 'c2'),
    result('c2', 'Task #2 created successfully: Test parser'), // id from the text alone
    use('TaskCreate', { subject: 'Scrap me', description: 'd' }, 'c3'),
    result('c3', 'Task #3 created successfully: Scrap me'),
    use('TaskUpdate', { taskId: '2', addBlockedBy: ['1'] }, 'u1'),
    result('u1', 'Updated task #2'),
    use('TaskUpdate', { taskId: '1', status: 'in_progress', owner: 'agent-a' }, 'u2'),
    use('TaskUpdate', { taskId: '3', status: 'deleted' }, 'u3'),
  ]);
  let v = view(st);
  assert.deepStrictEqual(v.tasks.map((t) => [t.text, t.state, t.owner, t.blocked]), [['Write parser', 1, 'agent-a', false], ['Test parser', 0, '', true]]);
  feed(st, [use('TaskUpdate', { taskId: '1', status: 'completed' }, 'u4')]);
  v = view(st);
  assert.deepStrictEqual(v.tasks.map((t) => [t.text, t.state, t.blocked]), [['Test parser', 0, false], ['Write parser', 2, false]]);
});

test('the style used last decides which list is current', () => {
  const st = newState();
  feed(st, [
    use('TodoWrite', { todos: [{ content: 'Old todo', status: 'pending' }] }, 't1'),
    use('TaskCreate', { subject: 'New task' }, 'c1'),
    result('c1', 'Task #1 created successfully: New task'),
  ]);
  assert.deepStrictEqual(view(st).tasks.map((t) => t.text), ['New task']);
  feed(st, [use('TodoWrite', { todos: [{ content: 'Newer todo', status: 'in_progress' }] }, 't2')]);
  assert.deepStrictEqual(view(st).tasks.map((t) => t.text), ['Newer todo']);
});

test('update_plan (desktop app): list, then steps ticked off', () => {
  const st = newState();
  feed(st, [
    use('mcp__ccd_turn__update_plan', { items: [{ content: 'One', status: 'in_progress' }, { content: 'Two', status: 'pending' }] }, 'p1'),
    use('mcp__ccd_turn__update_plan', { advance: true }, 'p2'),
  ]);
  assert.deepStrictEqual(view(st).tasks.map((t) => [t.text, t.state]), [['Two', 1], ['One', 2]]);
});

test('background jobs: running, finished, failed, stopped, and a hand-back', () => {
  const st = newState();
  feed(st, [
    use('Bash', { command: 'sleep 9', description: 'Wait a bit', run_in_background: true }, 'b1'),
    result('b1', 'Command running in background with ID: bg1. Output is being written to: x', { backgroundTaskId: 'bg1' }),
    use('Bash', { command: 'make', description: 'Build', run_in_background: true }, 'b2'),
    result('b2', 'Command running in background with ID: bg2.', { backgroundTaskId: 'bg2' }),
    use('Agent', { description: 'Look around', prompt: 'p', run_in_background: true }, 'a1'),
    result('a1', [{ type: 'text', text: 'Async agent launched successfully.\nagentId: ag1 (internal ID)' }], { isAsync: true, status: 'async_launched', agentId: 'ag1' }),
    use('Agent', { description: 'Second look', prompt: 'p', run_in_background: true }, 'a2'),
    result('a2', 'Async agent launched successfully.\nagentId: ag2', { isAsync: true, status: 'async_launched', agentId: 'ag2' }),
    use('Bash', { command: 'ls' }, 'f1'), // foreground: not a job
    result('f1', 'file'),
    use('Bash', { command: 'long thing', description: 'Moved to the background' }, 'b3'), // the harness moved it
    result('b3', 'Command running in background with ID: bg3.', { backgroundTaskId: 'bg3' }),
    use('PowerShell', { command: 'Start-Sleep 99', description: 'Never ends', run_in_background: true }, 'b4'),
    result('b4', 'Command running in background with ID: bg4.', { backgroundTaskId: 'bg4' }),
  ]);
  assert.strictEqual(view(st, AT).jobs.filter((j) => j.running).length, 6);
  feed(st, [
    note('bg1', 'b1', 'completed'),
    note('bg2', 'b2', 'failed'),
    JSON.stringify({ type: 'user', timestamp: ts(), message: { role: 'user', content: 'Another Claude session sent a message: <agent-message from="ag1">\n[Subagent hand-back] done' } }),
    use('TaskStop', { task_id: 'bg3' }, 's1'),
    result('s1', '{"message":"Successfully stopped task: bg3","task_id":"bg3"}'),
    note('ag2', 'a2', 'completed'),
  ]);
  const v = view(st, AT);
  assert.strictEqual(v.jobs[0].text, 'Never ends'); // running first
  assert.strictEqual(v.jobs[0].running, true);
  const by = Object.fromEntries(v.jobs.map((j) => [j.text, j.state]));
  assert.deepStrictEqual(by, { 'Never ends': 'running', 'Wait a bit': 'done', Build: 'failed', 'Look around': 'done', 'Second look': 'done', 'Moved to the background': 'stopped' });
  assert.ok(!v.jobs.some((j) => j.text === 'ls'));
  assert.strictEqual(v.jobs.find((j) => j.text === 'Wait a bit').kind, 'shell');
  assert.strictEqual(v.jobs.find((j) => j.text === 'Look around').kind, 'agent');
});

test('a job with no report for half a day is lost, not running', () => {
  const st = newState();
  feed(st, [use('Bash', { command: 'x', description: 'Old', run_in_background: true }, 'b1'), result('b1', 'ok', { backgroundTaskId: 'bg1' })]);
  const j = view(st, Date.now() + 13 * 3600_000).jobs[0];
  assert.strictEqual(j.state, 'lost');
  assert.strictEqual(j.running, false);
});

test('tasksOf reads a file and follows it as it grows; a half-written line waits', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-tasks-'));
  const file = path.join(dir, 's.jsonl');
  try {
    const first = use('TodoWrite', { todos: [{ content: 'A', status: 'pending' }] }, 't1');
    fs.writeFileSync(file, 'not json\n' + first + '\n');
    assert.deepStrictEqual(tasksOf(file).tasks.map((t) => t.text), ['A']);
    const second = use('TodoWrite', { todos: [{ content: 'B', status: 'in_progress' }] }, 't2');
    fs.appendFileSync(file, second.slice(0, 40));
    assert.deepStrictEqual(tasksOf(file).tasks.map((t) => t.text), ['A']);
    fs.appendFileSync(file, second.slice(40) + '\n');
    assert.deepStrictEqual(tasksOf(file).tasks.map((t) => t.text), ['B']);
    assert.deepStrictEqual(tasksOf(path.join(dir, 'missing.jsonl')), { tasks: [], jobs: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- A Claude Project thread's progress checklist (shapes as the Claude app's project tools record them) ---

const CHECKLIST = 'mcp__hearthbot__update_progress_checklist';
const list = (title, ...steps) => title + '\n\n' + steps.join('\n');

test('progress checklist (project threads): the steps, by mark, with who is on them; the newest call wins', () => {
  const st = newState();
  feed(st, [
    use(CHECKLIST, { text: list('Release prep', '✓ Read the notes', '✱ Build the installer', '○ Check it on a clean machine', '○ Publish') }, 'k1'),
    result('k1', [{ type: 'text', text: 'Status updated.' }]),
  ]);
  let v = view(st);
  // In progress first, then waiting, then done.
  assert.deepStrictEqual(v.tasks.map((t) => [t.text, t.state]), [['Build the installer', 1], ['Check it on a clean machine', 0], ['Publish', 0], ['Read the notes', 2]]);
  feed(st, [
    use(CHECKLIST, {
      text: list('Release prep (second pass)', '✓ Read the notes', '✓ Build the installer', '✱ Check it on a clean machine', '○ Publish'),
      workers: [{ step: 3, names: ['Worker: clean machine check'] }], start_new: false,
    }, 'k2'),
  ]);
  v = view(st);
  assert.deepStrictEqual(v.tasks.map((t) => [t.text, t.state, t.owner]), [
    ['Check it on a clean machine', 1, 'Worker: clean machine check'], ['Publish', 0, ''], ['Read the notes', 2, ''], ['Build the installer', 2, ''],
  ]);
});

test('progress checklist: a new list replaces the old; a call without steps leaves the list as it was', () => {
  const st = newState();
  feed(st, [
    use(CHECKLIST, { text: list('First goal', '✓ One', '○ Two') }, 'k1'),
    use(CHECKLIST, { text: list('Second goal', '✱ Alpha', '○ Beta'), start_new: true }, 'k2'),
  ]);
  assert.deepStrictEqual(view(st).tasks.map((t) => t.text), ['Alpha', 'Beta']);
  feed(st, [use(CHECKLIST, { text: 'Nothing planned' }, 'k3'), use(CHECKLIST, { text: '' }, 'k4')]);
  assert.deepStrictEqual(view(st).tasks.map((t) => t.text), ['Alpha', 'Beta']);
});

test('progress checklist: the style used last decides, like the others; a long step is cut', () => {
  const st = newState();
  feed(st, [
    use(CHECKLIST, { text: list('Goal', '✱ ' + 'long '.repeat(60)) }, 'k1'),
    use('TodoWrite', { todos: [{ content: 'Plain todo', status: 'pending' }] }, 't1'),
  ]);
  assert.deepStrictEqual(view(st).tasks.map((t) => t.text), ['Plain todo']);
  feed(st, [use(CHECKLIST, { text: list('Goal', '✱ ' + 'long '.repeat(60)) }, 'k2')]);
  const [t] = view(st).tasks;
  assert.ok(t.text.length <= 100 && t.text.endsWith('…'));
});

test('tasksOf finds a progress checklist in a transcript file, past lines that are not turns', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-tasks-'));
  const file = path.join(dir, 's.jsonl');
  try {
    fs.writeFileSync(file, [
      JSON.stringify({ type: 'mode', mode: 'default' }),
      use(CHECKLIST, { text: list('Goal', '✓ Done step', '✱ Current step'), workers: [{ step: 2, names: ['Helper A', 'Helper B'] }] }, 'k1'),
      result('k1', [{ type: 'text', text: 'Status updated.' }]),
    ].join('\n') + '\n');
    assert.deepStrictEqual(tasksOf(file).tasks.map((t) => [t.text, t.state, t.owner]), [['Current step', 1, 'Helper A, Helper B'], ['Done step', 2, '']]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// --- A helper agent's job: the id of its own chat, and the model and effort its Agent call named ---

test('an agent job carries its agent id, and the model and effort its Agent call asked for', () => {
  const st = newState();
  feed(st, [
    use('Agent', { description: 'Review it', prompt: 'p', run_in_background: true, model: 'opus', effort: 'high' }, 'a1'),
    result('a1', [{ type: 'text', text: 'Async agent launched successfully.\nagentId: ag1 (internal ID)' }], { isAsync: true, status: 'async_launched', agentId: 'ag1' }),
    use('Agent', { description: 'Look around', prompt: 'p', run_in_background: true, model: 'haiku' }, 'a2'),
    result('a2', 'Async agent launched successfully.\nagentId: ag2', { isAsync: true, status: 'async_launched' }), // the id only in the text
    use('Agent', { description: 'Plain one', prompt: 'p', run_in_background: true }, 'a3'), // names neither
    result('a3', 'Async agent launched successfully.\nagentId: ag3', { isAsync: true, status: 'async_launched', agentId: 'ag3' }),
    use('Bash', { command: 'make', description: 'Build', run_in_background: true, model: 'not-for-commands' }, 'b1'),
    result('b1', 'Command running in background with ID: bg1.', { backgroundTaskId: 'bg1' }),
  ]);
  const by = Object.fromEntries(view(st).jobs.map((j) => [j.text, j]));
  assert.deepStrictEqual([by['Review it'].agent, by['Review it'].model, by['Review it'].effort], ['ag1', 'opus', 'high']);
  assert.deepStrictEqual([by['Look around'].agent, by['Look around'].model, by['Look around'].effort], ['ag2', 'haiku', undefined]);
  // Not named: left out, not empty.
  assert.ok(!('model' in by['Plain one']) && !('effort' in by['Plain one']));
  assert.strictEqual(by['Plain one'].agent, 'ag3');
  // A command has no helper chat and no model.
  assert.ok(!('agent' in by.Build) && !('model' in by.Build) && !('effort' in by.Build));
  // They stay on the job when it ends.
  feed(st, [note('ag1', 'a1', 'completed')]);
  const done = view(st).jobs.find((j) => j.text === 'Review it');
  assert.deepStrictEqual([done.state, done.agent, done.model], ['done', 'ag1', 'opus']);
});

// --- Helper agents: running until they report ---

const NOW = Date.UTC(2026, 10, 30, 13, 0, 0);
const launch = (id, agent, description) => [
  use('Agent', { description, prompt: 'p', run_in_background: true }, id),
  result(id, [{ type: 'text', text: 'Async agent launched successfully.\nagentId: ' + agent + ' (internal ID)' }], { isAsync: true, status: 'async_launched', agentId: agent }),
];
const handBack = (agent) => JSON.stringify({
  type: 'user', isMeta: true, timestamp: ts(),
  message: { role: 'user', content: 'Another Claude session sent a message:\n<agent-message from="' + agent + '">\n[Subagent hand-back] The text below is the final report of a subagent.\n  Done.\n</agent-message>' },
  origin: { kind: 'peer', from: agent, handback: true },
});
// The notice of a helper that has reported but kept background work of its own going; as a user entry.
const waitingNotice = (agent, useId) => JSON.stringify({
  type: 'user', timestamp: ts(), origin: { kind: 'task-notification' },
  message: { role: 'user', content: `<task-notification>\n<task-id>${agent}</task-id>\n<tool-use-id>${useId}</tool-use-id>\n<status>completed</status>\n<summary>Agent "Helper" is waiting on its own background work</summary>\n<note>This agent stopped with background work of its own still running. It may resume on its own when that work completes or reports.</note>\n</task-notification>` },
});
const sendMessage = (to) => use('SendMessage', { to, summary: 'More work', message: 'One more thing' }, 'sm' + to + n);

function running(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-helpers-'));
  const file = path.join(dir, 's.jsonl');
  try {
    fs.writeFileSync(file, lines.join('\n') + '\n');
    return helpersRunning(file, NOW);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('helpersRunning: several helpers, each running from its start until it reports, however it reports', () => {
  const started = [...launch('a1', 'ag1', 'One'), ...launch('a2', 'ag2', 'Two'), ...launch('a3', 'ag3', 'Three'), ...launch('a4', 'ag4', 'Four')];
  assert.strictEqual(running(started), 4);
  // ag1 hands back; ag2's notice says it stopped with background work of its own (its report is in);
  // ag3 is stopped; ag4 is still at work.
  assert.strictEqual(running([...started, handBack('ag1')]), 3);
  assert.strictEqual(running([...started, handBack('ag1'), waitingNotice('ag2', 'a2')]), 2);
  assert.strictEqual(running([...started, handBack('ag1'), waitingNotice('ag2', 'a2'), use('TaskStop', { task_id: 'ag3' }, 's1'), result('s1', '{"message":"Successfully stopped task: ag3","task_id":"ag3"}')]), 1);
});

test('helpersRunning: a message to a helper that reported puts it to work again, until it reports again', () => {
  const lines = [...launch('a1', 'ag1', 'One'), handBack('ag1')];
  assert.strictEqual(running(lines), 0);
  assert.strictEqual(running([...lines, sendMessage('ag1')]), 1);
  assert.strictEqual(running([...lines, sendMessage('ag1'), handBack('ag1')]), 0);
  // A message to a helper that is not known, or to one that is still running, changes nothing.
  assert.strictEqual(running([...lines, sendMessage('nobody')]), 0);
  assert.strictEqual(running([...launch('a2', 'ag2', 'Two'), sendMessage('ag2')]), 1);
});

test('helpersRunning: background commands are not helpers; a helper with no report for half a day is lost', () => {
  const cmd = [use('Bash', { command: 'sleep 99', description: 'Wait', run_in_background: true }, 'b1'), result('b1', 'ok', { backgroundTaskId: 'bg1' })];
  assert.strictEqual(running(cmd), 0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-helpers-'));
  const file = path.join(dir, 's.jsonl');
  try {
    fs.writeFileSync(file, launch('a1', 'ag1', 'One').join('\n') + '\n');
    assert.strictEqual(helpersRunning(file, NOW), 1);
    assert.strictEqual(helpersRunning(file, NOW + 13 * 3600_000), 0);
    assert.strictEqual(helpersRunning(path.join(dir, 'missing.jsonl'), NOW), 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// What a chat is working through, read from its transcript: the session's task list, and the
// background jobs it started. Used by the bridge for GET /api/tasks; no dependencies.
//
// Task list. Claude Code records it through tool calls, in three styles; the newest call of any
// style decides which list is current:
//   TodoWrite          the whole list each time: { todos: [{ content, status, activeForm }] }
//   TaskCreate/Update  incremental: TaskCreate { subject, description, activeForm } (the id comes
//                      back in its result: "Task #3 created successfully: ..."), TaskUpdate
//                      { taskId, status, subject, owner, addBlockedBy, addBlocks }; status is
//                      pending, in_progress, completed or deleted
//   update_plan        the Claude desktop app's plan tool (mcp__ccd_turn__update_plan): the list in
//                      `items`, or later calls that tick steps off (`advance`, `done`, `start`)
//   progress checklist what a Claude Project thread keeps (mcp__hearthbot__update_progress_checklist):
//                      the whole list as text each time, { text, workers?, start_new? }: a title
//                      line, a blank line, then one line per step starting with ✓ (done), ✱ (in
//                      progress) or ○ (waiting). `workers` names who is on a step:
//                      [{ step: 5, names: ["…"] }] (steps count from 1). Such threads use no
//                      TodoWrite/TaskCreate, and keep nothing on disk: the transcript is all there is.
// Background jobs. Bash/PowerShell/Agent/Task calls that ran in the background (run_in_background,
// or a result that names a background task or an async agent) are matched with the
// <task-notification> that reports them finished, and with TaskStop. A helper agent's job also
// carries its agent id (the name of its own transcript, which the watch opens read-only) and the
// model and effort its Agent call asked for, when it named them.
const fs = require('fs');

const MAX_TASKS = 40;
const MAX_JOBS = 24;
const LOST_AFTER = 12 * 3600_000; // a job with no report this long after it started is "lost"
const BIG = 256 * 1024 * 1024; // a transcript larger than this is read from its last 256 MB
const STEP = 8 * 1024 * 1024;

const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const listOf = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch {} }
  return [];
};
const stateOf = (s) => (s === 'completed' ? 2 : s === 'in_progress' ? 1 : 0);

// The steps of a progress checklist: the title and blank lines are skipped, a step's mark says where
// it stands, and the workers named for step N go on its owner.
const MARKS = [[2, /^[✓✔☑✅]/u], [1, /^[✱●◐▶⏳]/u], [0, /^[○◯☐□]/u]];
function checklistOf(i) {
  const items = [];
  for (const raw of String(i.text == null ? '' : i.text).split('\n')) {
    const line = raw.trim();
    const mark = MARKS.find(([, re]) => re.test(line));
    if (!mark) continue;
    const text = clip(line.replace(/^\S+\s*/u, ''), 100);
    if (text) items.push({ text, state: mark[0], owner: '' });
  }
  for (const w of listOf(i.workers)) {
    const item = w && items[Number(w.step) - 1];
    if (item) item.owner = clip(listOf(w.names).join(', '), 30);
  }
  return items.slice(0, MAX_TASKS);
}

function newState() {
  return {
    style: '', // which list is current: 'todo', 'task' or 'plan'
    todo: [], // TodoWrite and update_plan: [{ text, state }]
    tasks: new Map(), // TaskCreate: id -> { id, text, state, owner, blockedBy: [] }
    nextId: 1,
    uses: new Map(), // tool_use id -> what was called, until its result arrives
    jobs: new Map(), // tool_use id -> job
    jobIds: new Map(), // the harness's task id (or agent id) -> job
    settled: new Set(), // tool_use ids of Agent/Task calls answered without starting a background job (refused, or run in the foreground)
  };
}

const bgName = { Bash: 'shell', PowerShell: 'shell', Agent: 'agent', Task: 'agent' };

function firstLine(s) { return String(s || '').split('\n').find((l) => l.trim()) || ''; }

function addJob(st, use, taskId, at, agent) {
  const job = {
    id: use.id,
    taskId: taskId || '',
    kind: bgName[use.name] || 'shell',
    agent: bgName[use.name] === 'agent' ? agent || '' : '',
    model: bgName[use.name] === 'agent' ? clip(use.model, 40) : '',
    effort: bgName[use.name] === 'agent' ? clip(use.effort, 12) : '',
    text: clip(use.description || firstLine(use.command) || use.name, 90),
    state: 'running',
    started: use.at || at || 0,
    ended: 0,
  };
  st.jobs.set(use.id, job);
  if (taskId) st.jobIds.set(taskId, job);
  if (st.jobs.size > MAX_JOBS * 4) {
    // Drop the oldest finished ones; running jobs stay.
    for (const [k, j] of st.jobs) {
      if (st.jobs.size <= MAX_JOBS * 2) break;
      if (j.state !== 'running') { st.jobs.delete(k); if (j.taskId) st.jobIds.delete(j.taskId); }
    }
  }
}

function finishJob(job, state, at) {
  if (!job || job.state !== 'running') return;
  job.state = state;
  job.ended = at || Date.now();
}

// One block of an assistant message.
function useOf(st, b, at) {
  const i = b.input || {};
  switch (b.name) {
    case 'TodoWrite': {
      const list = listOf(i.todos);
      if (!list.length && !Array.isArray(i.todos)) return;
      st.todo = list.slice(0, MAX_TASKS).map((t) => ({ text: clip(t && (t.content || t.subject || t.activeForm), 100), state: t ? stateOf(t.status) : 0 }));
      st.style = 'todo';
      return;
    }
    case 'mcp__ccd_turn__update_plan': {
      const items = listOf(i.items);
      if (items.length) {
        st.todo = items.slice(0, MAX_TASKS).map((t) => ({ text: clip(t && (t.content || t.subject || t.text), 100), state: t ? stateOf(t.status) : 0 }));
        st.style = 'plan';
        return;
      }
      if (st.style !== 'plan' && !st.todo.length) return;
      const plan = st.todo;
      if (i.advance) {
        const at1 = plan.findIndex((x) => x.state === 1);
        if (at1 >= 0) plan[at1].state = 2;
        const next = plan.find((x) => x.state === 0);
        if (next) next.state = 1;
      }
      for (const d of listOf(i.done)) if (plan[d - 1]) plan[d - 1].state = 2;
      const s = Number(i.start) || 0;
      if (s && plan[s - 1]) plan[s - 1].state = 1;
      st.style = 'plan';
      return;
    }
    case 'mcp__hearthbot__update_progress_checklist': {
      const items = checklistOf(i);
      // A call with no steps in it (a cleared list) is no list: the one before it stays.
      if (!items.length) return;
      st.todo = items;
      st.style = 'todo';
      return;
    }
    case 'mcp__ccd_turn__wrap_up':
      // Wrapping up checks the plan off.
      if (st.style === 'plan') for (const x of st.todo) x.state = 2;
      return;
    case 'TaskCreate':
      st.uses.set(b.id, { name: b.name, subject: clip(i.subject || i.activeForm || i.description, 100), at });
      return;
    case 'TaskUpdate': {
      const t = st.tasks.get(String(i.taskId));
      if (!t) return;
      if (i.status === 'deleted') st.tasks.delete(t.id);
      else {
        if (i.status) t.state = stateOf(i.status);
        if (i.subject) t.text = clip(i.subject, 100);
        if (typeof i.owner === 'string') t.owner = clip(i.owner, 30);
        for (const d of listOf(i.addBlockedBy)) if (!t.blockedBy.includes(String(d))) t.blockedBy.push(String(d));
        for (const d of listOf(i.addBlocks)) {
          const o = st.tasks.get(String(d));
          if (o && !o.blockedBy.includes(t.id)) o.blockedBy.push(t.id);
        }
      }
      st.style = 'task';
      return;
    }
    case 'TaskStop':
      st.uses.set(b.id, { name: b.name, taskId: String(i.task_id || i.shell_id || ''), at });
      return;
    case 'SendMessage': {
      // A message to a helper that has reported (or was stopped) puts it to work again, until it
      // reports again.
      const job = st.jobIds.get(String(i.to || ''));
      if (job && job.kind === 'agent' && job.state !== 'running') { job.state = 'running'; job.ended = 0; job.started = at || job.started; }
      return;
    }
    default:
      if (bgName[b.name]) {
        // Kept until its result comes: a call that ran in the background says so there too.
        st.uses.set(b.id, { id: b.id, name: b.name, description: i.description, command: i.command || i.prompt, bg: !!i.run_in_background, model: i.model, effort: i.effort, at });
      }
  }
}

// One tool_result block of a user message (e: the whole entry, for its toolUseResult).
function resultOf(st, b, e, at) {
  const use = st.uses.get(b.tool_use_id);
  if (!use) return;
  st.uses.delete(b.tool_use_id);
  const r = e.toolUseResult && typeof e.toolUseResult === 'object' ? e.toolUseResult : {};
  const text = typeof b.content === 'string' ? b.content : listOf(b.content).map((x) => (x && x.text) || '').join('\n');
  if (use.name === 'TaskCreate') {
    if (b.is_error) return;
    let id = r.task && r.task.id != null ? String(r.task.id) : '';
    if (!id) { const m = /Task #(\w+)/.exec(text); if (m) id = m[1]; }
    if (!id) id = String(st.nextId);
    st.nextId = Math.max(st.nextId, Number(id) + 1 || st.nextId + 1);
    st.tasks.set(id, { id, text: use.subject || 'Task ' + id, state: 0, owner: '', blockedBy: [] });
    if (st.tasks.size > 200) st.tasks.delete(st.tasks.keys().next().value);
    st.style = 'task';
    return;
  }
  if (use.name === 'TaskStop') {
    if (b.is_error) return;
    const job = st.jobIds.get(use.taskId || String(r.task_id || ''));
    finishJob(job, 'stopped', at);
    return;
  }
  // A call that went to the background: it asked to, or the harness moved it there (a command that
  // ran too long), or an agent launched asynchronously.
  const taskId = String(r.backgroundTaskId || r.agentId || (/Command running in background with ID: (\w+)/.exec(text) || [])[1] || (/agentId: (\w+)/.exec(text) || [])[1] || '');
  if (b.is_error || !(use.bg || r.backgroundTaskId || r.isAsync || r.status === 'async_launched')) {
    if (bgName[use.name] === 'agent') {
      st.settled.add(use.id);
      if (st.settled.size > 500) st.settled.delete(st.settled.values().next().value);
    }
    return;
  }
  const agent = String(r.agentId || (/agentId: (\w+)/.exec(text) || [])[1] || '');
  addJob(st, use, taskId, at, agent);
}

const NOTE_RE = /<task-notification>([\s\S]*?)<\/task-notification>/g;
const field = (s, name) => { const m = new RegExp('<' + name + '>([\\s\\S]*?)</' + name + '>').exec(s); return m ? m[1].trim() : ''; };

// A harness note that a background task ended, or an agent's hand-back, wherever the transcript
// records it (as a queue entry, a queued command or a user message). [raw] is the line's text.
function noteOf(st, raw, at) {
  if (raw.includes('<task-notification>')) {
    // JSON escapes the line breaks and quotes inside it; the tags themselves are intact.
    for (const m of raw.matchAll(NOTE_RE)) {
      const body = m[1].replace(/\\n/g, '\n');
      const job = st.jobs.get(field(body, 'tool-use-id')) || st.jobIds.get(field(body, 'task-id'));
      const status = field(body, 'status');
      finishJob(job, status === 'failed' || status === 'error' ? 'failed' : /^(killed|stopped|cancelled|canceled)$/.test(status) ? 'stopped' : 'done', at);
    }
  }
  if (raw.includes('[Subagent hand-back]')) {
    const m = /<agent-message from=\\?"([A-Za-z0-9]+)\\?"/.exec(raw);
    if (m) finishJob(st.jobIds.get(m[1]), 'done', at);
  }
}

const USES_RE = /"name":"(TodoWrite|TaskCreate|TaskUpdate|TaskStop|SendMessage|Bash|PowerShell|Agent|Task|mcp__ccd_turn__update_plan|mcp__ccd_turn__wrap_up|mcp__hearthbot__update_progress_checklist)"/;

// One line of a transcript.
function feedLine(st, line) {
  if (!line || line.charCodeAt(0) !== 123) return;
  const hasNote = line.includes('<task-notification>') || line.includes('[Subagent hand-back]');
  // Most lines are tool output or bookkeeping: only the ones that can matter are parsed.
  const isUse = line.includes('"type":"tool_use"') && USES_RE.test(line);
  let isResult = false;
  if (st.uses.size && line.includes('"type":"tool_result"')) {
    for (const m of line.matchAll(/"tool_use_id":"([^"]+)"/g)) if (st.uses.has(m[1])) { isResult = true; break; }
  }
  if (!hasNote && !isUse && !isResult) return;
  let e;
  try { e = JSON.parse(line); } catch { return; }
  if (e.isSidechain) return;
  const at = Date.parse(e.timestamp || '') || 0;
  if (hasNote) noteOf(st, line, at);
  const c = e.message && e.message.content;
  if (!Array.isArray(c)) return;
  if (e.type === 'assistant') { for (const b of c) if (b && b.type === 'tool_use') useOf(st, b, at); }
  else if (e.type === 'user') { for (const b of c) if (b && b.type === 'tool_result') resultOf(st, b, e, at); }
}

// What the page shows. Tasks: in progress first, then waiting, then done, each in the order they
// were made. Jobs: running first, then the ones that ended, newest first.
function view(st, now) {
  now = now || Date.now();
  let list = [];
  if (st.style === 'task') {
    const done = (id) => { const t = st.tasks.get(id); return !t || t.state === 2; };
    list = [...st.tasks.values()].map((t) => ({
      text: t.text, state: t.state, owner: t.owner || '',
      blocked: t.state !== 2 && t.blockedBy.some((d) => !done(d)),
    }));
  } else {
    list = st.todo.map((t) => ({ text: t.text, state: t.state, owner: t.owner || '', blocked: false }));
  }
  const order = [1, 0, 2];
  const tasks = list.map((t, i) => ({ t, i })).sort((a, b) => order.indexOf(a.t.state) - order.indexOf(b.t.state) || a.i - b.i).map((x) => x.t).slice(0, MAX_TASKS);
  const jobs = [...st.jobs.values()].map((j) => {
    const lost = j.state === 'running' && j.started && now - j.started > LOST_AFTER;
    const end = j.state === 'running' ? now : j.ended || now;
    const out = {
      kind: j.kind, text: j.text, state: lost ? 'lost' : j.state,
      started: j.started, secs: j.started ? Math.max(0, Math.round((end - j.started) / 1000)) : 0,
      running: j.state === 'running' && !lost,
    };
    // What a helper agent's job adds (left out when not known): its agent id, and the model and
    // effort its Agent call asked for (the bridge puts what the helper really ran on over them).
    if (j.agent) out.agent = j.agent;
    if (j.model) out.model = j.model;
    if (j.effort) out.effort = j.effort;
    return out;
  });
  jobs.sort((a, b) => (b.running - a.running) || b.started - a.started);
  return { tasks, jobs: jobs.slice(0, MAX_JOBS) };
}

// --- Reading a transcript file, kept up to date as it grows ---
const cache = new Map(); // file -> { size, st }
const MAX_CACHED = 12;

function feedBytes(st, buf) {
  // Only whole lines: the one still being written waits for the next read.
  const end = buf.lastIndexOf(10) + 1;
  if (end <= 0) return 0;
  for (const l of buf.toString('utf8', 0, end).split('\n')) feedLine(st, l);
  return end;
}

function read(file) {
  const size = fs.statSync(file).size;
  let c = cache.get(file);
  if (c && size < c.size) c = null; // the file was replaced
  if (!c) c = { size: Math.max(0, size - BIG), st: newState(), mid: size > BIG };
  const fd = fs.openSync(file, 'r');
  try {
    let from = c.size;
    if (c.mid) {
      // Starting in the middle of a huge file: on from the next line.
      const buf = Buffer.alloc(Math.min(1 << 20, size - from));
      const n = fs.readSync(fd, buf, 0, buf.length, from);
      const nl = buf.subarray(0, n).indexOf(10);
      from += nl >= 0 ? nl + 1 : n;
      c.mid = false;
    }
    let carry = Buffer.alloc(0);
    while (from < size) {
      const buf = Buffer.alloc(Math.min(STEP, size - from));
      const n = fs.readSync(fd, buf, 0, buf.length, from);
      if (n <= 0) break;
      const all = carry.length ? Buffer.concat([carry, buf.subarray(0, n)]) : buf.subarray(0, n);
      carry = all.subarray(feedBytes(c.st, all));
      from += n;
      c.size = from - carry.length;
    }
  } finally {
    fs.closeSync(fd);
  }
  cache.delete(file);
  cache.set(file, c);
  if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
  return c.st;
}

// The task list and background jobs of the session whose transcript is [file].
function tasksOf(file, now) {
  let st;
  try { st = read(file); } catch { return { tasks: [], jobs: [] }; }
  return view(st, now);
}

// The helper agents of the session whose transcript is [file]: how many have been started and have
// not reported back (and were not stopped), the ones still at work as far as the transcript tells
// (a job with no report for half a day is taken as lost, not as running), the tool_use ids of
// every one it has seen start, and of the Agent calls it has seen answered without starting one
// (refused by a hook, failed, or run in the foreground). Throws if the file cannot be read.
function helperState(file, now) {
  const st = read(file);
  now = now || Date.now();
  let running = 0;
  const started = new Set();
  for (const j of st.jobs.values()) {
    if (j.kind !== 'agent') continue;
    started.add(j.id);
    if (j.state === 'running' && !(j.started && now - j.started > LOST_AFTER)) running++;
  }
  return { running, started, settled: new Set(st.settled) };
}

// How many helper agents are at work (0 if the transcript cannot be read).
function helpersRunning(file, now) {
  try { return helperState(file, now).running; } catch { return 0; }
}

module.exports = { newState, feedLine, view, tasksOf, helpersRunning, helperState };

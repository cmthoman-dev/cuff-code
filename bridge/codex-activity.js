'use strict';

// Only publish plan steps, commands and child status. Never copy reasoning or tool output.
const { randomUUID } = require('node:crypto');
const fail = (status, message) => Object.assign(new Error(message), { status });
const line = text => String(text || '').replace(/\s+/g, ' ').trim().slice(0, 180);
const state = s => ({ completed: 'done', interrupted: 'stopped', shutdown: 'stopped', declined: 'stopped',
  errored: 'failed', failed: 'failed', notFound: 'lost' })[s] || 'running';

function activity(project, notify, approval) {
  const records = new Map(), requests = new Map();
  function record(id) {
    if (!records.has(id)) {
      if (records.size >= 100) records.delete(records.keys().next().value);
      records.set(id, { tasks: [], jobs: new Map() });
    }
    return records.get(id);
  }
  function item(r, i, live = false) {
    function job(key, kind, text, status, extra = {}) {
      if (!key) return;
      // A helper can be restarted with the same thread ID.
      const old = live && i.kind === 'started' ? undefined : r.jobs.get(key);
      if (!old && r.jobs.size >= 80) r.jobs.delete(r.jobs.keys().next().value);
      const start = old?.start ?? i.startedAtMs ?? (live ? Date.now() : 0);
      const end = status === 'running' ? 0 : i.completedAtMs || old?.end || (live ? Date.now() : 0);
      r.jobs.set(key, { kind, text: old?.text || line(text) || 'Helper agent', state: status,
        start, end, duration: i.durationMs ?? old?.duration, ...extra,
        model: extra.model || old?.model, effort: extra.effort || old?.effort });
    }
    if (i.type === 'commandExecution') job(i.id, 'command', i.command, state(i.status));
    if (i.type === 'subAgentActivity') {
      job(i.agentThreadId, 'agent', i.agentPath, state(i.kind), { agent: i.agentThreadId, model: i.model, effort: i.reasoningEffort });
    }
    if (i.type === 'collabAgentToolCall') {
      for (const agent of new Set([...(i.receiverThreadIds || []), ...Object.keys(i.agentsStates || {})])) {
        const s = i.agentsStates?.[agent]?.status;
        if (!s && !['spawnAgent', 'resumeAgent', 'closeAgent'].includes(i.tool)) continue;
        job(agent, 'agent', i.tool === 'spawnAgent' ? i.prompt : '', state(s || (i.tool === 'closeAgent' ? 'shutdown' : 'running')),
          { agent, model: i.model, effort: i.reasoningEffort });
      }
    }
  }
  function announce(session, text) {
    const r = record(session);
    r.update = { time: Date.now(), text };
    notify({ project, session, ...r.update });
  }
  function event(method, p) {
    if (method === 'thread/goal/updated') record(p.threadId).goal = p.goal;
    if (method === 'thread/goal/cleared') record(p.threadId).goal = null;
    if (method === 'serverRequest/resolved') {
      for (const q of requests.values()) if (q.rpc === p.requestId && q.session === p.threadId) q.close();
    }
    if (method === 'turn/plan/updated') {
      record(p.threadId).tasks = p.plan.slice(0, 100).map(step => ({ text: line(step.step),
        state: step.status === 'completed' ? 2 : step.status === 'inProgress' ? 1 : 0 }));
    }
    if (method === 'turn/started') { const r = record(p.threadId); r.tasks = []; r.update = null; }
    if (method === 'item/started' || method === 'item/completed') {
      const r = record(p.threadId);
      const before = [...r.jobs.values()].filter(j => j.agent && j.state === 'running');
      item(r, p.item, true);
      for (const agent of before) {
        const status = r.jobs.get(agent.agent)?.state;
        if (status && status !== 'running') announce(p.threadId, 'Helper ' + status + ': ' + agent.text);
      }
    }
    if (method === 'turn/completed') clear(p.threadId);
  }
  function snapshot(id, turns, terminals, busy, goal) {
    const r = { jobs: new Map() };
    for (const turn of [...turns].reverse()) for (const i of turn.items || []) item(r, i);
    const saved = record(id);
    for (const [key, j] of saved.jobs) {
      const past = r.jobs.get(key);
      if (past && past.end && past.end >= j.start && j.state === 'running') saved.jobs.set(key, past);
      else r.jobs.set(key, j);
    }
    for (const term of terminals) {
      const key = term.itemId || term.processId;
      if (!key) continue;
      const job = { kind: 'command', text: line(term.command), state: 'running',
        start: r.jobs.get(key)?.start || Date.now(), end: 0 };
      if (!saved.jobs.has(key) && saved.jobs.size >= 80) saved.jobs.delete(saved.jobs.keys().next().value);
      saved.jobs.set(key, job);
      r.jobs.set(key, job);
    }
    const jobs = [...r.jobs.values()].map(({ start, end, duration, ...j }) => ({ ...j,
      secs: Math.max(0, Math.floor((duration ?? (start ? (end || Date.now()) - start : 0)) / 1000)) }));
    jobs.sort((a, b) => Number(b.state === 'running') - Number(a.state === 'running'));
    const tasks = [...(saved?.tasks || [])];
    goal = goal === undefined ? saved?.goal : goal;
    if (goal?.objective) tasks.unshift({ text: line(goal.objective), owner: 'Goal / ' + goal.status,
      state: goal.status === 'complete' ? 2 : goal.status === 'active' ? 1 : 0,
      blocked: ['blocked', 'usageLimited', 'budgetLimited'].includes(goal.status) });
    return { jobs, tasks, busy: busy || jobs.some(j => j.state === 'running') };
  }
  function clear(session) {
    for (const q of requests.values()) if (!session || q.session === session) q.close();
  }
  function request(msg, reply, allowed) {
    const p = msg.params, session = p.threadId, id = randomUUID();
    const input = msg.method === 'item/tool/requestUserInput';
    const command = msg.method === 'item/commandExecution/requestApproval';
    if (!input && !command) return false;
    const deny = input ? { answers: {} } : { decision: 'decline' };
    if (!allowed || requests.size >= 20) { reply(deny); return true; }
    const time = Date.now();
    const close = result => {
      if (!requests.delete(id)) return;
      clearTimeout(timer);
      cancel?.();
      if (result) reply(result);
    };
    let cancel;
    const timer = setTimeout(() => close(deny), 300000);
    timer.unref();
    const q = { session, id, time, rpc: msg.id, close };
    if (command) {
      // Only one explicit, fully displayable command. No session-wide or policy changes.
      if (!approval || (p.kind && p.kind !== 'command') || !p.command || p.command.length > 500 || p.additionalPermissions || p.networkApprovalContext ||
          (p.availableDecisions && !p.availableDecisions.includes('accept'))) {
        clearTimeout(timer);
        reply(deny);
        return true;
      }
      requests.set(id, q);
      cancel = approval({ id, time, session, project, tool: 'Codex command', where: p.cwd || '',
        summary: p.command, options: [] }, allow => close({ decision: allow ? 'accept' : 'decline' }));
      return true;
    }
    if (!p.questions?.length || p.questions.some(x => x.isSecret || !x.question || !x.id)) {
      clearTimeout(timer);
      reply(deny);
      return true;
    }
    q.questions = p.questions.map(x => ({ ...x, options: x.options || [] }));
    requests.set(id, q);
    notify({ session, project, time, text: line(p.questions[0].question) });
    return true;
  }
  function question(session) {
    const q = [...requests.values()].find(q => q.session === session && q.questions);
    if (!q) return {};
    const questions = q.questions.map(({ question, header, options, isOther }) => ({ question, header, options, freeText: !options.length, allowOther: !options.length || isOther !== false }));
    return { ask: questions[0].question, askedAt: q.time, pending: { tool: q.id, answerable: true, questions } };
  }
  function answer({ session, tool, answers }) {
    const q = requests.get(tool);
    if (!q?.questions || q.session !== session) throw fail(409, 'Question no longer pending');
    if (!Array.isArray(answers) || answers.length !== q.questions.length) throw fail(400, 'Missing answer');
    const result = Object.create(null);
    q.questions.forEach((x, i) => {
      const a = answers[i], picks = a?.picks;
      const text = typeof a?.other === 'string' ? a.other.trim() : '';
      if (!Array.isArray(picks) || (text ? picks.length || text.length > 4000 || (x.options.length && x.isOther === false) :
        picks.length !== 1 || !Number.isInteger(picks[0]) || !x.options[picks[0]])) throw fail(400, 'Bad answer');
      result[x.id] = { answers: [text || x.options[picks[0]].label] };
    });
    q.close({ answers: result });
    return { ok: true, at: Date.now() };
  }
  function terminalDone(session, term) {
    const r = record(session);
    const job = r.jobs.get(term.itemId || term.processId);
    if (job?.state === 'running') { job.state = 'lost'; job.end = Date.now(); }
    announce(session, 'Background command ended: ' + line(term.command));
  }
  return { event, request, question, answer, snapshot, clear, terminalDone, update: id => records.get(id)?.update };
}

module.exports = { activity };

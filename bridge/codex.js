'use strict';

// One local Codex app-server per profile. Only public chat items cross the device boundary.
// No shell, no HTTP listener, and only explicit watch decisions for opt-in commands.
const fs = require('node:fs');
const { spawn, execFile } = require('node:child_process');
const { createHash, randomUUID } = require('node:crypto');
const readline = require('node:readline');
const os = require('node:os');
const path = require('node:path');
const { metrics } = require('./codex-metrics.js');
const { WATCH_MARK, unmark } = require('./chat-lines.js');

const PROJECT = 'openai.codex';
const fail = (status, message) => Object.assign(new Error(message), { status });
const unavailable = () => fail(503, 'Codex unavailable. Check CUFF_CODEX_BIN and your Codex sign-in.');
const title = (t, prefix = 'Codex') => prefix + ' - ' + (t.name || unmark(t.preview || '') || 'New chat').replace(/\s+/g, ' ').slice(0, 100);
const millis = seconds => (seconds || 0) * 1000;

// Store updates can leave a long-running bridge with an obsolete WindowsApps PATH.
// Never replace a custom CLI or run a shell in the chat's working folder.
function discoverCodex(bin) {
  if (process.platform !== 'win32' || !/^(?:codex(?:\.exe)?|[a-z]:\\Program Files\\WindowsApps\\OpenAI\.Codex_[^\\]+__2p2nqsd0c76g0\\app\\resources\\codex\.exe)$/i.test(bin)) return Promise.resolve(bin);
  const ps = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const command = "(Get-AppxPackage -Name OpenAI.Codex | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0').InstallLocation";
  return new Promise(resolve => {
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 5000 }, (err, out) => {
      const root = out.trim();
      const exe = path.join(root, 'app', 'resources', 'codex.exe');
      resolve(!err && path.isAbsolute(root) && fs.existsSync(exe) ? exe : bin);
    });
  });
}

function connect(bin, home, event, closed, incoming) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('CUFF_')) delete env[key];
  env.CODEX_HOME = home;
  // A bridge-initiated thread must never bootstrap another bridge.
  env.CUFF_FROM_BRIDGE = '1';
  if (home !== (process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))) {
    delete env.OPENAI_API_KEY;
    delete env.CODEX_API_KEY;
  }
  const child = spawn(bin, ['app-server'], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const pending = new Map();
  let sequence = 0, ended = false;
  function close(idle = false) {
    if (ended) return;
    ended = true;
    child.kill();
    for (const request of pending.values()) request.reject(unavailable());
    pending.clear();
    closed(idle === true);
  }
  child.on('error', close).on('exit', close);
  child.stdin.on('error', close);
  const write = msg => child.stdin.write(JSON.stringify(msg) + '\n');
  const lines = readline.createInterface({ input: child.stdout });
  lines.on('error', close);
  lines.on('line', line => {
    if (ended) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method) {
      if (msg.id != null) {
        const respond = result => { if (!ended) write({ id: msg.id, result }); };
        if (!incoming(msg, respond)) write({ id: msg.id, error: { code: -32601, message: 'Unsupported Codex request' } });
      }
      else event(msg.method, msg.params);
      return;
    }
    const request = pending.get(msg.id);
    if (!request) return;
    pending.delete(msg.id);
    if (/already has an active writer/i.test(msg.error?.message)) {
      request.reject(Object.assign(fail(409, 'This Codex chat is open elsewhere.'), { writerBusy: true }));
    } else if (msg.error) request.reject(fail(502, 'Codex: ' + String(msg.error.message).slice(0, 240)));
    else request.resolve(msg.result);
  });
  function call(method, params) {
    if (ended) return Promise.reject(unavailable());
    const id = ++sequence;
    let timer;
    return new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        pending.delete(id);
        reject(Object.assign(unavailable(), { timedOut: true }));
      }, 15000);
      pending.set(id, { resolve, reject });
      write({ id, method, params });
    }).finally(() => clearTimeout(timer));
  }
  const ready = call('initialize', { capabilities: { experimentalApi: true }, clientInfo: { name: 'cuff_code', title: 'Cuff Code', version: '1' } })
    .then(() => write({ method: 'initialized' })).catch(e => { close(); throw e; });
  const request = async (method, params) => { await ready; return call(method, params); };
  request.closeIfIdle = () => {
    if (pending.size) return false;
    close(true);
    return true;
  };
  request.shutdown = () => new Promise(resolve => {
    if (ended) return resolve();
    child.once('exit', resolve);
    close(true);
  });
  return request;
}

function messagePage(turns, n) {
  const result = [];
  for (const turn of turns) {
    let prompt;
    for (const item of turn.items) {
      if (item.type === 'userMessage') {
        const text = item.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
        const row = { role: 'user', text: unmark(text), time: item.startedAtMs || millis(turn.startedAt) };
        prompt = text.startsWith(WATCH_MARK + '\n') ? row : null;
        if (text) result.push(row);
      } else if (item.type === 'agentMessage' && item.text) {
        result.push({ role: 'assistant', label: 'Codex', text: item.text, time: item.completedAtMs || millis(turn.completedAt || turn.startedAt), prompt });
      }
    }
  }
  // Keep the voice boundary outside the rows so sync can reuse them as the window moves.
  const rows = result.slice(-n);
  const clipped = rows[0]?.prompt;
  const messages = rows.map(({ prompt, ...row }) => row);
  if (!clipped) return { messages };
  const hash = createHash('sha256').update(clipped.text.trim()).digest('base64url');
  return { messages, clippedPrompt: { hash, time: clipped.time } };
}

function create({ watchInbox = false, autoSteer = false, desktopQueue = false, notify = () => {}, approval, permission = () => null, project = PROJECT, name = 'ChatGPT', state, home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'),
  bin = process.env.CUFF_CODEX_BIN || 'codex', cwd = process.env.CUFF_CODEX_CWD || os.homedir() } = {}) {
  const releasing = new Map(), turns = new Map(), sending = new Set(), loaded = new Set(), finished = new Map();
  const activity = require('./codex-activity.js').activity(project, notify, approval);
  const monitors = new Map();
  const waiting = new Map(), edits = new Set();
  function sandboxPolicy(id, watch) {
    return watch && edits.has(id)
      ? { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: true, excludeSlashTmp: true }
      : { type: 'readOnly', networkAccess: false };
  }
  // Only IDs acknowledged for this watch. Desktop and other clients' queued
  // messages must never be displayed or cancelled by Clear queue.
  const handedOff = new Map();
  async function refreshQueue(threadId) {
    const ids = handedOff.get(threadId);
    if (!ids) return;
    const snapshot = [...ids];
    const { data, nextCursor } = await call('thread/queue/list', { threadId, limit: 100 });
    if (nextCursor) return;
    const present = new Set(data.map(item => item.id));
    for (const id of snapshot) if (!present.has(id)) ids.delete(id);
    if (!ids.size && handedOff.get(threadId) === ids) handedOff.delete(threadId);
  }
  const inbox = watchInbox && autoSteer && desktopQueue && project === PROJECT
    ? require('./codex-inbox.js').createInbox({ call, handedOff, sending, queueFailed,
        blocked: id => loaded.has(id) || !!activity.question(id).ask || !!permission(id) }) : null;
  async function handoff(threadId, input, pending, offer) {
    if (!desktopQueue || pending) return defer(threadId, input, pending);
    if (activity.question(threadId).ask || permission(threadId)) throw fail(409, 'Answer the pending request first');
    // A read is safe to fall back from. Never retry a write whose outcome is unknown.
    let page;
    try { page = await call('thread/queue/list', { threadId, limit: 10 }); }
    catch (e) {
      if (!handedOff.has(threadId)) return defer(threadId, input);
      throw e;
    }
    if (!Array.isArray(page?.data)) throw unavailable();
    if (page.nextCursor || page.data.length >= 10) throw fail(409, 'Codex queue is full');
    const turnId = offer && inbox ? await inbox.latest(threadId).catch(() => null) : null;
    const clientUserMessageId = randomUUID();
    const result = await call('thread/queue/add', { threadId, input, clientUserMessageId })
      .catch(() => { throw fail(502, 'Check the Codex queue before sending again. Delivery is unconfirmed.'); });
    const entry = result?.queuedSubmission;
    if (!entry?.id || entry.clientUserMessageId !== clientUserMessageId) {
      throw fail(502, 'Check the Codex queue before sending again. Delivery is unconfirmed.');
    }
    const ids = handedOff.get(threadId) || new Set();
    ids.add(entry.id);
    handedOff.set(threadId, ids);
    if (turnId) inbox.track(threadId, turnId, entry, input[0].text);
    listings.clear();
    return threadId;
  }
  const queueErrors = new Map();
  function queueFailed(session, text) {
    if (queueErrors.size >= 100) queueErrors.delete(queueErrors.keys().next().value);
    const time = Date.now();
    queueErrors.set(session, { time, text });
    notify({ project, session, time, text });
  }
  const queued = new Map(), interactive = new Set(), draining = new Set();
  const stats = metrics({ call, home, name, state, project });
  let signingIn = false, disconnected = false;
  const listings = new Map();
  let rpc, retry = 0, idleTimer;
  // Unsubscribing alone can leave a writer lock in the app-server. Retire our
  // process after the last turn, once all concurrent reads and sends have drained.
  function retire() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (!rpc || loaded.size || turns.size || signingIn) return;
      if (waiting.size || sending.size || !rpc.closeIfIdle()) retire();
    }, 3000);
    idleTimer.unref();
  }
  function event(method, p) {
    if (!p) return;
    stats.event(method, p);
    activity.event(method, p);
    if (method === 'account/login/completed') signingIn = false;
    if (method === 'account/login/completed' || method === 'account/updated') listings.clear();
    if (method === 'turn/started' && loaded.has(p.threadId)) turns.set(p.threadId, p.turn.id);
    if (method === 'thread/closed') loaded.delete(p.threadId);
    if (method === 'turn/completed') {
      if (turns.get(p.threadId) === p.turn.id) turns.delete(p.threadId);
      if (finished.size >= 100) finished.delete(finished.keys().next().value);
      finished.set(p.threadId, { id: p.turn.id, time: Date.now(), error: p.turn.error?.message || '' });
      listings.clear();
      const id = p.threadId;
      if (p.turn.status === 'completed' && queued.get(id)?.length) {
        drain(id);
        return;
      }
      if (queued.get(id)?.length) {
        queueFailed(id, 'Codex stopped. Queued messages were not sent.');
      }
      queued.delete(id);
      interactive.delete(id);
      if (loaded.has(id) && p.turn.status !== 'interrupted') {
        setTimeout(() => reply(id, 0).then(note => {
          if (note && finished.get(id)?.id === p.turn.id) notify({ project, session: id, ...note });
        }).catch(() => {}), 200).unref();
      }
      if (loaded.has(id)) monitor(id, p.turn.id).catch(() => release(id));
    }
  }
  // Keep the CLI alive only while it still owns a background terminal.
  async function monitor(id, turnId, previous = [], misses = 0) {
    const current = () => loaded.has(id) && !turns.has(id) && !sending.has(id) && finished.get(id)?.id === turnId;
    const later = (data, failed) => {
      const timer = setTimeout(() => { monitors.delete(id); monitor(id, turnId, data, failed).catch(() => release(id)); }, 3000);
      timer.unref();
      monitors.set(id, timer);
    };
    if (sending.has(id) && loaded.has(id)) return later(previous, misses);
    if (!current()) return;
    const result = await call('thread/backgroundTerminals/list', { threadId: id, limit: 80 }).catch(() => null);
    if (!current()) return;
    if (!result && previous.length && misses < 3) return later(previous, misses + 1);
    const data = result?.data || [];
    if (result) for (const term of previous) {
      if (!data.some(t => t.processId === term.processId)) activity.terminalDone(id, term);
    }
    if (data.length) later(data, 0);
    else release(id);
  }
  async function drain(id) {
    const input = queued.get(id).shift();
    draining.add(id);
    try {
      const { turn } = await call('turn/start', { threadId: id, input, sandboxPolicy: sandboxPolicy(id, true), approvalPolicy: approval ? 'on-request' : 'never' });
      if (finished.get(id)?.id !== turn.id && turn.status === 'inProgress') turns.set(id, turn.id);
    } catch (e) {
      queued.delete(id);
      interactive.delete(id);
      queueFailed(id, 'Queued message failed: ' + e.message);
      release(id);
    } finally {
      draining.delete(id);
      listings.clear();
    }
  }
  function release(threadId) {
    interactive.delete(threadId);
    if (!loaded.delete(threadId)) return;
    const pending = call('thread/unsubscribe', { threadId }).catch(() => {}).finally(() => { releasing.delete(threadId); retire(); });
    releasing.set(threadId, pending);
  }
  let executable = bin, rediscover = false, discovery, probing;
  let recoveryTimer;
  function recoverOnce() {
    if (probing || recoveryTimer || disconnected) return;
    recoveryTimer = setTimeout(() => {
      recoveryTimer = null;
      if (!rpc && !disconnected) probe().catch(() => {});
    }, 10500);
    recoveryTimer.unref();
  }
  function probe() {
    if (!probing) probing = (async () => {
      if (state && !(await stats.identity(true))) throw fail(409, 'Codex signed out');
      listings.clear();
      await list();
    })().finally(() => { probing = null; });
    return probing;
  }
  async function call(method, params) {
    if (disconnected || Date.now() < retry) throw unavailable();
    if (!rpc && rediscover) {
      discovery ||= discoverCodex(bin).finally(() => { discovery = null; });
      executable = await discovery;
      rediscover = false;
      if (disconnected || Date.now() < retry) throw unavailable();
    }
    if (!rpc) rpc = connect(executable, home, event, idle => {
      clearTimeout(idleTimer);
      rpc = null;
      signingIn = false;
      listings.clear();
      if (!idle) {
        rediscover = true;
        recoverOnce();
      }
      retry = idle ? 0 : Date.now() + 10000;
      loaded.clear();
      turns.clear();
      activity.clear();
      for (const timer of monitors.values()) clearTimeout(timer);
      monitors.clear();
      for (const [session, list] of queued) if (list.length) queueFailed(session, 'Codex disconnected. Queued messages were not sent.');
      for (const pending of waiting.values()) clearTimeout(pending.timer);
      waiting.clear();
      queued.clear();
      interactive.clear();
    }, (msg, reply) => activity.request(msg, reply, interactive.has(msg.params?.threadId)));
    const client = rpc;
    try { return await client(method, params); }
    catch (e) {
      // A wedged read must not strand the profile. Never replay a write or
      // disconnect a server that owns a turn, approval, terminal or pending send.
      if (e.timedOut && client === rpc && !loaded.size && !turns.size && !sending.size &&
          !waiting.size && !signingIn && client.closeIfIdle()) {
        rediscover = true;
        recoverOnce();
      }
      throw e;
    }
  }
  async function requireAccount() {
    if (state && !(await stats.identity())) throw fail(409, 'Sign in to this Codex profile in bridge setup.');
  }
  async function list(includeClaudeRuns = true) {
    await requireAccount();
    const cached = listings.get(includeClaudeRuns);
    if (cached && Date.now() < cached.expires) return cached.listing;
    const listing = (async () => {
      const threads = [];
      let cursor;
      // Look past batches of Claude jobs without scanning the entire account.
      for (let page = 0; page < 5; page++) {
        const r = await call('thread/list', { currentAccountOnly: true, archived: false, sortKey: 'updated_at', limit: 40,
          cursor, sourceKinds: ['cli', 'vscode', 'appServer', 'exec'], modelProviders: ['openai'] });
        for (const t of r.data) {
          if (t.ephemeral || t.parentThreadId) continue;
          if (!includeClaudeRuns && t.source === 'exec' && /(?:^|[\\/])\.claude[\\/]worktrees[\\/][^\\/]+/i.test(t.cwd)) continue;
          stats.observe(t);
          threads.push(t);
          if (threads.length === 40) return threads;
        }
        if (includeClaudeRuns || !r.nextCursor || r.nextCursor === cursor) break;
        cursor = r.nextCursor;
      }
      return threads;
    })();
    listings.set(includeClaudeRuns, { expires: Date.now() + 2500, listing });
    return listing;
  }
  async function info(id) {
    let t = (await list()).find(t => t.id === id);
    if (!t && !loaded.has(id)) t = (await list(false)).find(t => t.id === id);
    if (!t && !loaded.has(id)) throw fail(404, 'Unknown Codex chat');
    return t || (await call('thread/read', { threadId: id })).thread;
  }
  const busy = t => handedOff.has(t.id) || waiting.has(t.id) || draining.has(t.id) || turns.has(t.id) || sending.has(t.id) || t.status?.type === 'active';
  const chatTitle = t => title(t, project === PROJECT ? 'Codex' : name);
  async function sessions(includeClaudeRuns = true) {
    const threads = await list(includeClaudeRuns);
    // Phone news skips busy sessions, so retire consumed IDs even with the watch closed.
    await Promise.all(threads.filter(t => handedOff.has(t.id)).map(t => refreshQueue(t.id).catch(() => {})));
    return threads.map(t => ({ project, accountId: project, id: t.id, title: chatTitle(t),
      updated: Math.max(millis(t.updatedAt), finished.get(t.id)?.time || 0, activity.update(t.id)?.time || 0, activity.question(t.id).askedAt || 0, permission(t.id)?.time || 0),
      busy: busy(t), asking: !!activity.question(t.id).ask, permission: !!permission(t.id) }));
  }
  async function details(id) {
    const t = await info(id);
    const [a, m] = await Promise.all([stats.identity().catch(() => null), stats.info(t)]);
    return { title: chatTitle(t), folder: t.cwd, runs: 'OpenAI Codex', account: a?.email || name, accountId: project,
      model: m.line, effort: m.effort, context: m.context,
      started: millis(t.createdAt), updated: millis(t.updatedAt) };
  }
  async function tasks(threadId) {
    const t = await info(threadId);
    const [history, terminals, goal] = await Promise.all([
      call('thread/turns/list', { threadId, limit: 8, sortDirection: 'desc', itemsView: 'full' }),
      loaded.has(threadId) ? call('thread/backgroundTerminals/list', { threadId, limit: 80 }).catch(() => null) : null,
      call('thread/goal/get', { threadId }).catch(() => null),
    ]);
    return activity.snapshot(threadId, history.data, terminals?.data || [], busy(t), goal?.goal);
  }
  async function helper(threadId, agent, n) {
    const job = (await tasks(threadId)).jobs.find(j => j.agent === agent);
    if (!job) throw fail(404, 'Unknown Codex helper');
    const { thread } = await call('thread/read', { threadId: agent, includeTurns: false });
    if (thread.parentThreadId !== threadId) throw fail(404, 'Unknown Codex helper');
    const { data } = await call('thread/turns/list', { threadId: agent, limit: n, sortDirection: 'desc', itemsView: 'summary' });
    const working = data[0] ? data[0].status === 'inProgress' : job.state === 'running';
    return { messages: messagePage(data.reverse(), n).messages, busy: working, context: -1,
      model: [thread.model || job.model, thread.reasoningEffort || job.effort].filter(Boolean).join(' / ') };
  }
  // Summary history omits mid-turn inputs. Keep only public messages from
  // recent steered turns so subsequent polls need no extra reads after completion.
  const steered = new Map();
  function steerable(id) {
    return loaded.has(id) && interactive.has(id) && !sending.has(id) && !draining.has(id) &&
      !permission(id) && !activity.question(id).ask ? turns.get(id) : undefined;
  }
  async function steer(threadId, expectedTurnId, text) {
    // Older watches send /steer as text and have no turn ID. Bind it at receipt.
    if (expectedTurnId === null) expectedTurnId = steerable(threadId);
    if (!expectedTurnId || steerable(threadId) !== expectedTurnId) throw fail(409, 'That turn is no longer available. Refresh the chat.');
    sending.add(threadId);
    try {
      const input = [{ type: 'text', text: WATCH_MARK + '\n' + text }];
      const result = await call('turn/steer', { threadId, expectedTurnId, input });
      if (result?.turnId !== expectedTurnId) throw fail(502, 'Check the chat before sending again.');
      if (steered.size >= 32) steered.delete(steered.keys().next().value);
      steered.set(threadId + ':' + expectedTurnId, {});
    } finally { sending.delete(threadId); }
  }
  async function history(threadId, n, includeQueueError = true) {
    const t = await info(threadId);
    if (handedOff.has(threadId)) await refreshQueue(threadId);
    const { data } = await call('thread/turns/list', { threadId, limit: n, sortDirection: 'desc', itemsView: 'summary' });
    for (const [i, turn] of data.entries()) {
      const entry = steered.get(threadId + ':' + turn.id);
      if (!entry) continue;
      if (!entry.complete && i === 0) {
        const full = await call('thread/turns/list', { threadId, limit: 1, sortDirection: 'desc', itemsView: 'full' });
        const latest = full.data[0];
        if (latest?.id === turn.id) {
          entry.items = latest.items.filter(x => x.type === 'userMessage' || x.type === 'agentMessage');
          entry.complete = latest.status !== 'inProgress';
        }
      }
      if (entry.items && (entry.complete || turn.status === 'inProgress')) turn.items = entry.items;
    }
    const last = data[0], done = finished.get(threadId);
    if (inbox) for (const turn of data) inbox.forWatch(threadId, turn);
    const page = messagePage(data.reverse(), n);
    // Codex turn timestamps have second precision. Use the local completion time for a fast reply to a watch send.
    const tail = last?.items.at(-1);
    if (done && done.id === last?.id && tail?.type === 'agentMessage' && !tail.completedAtMs && tail.text) {
      page.messages.at(-1).time = done.time;
    }
    const [m, usage] = await Promise.all([stats.info(t), stats.figures()]);
    const turnError = last?.error?.message || (done && done.id === last?.id ? done.error : '');
    const queueError = includeQueueError && queueErrors.get(threadId);
    const desktop = !loaded.has(threadId) && (handedOff.has(threadId) || waiting.has(threadId) || t.status?.type === 'active' || last?.status === 'inProgress');
    return { ...page, ...activity.question(threadId), permission: permission(threadId), queued: handedOff.get(threadId)?.size || queued.get(threadId)?.length || 0,
      desktop, steerTurn: steerable(threadId), autoSteer, canQueue: (desktop || (turns.has(threadId) && interactive.has(threadId))) && !permission(threadId) && !activity.question(threadId).ask, busy: busy(t) || last?.status === 'inProgress', context: m.context, model: m.line, effort: m.effort, usage,
      queueFailed: !!queueError, queueFailedAt: queueError?.time || 0, error: [turnError, queueError?.text].filter(Boolean).join(' ') };
  }
  // A desktop writer owns its turn. Retry only before turn/start, never after an
  // ambiguous response. Keep the first input in the FIFO until resume succeeds.
  function defer(id, input, pending) {
    if (pending && waiting.get(id) !== pending) return id;
    if (!pending) {
      pending = { deadline: Date.now() + 30 * 60 * 1000 };
      queueErrors.delete(id);
      waiting.set(id, pending);
      queued.set(id, [input]);
    }
    pending.timer = setTimeout(async () => {
      if (waiting.get(id) !== pending) return;
      try {
        if (Date.now() >= pending.deadline) throw Error('Desktop chat still in use after 30 minutes');
        listings.clear();
        await send(id, '', WATCH_MARK, false, true, { pending });
      } catch (e) {
        if (waiting.get(id) !== pending && !pending.started) return;
        if (!pending.started && [502, 503].includes(e.status) && Date.now() < pending.deadline) {
          return defer(id, input, pending);
        }
        waiting.delete(id);
        queued.delete(id);
        queueFailed(id, 'Queued message failed: ' + e.message);
      }
    }, 3000);
    pending.timer.unref();
    return id;
  }
  async function send(id, text, mark = WATCH_MARK, compact = false, queue = false, { pending, startCwd = cwd } = {}) {
    let offer = !pending && mark === WATCH_MARK && !compact;
    // RC3 uses the same send for dictation, dimmed Reply and typed follow-ups.
    // Only steer the turn we own. A desktop writer still needs native handoff.
    if (autoSteer && id && !pending && mark === WATCH_MARK && !compact) {
      if (/^\/queue(?:\s|$)/i.test(text)) {
        text = text.slice(6).trim();
        if (!text) throw fail(400, 'Add a message after /queue.');
        queue = true;
        offer = false;
      } else if (turns.has(id) && interactive.has(id)) {
        if (activity.question(id).ask || permission(id)) throw fail(409, 'Answer the pending request first');
        await steer(id, turns.get(id), text);
        return id;
      }
    }
    const input = pending ? queued.get(id)[0] : [{ type: 'text', text: mark + '\n' + text }];
    if (id && !pending && mark === WATCH_MARK && !compact && (waiting.has(id) || (queue && turns.has(id) && interactive.has(id)))) {
      if (activity.question(id).ask || permission(id)) throw fail(409, 'Answer the pending request first');
      const list = queued.get(id) || [];
      if (list.length >= 10) throw fail(409, 'Codex queue is full');
      queueErrors.delete(id);
      list.push(input);
      queued.set(id, list);
      return id;
    }
    if (id && ((!pending && waiting.has(id)) || draining.has(id) || sending.has(id) || turns.has(id))) throw fail(409, 'Codex is working');
    const key = id || Symbol();
    const watch = mark === WATCH_MARK && !compact;
    if (watch && id) queueErrors.delete(id);
    sending.add(key);
    try {
      await requireAccount();
      // The CLI otherwise rejects request_user_input outside Plan mode. Scope this to
      // this app-server thread, without changing any desktop profile's config.
      const options = { sandbox: 'read-only', approvalPolicy: watch && approval ? 'on-request' : 'never',
        config: { 'features.default_mode_request_user_input': watch } };
      let threadId = id, t;
      if (id) {
        await releasing.get(id);
        t = await info(id);
        if (handedOff.has(id)) {
          await refreshQueue(id);
          if (handedOff.has(id)) {
            if (!watch) throw fail(409, 'Codex is working');
            return await handoff(id, input, pending, offer);
          }
        }
        const { data } = await call('thread/turns/list', { threadId, limit: 1 });
        if (pending && waiting.get(id) !== pending) return id;
        if (data[0]?.status === 'inProgress' || t.status?.type === 'active') {
          if (watch && !loaded.has(id)) return await handoff(id, input, pending, offer);
          throw fail(409, 'Codex is working');
        }
        if (!loaded.has(id)) {
          try { await call('thread/resume', { ...options, threadId }); }
          catch (e) {
            if (watch && e.writerBusy) return await handoff(id, input, pending, offer);
            throw e;
          }
        }
        if (pending) {
          if (waiting.get(id) !== pending) {
            loaded.add(id);
            release(id);
            return id;
          }
          waiting.delete(id);
          queued.get(id).shift();
          pending.started = true;
        }
      } else {
        threadId = (await call('thread/start', { ...options, cwd: startCwd })).thread.id;
      }
      clearTimeout(monitors.get(threadId));
      monitors.delete(threadId);
      loaded.add(threadId);
      if (compact) {
        await call('thread/compact/start', { threadId }).catch(e => { release(threadId); throw e; });
        return { ok: true };
      }
      if (watch) interactive.add(threadId);
      const choice = stats.preference(id);
      const model = choice?.model || t?.model;
      const effort = choice ? choice.effort : t?.reasoningEffort;
      // Set context only on a newly created watch chat. Never replace another client's context.
      const additionalContext = autoSteer && watch && !id ? {
        cuffConversation: { kind: 'application', value: 'The user is talking from a watch. Keep replies short. When possible, run long independent commands in the background and check for follow-ups between steps. Keep track of background work and verify results before reporting completion.' }
      } : undefined;
      const { turn } = await call('turn/start', { threadId, additionalContext, model, effort: effort || undefined, input, sandboxPolicy: sandboxPolicy(id, watch), approvalPolicy: options.approvalPolicy })
        .catch(e => { release(threadId); throw e; });
      if (finished.get(threadId)?.id !== turn.id && turn.status === 'inProgress') turns.set(threadId, turn.id);
      listings.clear();
      return threadId;
    } finally { sending.delete(key); }
  }
  async function rename(threadId, name) {
    name = name.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!name) throw fail(400, 'A name is needed');
    await info(threadId);
    await call('thread/name/set', { threadId, name });
    listings.clear();
    return details(threadId);
  }
  async function stop(threadId, queueOnly = false, from = '') {
    if (from && (queueOnly || waiting.has(threadId))) throw fail(409, 'Only the watch can clear queued messages');
    if (handedOff.has(threadId)) {
      if (from || !queueOnly) throw fail(409, 'Only the watch can clear queued messages');
      if (sending.has(threadId)) throw fail(409, 'Still sending. Try again.');
      const ids = handedOff.get(threadId);
      let cleared = false;
      for (const queuedSubmissionId of [...ids]) {
        const result = await call('thread/queue/delete', { threadId, queuedSubmissionId });
        if (result.deleted) cleared = true;
        ids.delete(queuedSubmissionId);
      }
      if (!ids.size && handedOff.get(threadId) === ids) handedOff.delete(threadId);
      if (!cleared) throw fail(409, 'Queue already sent or cleared');
      return { ok: true };
    }
    if (waiting.has(threadId)) {
      clearTimeout(waiting.get(threadId).timer);
      waiting.delete(threadId);
      queued.delete(threadId);
      return { ok: true };
    }
    if (queueOnly) throw fail(409, 'Queue already sent or cleared');
    const turnId = turns.get(threadId);
    if (!turnId) throw fail(409, 'No bridge Codex turn to stop');
    // Relay interrupts leave delivery to turn/completed: drain on success, report on interruption.
    if (!from) queued.delete(threadId);
    await call('turn/interrupt', { threadId, turnId });
    return { ok: true };
  }
  async function reply(id, since) {
    // A previous watch queue failure stays on screen, but is not this turn's result.
    const h = await history(id, 4, false);
    if (h.ask && h.askedAt > since) return { time: h.askedAt, text: h.ask };
    if (h.busy) return;
    const last = h.messages.at(-1);
    const done = finished.get(id);
    if (h.error && done?.time > since) return { time: done.time, text: 'Failed: ' + h.error.slice(0, 200) };
    if (last?.role === 'assistant' && last.time > since) return { time: last.time, text: last.text.slice(0, 240) };
  }
  const modeFor = id => approval ? edits.has(id) ? 'workspace-write' : 'read-only' : '';
  async function model(id) {
    const t = await info(id);
    return { ...await stats.info(t, true), watchMode: modeFor(id), watchFolder: t.cwd || '' };
  }
  async function setModel(id, model, effort) {
    const t = await info(id);
    if (busy(t) || (await call('thread/turns/list', { threadId: id, limit: 1 })).data[0]?.status === 'inProgress') {
      throw fail(409, 'Wait for Codex to finish before changing the model');
    }
    return { ...await stats.set(t, model, effort), watchMode: modeFor(id), watchFolder: t.cwd || '' };
  }
  async function usage(id, age) {
    await requireAccount();
    const context = id ? (await stats.info(await info(id))).context : -1;
    return { ...await stats.figures(age), context };
  }
  async function login() {
    if (waiting.size || turns.size || sending.size) throw fail(409, 'Codex is working');
    if (await stats.identity(true)) throw fail(409, 'Already signed in. Add another profile for a different account.');
    signingIn = true;
    try {
      const r = await call('account/login/start', { type: 'chatgpt' });
      if (new URL(r.authUrl).protocol !== 'https:') throw fail(502, 'No ChatGPT sign-in address');
      return { url: r.authUrl };
    } catch (e) { signingIn = false; throw e; }
  }
  async function disconnect() {
    if (waiting.size || turns.size || sending.size || loaded.size) throw fail(409, 'Codex is working');
    if (await stats.identity(true)) await call('account/logout', {});
    disconnected = true;
    clearTimeout(recoveryTimer);
    if (rpc) await rpc.shutdown();
  }
  return { project, name, probe, account: stats.row, login, disconnect, model, setModel,
    async watchMode(id, mode) {
      const current = await model(id);
      if (!current.watchMode || !['read-only', 'workspace-write'].includes(mode)) throw fail(400, 'Bad mode');
      if (mode === 'read-only') edits.delete(id);
      else edits.add(id);
      return { ...current, watchMode: mode };
    }, usage,
    inbox, tasks, helper, update: activity.update, question: activity.question, answer: activity.answer, compact: id => send(id, '', '', true), sessions, details, history, send, steer, rename, stop, reply,
    startRelay: (text, mark, startCwd) => send(null, text, mark, false, false, { startCwd }) };
}

module.exports = { create, PROJECT };

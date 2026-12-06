// Limits on the background workers (helper agents) of every Claude session: how many at once, and the
// strongest model and effort one may use unless you asked for more. The bridge adds this as a hook to
// each chat it runs (see workerHooks in bridge.js), and the cuff-code plugin to every other session
// (hooks/hooks.json, which passes "plugin"). The limits are in ~/.cuffcode/settings.json, set
// from the watch (Settings > Background workers), with a chat's own in session-models.json.
//
//   node workers.js pre [plugin]    PreToolUse on Agent: refuses one too many, lowers model and effort
//   node workers.js stop [plugin]   SubagentStop: one fewer running (only when the transcript can't be read)
//
// How many are running is read from the chat's transcript (tasks.js helpersRunning: an agent started
// in the background and not yet handed back, reported by a task notice, or stopped). The hooks' own
// list below is only for what the transcript can't show yet (a worker allowed a moment ago, whose
// launch isn't written there), and for the count when the transcript can't be read. Counting starts
// and stops on the hooks alone drifted upward: SubagentStop is not known to fire for background
// workers, so finished ones were never subtracted, and a chat was refused with one running. The list
// is keyed by tool_use id, so a call is in it once and never counted against itself: in a background
// session the bridge starts, the bridge's copy of this hook and the plugin's both run for each call,
// and the second used to count the worker the first had just allowed (and save calls it refused).
// A call the transcript shows answered without a launch (refused, or run in the foreground) drops out.
//
// The chat's own model comes in CUFF_CHAT_MODEL from the bridge, else from its transcript.
// A worker Claude marks "[approved]" in its description (only when you asked for a stronger one in the
// chat) keeps the model and effort it asked for. The number at once has no way round it.
// Claude Project threads are left alone: a project sets its own rules for helpers.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { helperState } = require('./tasks.js');

const STATE_DIR = process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
const RUNNING_DIR = path.join(STATE_DIR, 'workers');
const DEFAULTS = { max: 3, model: 'sonnet', effort: 'high' };
const MODELS = ['haiku', 'sonnet', 'opus', 'fable']; // weakest first
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const STALE_MS = 3 * 60 * 60_000; // a worker not heard of in 3 hours has ended without saying
const INFLIGHT_MS = 90_000; // a worker allowed this recently may not be in the transcript yet

const rank = (list, v) => list.findIndex((x) => String(v || '').toLowerCase().includes(x));

// The defaults (settings.json), with this chat's own limits over them (session-models.json, set on
// the chat's Model screen).
function limits(session) {
  let w = {};
  try { w = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'settings.json'), 'utf8')).workers || {}; } catch {}
  try { w = { ...w, ...(JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'session-models.json'), 'utf8'))[session] || {}).workers }; } catch {}
  return {
    max: Number.isInteger(w.max) && w.max >= 1 ? w.max : DEFAULTS.max,
    model: MODELS.includes(w.model) ? w.model : DEFAULTS.model,
    effort: EFFORTS.includes(w.effort) ? w.effort : DEFAULTS.effort,
  };
}

// The hooks' list of a chat's workers allowed: [{ t: start time, id: the tool_use id, if known }]
// (older versions kept just the start times).
function running(session) {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(RUNNING_DIR, session + '.json'), 'utf8'));
    return list.map((x) => (typeof x === 'number' ? { t: x } : x)).filter((x) => x && Date.now() - x.t < STALE_MS);
  } catch { return []; }
}

// How many workers the chat has running, and the hooks' list to keep. From the transcript when it
// can be read: what it shows running, plus workers allowed within the last moments whose launch it
// doesn't show yet (not one it shows answered without a launch: refused, or run in the foreground).
// Else the hooks' own list. [self] is the tool_use id of the call being decided: it is never counted
// against itself. The hook can run twice for one call (the bridge's copy and the plugin's, in a
// background session the plugin's copy can't tell apart), and the second must not count the worker
// the first just allowed; an id is in the list once.
function count(session, file, self) {
  const seenIds = new Set();
  const list = running(session).filter((x) => {
    if (!x.id) return true;
    if (seenIds.has(x.id)) return false;
    seenIds.add(x.id);
    return true;
  });
  const others = list.filter((x) => !self || x.id !== self);
  let seen = null;
  try { if (file) seen = helperState(file, Date.now()); } catch {}
  if (!seen) return { n: others.length, list: others, fromTranscript: false };
  const pending = others.filter((x) => x.id && Date.now() - x.t < INFLIGHT_MS && !seen.started.has(x.id) && !seen.settled.has(x.id));
  return { n: seen.running + pending.length, list: pending, fromTranscript: true };
}

// [fn] with the chat's list to itself: Agent calls sent in one message, and the two copies of the
// hook for one call, run at the same time, and each reads the list, counts and writes it back. A
// lock file, waited on briefly; one left by a hook that died is taken over after a few seconds.
function locked(session, fn) {
  const lock = path.join(RUNNING_DIR, session + '.lock');
  let held = false;
  try {
    fs.mkdirSync(RUNNING_DIR, { recursive: true });
    const until = Date.now() + 3000;
    const nap = new Int32Array(new SharedArrayBuffer(4));
    while (!held) {
      try { fs.closeSync(fs.openSync(lock, 'wx')); held = true; break; } catch (e) { if (e.code !== 'EEXIST') break; }
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 5000) { fs.unlinkSync(lock); continue; } } catch {}
      if (Date.now() > until) break; // go on without it rather than hold the call up
      Atomics.wait(nap, 0, 0, 10);
    }
  } catch {}
  try { return fn(); } finally { if (held) try { fs.unlinkSync(lock); } catch {} }
}
function save(session, list) {
  try {
    fs.mkdirSync(RUNNING_DIR, { recursive: true });
    fs.writeFileSync(path.join(RUNNING_DIR, session + '.json'), JSON.stringify(list));
  } catch {}
}

function out(obj) { process.stdout.write(JSON.stringify(obj)); }

function pre(hook, chatModel) {
  const session = String(hook.session_id || '').replace(/[^\w-]/g, '');
  locked(session, () => decide(hook, chatModel, session));
}

function decide(hook, chatModel, session) {
  const input = hook.tool_input || {};
  const lim = limits(session);
  const id = String(hook.tool_use_id || '') || undefined;
  const { n, list } = count(session, hook.transcript_path, id);
  if (n >= lim.max) {
    out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
      permissionDecisionReason: `The user allows at most ${lim.max} background workers at once, and ${n} are running. Wait for one to finish, or do this yourself.` } });
    return;
  }
  const changed = { ...input };
  const notes = [];
  if (!/\[approved\]/i.test(String(input.description || ''))) {
    const fork = input.subagent_type === 'fork';
    // A fork runs on the chat's own model; a fresh worker on the one it names, else the chat's.
    const asked = fork ? chatModel : (input.model || chatModel);
    // Above the ceiling, or not known (the CLI's default model may be the strongest): the ceiling.
    if (!fork && rank(MODELS, asked) < 0) {
      changed.model = lim.model;
    } else if (rank(MODELS, asked) > rank(MODELS, lim.model)) {
      if (fork) {
        out({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
          permissionDecisionReason: `A fork runs on this chat's model (${chatModel}), above the user's ceiling for workers (${lim.model}). Start a fresh worker with model "${lim.model}" or lower instead, unless the user asked for a stronger one: then put [approved] in its description.` } });
        return;
      }
      changed.model = lim.model;
      notes.push(`model ${asked} lowered to ${lim.model}`);
    }
    if (!fork) {
      if (!input.effort) changed.effort = lim.effort;
      else if (rank(EFFORTS, input.effort) > rank(EFFORTS, lim.effort)) {
        changed.effort = lim.effort;
        notes.push(`effort ${input.effort} lowered to ${lim.effort}`);
      }
    }
  }
  list.push({ t: Date.now(), id });
  save(session, list);
  const res = { hookEventName: 'PreToolUse', permissionDecision: 'allow', updatedInput: changed };
  if (notes.length) {
    res.permissionDecisionReason = `Within the user's worker ceiling (${lim.model}, ${lim.effort} effort): ${notes.join(', ')}. If the user asked for a stronger worker, start it with [approved] in its description.`;
  }
  out({ hookSpecificOutput: res });
}

function stop(hook) {
  const session = String(hook.session_id || '').replace(/[^\w-]/g, '');
  locked(session, () => {
    // With the transcript to go by, a worker that ended is already out of the count.
    const { list, fromTranscript } = count(session, hook.transcript_path);
    if (fromTranscript) return;
    list.shift();
    save(session, list);
  });
}

// The model of the chat's latest reply, from the end of its transcript.
function transcriptModel(file) {
  try {
    const size = fs.statSync(file).size;
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(size, 256 * 1024));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    fs.closeSync(fd);
    const all = [...buf.toString('utf8').matchAll(/"model":"(claude-[^"]+)"/g)];
    return all.length ? all[all.length - 1][1] : '';
  } catch { return ''; }
}

// A Claude Project thread: started with the project's "Where you are" block (the same marks the
// bridge's threadProject looks for). Projects set their own rules for helpers, so these limits
// leave its threads alone.
function isProjectThread(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(Math.min(fs.statSync(file).size, 2 * 1024 * 1024));
    fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const head = buf.toString('utf8');
    return /Project: \\"(?:[^"\\]|\\.){1,120}?\\" \(id: `chan_[A-Za-z0-9_-]+`\)/.test(head)
      || /<project id=\\"chan_[A-Za-z0-9_-]+\\"/.test(head);
  } catch { return false; }
}

let raw = '';
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  let hook = {};
  try { hook = JSON.parse(raw); } catch {}
  // The plugin's copy, in a chat the bridge runs: the bridge's own hook does it, once is enough.
  if (process.argv[3] === 'plugin' && process.env.CUFF_CHAT_MODEL !== undefined) return;
  if (isProjectThread(hook.transcript_path || '')) return;
  try {
    if (process.argv[2] === 'pre') pre(hook, process.env.CUFF_CHAT_MODEL || transcriptModel(hook.transcript_path || ''));
    else if (process.argv[2] === 'stop') stop(hook);
  } catch {}
});

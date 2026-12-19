'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Codex reports durations in minutes, not fixed positions. A plan may have only a week.
function limits(snapshot, at = Date.now()) {
  const out = { weekly: -1, fiveHour: -1, resets: 0, fiveResets: 0, at };
  for (const w of [snapshot?.primary, snapshot?.secondary]) {
    if (!Number.isFinite(w?.usedPercent)) continue;
    const value = Math.round(w.usedPercent), resets = (w.resetsAt || 0) * 1000;
    if (w.windowDurationMins === 10080) Object.assign(out, { weekly: value, resets });
    if (w.windowDurationMins === 300) Object.assign(out, { fiveHour: value, fiveResets: resets });
  }
  return out;
}

function percent(last, window) {
  if (!Number.isFinite(last) || last < 0 || !(window > 0)) return -1;
  return Math.min(100, Math.round(100 * last / window));
}

// An app-server reports tokenUsage live but thread/list does not include past token counts.
// Read only the tail of the matching local rollout. Never infer context from cumulative usage.
function savedMetrics(home, thread) {
  const out = {};
  if (!thread.path || !path.basename(thread.path).endsWith('-' + thread.id + '.jsonl')) return out;
  let fd;
  try {
    const root = fs.realpathSync(path.join(home, 'sessions'));
    const file = fs.realpathSync(thread.path);
    const rel = path.relative(root, file);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return out;
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const buf = Buffer.alloc(Math.min(size, 1024 * 1024));
    fs.readSync(fd, buf, 0, buf.length, size - buf.length);
    for (const line of buf.toString().split('\n').reverse()) {
      if (!line.includes('"token_count"') && !line.includes('"turn_context"') && !line.includes('"context_compacted"')) continue;
      let e;
      try { e = JSON.parse(line); } catch { continue; }
      const p = e.payload;
      if (e.type === 'event_msg' && p?.type === 'context_compacted') break;
      if (e.type === 'event_msg' && p?.type === 'token_count' && p.info && out.context == null) {
        out.context = percent(p.info.last_token_usage?.total_tokens, p.info.model_context_window);
      }
      if (e.type === 'turn_context' && p && !out.model) {
        out.model = p.model;
        out.effort = p.effort || p.collaboration_mode?.settings?.reasoning_effort;
      }
      if (out.model && out.context != null) break;
    }
  } catch {} finally { if (fd != null) fs.closeSync(fd); }
  return out;
}

function metrics({ call, home, project, name, state }) {
  const file = state && path.join(state, project + '-models.json');
  let prefs = {};
  if (file && fs.existsSync(file)) {
    try { prefs = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; }
    catch { console.warn('Could not read Codex model preferences for ' + project); }
  }
  function save(next) {
    if (file) {
      fs.writeFileSync(file + '.tmp', JSON.stringify(next), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    }
    prefs = next;
  }
  // The CLI persists a model and effort with a successful turn. Drop the pending
  // override once it reports the selection so a later desktop change wins.
  function observe(t) {
    const pending = prefs[t.id];
    if (!pending || pending.model !== t.model || (pending.effort && pending.effort !== t.reasoningEffort)) return;
    const next = { ...prefs };
    delete next[t.id];
    try { save(next); } catch { prefs = next; }
  }
  const live = new Map();
  let generation = 0;
  let account, accountAt = 0, accountRead, usage = limits(null, 0), tried = 0, reading;
  let choices = [], modelsAt = 0, listing;
  function invalidate() {
    generation++;
    reading = listing = null;
    accountAt = modelsAt = tried = 0;
    choices = [];
    usage = limits(null, 0);
    live.clear();
  }
  function event(method, p) {
    if (method === 'account/updated' || method === 'account/login/completed') invalidate();
    if (method === 'account/rateLimits/updated' && p.rateLimits && (!p.rateLimits.limitId || p.rateLimits.limitId === 'codex')) {
      usage = limits(p.rateLimits);
    }
    if (method === 'thread/tokenUsage/updated') {
      const u = p.tokenUsage;
      const context = percent(u?.last?.totalTokens, u?.modelContextWindow);
      if (context >= 0) {
        if (live.size >= 100) live.delete(live.keys().next().value);
        live.set(p.threadId, { context, at: Date.now() });
      }
    }
  }
  async function identity(force = false) {
    if (force || Date.now() - accountAt > 60000) {
      accountRead ||= call('account/read', { refreshToken: false }).then(r => {
        const a = r.account;
        if (account?.email !== a?.email || account?.workspaceName !== a?.workspaceName || account?.planType !== a?.planType) invalidate();
        account = a;
        accountAt = Date.now();
      }).finally(() => { accountRead = null; });
      await accountRead;
    }
    return account;
  }
  async function figures(age = 300000) {
    if (Date.now() - Math.max(tried, usage.at) >= age && !reading) {
      tried = Date.now();
      const version = generation;
      reading = call('account/rateLimits/read', {}).then(r => {
        if (generation === version) usage = limits(r.rateLimitsByLimitId?.codex || r.rateLimits);
      }).catch(() => {}).finally(() => { if (generation === version) reading = null; });
    }
    if (reading) await Promise.race([reading, new Promise(resolve => setTimeout(resolve, 1500).unref())]);
    const out = { ...usage, account: project };
    if (out.resets && out.resets <= Date.now()) out.weekly = 0;
    if (out.fiveResets && out.fiveResets <= Date.now()) out.fiveHour = 0;
    return out;
  }
  async function row(force = false) {
    const a = await identity(force);
    if (!a) return null;
    return { id: project, provider: 'codex', name, email: a.email || '', plan: a.planType || '',
      workspace: a.workspaceName || '', usage: a.type === 'chatgpt' ? await figures() : limits(null, 0) };
  }
  async function models() {
    if (Date.now() - modelsAt > 300000) {
      const version = generation;
      listing ||= (async () => {
        const all = [];
        let cursor;
        do {
          const page = await call('model/list', { cursor, limit: 100, includeHidden: false });
          for (const m of page.data) {
            if (m.hidden || !m.model) continue;
            all.push({ id: m.model, name: m.displayName || m.model, defaultEffort: m.defaultReasoningEffort || '',
              efforts: (m.supportedReasoningEfforts || []).map(e => e.reasoningEffort), isDefault: !!m.isDefault });
          }
          cursor = page.nextCursor;
        } while (cursor);
        if (generation !== version) return;
        choices = all;
        modelsAt = Date.now();
      })().finally(() => { if (generation === version) listing = null; });
      await listing;
    }
    return choices;
  }
  function context(t, saved) {
    const recent = live.get(t.id);
    return recent && recent.at + 2000 >= t.updatedAt * 1000 ? recent.context : saved.context ?? -1;
  }
  async function info(t, withChoices = false) {
    const saved = savedMetrics(home, t);
    const pref = prefs[t.id];
    const model = pref?.model || t.model || saved.model || '';
    const reported = pref?.effort || t.reasoningEffort || saved.effort;
    if (withChoices) await models();
    else if (!reported) await models().catch(() => {});
    const option = choices.find(m => m.id === model);
    const effort = reported || option?.defaultEffort || '';
    const label = option?.name || model || 'Codex';
    return { model, name: label, effort, context: context(t, saved), how: 'codex',
      line: [label, effort].filter(Boolean).join(' \u00b7 '), models: choices, efforts: option?.efforts || [],
      problem: pref ? 'Next turn from Cuff Code. Last reported: ' + [t.model, t.reasoningEffort].filter(Boolean).join(' / ') : !reported && effort ? 'Showing the model default effort.' : '' };
  }
  async function set(t, model, effort) {
    const choice = (await models()).find(m => m.id === model);
    if (!choice) throw Object.assign(new Error('Unavailable Codex model'), { status: 400 });
    effort ||= choice.defaultEffort;
    if (effort && !choice.efforts.includes(effort)) throw Object.assign(new Error('Unsupported effort for this model'), { status: 400 });
    save({ ...prefs, [t.id]: { model, effort } });
    return info(t, true);
  }
  return { event, identity, row, figures, info, set, observe, preference: id => prefs[id] };
}
module.exports = { metrics, limits, savedMetrics };

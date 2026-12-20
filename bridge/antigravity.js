'use strict';

// Local Google Antigravity and Gemini provider for the Cuff Code bridge.
// Uses documented Antigravity surfaces only:
//   - Antigravity CLI (`agy`) for multi-turn print/resume (`stream-json`), live models, and quota (`agy usage`)
//   - ConversationService over Connect HTTP+JSON on loopback (registered by the local Antigravity plugin hook)
//   - Local conversation transcripts in both ~/.gemini/antigravity/brain and ~/.gemini/antigravity-cli/brain
//   - Hook-based inbox delivery (PreInvocation / Stop) for active Antigravity App turns
// Zero dependencies. No credentials or tokens are logged or written to disk.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { randomUUID } = require('node:crypto');
const { spawn, spawnSync, execFile } = require('node:child_process');
const { WATCH_MARK, unmark } = require('./chat-lines.js');

const PROJECT = 'google.antigravity';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOPBACK_ADDR_RE = /^(localhost|127\.0\.0\.1|\[::1\]):(\d{1,5})$/i;
const MAX_TRANSCRIPT_READ = 4 * 1024 * 1024;
const DEFAULT_CONTEXT_WINDOW = 1_000_000;
const INBOX_TTL_MS = 15 * 60 * 1000;
const ACTIVE_HOOK_WINDOW_MS = 5 * 60 * 1000;
const USAGE_TTL_MS = 5 * 60 * 1000;

const GEMINI_MODELS = [
  { id: 'gemini-4-neon', name: 'Gemini 4 Neon', defaultEffort: 'high', efforts: ['low', 'medium', 'high', 'xhigh'], contextWindow: 1_000_000, isDefault: true },
  { id: 'gemini-4-carbon', name: 'Gemini 4 Carbon', defaultEffort: 'medium', efforts: ['low', 'medium', 'high'], contextWindow: 1_000_000, isDefault: false },
  { id: 'gemini-helium', name: 'Gemini Helium', defaultEffort: 'high', efforts: ['low', 'medium', 'high', 'xhigh'], contextWindow: 1_000_000, isDefault: false },
  { id: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen', defaultEffort: 'high', efforts: ['low', 'medium', 'high', 'xhigh'], contextWindow: 1_000_000, isDefault: false },
  { id: 'orchestrator-neon', name: 'Orchestrator (Neon)', defaultEffort: '', efforts: [], contextWindow: 1_000_000, isDefault: false, wireId: 'gemini-pro-orchestrator-neon' },
  { id: 'orchestrator-carbon', name: 'Orchestrator (Carbon)', defaultEffort: '', efforts: [], contextWindow: 1_000_000, isDefault: false, wireId: 'gemini-pro-orchestrator' },
];

const isAntigravity = (id) => id === PROJECT || (typeof id === 'string' && id.startsWith(PROJECT + '.'));
const fail = (status, message) => Object.assign(new Error(message), { status });
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function parseLoopbackAddress(addr) {
  const m = LOOPBACK_ADDR_RE.exec(String(addr || '').trim());
  if (!m) return null;
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const host = m[1].startsWith('[') ? '::1' : m[1].toLowerCase();
  return { host, port, raw: m[0] };
}

function lsModelId(modelId, effort) {
  const s = String(modelId || '').trim();
  if (!s) return '';
  const lower = s.toLowerCase();
  if (/^(pro|flash|flash_lite)$/i.test(lower)) return lower;
  const known = GEMINI_MODELS.find((m) => m.id === lower || m.wireId === lower);
  if (known && known.wireId) return known.wireId;
  if (/-(low|medium|high|xhigh|max)$/i.test(lower)) return lower;
  const eff = String(effort || known?.defaultEffort || '').trim().toLowerCase();
  return eff ? `${lower}-${eff}` : lower;
}

function parseModel(raw) {
  const s = String(raw || '').trim();
  if (!s) return { id: '', name: 'Gemini', effort: '', line: 'Gemini', contextWindow: DEFAULT_CONTEXT_WINDOW };
  const human = /^Gemini\s+(?:(\d+(?:\.\d+)?)\s+)?([A-Za-z]+)(?:\s*\((Low|Medium|High|Extra|XHigh|Max)\))?$/i.exec(s);
  if (human) {
    const ver = human[1] || (human[2].toLowerCase() === 'helium' ? '' : '4');
    const family = human[2].toLowerCase();
    const effortRaw = (human[3] || '').toLowerCase();
    const effort = effortRaw === 'extra' ? 'xhigh' : effortRaw;
    const id = ver ? `gemini-${ver}-${family}` : `gemini-${family}`;
    const known = GEMINI_MODELS.find((m) => m.id === id);
    const name = known ? known.name : (ver ? `Gemini ${ver} ${family[0].toUpperCase() + family.slice(1)}` : `Gemini ${family[0].toUpperCase() + family.slice(1)}`);
    return { id, name, effort, line: [name, effort].filter(Boolean).join(' \u00b7 '), contextWindow: known?.contextWindow || DEFAULT_CONTEXT_WINDOW };
  }
  const lower = s.toLowerCase();
  const byWire = GEMINI_MODELS.find((m) => m.wireId === lower);
  if (byWire) {
    return { id: byWire.id, name: byWire.name, effort: '', line: byWire.name, contextWindow: byWire.contextWindow };
  }
  let id = lower;
  let effort = '';
  const effMatch = /^(.+)-(low|medium|high|xhigh|max)$/.exec(lower);
  if (effMatch) {
    id = effMatch[1];
    effort = effMatch[2];
  }
  const known = GEMINI_MODELS.find((m) => m.id === id);
  if (known) {
    return {
      id: known.id,
      name: known.name,
      effort,
      line: [known.name, effort].filter(Boolean).join(' \u00b7 '),
      contextWindow: known.contextWindow,
    };
  }
  const gm = /^gemini-(?:(\d+(?:\.\d+)?)-)?([a-z0-9-]+)$/.exec(id);
  if (gm) {
    const label = gm[2].split('-').map((p) => p ? p[0].toUpperCase() + p.slice(1) : '').join(' ');
    const name = gm[1] ? `Gemini ${gm[1]} ${label}`.trim() : `Gemini ${label}`.trim();
    return { id, name, effort, line: [name, effort].filter(Boolean).join(' \u00b7 '), contextWindow: DEFAULT_CONTEXT_WINDOW };
  }
  const om = /^orchestrator-([a-z0-9-]+)$/.exec(id);
  if (om) {
    const label = om[1][0].toUpperCase() + om[1].slice(1);
    const name = `Orchestrator (${label})`;
    return { id, name, effort, line: [name, effort].filter(Boolean).join(' \u00b7 '), contextWindow: DEFAULT_CONTEXT_WINDOW };
  }
  return { id: s, name: s, effort, line: [s, effort].filter(Boolean).join(' \u00b7 '), contextWindow: DEFAULT_CONTEXT_WINDOW };
}

// Parse `agy usage` output:
//   Gemini Models\tWeekly Limit Remaining\t90%\t2026-12-26T23:42:16Z
//   Gemini Models\tFive Hour Limit Remaining\t62%\t2026-12-20T04:42:16Z
// Cuff Code reports percent USED (100 - remaining).
function parseAgyUsage(text, at = Date.now()) {
  const out = { weekly: -1, fiveHour: -1, resets: 0, fiveResets: 0, at };
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const parts = rawLine.split('\t').map((p) => p.trim());
    if (parts.length < 3 || !/^gemini\b/i.test(parts[0])) continue;
    const pctMatch = /(\d+(?:\.\d+)?)\s*%/.exec(parts[2]);
    if (!pctMatch) continue;
    const remaining = Number(pctMatch[1]);
    if (!Number.isFinite(remaining)) continue;
    const used = Math.max(0, Math.min(100, Math.round(100 - remaining)));
    const resetMs = parts[3] ? (Date.parse(parts[3]) || 0) : 0;
    if (/weekly/i.test(parts[1])) {
      out.weekly = used;
      out.resets = resetMs;
    } else if (/five\s*hour|5\s*hour/i.test(parts[1])) {
      out.fiveHour = used;
      out.fiveResets = resetMs;
    }
  }
  return out;
}

function resolveAgyBin(configured) {
  const raw = configured === undefined ? 'agy' : String(configured || '').trim();
  if (!raw) return '';
  if (path.isAbsolute(raw)) return fs.existsSync(raw) ? raw : '';
  const candidates = [raw];
  if (/^agy(?:\.exe)?$/i.test(raw)) {
    if (process.platform === 'win32') {
      const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      candidates.push(path.join(local, 'agy', 'bin', 'agy.exe'));
    } else {
      candidates.push(path.join(os.homedir(), '.local', 'bin', 'agy'));
      candidates.push(path.join(os.homedir(), 'bin', 'agy'));
    }
  }
  for (const c of candidates) {
    if (path.isAbsolute(c)) {
      if (fs.existsSync(c)) return c;
      continue;
    }
    try {
      const r = spawnSync(c, ['--version'], { windowsHide: true, timeout: 3000, stdio: 'ignore' });
      if (!r.error && r.status === 0) return c;
    } catch {}
  }
  return '';
}

function isAllowedAgentApiExe(file) {
  if (typeof file !== 'string' || !file.trim()) return false;
  const abs = file.trim();
  if (!path.isAbsolute(abs)) return false;
  if (!/^(?:language_server|agentapi)(?:\.exe)?$/i.test(path.basename(abs))) return false;
  try { return fs.statSync(abs).isFile(); } catch { return false; }
}

function defaultAgentApiExe() {
  if (process.env.CUFF_ANTIGRAVITY_AGENTAPI !== undefined) {
    return isAllowedAgentApiExe(process.env.CUFF_ANTIGRAVITY_AGENTAPI) ? process.env.CUFF_ANTIGRAVITY_AGENTAPI.trim() : '';
  }
  if (isAllowedAgentApiExe(process.env.ANTIGRAVITY_AGENTAPI_EXE)) return process.env.ANTIGRAVITY_AGENTAPI_EXE.trim();
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const candidate = path.join(local, 'Programs', 'antigravity', 'resources', 'bin', 'language_server.exe');
    if (isAllowedAgentApiExe(candidate)) return candidate;
  }
  return '';
}

function extractRelayedSystemMessage(raw) {
  const s = String(raw || '');
  const m = /<SYSTEM_MESSAGE>\s*\[Message\][^\n]*?\bcontent=([\s\S]*?)\s*<\/SYSTEM_MESSAGE>/i.exec(s);
  if (!m) return '';
  const body = m[1].trim();
  if (!body.startsWith(WATCH_MARK) && !/^\[Relayed by (?:Claude Duet|ChatGPT|Codex|Antigravity|Gemini), not typed by the user\]/i.test(body)) {
    return '';
  }
  return unmark(body).trim();
}

function cleanUserInput(raw) {
  let s = String(raw || '');
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(s);
  if (reqMatch) {
    s = reqMatch[1];
  } else {
    s = s
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
      .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '');
  }
  return unmark(s.trim()).trim();
}

function parseArgValue(v) {
  if (typeof v !== 'string') return v;
  const trimmed = v.trim();
  if (!trimmed) return v;
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith('[') && trimmed.endsWith(']')) ||
      (trimmed.startsWith('{') && trimmed.endsWith('}'))) {
    try { return JSON.parse(trimmed); } catch { return v; }
  }
  return v;
}

function parseToolArgs(rawArgs) {
  if (!rawArgs || typeof rawArgs !== 'object') return {};
  const out = {};
  for (const [k, v] of Object.entries(rawArgs)) out[k] = parseArgValue(v);
  return out;
}

function readTranscriptLines(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const stat = fs.fstatSync(fd);
    const size = stat.size;
    if (!size) return { lines: [], mtimeMs: stat.mtimeMs };
    const start = Math.max(0, size - MAX_TRANSCRIPT_READ);
    const len = size - start;
    const buf = Buffer.alloc(len);
    const read = fs.readSync(fd, buf, 0, len, start);
    const rawLines = buf.toString('utf8', 0, read).split('\n');
    if (start > 0) rawLines.shift();
    const lines = [];
    for (const line of rawLines) {
      if (!line.trim()) continue;
      try { lines.push(JSON.parse(line)); } catch {}
    }
    return { lines, mtimeMs: stat.mtimeMs };
  } catch {
    return { lines: [], mtimeMs: 0 };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

function parseTranscript(file, limit = 20) {
  const { lines, mtimeMs } = readTranscriptLines(file);
  const messages = [];
  let firstUser = '';
  let started = 0;
  let updated = Math.round(mtimeMs || 0);
  let modelRaw = '';
  let lastTokens = -1;
  let tasks = [];
  const jobs = [];
  let pendingAsk = null;
  let lastMeaningfulType = '';
  let lastHadToolCalls = false;

  for (let i = 0; i < lines.length; i++) {
    const e = lines[i];
    if (!e || typeof e !== 'object') continue;
    const time = Date.parse(e.created_at || '') || 0;
    if (time && !started) started = time;
    if (time && time > updated) updated = time;

    if (e.type === 'USER_INPUT') {
      const text = cleanUserInput(e.content);
      if (text) {
        if (!firstUser) firstUser = text;
        messages.push({ role: 'user', text, time });
      }
      pendingAsk = null;
      lastMeaningfulType = 'USER_INPUT';
      lastHadToolCalls = false;
      continue;
    }

    if (e.type === 'SYSTEM_MESSAGE') {
      const text = extractRelayedSystemMessage(e.content);
      if (text) {
        if (!firstUser) firstUser = text;
        messages.push({ role: 'user', text, time });
        pendingAsk = null;
        lastMeaningfulType = 'USER_INPUT';
        lastHadToolCalls = false;
      }
      continue;
    }

    if (e.type === 'PLANNER_RESPONSE') {
      if (typeof e.model === 'string' && e.model.trim()) modelRaw = e.model.trim();
      const inp = Number(e.input_tokens || 0);
      const cached = Number(e.cache_read_tokens || 0);
      if (inp > 0 || cached > 0) lastTokens = inp + cached;

      const text = typeof e.content === 'string' ? e.content.trim() : '';
      if (text) {
        messages.push({ role: 'assistant', label: 'Antigravity', text, time });
      }

      const calls = Array.isArray(e.tool_calls) ? e.tool_calls : [];
      lastMeaningfulType = 'PLANNER_RESPONSE';
      lastHadToolCalls = calls.length > 0;
      if (calls.length) pendingAsk = null;

      for (const tc of calls) {
        if (!tc || typeof tc !== 'object') continue;
        const args = parseToolArgs(tc.args);
        if (tc.name === 'update_steps' && Array.isArray(args.steps)) {
          tasks = args.steps.map((st) => ({
            text: oneLine(st.title || ''),
            state: st.status === 'done' || st.status === 'skipped' ? 2 : st.status === 'in_progress' ? 1 : 0,
            owner: '',
            blocked: false,
          })).filter((t) => t.text);
        } else if (tc.name === 'invoke_subagent') {
          let agentId = '';
          for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
            const next = lines[j];
            if (!next || typeof next !== 'object') continue;
            const raw = typeof next.content === 'string' ? next.content : JSON.stringify(next);
            const m = /"conversationId"\s*:\s*"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/i.exec(raw);
            if (m) { agentId = m[1]; break; }
          }
          const subModel = args.Model && args.Model !== 'inherit' ? parseModel(args.Model) : null;
          jobs.push({
            kind: 'agent',
            text: oneLine(args.Role || args.TypeName || 'Subagent'),
            state: 'done',
            started: time,
            secs: 0,
            running: false,
            ...(agentId && { agent: agentId }),
            ...(subModel && subModel.name && { model: subModel.name }),
            ...(subModel && subModel.effort && { effort: subModel.effort }),
          });
        } else if (tc.name === 'run_command' && (args.IsDaemon === true || args.IsDaemon === 'true')) {
          jobs.push({
            kind: 'shell',
            text: oneLine(args.toolSummary || args.CommandLine || 'Command'),
            state: 'running',
            started: time,
            secs: time ? Math.max(0, Math.round((Date.now() - time) / 1000)) : 0,
            running: true,
          });
        } else if (tc.name === 'ask_question' && Array.isArray(args.questions) && args.questions.length) {
          const answered = lines.slice(i + 1).some((n) => n && (n.type === 'USER_INPUT' || n.type === 'PLANNER_RESPONSE' || (n.type === 'GENERIC' && typeof n.content === 'string' && /A1:/.test(n.content))));
          if (!answered) {
            const firstQ = args.questions[0];
            pendingAsk = {
              ask: oneLine(firstQ.question || 'Antigravity has a question for you'),
              time,
              pending: {
                tool: 'ask_question_' + (e.step_index ?? i),
                answerable: false,
                questions: args.questions.slice(0, 4).map((q) => ({
                  question: oneLine(q.question || ''),
                  header: '',
                  multiSelect: !!q.is_multi_select,
                  options: (Array.isArray(q.options) ? q.options : []).slice(0, 6).map((o) => ({ label: oneLine(o), description: '' })),
                })),
              },
            };
          }
        }
      }
      continue;
    }

    if (e.type === 'GENERIC') {
      if (pendingAsk && typeof e.content === 'string' && /A1:/.test(e.content)) {
        pendingAsk = null;
      }
    }
  }

  const parsedModel = parseModel(modelRaw);
  const context = lastTokens >= 0 && parsedModel.contextWindow > 0
    ? Math.min(100, Math.round((100 * lastTokens) / parsedModel.contextWindow))
    : -1;
  const freshWrite = mtimeMs > 0 && Date.now() - mtimeMs < 60_000;
  const busyFromTranscript = !pendingAsk && freshWrite && (lastMeaningfulType === 'USER_INPUT' || lastHadToolCalls);

  return {
    messages: messages.slice(-limit),
    firstUser,
    started,
    updated,
    model: parsedModel,
    context,
    tasks,
    jobs: jobs.slice(-20),
    ask: pendingAsk ? pendingAsk.ask : '',
    askedAt: pendingAsk ? pendingAsk.time : 0,
    pending: pendingAsk ? pendingAsk.pending : null,
    busyFromTranscript,
  };
}

function defaultAppDataDir() {
  return process.env.CUFF_ANTIGRAVITY_DIR || process.env.ANTIGRAVITY_APP_DATA_DIR || path.join(os.homedir(), '.gemini', 'antigravity');
}

function defaultCliDataDir() {
  return process.env.CUFF_ANTIGRAVITY_CLI_DIR || path.join(os.homedir(), '.gemini', 'antigravity-cli');
}

function create({
  project = PROJECT,
  name = 'Antigravity',
  state = '',
  appDataDir = defaultAppDataDir(),
  cliDataDir = defaultCliDataDir(),
  bin = process.env.CUFF_ANTIGRAVITY_BIN !== undefined ? process.env.CUFF_ANTIGRAVITY_BIN : 'agy',
  cwd = process.env.CUFF_ANTIGRAVITY_CWD || os.homedir(),
  defaultModel = process.env.CUFF_ANTIGRAVITY_MODEL || 'gemini-4-neon',
  defaultEffort = process.env.CUFF_ANTIGRAVITY_EFFORT || 'high',
  backend = process.env.CUFF_ANTIGRAVITY_BACKEND || 'auto',
  lsAddress = process.env.ANTIGRAVITY_LS_ADDRESS || '',
  csrfToken = process.env.ANTIGRAVITY_CSRF_TOKEN || '',
  agentapiExe: initialAgentApiExe = defaultAgentApiExe(),
  notify = () => {},
} = {}) {
  let rootDir = appDataDir;
  const cliRootDir = cliDataDir;
  let agentapiExe = isAllowedAgentApiExe(initialAgentApiExe) ? initialAgentApiExe : '';
  let ls = null;
  const parsedEnvLs = parseLoopbackAddress(lsAddress);
  if (parsedEnvLs && csrfToken) {
    ls = { ...parsedEnvLs, csrfToken: String(csrfToken), updatedAt: Date.now() };
  }

  const prefsFile = state ? path.join(state, project + '-models.json') : '';
  const titlesFile = state ? path.join(state, project + '-titles.json') : '';
  let prefs = {};
  let localTitles = {};
  if (prefsFile && fs.existsSync(prefsFile)) {
    try { prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8')) || {}; } catch {}
  }
  if (titlesFile && fs.existsSync(titlesFile)) {
    try { localTitles = JSON.parse(fs.readFileSync(titlesFile, 'utf8')) || {}; } catch {}
  }
  function saveJson(file, data) {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file + '.tmp', JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(file + '.tmp', file);
  }

  const registered = new Map();
  const inboxQueue = new Map();
  const pendingStops = new Set();
  const cliRuns = new Map(); // id -> { child, started, cwd, source: 'cli' }
  const cliSessions = new Set(); // conversation IDs known to belong to agy CLI
  let lsCache = { expires: 0, promise: null };
  let cliChecked = { at: 0, exe: '' };
  let usageCache = { at: 0, tried: 0, promise: null, data: { weekly: -1, fiveHour: -1, resets: 0, fiveResets: 0, at: 0 } };

  function cliExe() {
    if (!bin) return '';
    if (Date.now() - cliChecked.at < 60_000) return cliChecked.exe;
    cliChecked = { at: Date.now(), exe: resolveAgyBin(bin) };
    return cliChecked.exe;
  }

  function hasCli() {
    return !!cliExe();
  }

  function brainDirs() {
    const out = [];
    if (rootDir) out.push({ source: 'app', dir: path.join(rootDir, 'brain') });
    if (cliRootDir && path.resolve(cliRootDir) !== path.resolve(rootDir || '')) {
      out.push({ source: 'cli', dir: path.join(cliRootDir, 'brain') });
    }
    return out;
  }

  function locateTranscript(id) {
    if (!UUID_RE.test(id || '')) return { file: '', source: '' };
    const reg = registered.get(id);
    if (reg && reg.transcriptPath && fs.existsSync(reg.transcriptPath)) {
      for (const { source, dir } of brainDirs()) {
        try {
          const root = fs.realpathSync(dir);
          const file = fs.realpathSync(reg.transcriptPath);
          const rel = path.relative(root, file);
          if (!rel.startsWith('..') && !path.isAbsolute(rel)) return { file, source };
        } catch {}
      }
    }
    for (const { source, dir } of brainDirs()) {
      const candidate = path.join(dir, id, '.system_generated', 'logs', 'transcript.jsonl');
      if (!fs.existsSync(candidate)) continue;
      try {
        const root = fs.realpathSync(dir);
        const file = fs.realpathSync(candidate);
        const rel = path.relative(root, file);
        if (!rel.startsWith('..') && !path.isAbsolute(rel)) return { file, source };
      } catch {}
    }
    return { file: '', source: cliSessions.has(id) ? 'cli' : '' };
  }

  function lsCall(method, payload = {}, timeoutMs = 4000) {
    if (!ls) return Promise.reject(fail(503, 'Antigravity language server is not connected.'));
    const current = ls;
    return new Promise((resolve, reject) => {
      const data = Buffer.from(JSON.stringify(payload));
      const req = http.request({
        host: current.host,
        port: current.port,
        method: 'POST',
        path: '/product.v1.ConversationService/' + method,
        timeout: timeoutMs,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': data.length,
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': current.csrfToken,
        },
      }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { if (raw.length < 4 * 1024 * 1024) raw += chunk; });
        res.on('end', () => {
          let json = {};
          try { json = JSON.parse(raw || '{}'); } catch {}
          if (res.statusCode === 401 || res.statusCode === 403) {
            if (ls === current) ls = null;
            return reject(fail(503, 'Antigravity language server session expired.'));
          }
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(fail(502, 'Antigravity: ' + oneLine(json.message || json.error || `HTTP ${res.statusCode}`).slice(0, 400)));
          }
          resolve(json);
        });
      });
      req.on('error', (err) => {
        if (err.code === 'ECONNREFUSED' && ls === current) ls = null;
        reject(fail(503, 'Antigravity language server is not reachable.'));
      });
      req.on('timeout', () => req.destroy(fail(504, 'Antigravity language server timed out.')));
      req.end(data);
    });
  }

  async function fetchCliUsage(maxAge = USAGE_TTL_MS) {
    const exe = cliExe();
    if (!exe) return usageCache.data;
    const now = Date.now();
    if (now - Math.max(usageCache.tried, usageCache.at) >= maxAge && !usageCache.promise) {
      usageCache.tried = now;
      usageCache.promise = new Promise((resolve) => {
        execFile(exe, ['usage'], { windowsHide: true, timeout: 6000 }, (err, stdout) => {
          if (!err && stdout) {
            const parsed = parseAgyUsage(stdout, Date.now());
            if (parsed.weekly >= 0 || parsed.fiveHour >= 0) {
              usageCache.data = parsed;
              usageCache.at = parsed.at;
            }
          }
          resolve(usageCache.data);
        });
      }).finally(() => { usageCache.promise = null; });
    }
    if (usageCache.promise) {
      await Promise.race([usageCache.promise, new Promise((r) => setTimeout(r, 2000).unref())]);
    }
    const out = { ...usageCache.data };
    if (out.resets && out.resets <= Date.now()) out.weekly = 0;
    if (out.fiveResets && out.fiveResets <= Date.now()) out.fiveHour = 0;
    return out;
  }

  async function listFromLs() {
    if (!ls) return [];
    if (lsCache.promise && Date.now() < lsCache.expires) return lsCache.promise;
    const promise = lsCall('ListConversations', { pageSize: 40, includeArchived: false }, 2500)
      .then((res) => (Array.isArray(res.conversations) ? res.conversations : []))
      .catch(() => []);
    lsCache = { expires: Date.now() + 2500, promise };
    return promise;
  }

  function listFromDisk() {
    const byId = new Map();
    for (const { source, dir } of brainDirs()) {
      let entries;
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const ent of entries) {
        if (!ent.isDirectory() || ent.isSymbolicLink() || !UUID_RE.test(ent.name)) continue;
        const file = path.join(dir, ent.name, '.system_generated', 'logs', 'transcript.jsonl');
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        if (!st.isFile() || !st.size) continue;
        if (source === 'cli') cliSessions.add(ent.name);
        const updated = Math.round(st.mtimeMs);
        const prev = byId.get(ent.name);
        if (!prev || updated > prev.updated) {
          byId.set(ent.name, { id: ent.name, file, source, updated });
        }
      }
    }
    return [...byId.values()].sort((a, b) => b.updated - a.updated).slice(0, 40);
  }

  function formatTitle(raw) {
    const clean = oneLine(raw || 'New chat').slice(0, 100) || 'New chat';
    return clean.startsWith(name + ' - ') ? clean : `${name} - ${clean}`;
  }

  async function sessions() {
    const [liveList, diskList] = await Promise.all([listFromLs(), Promise.resolve(listFromDisk())]);
    const byId = new Map();
    const childCounts = new Map();

    for (const c of liveList) {
      if (!c || !UUID_RE.test(c.id || '')) continue;
      if (c.metadata?.parentConversationId) {
        const pid = c.metadata.parentConversationId;
        childCounts.set(pid, (childCounts.get(pid) || 0) + 1);
        continue;
      }
      if (c.annotations?.archived) continue;
      const updated = Date.parse(c.state?.updateTime || c.metadata?.createTime || '') || 0;
      const rawTitle = localTitles[c.id] || c.annotations?.title || c.state?.summary || '';
      const runState = c.state?.runState || '';
      const busy = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING' || cliRuns.has(c.id);
      byId.set(c.id, {
        project,
        accountId: project,
        id: c.id,
        title: formatTitle(rawTitle || 'New chat'),
        rawTitle,
        updated,
        created: Date.parse(c.metadata?.createTime || '') || 0,
        busy,
        asking: false,
        permission: false,
        helpers: childCounts.get(c.id) || 0,
        projectId: c.metadata?.projectId || '',
        runState,
      });
    }

    for (const [pid, cnt] of childCounts) {
      const parent = byId.get(pid);
      if (parent) parent.helpers = cnt;
    }

    for (const d of diskList) {
      const existing = byId.get(d.id);
      const parsed = parseTranscript(d.file, 4);
      const updated = Math.max(existing?.updated || 0, d.updated, parsed.updated);
      const rawTitle = localTitles[d.id] || existing?.rawTitle || parsed.firstUser || 'New chat';
      const busy = existing ? existing.busy : (cliRuns.has(d.id) || parsed.busyFromTranscript);
      const jobHelpers = parsed.jobs.filter((j) => j.kind === 'agent' && j.agent).length;
      byId.set(d.id, {
        project,
        accountId: project,
        id: d.id,
        title: formatTitle(rawTitle),
        rawTitle,
        updated,
        created: existing?.created || parsed.started || d.updated,
        busy,
        asking: !!parsed.ask,
        permission: false,
        helpers: Math.max(existing?.helpers || 0, jobHelpers),
        projectId: existing?.projectId || registered.get(d.id)?.projectId || '',
        runState: existing?.runState || '',
      });
    }

    // Include active CLI runs whose transcript hasn't flushed to disk yet.
    for (const [id, run] of cliRuns) {
      if (byId.has(id)) continue;
      byId.set(id, {
        project,
        accountId: project,
        id,
        title: formatTitle(localTitles[id] || run.title || 'New chat'),
        updated: run.started,
        busy: true,
        asking: false,
        permission: false,
        helpers: 0,
      });
    }

    return [...byId.values()]
      .sort((a, b) => b.updated - a.updated)
      .slice(0, 40)
      .map(({ project: p, accountId, id, title, updated, busy, asking, permission, helpers: h }) => ({
        project: p, accountId, id, title, updated, busy, asking, permission, ...(h ? { helpers: h } : {}),
      }));
  }

  async function resolveConversation(id) {
    if (!UUID_RE.test(id || '')) throw fail(400, 'Bad session');
    let live = null;
    if (ls) {
      const r = await lsCall('GetConversation', { conversationId: id }, 2500).catch(() => null);
      if (r && (r.conversation || r.id)) live = r.conversation || r;
    }
    const { file, source } = locateTranscript(id);
    if (!live && !file && !registered.has(id) && !cliRuns.has(id) && !cliSessions.has(id)) {
      throw fail(404, 'Unknown Antigravity conversation');
    }
    return { live, file, source: source || (live ? 'app' : cliRuns.has(id) ? 'cli' : ''), reg: registered.get(id) || null };
  }

  function modelFor(id, parsed) {
    const pref = prefs[id];
    const fromTranscript = parsed?.model?.id ? parsed.model : null;
    const fromReg = registered.get(id)?.modelName ? parseModel(registered.get(id).modelName) : null;
    const active = pref?.model
      ? parseModel(pref.model + (pref.effort ? '-' + pref.effort : ''))
      : fromTranscript || fromReg || parseModel(defaultModel + (defaultEffort ? '-' + defaultEffort : ''));
    const option = GEMINI_MODELS.find((m) => m.id === active.id);
    const effort = active.effort || option?.defaultEffort || '';
    const line = [active.name, effort].filter(Boolean).join(' \u00b7 ');
    return {
      model: active.id,
      name: active.name,
      effort,
      line,
      how: 'antigravity',
      models: GEMINI_MODELS.map(({ id: mid, name: mname, defaultEffort: de, efforts, isDefault }) => ({ id: mid, name: mname, defaultEffort: de, efforts, isDefault })),
      efforts: option ? option.efforts : ['low', 'medium', 'high', 'xhigh'],
      problem: pref ? 'Applies to the next Antigravity turn started by Cuff Code.' : '',
    };
  }

  async function details(id) {
    const { live, file, source, reg } = await resolveConversation(id);
    const parsed = file ? parseTranscript(file, 4) : null;
    const m = modelFor(id, parsed);
    const rawTitle = localTitles[id] || live?.annotations?.title || live?.state?.summary || parsed?.firstUser || cliRuns.get(id)?.title || 'New chat';
    const started = Date.parse(live?.metadata?.createTime || '') || parsed?.started || cliRuns.get(id)?.started || 0;
    const updated = Math.max(Date.parse(live?.state?.updateTime || '') || 0, parsed?.updated || 0, cliRuns.get(id)?.started || 0);
    const folder = reg?.cwd || reg?.workspacePaths?.[0] || cliRuns.get(id)?.cwd || cwd;
    return {
      title: formatTitle(rawTitle),
      folder,
      runs: source === 'cli' ? 'Google Antigravity CLI' : 'Google Antigravity',
      account: name,
      accountId: project,
      model: m.line,
      effort: m.effort,
      context: parsed ? parsed.context : -1,
      started,
      updated,
    };
  }

  function cachedUsage(context = -1) {
    // Never block /api/messages on CLI execution; trigger a background refresh if stale.
    if (hasCli() && Date.now() - Math.max(usageCache.tried, usageCache.at) >= USAGE_TTL_MS && !usageCache.promise) {
      fetchCliUsage(USAGE_TTL_MS).catch(() => {});
    }
    const out = { account: project, ...usageCache.data, context };
    delete out.at;
    if (out.resets && out.resets <= Date.now()) out.weekly = 0;
    if (out.fiveResets && out.fiveResets <= Date.now()) out.fiveHour = 0;
    return out;
  }

  function question(id) {
    if (!UUID_RE.test(id || '')) return { ask: '', askedAt: 0 };
    const { file } = locateTranscript(id);
    if (!file) return { ask: '', askedAt: 0 };
    const parsed = parseTranscript(file, 4);
    return { ask: parsed.ask || '', askedAt: parsed.askedAt || 0 };
  }

  async function history(id, n = 20) {
    const { live, file, source, reg } = await resolveConversation(id);
    const parsed = file ? parseTranscript(file, n) : {
      messages: [], context: -1, model: parseModel(''), ask: '', askedAt: 0, pending: null, busyFromTranscript: false,
    };
    const m = modelFor(id, parsed);
    const runState = live?.state?.runState || '';
    const isCli = source === 'cli' || (!live && cliSessions.has(id));
    const busy = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING' || cliRuns.has(id) || (!live && parsed.busyFromTranscript);
    const queued = inboxCount(id);
    const runningInApp = runState === 'RUN_STATE_RUNNING' || (reg && Date.now() - reg.updatedAt < ACTIVE_HOOK_WINDOW_MS && runState !== 'RUN_STATE_IDLE');
    const canQueue = !isCli && ((!!ls && !!agentapiExe) || !!runningInApp);
    return {
      messages: parsed.messages,
      busy,
      error: '',
      context: parsed.context,
      model: m.line,
      effort: m.effort,
      usage: cachedUsage(parsed.context),
      ask: parsed.ask || '',
      askedAt: parsed.askedAt || 0,
      ...(parsed.pending && { pending: parsed.pending }),
      queued,
      canQueue,
    };
  }

  async function helpers(id) {
    const { file } = await resolveConversation(id);
    const liveList = await listFromLs();
    const byAgent = new Map();
    for (const c of liveList) {
      if (!c || !UUID_RE.test(c.id || '') || c.metadata?.parentConversationId !== id) continue;
      const runState = c.state?.runState || '';
      byAgent.set(c.id, {
        agent: c.id,
        title: oneLine(c.annotations?.title || c.state?.summary || 'Subagent').slice(0, 80),
        kind: 'subagent',
        updated: Date.parse(c.state?.updateTime || c.metadata?.createTime || '') || 0,
        busy: runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING',
      });
    }
    if (file) {
      const parsed = parseTranscript(file, 20);
      for (const j of parsed.jobs) {
        if (j.kind !== 'agent' || !UUID_RE.test(j.agent || '')) continue;
        if (byAgent.has(j.agent)) continue;
        const subFile = locateTranscript(j.agent).file;
        let subUpdated = j.started || 0;
        if (subFile) {
          try { subUpdated = Math.max(subUpdated, Math.round(fs.statSync(subFile).mtimeMs)); } catch {}
        }
        byAgent.set(j.agent, {
          agent: j.agent,
          title: j.text || 'Subagent',
          kind: 'subagent',
          updated: subUpdated,
          busy: !!j.running,
        });
      }
    }
    return { sessions: [], agents: [...byAgent.values()].sort((a, b) => b.updated - a.updated).slice(0, 60) };
  }

  async function helper(id, agentId, n = 20) {
    if (!UUID_RE.test(agentId || '')) throw fail(400, 'Bad helper');
    const list = await helpers(id);
    if (!list.agents.some((a) => a.agent === agentId)) throw fail(404, 'Unknown helper');
    const { live, file } = await resolveConversation(agentId);
    const parsed = file ? parseTranscript(file, n) : { messages: [], model: parseModel(''), busyFromTranscript: false };
    const m = modelFor(agentId, parsed);
    const runState = live?.state?.runState || '';
    const busy = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING' || (!live && parsed.busyFromTranscript);
    return { messages: parsed.messages, busy, error: '', context: -1, model: m.line };
  }

  async function tasks(id) {
    const { live, file } = await resolveConversation(id);
    const parsed = file ? parseTranscript(file, 20) : { tasks: [], jobs: [], busyFromTranscript: false };
    const liveList = await listFromLs();
    const liveChildren = new Map();
    for (const c of liveList) {
      if (c && UUID_RE.test(c.id || '') && c.metadata?.parentConversationId === id) {
        liveChildren.set(c.id, c);
      }
    }
    const jobs = parsed.jobs.map((j) => {
      if (j.kind !== 'agent' || !j.agent || !liveChildren.has(j.agent)) return j;
      const c = liveChildren.get(j.agent);
      const runState = c.state?.runState || '';
      const running = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING';
      const startMs = Date.parse(c.metadata?.createTime || '') || j.started || 0;
      const endMs = running ? Date.now() : (Date.parse(c.state?.updateTime || '') || startMs);
      const secs = startMs ? Math.max(0, Math.round((endMs - startMs) / 1000)) : j.secs;
      return { ...j, state: running ? 'running' : 'done', running, secs };
    });
    const runState = live?.state?.runState || '';
    const busy = runState === 'RUN_STATE_RUNNING' || runState === 'RUN_STATE_CANCELLING' || cliRuns.has(id) || (!live && parsed.busyFromTranscript);
    return { tasks: parsed.tasks, jobs, busy };
  }

  async function model(id) {
    const { file } = await resolveConversation(id);
    const parsed = file ? parseTranscript(file, 4) : null;
    return modelFor(id, parsed);
  }

  async function setModel(id, modelId, effort) {
    await resolveConversation(id);
    const choice = GEMINI_MODELS.find((m) => m.id === modelId);
    if (!choice) throw fail(400, 'Unavailable Gemini model');
    const chosenEffort = effort || choice.defaultEffort;
    if (chosenEffort && choice.efforts.length && !choice.efforts.includes(chosenEffort)) {
      throw fail(400, 'Unsupported effort for this model');
    }
    prefs[id] = { model: choice.id, effort: chosenEffort };
    try { saveJson(prefsFile, prefs); } catch {}
    return model(id);
  }

  async function rename(id, titleText) {
    const clean = oneLine(titleText).slice(0, 80);
    if (!clean) throw fail(400, 'A name is needed');
    await resolveConversation(id);
    if (ls) {
      await lsCall('UpdateConversation', { conversationId: id, annotations: { title: clean } }, 4000).catch(() => {});
      lsCache.expires = 0;
    }
    localTitles[id] = clean;
    try { saveJson(titlesFile, localTitles); } catch {}
    return details(id);
  }

  function pruneInbox(id) {
    const list = inboxQueue.get(id);
    if (!list) return [];
    const cutoff = Date.now() - INBOX_TTL_MS;
    const kept = list.filter((item) => item.time >= cutoff);
    if (kept.length) inboxQueue.set(id, kept);
    else inboxQueue.delete(id);
    return kept;
  }

  function inboxCount(id) {
    return pruneInbox(id).length;
  }

  function enqueueInbox(id, text) {
    const list = pruneInbox(id);
    if (list.length >= 10) throw fail(409, 'Antigravity inbox queue is full');
    list.push({ id: randomUUID(), text, time: Date.now() });
    inboxQueue.set(id, list);
  }

  function takeInbox(id) {
    const list = pruneInbox(id);
    if (!list.length) return [];
    inboxQueue.delete(id);
    return list;
  }

  function matchProjectId(targetCwd) {
    if (targetCwd) {
      const want = path.resolve(targetCwd).toLowerCase();
      for (const reg of registered.values()) {
        if (!reg.projectId) continue;
        const dirs = [reg.cwd, ...(reg.workspacePaths || [])].filter(Boolean);
        if (dirs.some((d) => {
          try {
            const p = path.resolve(d).toLowerCase();
            return p === want || want.startsWith(p + path.sep) || p.startsWith(want + path.sep);
          } catch { return false; }
        })) return reg.projectId;
      }
    }
    let newest = null;
    for (const reg of registered.values()) {
      if (reg.projectId && (!newest || reg.updatedAt > newest.updatedAt)) newest = reg;
    }
    return newest ? newest.projectId : '';
  }

  function spawnCliTurn({ id, prompt, runCwd, modelId, effort, titleText }) {
    const exe = cliExe();
    if (!exe) return Promise.reject(fail(503, 'Antigravity CLI (agy) is not installed.'));
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (k.startsWith('CUFF_')) delete env[k];
    env.CUFF_FROM_BRIDGE = '1';
    const effectiveCwd = runCwd && fs.existsSync(runCwd) ? runCwd : cwd;
    const wireModel = lsModelId(modelId, effort);
    const args = ['-p', prompt, '--output-format', 'stream-json'];
    if (id) args.push('--conversation', id);
    if (wireModel) args.push('--model', wireModel);

    return new Promise((resolve, reject) => {
      let settled = false;
      let runId = id || '';
      let errBuf = '';
      const record = { child: null, started: Date.now(), cwd: effectiveCwd, title: oneLine(titleText || '').slice(0, 80) };
      const child = spawn(exe, args, {
        cwd: effectiveCwd,
        env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      record.child = child;
      if (runId) {
        cliRuns.set(runId, record);
        cliSessions.add(runId);
      }

      const initTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          if (runId) resolve(runId);
          else {
            try { child.kill(); } catch {}
            reject(fail(504, 'Antigravity CLI did not start in time.'));
          }
        }
      }, 25_000);
      initTimer.unref();

      const bindId = (cid, initData) => {
        if (!UUID_RE.test(cid || '')) return;
        if (runId && runId !== cid && cliRuns.get(runId) === record) cliRuns.delete(runId);
        runId = cid;
        cliRuns.set(runId, record);
        cliSessions.add(runId);
        const prev = registered.get(runId) || {};
        registered.set(runId, {
          ...prev,
          cwd: (initData && initData.cwd) || prev.cwd || effectiveCwd,
          modelName: (initData && initData.model) || prev.modelName || wireModel,
          updatedAt: Date.now(),
        });
        if (!settled) {
          settled = true;
          clearTimeout(initTimer);
          resolve(runId);
        }
      };

      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        if (!line.trim()) return;
        let ev;
        try { ev = JSON.parse(line); } catch { return; }
        const cid = ev.conversation_id || ev.result?.conversation_id || ev.step_update?.conversation_id || '';
        if (ev.event === 'init' && cid) bindId(cid, ev.init);
        else if (cid && !settled) bindId(cid, null);
      });

      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (d) => { if (errBuf.length < 4096) errBuf += d; });

      child.on('error', (err) => {
        clearTimeout(initTimer);
        if (runId && cliRuns.get(runId) === record) cliRuns.delete(runId);
        if (!settled) {
          settled = true;
          reject(fail(503, 'Could not run agy CLI: ' + err.message));
        }
      });

      child.on('exit', (code) => {
        clearTimeout(initTimer);
        if (runId && cliRuns.get(runId) === record) cliRuns.delete(runId);
        lsCache.expires = 0;
        if (!settled) {
          settled = true;
          if (runId && code === 0) resolve(runId);
          else reject(fail(502, 'Antigravity CLI exited with code ' + code + (errBuf ? ': ' + oneLine(errBuf).slice(0, 240) : '')));
          return;
        }
        if (runId) {
          setTimeout(() => {
            reply(runId, record.started - 1000).then((note) => {
              if (note) notify({ project, session: runId, ...note });
            }).catch(() => {});
          }, 250).unref();
        }
      });

      // When resuming a known conversation ID, we can return immediately once spawned,
      // or wait briefly for init; waiting for init (fast) confirms the CLI accepted the resume.
    });
  }

  function sendViaAgentApi(id, content) {
    if (!ls) return Promise.reject(fail(503, 'Antigravity language server is not connected.'));
    if (!agentapiExe) return Promise.reject(fail(503, 'Antigravity agentapi executable is not available.'));
    const env = {
      PATH: process.env.PATH || '',
      SYSTEMROOT: process.env.SYSTEMROOT || '',
      TEMP: process.env.TEMP || '',
      TMP: process.env.TMP || '',
      USERPROFILE: process.env.USERPROFILE || os.homedir(),
      HOME: process.env.HOME || os.homedir(),
      ANTIGRAVITY_LS_ADDRESS: ls.raw,
      ANTIGRAVITY_CSRF_TOKEN: ls.csrfToken,
    };
    return new Promise((resolve, reject) => {
      execFile(agentapiExe, ['agentapi', 'send-message', id, content], { env, windowsHide: true, timeout: 15_000 }, (err, stdout, stderr) => {
        let parsed = {};
        try { parsed = JSON.parse(String(stdout || '{}')); } catch {}
        if (parsed.error) return reject(fail(502, 'Antigravity: ' + oneLine(parsed.error).slice(0, 300)));
        if (err) return reject(fail(502, 'Antigravity send-message failed: ' + oneLine(stderr || err.message).slice(0, 300)));
        lsCache.expires = 0;
        resolve(id);
      });
    });
  }

  async function send(id, text, mark = WATCH_MARK, { startCwd } = {}) {
    const clean = String(text || '').trim();
    if (!clean) throw fail(400, 'Empty message');
    const marked = mark ? mark + '\n' + clean : clean;

    if (!id) {
      // Default ('auto'): prefer Antigravity Desktop App when connected (new chats appear live in the App
      // sidebar and take multi-turn follow-ups via agentapi send-message), else use agy CLI.
      const preferApp = backend === 'app' || (backend !== 'cli' && !!ls);
      if (preferApp && ls) {
        const projectId = matchProjectId(startCwd);
        const requestedModel = lsModelId(defaultModel, defaultEffort);
        const makeBody = (m) => ({
          ...(m && { model: m }),
          tags: ['cuff-code'],
          prompt: [{ text: marked }],
          ...(projectId && { projectId }),
        });
        let res;
        try {
          res = await lsCall('CreateConversation', makeBody(requestedModel), 10_000);
        } catch (err) {
          if (requestedModel && /unknown model|invalid_argument/i.test(err.message || '')) {
            res = await lsCall('CreateConversation', makeBody(''), 10_000);
          } else {
            throw err;
          }
        }
        const conv = res.conversation || res;
        if (!conv || !conv.id) throw fail(502, 'Antigravity did not return a conversation ID');
        lsCache.expires = 0;
        return conv.id;
      }
      if (hasCli()) {
        return await spawnCliTurn({
          id: '',
          prompt: marked,
          runCwd: startCwd || cwd,
          modelId: defaultModel,
          effort: defaultEffort,
          titleText: clean,
        });
      }
      throw fail(503, 'Antigravity is not connected. Open Antigravity with the Cuff Code plugin enabled, or install the agy CLI.');
    }

    const { live, source, reg } = await resolveConversation(id);
    if (cliRuns.has(id)) throw fail(409, 'Antigravity is working');

    // A CLI conversation supports direct multi-turn resume via `agy -p --conversation <id>`.
    if (source === 'cli' || (!live && cliSessions.has(id))) {
      if (!hasCli()) throw fail(503, 'Antigravity CLI (agy) is not available to resume this CLI conversation.');
      const pref = prefs[id];
      return await spawnCliTurn({
        id,
        prompt: marked,
        runCwd: reg?.cwd || reg?.workspacePaths?.[0] || startCwd || cwd,
        modelId: pref?.model || '',
        effort: pref?.effort || '',
        titleText: clean,
      });
    }

    // An Antigravity Desktop App conversation: wake and deliver directly via official `agentapi send-message`
    // (works whether the conversation is idle or running).
    if (ls && agentapiExe) {
      return await sendViaAgentApi(id, marked);
    }

    // Fallback when agentapi executable isn't registered: deliver via hook inbox while a turn is active.
    const runState = live?.state?.runState || '';
    const runningInApp = runState === 'RUN_STATE_RUNNING' || (reg && Date.now() - reg.updatedAt < ACTIVE_HOOK_WINDOW_MS && runState !== 'RUN_STATE_IDLE');
    if (runningInApp) {
      enqueueInbox(id, marked);
      return id;
    }

    throw fail(409, 'This Antigravity App conversation is idle and agentapi is not connected. Open Antigravity with the Cuff Code plugin enabled, or start a new chat.');
  }

  async function stop(id, from = '', queueOnly = false) {
    await resolveConversation(id);
    if (queueOnly) {
      inboxQueue.delete(id);
      return { ok: true };
    }
    const run = cliRuns.get(id);
    if (run && run.child) {
      try { run.child.kill('SIGINT'); } catch {}
      return { ok: true };
    }
    if (!from) {
      const { live } = await resolveConversation(id);
      if (live?.state?.runState === 'RUN_STATE_RUNNING' || inboxCount(id) > 0) {
        inboxQueue.delete(id);
        pendingStops.add(id);
        return { ok: true };
      }
    }
    throw fail(409, 'No bridge Antigravity turn to stop');
  }

  async function reply(id, since = 0) {
    const h = await history(id, 6);
    if (h.ask && h.askedAt > since) return { time: h.askedAt, text: 'Question: ' + h.ask.slice(0, 220) };
    if (h.busy) return null;
    const last = h.messages.filter((m) => m.role === 'assistant' && m.text).pop();
    if (last && last.time > since) return { time: last.time, text: oneLine(last.text).slice(0, 240) };
    return null;
  }

  async function usage(id, maxAge = USAGE_TTL_MS) {
    let context = -1;
    if (id) {
      const { file } = await resolveConversation(id);
      if (file) context = parseTranscript(file, 4).context;
    }
    const figures = await fetchCliUsage(maxAge);
    return { account: project, ...figures, context };
  }

  async function account(setup = false) {
    const connected = !!ls;
    const disk = listFromDisk().length > 0;
    const cli = hasCli();
    if (!connected && !disk && !cli && !setup) return null;
    const figures = cli ? await fetchCliUsage() : { weekly: -1, fiveHour: -1, resets: 0, fiveResets: 0, at: 0 };
    return {
      id: project,
      provider: 'antigravity',
      name,
      email: process.env.CUFF_ANTIGRAVITY_EMAIL || '',
      plan: cli && connected ? 'App + CLI' : cli ? 'CLI' : connected ? 'App' : 'Transcripts',
      workspace: '',
      connected,
      cli,
      usage: figures,
    };
  }

  function register(body = {}) {
    if (!body || typeof body !== 'object') throw fail(400, 'Bad registration');
    if (body.address && body.csrfToken) {
      const parsed = parseLoopbackAddress(body.address);
      if (!parsed) throw fail(400, 'Antigravity address must be loopback');
      const token = String(body.csrfToken).trim();
      if (!token || token.length > 512) throw fail(400, 'Bad CSRF token');
      ls = { ...parsed, csrfToken: token, updatedAt: Date.now() };
      lsCache.expires = 0;
    }
    if (typeof body.appDataDir === 'string' && body.appDataDir.trim() && fs.existsSync(body.appDataDir.trim())) {
      rootDir = body.appDataDir.trim();
    }
    if (isAllowedAgentApiExe(body.agentapiExe)) {
      agentapiExe = body.agentapiExe.trim();
    }
    const convId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
    if (UUID_RE.test(convId)) {
      const prev = registered.get(convId) || {};
      const next = {
        cwd: typeof body.cwd === 'string' && body.cwd ? body.cwd : prev.cwd || '',
        workspacePaths: Array.isArray(body.workspacePaths) ? body.workspacePaths.filter((p) => typeof p === 'string').slice(0, 8) : prev.workspacePaths || [],
        projectId: typeof body.projectId === 'string' && body.projectId ? body.projectId : prev.projectId || '',
        transcriptPath: typeof body.transcriptPath === 'string' && body.transcriptPath ? body.transcriptPath : prev.transcriptPath || '',
        modelName: typeof body.modelName === 'string' && body.modelName ? body.modelName : prev.modelName || '',
        updatedAt: Date.now(),
      };
      if (registered.size >= 500 && !registered.has(convId)) {
        registered.delete(registered.keys().next().value);
      }
      registered.set(convId, next);
    }
    return { ok: true, connected: !!ls };
  }

  function inboxHandle(body = {}) {
    if (!body || typeof body !== 'object') throw fail(400, 'Bad inbox request');
    const convId = typeof body.conversationId === 'string' ? body.conversationId.trim() : '';
    if (!UUID_RE.test(convId)) throw fail(400, 'Bad conversationId');
    if (body.op === 'take') {
      const stopRequested = pendingStops.delete(convId);
      const messages = takeInbox(convId);
      return { stop: stopRequested, messages };
    }
    if (body.op === 'peek') {
      return { stop: pendingStops.has(convId), count: inboxCount(convId) };
    }
    throw fail(400, 'Unknown inbox operation');
  }

  return {
    project,
    name,
    account,
    sessions,
    details,
    history,
    helpers,
    helper,
    question,
    tasks,
    model,
    setModel,
    rename,
    send,
    stop,
    reply,
    usage,
    register,
    inboxHandle,
    startRelay: (text, mark, startCwd) => send('', text, mark, { startCwd }),
    connected: () => !!ls,
  };
}

module.exports = {
  PROJECT,
  GEMINI_MODELS,
  isAntigravity,
  lsModelId,
  parseModel,
  parseAgyUsage,
  resolveAgyBin,
  isAllowedAgentApiExe,
  extractRelayedSystemMessage,
  parseTranscript,
  cleanUserInput,
  parseLoopbackAddress,
  create,
};

'use strict';

// Installed into <state>/antigravity-plugin/hook.js by bridge/antigravity-plugin.js.
// Communicates only with the local Cuff Code bridge on 127.0.0.1 over pinned HTTPS
// using the local state directory's token and certificate. Always emits strict
// protojson-compatible JSON on stdout and fails open so Antigravity turns are never broken.
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { X509Certificate } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolveStateDir() {
  if (process.env.CUFF_ANTIGRAVITY_HOOK_STATE) return path.resolve(process.env.CUFF_ANTIGRAVITY_HOOK_STATE);
  return path.dirname(__dirname);
}

function readStateFile(state, name) {
  return fs.readFileSync(path.join(state, name), 'utf8').trim();
}

function bridgePort(state) {
  try {
    const cfg = JSON.parse(readStateFile(state, 'config.json').replace(/^\uFEFF/, ''));
    const p = Number(cfg.CUFF_PORT || 8477);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  } catch {}
  return 8477;
}

function bridgePost(state, routePath, body, timeoutMs = 2500) {
  const port = bridgePort(state);
  const ca = readStateFile(state, 'tls-cert.pem');
  const tok = readStateFile(state, 'token');
  const expected = new X509Certificate(ca).raw;
  const payload = Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = https.request({
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: routePath,
      ca,
      checkServerIdentity: (_, peer) => (peer.raw.equals(expected) ? undefined : new Error('Certificate mismatch')),
      headers: {
        Authorization: 'Bearer ' + tok,
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
      },
      timeout: timeoutMs,
    }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { if (raw.length < 1024 * 1024) raw += chunk; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error('HTTP ' + res.statusCode));
        try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.end(payload);
  });
}

async function readStdin(maxBytes = 2 * 1024 * 1024) {
  if (process.stdin.isTTY) return {};
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    if (raw.length + chunk.length > maxBytes) return {};
    raw += chunk;
  }
  try { return JSON.parse(raw || '{}'); } catch { return {}; }
}

function registrationPayload(input) {
  return {
    address: process.env.ANTIGRAVITY_LS_ADDRESS || '',
    csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN || '',
    agentapiExe: process.env.ANTIGRAVITY_AGENTAPI_EXE || '',
    appDataDir: process.env.ANTIGRAVITY_APP_DATA_DIR || '',
    projectId: process.env.ANTIGRAVITY_PROJECT_ID || '',
    conversationId: input.conversationId || process.env.ANTIGRAVITY_CONVERSATION_ID || '',
    cwd: typeof input.cwd === 'string' ? input.cwd : '',
    workspacePaths: Array.isArray(input.workspacePaths) ? input.workspacePaths : [],
    transcriptPath: typeof input.transcriptPath === 'string' ? input.transcriptPath : '',
    modelName: typeof input.modelName === 'string' ? input.modelName : '',
  };
}

function ensureBridgeStarted(state, startScript) {
  if (!startScript || !fs.existsSync(startScript)) return;
  try {
    execFileSync(process.execPath, [startScript], {
      cwd: state,
      env: { ...process.env, CUFF_STATE_DIR: state },
      stdio: ['ignore', 'ignore', 'ignore'],
      windowsHide: true,
      timeout: 15_000,
    });
  } catch {}
}

async function runHook(eventName, input, { state = resolveStateDir(), startScript = '' } = {}) {
  if (process.env.CUFF_FROM_BRIDGE === '1') return {};
  const reg = registrationPayload(input);
  const convId = reg.conversationId;

  if (eventName === 'session-start') {
    try {
      await bridgePost(state, '/api/antigravity/register', reg, 1500);
    } catch {
      ensureBridgeStarted(state, startScript);
      await bridgePost(state, '/api/antigravity/register', reg, 2500).catch(() => {});
    }
    return {};
  }

  if (eventName === 'pre-invocation') {
    await bridgePost(state, '/api/antigravity/register', reg, 1200).catch(() => {});
    if (!UUID_RE.test(convId)) return {};
    const res = await bridgePost(state, '/api/antigravity/inbox', { op: 'take', conversationId: convId }, 1500).catch(() => null);
    if (!res) return {};
    if (res.stop) {
      return {
        terminationBehavior: 'terminate',
        injectSteps: [{ errorMessage: { userMessage: 'Turn stopped from Cuff Code.' } }],
      };
    }
    if (Array.isArray(res.messages) && res.messages.length) {
      return {
        injectSteps: res.messages
          .filter((m) => m && typeof m.text === 'string' && m.text.trim())
          .map((m) => ({ userMessage: m.text })),
      };
    }
    return {};
  }

  if (eventName === 'stop') {
    if (input.terminationReason && input.terminationReason !== 'NO_TOOL_CALL') return {};
    if (!UUID_RE.test(convId)) return {};
    const res = await bridgePost(state, '/api/antigravity/inbox', { op: 'take', conversationId: convId }, 1500).catch(() => null);
    if (!res || !Array.isArray(res.messages) || !res.messages.length) return {};
    const combined = res.messages
      .filter((m) => m && typeof m.text === 'string' && m.text.trim())
      .map((m) => m.text)
      .join('\n\n');
    if (!combined) return {};
    return { decision: 'continue', reason: combined };
  }

  return {};
}

if (require.main === module) {
  const eventName = process.argv[2] || '';
  const startScript = process.argv[3] || '';
  readStdin()
    .then((input) => runHook(eventName, input, { startScript }))
    .then((out) => { console.log(JSON.stringify(out || {})); })
    .catch(() => { console.log('{}'); });
}

module.exports = { runHook, registrationPayload, bridgePost };

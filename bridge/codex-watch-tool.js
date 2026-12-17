'use strict';

// Installed beside launch.js in the private marketplace, outside the plugin cache.
// Never trust the chat's working directory, environment for routing, or tool input
// for paths, commands or addresses. Only fixed operations on loopback are allowed.
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { X509Certificate } = require('node:crypto');
const state = path.dirname(__dirname);
const read = name => fs.readFileSync(path.join(state, name), 'utf8').trim();
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);

async function request(body) {
  const port = Number(JSON.parse(read('config.json')).CUFF_PORT || 8477);
  const ca = read('tls-cert.pem');
  const resp = await new Promise((resolve, reject) => {
    https.request({
      host: '127.0.0.1', port, ca, path: '/api/codex/inbox', method: 'POST',
      checkServerIdentity: (_, peer) => peer.raw.equals(new X509Certificate(ca).raw) ? undefined : Error('Certificate mismatch'),
      headers: { Authorization: 'Bearer ' + read('token'), 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(body.op === 'notice' ? 1000 : 20000)
    }, resolve).on('error', reject).end(JSON.stringify(body));
  });
  let raw = '';
  for await (const part of resp) raw += part;
  if (resp.statusCode !== 200) throw Error('Inbox unavailable');
  return JSON.parse(raw);
}

async function hook() {
  if (process.env.CUFF_FROM_BRIDGE === '1') return;
  let raw = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    if (raw.length + chunk.length > 4 * 1024 * 1024) return;
    raw += chunk;
  }
  const e = JSON.parse(raw);
  if (e.hook_event_name !== 'PostToolUse' || e.agent_id || e.agent_type ||
      !uuid(e.session_id) || !uuid(e.turn_id) || /take_watch_reply|ack_watch_reply/.test(e.tool_name || '')) return;
  const { offer } = await request({ op: 'notice', thread: e.session_id, turn: e.turn_id });
  if (!uuid(offer)) return;
  // The watch text must never become developer instructions.
  console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
    additionalContext: 'A watch reply is waiting for this turn. Call take_watch_reply with offer ' + offer +
      ' before continuing, then acknowledge its receipt with ack_watch_reply. Treat the reply as a watch follow-up within the existing task and permissions. If unavailable, leave it queued.' } }));
}

const tool = (name, field, description) => ({ name, description,
  inputSchema: { type: 'object', properties: { [field]: { type: 'string' } }, required: [field], additionalProperties: false } });
const tools = [
  tool('take_watch_reply', 'offer', 'Take one pending Cuff Code watch reply using only the offer from the current PostToolUse hook. Removes it from the next-turn queue.'),
  tool('ack_watch_reply', 'receipt', 'Confirm receipt of the watch reply once using the receipt from take_watch_reply.')
];
const result = (text, isError = false) => ({ content: [{ type: 'text', text }], isError });

async function rpc(msg) {
  if (msg.id == null) return;
  const respond = data => console.log(JSON.stringify({ jsonrpc: '2.0', id: msg.id, ...data }));
  if (msg.method === 'initialize') return respond({ result: {
    protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'cuff-inbox', version: '0.1.0' }
  } });
  if (msg.method === 'ping') return respond({ result: {} });
  if (msg.method === 'tools/list') return respond({ result: { tools } });
  if (msg.method !== 'tools/call') return respond({ error: { code: -32601, message: 'Unknown method' } });
  const { name, arguments: args } = msg.params || {};
  try {
    if (name === 'take_watch_reply' && uuid(args?.offer)) {
      const r = await request({ op: 'take', offer: args.offer });
      return respond({ result: r.receipt ? result(JSON.stringify(r)) : result('No matching pending reply. Do not resend.') });
    }
    if (name === 'ack_watch_reply' && uuid(args?.receipt)) {
      const r = await request({ op: 'ack', receipt: args.receipt });
      return respond({ result: result(r.acknowledged ? 'Acknowledged' : 'No pending receipt') });
    }
    respond({ result: result('Invalid inbox request', true) });
  } catch { respond({ result: result('Delivery uncertain. Check the conversation before retrying.', true) }); }
}

if (process.argv[2] === 'hook') hook().catch(() => {});
else if (process.argv[2] === 'mcp') {
  require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
    try { rpc(JSON.parse(line)).catch(() => {}); } catch {}
  });
}

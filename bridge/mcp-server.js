#!/usr/bin/env node
'use strict';
// A remote MCP server over the bridge: lets Claude, ChatGPT or Codex read the chats
// this computer's bridge knows, on every account it is signed in to. It reads what the watch's lists and chats show
// (GETs on a fixed list). A client you approve with --write, while CUFF_MCP_WRITES is 1 in config.json, also gets
// write tools (send, answer, stop, and optionally start a session): each marked with the approved sender,
// never as typed by you, limited, logged, and shown on the watch's Updates page (see "the write tools" below).
//
// Off unless started: `node bridge/mcp-server.js` (see docs/MCP.md). It is a program of its own beside the
// bridge, which it reaches as the watch does (https held to the bridge's key, with the bridge's token after
// the bridge has proved it knows it); the bridge API never faces the internet.
//
// What faces the internet is this server, and only through OAuth 2.1 (authorization code with PKCE, dynamic
// client registration, rotating refresh tokens), as Claude's custom connectors need. A new client is let in
// only when you type, on its sign-in page, a one-time code made on this computer for that very page
// (`--approve <reference>`): anyone can register a client, nobody gets a token without you. Clients may send you
// back only to a registered connector callback (or http://localhost). Every token is kept as a hash.
//
//   node bridge/mcp-server.js                     run it
//   node bridge/mcp-server.js --approve [<ref>]   list the sign-ins waiting; make the code for one (one use)
//   ... --approve <ref> --write [--chatgpt | --codex | --antigravity | --gemini]  the same, with the write tools
//   node bridge/mcp-server.js --revoke            sign every client out, at once
//   node bridge/mcp-server.js --revoke <client>   sign one client out (its id, as --status shows it)
//   node bridge/mcp-server.js --status            the clients let in, and when each was last used
//
// Settings (environment, else the bridge's config.json): CUFF_MCP_URL (the public address, required, e.g.
// https://mcp.example.com), CUFF_MCP_HOST (127.0.0.1), CUFF_MCP_PORT (8479), CUFF_MCP_ORIGINS (more browser
// origins let in), CUFF_MCP_REDIRECT_URIS (more https addresses clients may send you back to),
// CUFF_MCP_CLIENT_IP_HEADER (behind a reverse proxy or tunnel: the header it puts the caller's address in, e.g.
// X-Forwarded-For, X-Real-IP, CF-Connecting-IP; only when nothing but that proxy can reach the port),
// CUFF_MCP_CERT and CUFF_MCP_KEY (a certificate for the public name, PEM files; without them a key of its own).
// CUFF_MCP_WRITES (config.json only, read at every call): 1 lets the write tools work for clients approved with them.
// How it is reached from the internet (a port forward, any reverse proxy or tunnel) is the user's choice: nothing
// here depends on one. https unless it listens on loopback only.

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { makePrivateDir } = require('./private-dir.js');
const { pinOf, KEY_FILE, CERT_FILE, ensure: ensureCert } = require('./tls-cert.js');
const { relayRefusal } = require('./chat-lines.js');

const STATE_DIR = process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
const MCP_DIR = path.join(STATE_DIR, 'mcp');
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'config.json'), 'utf8').replace(/^﻿/, '')); } catch {}
const setting = (k, d) => (process.env[k] !== undefined && process.env[k] !== '' ? process.env[k] : config[k] !== undefined && config[k] !== '' ? String(config[k]) : d);

const BRIDGE_PORT = Number(setting('CUFF_PORT', '8477'));
const HOST = setting('CUFF_MCP_HOST', '127.0.0.1');
const PORT = Number(setting('CUFF_MCP_PORT', '8479'));
const BASE = setting('CUFF_MCP_URL', '').replace(/\/+$/, '');
const RESOURCE = BASE + '/mcp';
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim(); } catch { return '0.0.0'; } })();

const MIN = 60 * 1000;
const ACCESS_MS = 60 * MIN;
const REFRESH_MS = 30 * 24 * 60 * MIN;
const CODE_MS = 2 * MIN; // an authorization code
const PENDING_MS = 10 * MIN; // a sign-in page left open, and the approval code made for it
const APPROVAL_TRIES = 5; // wrong codes on one sign-in page before it ends
const MAX_PENDING = 100; // sign-in pages open at once (the oldest unapproved one goes to make room)
const PENDING_PER_CLIENT = 2; // a client's newest pages; older ones go
const MAX_UNAPPROVED_CLIENTS = 100;
const STALE_CLIENT_MS = 15 * MIN; // a client never approved, registered this long before its page: refused
const PENDING_PER_CALLER = 10; // sign-in pages one caller may hold open
const REFRESH_PER_HOUR = 10; // refreshes a client may make (one an hour is what a connector needs)
const CONNECTIONS_PER_ADDRESS = 16; // open at once from one address, when it faces the internet directly
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SCOPE = 'cuff.read';
// The write tools: given only to a client you approved with --write, and only while CUFF_MCP_WRITES is 1 in the
// bridge's config.json (read again at every call: set it to 0 and every write stops at once).
const WRITE_SCOPE = 'cuff.write';
const WRITES_PER_HOUR = 30;
// Where a client may send you back after sign-in, exactly: a registered connector callback, and a program on the device
// you sign in on (http://localhost or 127.0.0.1, any port and path: the MCP Inspector). CUFF_MCP_REDIRECT_URIS adds
// whole https addresses.
const CHATGPT_CALLBACK = 'https://chatgpt.com/connector_platform_oauth_redirect';
const ANTIGRAVITY_CALLBACK = 'https://antigravity.google/oauth-callback';
const relayName = (from) => from === 'codex' ? 'Codex' : from === 'chatgpt' ? 'ChatGPT' : from === 'antigravity' ? 'Antigravity' : from === 'gemini' ? 'Gemini' : 'Claude Duet';
const REDIRECT_URIS = [CHATGPT_CALLBACK, ANTIGRAVITY_CALLBACK, 'https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', ...setting('CUFF_MCP_REDIRECT_URIS', '').split(',').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s))];
// Who a caller is, for the per-caller limits: the address the connection comes from, which is the caller's own when
// the server faces the internet directly. Behind a reverse proxy or tunnel every connection comes from the proxy, so
// CUFF_MCP_CLIENT_IP_HEADER names the header the proxy puts the caller's address in (of X-Forwarded-For, the last
// entry: the one the proxy itself added). Only for a port nothing but the proxy can reach: anyone else could make the
// header up. Without either, every caller shares one limit.
const CLIENT_IP_HEADER = (() => {
  const h = setting('CUFF_MCP_CLIENT_IP_HEADER', '').trim().toLowerCase();
  return /^[a-z0-9-]{1,64}$/.test(h) ? h : '';
})();
// Limits on what is reachable before sign-in: [count, window] per caller, and for everyone together. A limit for
// everyone is only on failures (a wrong code, a bad token, no token), so nobody can use it to stop your own
// connector: a good grant or a good token is never refused. Opening sign-in pages and registering have no limit for
// everyone (that would be a switch to lock you out): what they make is bounded instead (MAX_PENDING, MAX_UNAPPROVED_CLIENTS).
const LIMITS = {
  register: { each: [10, 60 * MIN] },
  authorize: { each: [30, 10 * MIN] },
  approveFail: { each: [20, 10 * MIN], all: [200, 10 * MIN] },
  tokenFail: { each: [30, MIN], all: [300, MIN] },
  revoke: { each: [30, MIN], all: [300, MIN] },
  mcpFail: { each: [60, MIN], all: [600, MIN] },
  refused: { all: [10, MIN] }, // only how often a refusal is logged
};
const MAX_COUNTERS = 10000;

const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const token = (n = 32) => crypto.randomBytes(n).toString('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
// Text a client chose (its name): one line, no control or format characters (no bidi tricks), short.
const plain = (s, max) => String(s).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const SHORT = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const shortCode = (n) => { let c = ''; for (const b of crypto.randomBytes(n)) c += SHORT[b % 32]; return c; };

// ---------------------------------------------------------------- state
//
// This server is the only writer of store.json (clients, and the hashes of their tokens) and pending.json (the
// sign-in pages open, for --approve to list). The command line is the only writer of approvals.json (an approval
// code per sign-in page), revoked-at (--revoke: everything from before then is void) and revoked-clients.json
// (--revoke <client>: that client is void). So no write of one undoes the other's, and a revoke holds even against
// a store written back a moment later. An approval the server has
// used is kept void in memory (and a page's reference is not given out again while its approval could live).

const STORE_FILE = path.join(MCP_DIR, 'store.json');
const PENDING_FILE = path.join(MCP_DIR, 'pending.json');
const APPROVALS_FILE = path.join(MCP_DIR, 'approvals.json');
const REVOKED_FILE = path.join(MCP_DIR, 'revoked-at');
const REVOKED_CLIENTS_FILE = path.join(MCP_DIR, 'revoked-clients.json');

// Written whole and renamed into place. On Windows the rename fails while another program has the file open (a
// virus scanner, --status reading it): tried again a few times over a quarter of a second.
function writePrivate(file, data) {
  makePrivateDir(MCP_DIR);
  const tmp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(tmp, data, { mode: 0o600 });
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, file); return; } catch (e) {
      if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) { try { fs.unlinkSync(tmp); } catch {} throw e; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}
function readJson(file, fallback) {
  try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : fallback; } catch { return fallback; }
}
const emptyStore = () => ({ clients: Object.create(null), access: Object.create(null), refresh: Object.create(null), spent: Object.create(null), usedCodes: Object.create(null) });
function loadStore() {
  const s = readJson(STORE_FILE, {});
  const out = emptyStore();
  for (const k of Object.keys(out)) Object.assign(out[k], s[k] || {});
  return out;
}
// What --revoke voided, looked at once a second at most: [value] the time of the last --revoke of every client
// (0: never), [clients] the clients revoked one by one (id -> when), [key] both, to see a change by.
let revokedSeen = { at: 0, value: 0, clients: Object.create(null), key: '' };
function revoked() {
  if (Date.now() - revokedSeen.at < 1000) return revokedSeen;
  let value = 0;
  try { value = Number(fs.readFileSync(REVOKED_FILE, 'utf8').trim()) || 0; } catch {}
  const clients = Object.assign(Object.create(null), readJson(REVOKED_CLIENTS_FILE, {}));
  revokedSeen = { at: Date.now(), value, clients, key: value + '|' + Object.keys(clients).sort().join(',') };
  return revokedSeen;
}
const revokedAt = () => revoked().value;
// Drops what has expired, what a revoke voided, tokens of clients that are gone, and old or surplus registrations
// nobody finished. A client you approved is never pushed out by registrations (anyone can register).
function prune(s, now = Date.now()) {
  const { value: cut, clients: gone } = revoked();
  for (const [id, c] of Object.entries(s.clients)) {
    if (c.created < cut || own(gone, id)) delete s.clients[id];
    else if (!c.approved && now - c.created > 24 * 60 * MIN) delete s.clients[id];
  }
  // Too many registrations nobody finished: one goes from the caller who holds the most, its oldest first. Never one a
  // sign-in page is open for (yours, while you run --approve): a flood can't push that out.
  const open = new Set([...pending.values()].map((p) => p.client));
  let spare = Object.keys(s.clients).filter((id) => !s.clients[id].approved && !open.has(id));
  let extra = Object.keys(s.clients).filter((id) => !s.clients[id].approved).length - MAX_UNAPPROVED_CLIENTS;
  for (; extra > 0 && spare.length; extra--) {
    const gone = mostHeld(spare.map((id) => ({ key: id, by: s.clients[id].by || '', at: s.clients[id].created })));
    delete s.clients[gone];
    spare = spare.filter((id) => id !== gone);
  }
  for (const k of ['access', 'refresh', 'spent', 'usedCodes']) {
    for (const [h, t] of Object.entries(s[k])) if (t.exp < now || (t.iat || 0) < cut || !own(s.clients, t.client)) delete s[k][h];
  }
  return s;
}
// Of [items] ({ key, by, at }), the oldest of the caller who has the most: what goes when there is no room, so one
// caller's flood pushes out its own, not someone else's.
function mostHeld(items) {
  const n = new Map();
  for (const i of items) n.set(i.by, (n.get(i.by) || 0) + 1);
  const top = [...n].sort((a, b) => b[1] - a[1])[0][0];
  return items.filter((i) => i.by === top).sort((a, b) => a.at - b.at)[0].key;
}
// The store, held in memory (every request reads it; only changes are written).
let store = null;
let storeCut = null; // the revokes the store was last pruned for
function db() {
  if (!store) store = loadStore();
  const cut = revoked().key;
  if (cut !== storeCut) { storeCut = cut; prune(store); }
  return store;
}
// The store as it is now, written; [undo] puts memory back as it was when the write fails, so what the client is
// told and what is kept never part (a token answered as failed must not have been rotated).
function save(undo) {
  try { writePrivate(STORE_FILE, JSON.stringify(prune(db()))); } catch (e) {
    if (undo) undo();
    throw e;
  }
}
// Writes that may wait a moment (a registration, a page opened, when a client was last used): many in a burst are
// one write.
const later = new Map(); // what -> timer
function soon(what, fn) {
  if (later.has(what)) return;
  later.set(what, setTimeout(() => { later.delete(what); try { fn(); } catch (e) { console.error(e.message); } }, 200));
}

// The sign-in pages open, as --approve lists them: their short reference, the client's name, where it sends you
// back, when the client registered and when the page was opened. Never the page's own secret id.
function savePending() {
  soon('pending', () => {
    const s = db();
    const list = [...pending.values()].map((p) => {
      const c = own(s.clients, p.client) ? s.clients[p.client] : {};
      return { ref: p.ref, client: c.name || '', registered: c.created || 0, again: !!c.approved, back: p.redirect, at: p.at, exp: p.exp };
    });
    writePrivate(PENDING_FILE, JSON.stringify({ pending: list }));
  });
}
// An approval code for one sign-in page (its ref), made by --approve: kept as a hash, for that page only. One the
// server has used or ended stays void in memory until it would have expired anyway.
const voided = new Map(); // ref -> until
function approvalFor(ref) {
  if ((voided.get(ref) || 0) > Date.now()) return null;
  const a = readJson(APPROVALS_FILE, {});
  const e = own(a, ref) ? a[ref] : null;
  return e && e.exp > Date.now() && typeof e.hash === 'string' ? e : null;
}
function voidApproval(ref, until) { voided.set(ref, until); }
// A reference no live page has, and none whose approval could still be about.
function newRef() {
  const now = Date.now();
  for (const [r, until] of voided) if (until < now) voided.delete(r);
  const taken = new Set([...pending.values()].map((p) => p.ref));
  let ref;
  do ref = shortCode(4); while (taken.has(ref) || voided.has(ref));
  return ref;
}

// The command line's --approve: lists the sign-in pages open, and makes the code for the one named.
function approveCommand(ref, write = false, chatgpt = false, codex = false, antigravity = false, gemini = false) {
  const now = Date.now();
  const open = ((readJson(PENDING_FILE, {}).pending) || []).filter((p) => p && p.exp > now && typeof p.ref === 'string');
  const ago = (t) => { const m = Math.max(0, Math.round((now - t) / 60000)); return m < 1 ? 'just now' : m < 120 ? m + ' min ago' : Math.round(m / 60) + ' h ago'; };
  const show = (p) => `  ${p.ref}  ${plain(p.client, 60) || 'An MCP client'} (a name it chose), sends you back to ${plain(p.back, 120)}\n        page opened ${ago(p.at)}; ${p.again ? 'a client you approved before' : 'client registered ' + ago(p.registered)}`;
  if (!open.length) return { ok: false, text: 'No sign-in is waiting. Start one from the client (add the connector, or Connect), then run this again.' };
  const want = String(ref || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const p = want ? open.find((x) => x.ref === want) : null;
  if (!p) {
    return { ok: false, text: (want ? 'No sign-in ' + want + ' is waiting. ' : '') + 'The sign-ins waiting:\n' + open.map(show).join('\n') + '\n\nApprove only the one whose reference your own sign-in page shows: node bridge/mcp-server.js --approve <reference>' };
  }
  const code = shortCode(10);
  const a = readJson(APPROVALS_FILE, {});
  for (const [k, v] of Object.entries(a)) if (!v || v.exp < now) delete a[k];
  const from = chatgpt || p.back === CHATGPT_CALLBACK ? 'chatgpt' : codex ? 'codex' : antigravity || p.back === ANTIGRAVITY_CALLBACK ? 'antigravity' : gemini ? 'gemini' : 'duet';
  a[p.ref] = { hash: sha(code), exp: p.exp, ...(write && { write: true, from }) };
  writePrivate(APPROVALS_FILE, JSON.stringify(a));
  const what = write
    ? '\nWith the write tools: it may ' + (startsOn() ? 'start sessions, ' : '') + 'send messages to your sessions and projects, answer their question cards and stop their turns (marked as relayed by ' + relayName(from) + ', at most ' + WRITES_PER_HOUR + ' an hour), while CUFF_MCP_WRITES is 1 in config.json' + (writesOn() ? '.' : ' (it is not, now: until you set it, it can only read).') + '\n'
    : '\nRead-only (approve with --write to give it the write tools too).\n';
  return { ok: true, text: 'Sign-in ' + p.ref + ':\n' + show(p) + '\n' + what + '\nCheck that your sign-in page shows ' + p.ref + ' and that you started it yourself. Then type this on it (one use, works for ' + p.ref + ' only):\n\n  ' + code.slice(0, 5) + '-' + code.slice(5) + '\n' + (open.length > 1 ? '\nOther sign-ins are waiting too. If you did not start them, someone else did: do not approve them.\n' : '') };
}


// ---------------------------------------------------------------- the bridge, reached as the watch reaches it

function bridgeToken() { return fs.readFileSync(path.join(STATE_DIR, 'token'), 'utf8').trim(); }
function pinned() {
  const cert = fs.readFileSync(path.join(STATE_DIR, CERT_FILE), 'utf8');
  const pin = pinOf(new crypto.X509Certificate(cert));
  return { ca: cert, checkServerIdentity: (h, c) => (pinOf(new crypto.X509Certificate(c.raw)) === pin ? undefined : new Error('not the bridge\'s key')) };
}
// Where the bridge listens on this computer: 127.0.0.1, and its own address when CUFF_HOST names one (the first
// that answers is kept). The token goes only to the bridge's own key: the pin is checked in the TLS handshake,
// before a byte of the request is sent, so a program that took the port while the bridge was down gets nothing.
const BRIDGE_HOSTS = [...new Set(['127.0.0.1', setting('CUFF_HOST', '')].filter((h) => /^[0-9.]+$|^[0-9a-f:]+$/i.test(h) && h !== '0.0.0.0'))];
let bridgeHost = BRIDGE_HOSTS[0];
async function bridgeAsk(method, pathAndQuery, tok, body) {
  let last;
  for (const host of [bridgeHost, ...BRIDGE_HOSTS.filter((h) => h !== bridgeHost)]) {
    try {
      const r = await bridgeAt(host, method, pathAndQuery, tok, body);
      bridgeHost = host;
      return r;
    } catch (e) {
      last = e;
      if (!e.refused) throw e; // refused: nothing was sent, so trying the next address can't send twice
    }
  }
  throw last;
}
function bridgeAt(host, method, pathAndQuery, tok, body, timeout = 120000) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const headers = { Authorization: 'Bearer ' + tok, ...(data && { 'Content-Type': 'application/json', 'Content-Length': data.length }) };
    const req = https.request({ host, port: BRIDGE_PORT, method, path: pathAndQuery, timeout, headers, ...pinned() }, (res) => {
      let out = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { if (out.length < 8 * 1024 * 1024) out += d; });
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(out); } catch {}
        if (res.statusCode !== 200) reject(new Error('The bridge said ' + res.statusCode + (j.error ? ': ' + j.error : '')));
        else resolve(j);
      });
    });
    req.on('error', (e) => reject(Object.assign(new Error(e.code === 'ECONNREFUSED' ? 'The bridge is not running.' : /pinned|bridge's key/.test(e.message) ? 'Something other than the bridge is on its port.' : 'The bridge is not reachable.'), { refused: e.code === 'ECONNREFUSED' })));
    req.on('timeout', () => req.destroy(new Error('timed out')));
    req.end(data || undefined);
  });
}

// The only requests this server makes of the bridge: reads the watch makes, and (the write tools) the writes
// below, each marked with its approved relay sender, never as typed on the
// watch. Nothing that renames, archives or changes a setting is on either list.
const READS = new Set(['/api/home', '/api/sessions', '/api/messages', '/api/details', '/api/tasks', '/api/project', '/api/projects', '/api/usage']);
const WRITES = new Set(['/api/relay/start', '/api/send', '/api/cloud/send', '/api/project/answer', '/api/stop']);
async function bridge(route, params = {}) {
  if (!READS.has(route)) throw new Error('not a read');
  const q = new URLSearchParams();
  if (route === '/api/home') q.set('includeClaudeRuns', '1');
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return bridgeAsk('GET', route + (q.toString() ? '?' + q : ''), bridgeToken());
}
async function bridgeWrite(route, body, from) {
  if (!WRITES.has(route)) throw new Error('not a write');
  return bridgeAsk('POST', route, bridgeToken(), { ...body, from });
}

// ---------------------------------------------------------------- the tools

const ID = { type: 'string', maxLength: 300 };
const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const rw = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const tools = [
  {
    name: 'list_accounts',
    description: 'The Claude, ChatGPT/Codex and Google Antigravity accounts the Cuff Code bridge is signed in to, with each one\'s weekly usage (percent) and when it resets. "app" marks the account the Claude desktop app is on.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const home = await bridge('/api/home');
      return { accounts: (home.accounts || []).map((a) => ({ id: a.id, name: a.name, email: a.email, provider: a.provider || 'claude', plan: a.plan, workspace: a.workspace, app: !!a.app, usage: a.usage })) };
    },
  },
  {
    name: 'list_sessions',
    description: 'Recent Claude Code, Codex or Antigravity sessions on this computer (up to 40, newest first), on every account, with whether each is working, waiting on a question or a permission prompt, and which account it runs on. Filter by account (id, name, email, "OpenAI", or "Google"/"Antigravity"/"Gemini").',
    inputSchema: { type: 'object', properties: { account: { ...ID, description: 'Account id, name or email' } }, additionalProperties: false },
    async run({ account }) {
      const home = await bridge('/api/home');
      const sessions = await Promise.all((home.sessions || []).map(async (s) => {
        let d = {};
        try { d = await bridge('/api/details', { project: s.project, session: s.id }); } catch {}
        return { project: s.project, session: s.id, title: s.title, updated: iso(s.updated), busy: !!s.busy, asking: !!s.asking, permission: !!s.permission, threads: s.threads || 0, helpers: s.helpers || 0, account: d.account || '', accountId: d.accountId, model: d.model, effort: d.effort, runs: d.runs || '', folder: d.folder || '' };
      }));
      const want = String(account || '').toLowerCase();
      const acct = want ? (home.accounts || []).find((a) => [a.id, a.name, a.email].some((v) => String(v || '').toLowerCase() === want)) : null;
      const names = acct ? [acct.email, acct.name].filter(Boolean).map((v) => v.toLowerCase()) : [want];
      return { sessions: want ? sessions.filter(s => s.accountId
        ? (want === 'openai' && /^openai\.codex(?:\.|$)/i.test(s.accountId))
          || ((want === 'google' || want === 'antigravity' || want === 'gemini') && /^google\.antigravity(?:\.|$)/i.test(s.accountId))
          || s.accountId.toLowerCase() === want || s.account.toLowerCase() === want || acct?.id === s.accountId
        : !acct?.provider && names.includes(s.account.toLowerCase())) : sessions };
    },
  },
  {
    name: 'list_folders',
    description: 'The folders on this computer that have Claude Code, Codex or Antigravity sessions, with how many each has. Use list_folder_sessions for one folder\'s sessions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const r = await bridge('/api/projects');
      return { folders: (r.projects || []).map((p) => ({ project: p.id, provider: /^openai\.codex(?:\.|$)/.test(p.id) ? 'codex' : /^google\.antigravity(?:\.|$)/.test(p.id) ? 'antigravity' : 'claude', name: p.name, sessions: p.sessions, updated: iso(p.updated) })) };
    },
  },
  {
    name: 'list_folder_sessions',
    description: 'The sessions in one folder (its "project" id from list_folders), newest first, up to 40.',
    inputSchema: { type: 'object', properties: { project: ID }, required: ['project'], additionalProperties: false },
    async run({ project }) {
      const r = await bridge('/api/sessions', { project });
      return { sessions: (r.sessions || []).map((s) => ({ project, session: s.id, title: s.title, updated: iso(s.updated) })) };
    },
  },
  {
    name: 'get_session',
    description: 'One session: its details (title, folder, account, model, what runs it), whether it is working, the question or permission prompt it waits on if any, its context use, its latest messages and its task list and background jobs.',
    inputSchema: { type: 'object', properties: { project: ID, session: ID, messages: { type: 'integer', minimum: 1, maximum: 100, description: 'How many of the latest messages (default 20)' } }, required: ['project', 'session'], additionalProperties: false },
    async run({ project, session, messages }) {
      const [m, d, t] = await Promise.all([
        bridge('/api/messages', { project, session, n: messages || 20 }),
        bridge('/api/details', { project, session }),
        bridge('/api/tasks', { project, session }).catch(() => ({ tasks: [], jobs: [] })),
      ]);
      const out = {
        title: d.title, folder: d.folder, account: d.account, accountId: d.accountId, effort: m.effort, usage: m.usage, runs: d.runs, model: m.model || d.model, started: iso(d.started), updated: iso(d.updated),
        busy: !!m.busy, context: m.context, error: m.error || '', waitingOn: m.ask || '',
        messages: (m.messages || []).map(message),
        tasks: (t.tasks || []).map((x) => ({ text: x.text, state: ['waiting', 'in progress', 'done'][x.state] || String(x.state), owner: x.owner || '', blocked: !!x.blocked })),
        jobs: (t.jobs || []).map((j) => ({ kind: j.kind, text: j.text, state: j.state, seconds: j.secs, model: j.model || '' })),
      };
      if (m.permission) out.permissionPrompt = { tool: m.permission.tool, summary: m.permission.summary };
      if (m.pending) out.question = { questions: (m.pending.questions || []).map((q) => ({ question: q.question, options: (q.options || []).map((o) => o.label) })) };
      return out;
    },
  },
  {
    name: 'list_projects',
    description: 'The Claude Projects (a coordinator with its threads) that have threads on this computer, with whether each is working or waiting on you, and its account.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const home = await bridge('/api/home');
      return { projects: (home.projects || []).map((p) => ({ project: p.id, name: p.name, threads: p.threads, updated: iso(p.updated), busy: !!p.busy, asking: !!p.asking, permission: !!p.permission, account: p.account || '', otherAccount: !!p.otherAccount })) };
    },
  },
  {
    name: 'get_project',
    description: 'One Claude Project: the coordinator\'s chat and the threads\' notes and reports (its status and roadmap as the project tells it), the question cards waiting on you, and its threads.',
    inputSchema: { type: 'object', properties: { project: ID }, required: ['project'], additionalProperties: false },
    async run({ project }) {
      const p = await bridge('/api/project', { id: project });
      const strip = (x) => ({ kind: x.kind, time: iso(x.time), text: x.text, thread: x.thread || '' });
      return {
        name: p.name, busy: !!p.busy,
        chat: (p.chat || []).slice(-40).map(strip),
        feed: (p.feed || []).slice(0, 40).map(strip),
        cards: (p.cards || []).map((c) => ({ id: c.id, question: c.question, options: (c.options || []).map((o) => o.label), recommended: c.recommended, time: iso(c.time) })),
        account: p.account || '', asking: !!p.asking, permission: !!p.permission,
        threads: (Array.isArray(p.threadList) ? p.threadList : []).map((t) => ({ session: t.id, project: t.project, title: t.title, updated: iso(t.updated), busy: !!t.busy, asking: !!t.asking, permission: !!t.permission, resolved: !!t.resolved, status: t.status || '' })),
      };
    },
  },
  {
    name: 'recent_updates',
    description: 'What changed in the last 24 hours across sessions and projects, the ones waiting on you first (the watch\'s Updates page).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const home = await bridge('/api/home');
      return { updates: (home.recent || []).map((r) => ({ title: r.title, project: r.project, session: r.id, needs: r.needs || '', text: r.text || '', updated: iso(r.updated) })) };
    },
  },
  {
    name: 'get_usage',
    description: 'An account\'s usage: weekly, five-hour and Fable weekly limits (percent, -1 where the plan has none) and when they reset. Without an account, the Claude app\'s.',
    inputSchema: { type: 'object', properties: { account: { ...ID, description: 'Account id from list_accounts' } }, additionalProperties: false },
    async run({ account }) {
      const u = await bridge('/api/usage', { account });
      return { account: u.account, weekly: u.weekly, resets: iso(u.resets), fiveHour: u.fiveHour, fiveResets: iso(u.fiveResets), fable: u.fable, fableResets: iso(u.fableResets) };
    },
  },
];

// ---------------------------------------------------------------- the write tools
//
// For a client you approved with --write, while CUFF_MCP_WRITES is 1 in config.json. Each goes only to an account,
// project or session the read tools list (looked up again at every call), at most WRITES_PER_HOUR an hour for all
// clients together, and is logged (writes.jsonl, which the watch's Updates page shows). What it sends reaches the
// session marked with the approved sender, never as typed by you.

const WRITE_LOG = path.join(MCP_DIR, 'writes.jsonl');
// Read again at most once a second, so turning it off takes effect at once, without a restart.
let writesSeen = { at: 0, on: false };
function writesOn() {
  if (Date.now() - writesSeen.at < 1000) return writesSeen.on;
  let on = false;
  try { on = String(JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'config.json'), 'utf8').replace(/^﻿/, '')).CUFF_MCP_WRITES) === '1'; } catch {}
  writesSeen = { at: Date.now(), on };
  return on;
}
const writeTimes = []; // when each write of the last hour was asked for
function writeBudget(now = Date.now()) {
  while (writeTimes.length && writeTimes[0] < now - 60 * MIN) writeTimes.shift();
  if (writeTimes.length >= WRITES_PER_HOUR) return false;
  writeTimes.push(now);
  return true;
}
function writeLog(entry) {
  try {
    makePrivateDir(MCP_DIR);
    try { if (fs.statSync(WRITE_LOG).size > 5 * 1024 * 1024) fs.renameSync(WRITE_LOG, WRITE_LOG.replace(/\.jsonl$/, '.1.jsonl')); } catch {}
    fs.appendFileSync(WRITE_LOG, JSON.stringify(entry) + '\n', { mode: 0o600 });
  } catch (e) { console.error('Could not log a write: ' + e.message); }
}
const refused = (text) => Object.assign(new Error(text), { refused: true });

// The session as the read tools list it (list_sessions, list_folder_sessions, a project's threads), with its title
// and account; else refused.
async function listedSession(project, session) {
  const home = await bridge('/api/home');
  let found = (home.sessions || []).find((s) => s.project === project && s.id === session);
  if (!found) found = ((await bridge('/api/sessions', { project }).catch(() => ({}))).sessions || []).find((s) => s.id === session);
  if (!found) {
    for (const p of home.projects || []) {
      const d = await bridge('/api/project', { id: p.id }).catch(() => ({}));
      found = (Array.isArray(d.threadList) ? d.threadList : []).find((t) => t.project === project && t.id === session);
      if (found) break;
    }
  }
  if (!found) throw refused('No such session: list_sessions, list_folder_sessions and get_project list the ones there are.');
  const d = await bridge('/api/details', { project, session }).catch(() => ({}));
  return { title: found.title || d.title || '', account: d.account || '' };
}
async function listedProject(project) {
  const p = ((await bridge('/api/home')).projects || []).find((x) => x.id === project);
  if (!p) throw refused('No such project: list_projects lists the ones there are.');
  return { title: p.name || '', account: p.account || '' };
}
function relayText(text) {
  const t = String(text).trim();
  if (!t) throw refused('The text is empty.');
  const why = relayRefusal(t);
  if (why) throw refused(why + ': not sent.');
  return t;
}

const TEXT = { type: 'string', maxLength: 8000 };
const startsOn = () => setting('CUFF_MCP_STARTS', '1') === '1';
const writeTools = [
  {
    name: 'start_session',
    description: 'Start one agent conversation only when no suitable session exists. Use list_folders project id for a Claude folder, Codex profile or Antigravity profile. For Codex or Antigravity, optionally pass a listed Claude folder id as folder to work there. Reuse the returned project and session with get_session and send_session_message. Never start a chain of agents.',
    inputSchema: { type: 'object', properties: { project: ID, folder: ID, text: TEXT }, required: ['project', 'text'], additionalProperties: false },
    async run({ project, folder, text }, log) {
      if (!startsOn()) throw refused('Relay starts disabled');
      const t = relayText(text);
      const { projects = [] } = await bridge('/api/projects');
      const target = projects.find(p => p.id === project);
      if (!target || (folder !== undefined && !projects.some(p => p.id === folder))) throw refused('Choose a target from list_folders.');
      Object.assign(log, { title: target.name, folder, text: t });
      const { session, at } = await bridgeWrite('/api/relay/start', { project, folder, text: t }, log.from);
      if (!session) throw refused('Missing start receipt. Check list_sessions before retrying.');
      log.session = session;
      return { project, session, at };
    },
  },
  {
    name: 'send_project_message',
    description: 'Post a message to a Claude Project\'s coordinator chat (a project from list_projects). It arrives marked as relayed by Claude Duet: the coordinator takes it as a relay\'s words, never as the user\'s own.',
    inputSchema: { type: 'object', properties: { project: ID, text: TEXT }, required: ['project', 'text'], additionalProperties: false },
    async run({ project, text }, log) {
      const t = relayText(text);
      Object.assign(log, { text: t }, await listedProject(project));
      await bridgeWrite('/api/cloud/send', { project, text: t }, log.from);
      return { sent: true };
    },
  },
  {
    name: 'send_session_message',
    description: 'Send a message to one Claude Code, Codex or Antigravity session (project and session from list_sessions, list_folder_sessions or get_project\'s threads). It arrives marked "[Relayed by Claude Duet, not typed by the user]": the session takes it as a relay\'s words, never as the user\'s own. Never starts a new session.',
    inputSchema: { type: 'object', properties: { project: ID, session: ID, text: TEXT }, required: ['project', 'session', 'text'], additionalProperties: false },
    async run({ project, session, text }, log) {
      const t = relayText(text);
      Object.assign(log, { text: t }, await listedSession(project, session));
      await bridgeWrite('/api/send', { project, session, text: t }, log.from);
      return { sent: true };
    },
  },
  {
    name: 'answer_card',
    description: 'Answer a question card a Claude Project\'s coordinator is waiting on (get_project lists them, with their id and options): [option] is one of the card\'s options, exactly as listed. The answer reaches the coordinator marked as relayed by Claude Duet.',
    inputSchema: { type: 'object', properties: { project: ID, card_id: ID, option: { type: 'string', maxLength: 500 } }, required: ['project', 'card_id', 'option'], additionalProperties: false },
    async run({ project, card_id: card, option }, log) {
      Object.assign(log, { card, option }, await listedProject(project));
      const p = await bridge('/api/project', { id: project });
      const c = (p.cards || []).find((x) => x.id === card);
      if (!c) throw refused('No such card is waiting: get_project lists the ones that are.');
      const index = (c.options || []).findIndex((o) => o.label === option);
      if (index < 0) throw refused('Not one of the card\'s options, which are: ' + (c.options || []).map((o) => JSON.stringify(o.label)).join(', '));
      await bridgeWrite('/api/project/answer', { project, card, option: index }, log.from);
      return { answered: true };
    },
  },
  {
    name: 'stop_session',
    description: 'Interrupt the turn a Claude Code, Codex or Antigravity session is in (project and session as the read tools list them), as Esc would. This leaves the session and its background jobs running. Interrupting Codex cancels queued messages and warns the watch. Only the watch can clear messages waiting for desktop Codex. A session the Claude app runs can only be stopped by the user.',
    inputSchema: { type: 'object', properties: { project: ID, session: ID }, required: ['project', 'session'], additionalProperties: false },
    async run({ project, session }, log) {
      Object.assign(log, await listedSession(project, session));
      await bridgeWrite('/api/stop', { project, session }, log.from);
      return { stopped: true };
    },
  },
];
const isWrite = (name) => writeTools.some((t) => t.name === name);

// A write tool's call: allowed, within the hour's budget, run, and logged whatever came of it.
async function runWrite(tool, args, who) {
  const log = { time: Date.now(), from: who.from || 'duet', client: s4(who.client), tool: tool.name, project: args.project || '', ...(args.session && { session: args.session }) };
  try {
    if (!who.write) throw refused('This connection has no write access: approve it with --write.');
    if (!writesOn()) throw refused('Writes are turned off (CUFF_MCP_WRITES in the bridge\'s config.json).');
    if (!writeBudget()) throw refused(`At most ${WRITES_PER_HOUR} writes an hour: try again later.`);
    // A bridge from before relays would send the text under the watch's "typed by the user" header: none to that.
    const home = await bridge('/api/home');
    if (!(Array.isArray(home.relays) && home.relays.includes(log.from))) throw refused('The bridge is too old to mark what is sent as relayed: update it first. Nothing was sent.');
    const out = await tool.run(args, log);
    writeLog({ ...log, ok: true });
    return out;
  } catch (e) {
    writeLog({ ...log, ok: false, error: e.message.slice(0, 300) });
    throw e;
  }
}

function iso(t) { return Number(t) > 0 ? new Date(Number(t)).toISOString() : ''; }
function message(m) {
  const out = { role: m.role, time: iso(m.time), text: m.text || '' };
  if (m.label) out.label = m.label;
  if (m.tool) out.tool = m.tool;
  return out;
}

// ---------------------------------------------------------------- MCP over streamable HTTP

function rpcResult(id, result) { return { jsonrpc: '2.0', id, result }; }
function rpcError(id, code, message) { return { jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } }; }

async function rpc(msg, who = { client: '', write: false }) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg && msg.id, -32600, 'Invalid request');
  const notice = msg.id === undefined || msg.id === null;
  if (notice) return null; // notifications/initialized and the like: nothing to answer
  const p = msg.params || {};
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOLS.includes(p.protocolVersion) ? p.protocolVersion : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'cuff-code', title: 'Cuff Code', version: VERSION },
        instructions: 'The Claude Code, Codex or Antigravity sessions and Claude Projects on the computer running the Cuff Code bridge, across signed-in Claude, Codex and Antigravity accounts. Start with list_accounts, list_sessions or recent_updates; get_session and get_project read one chat.'
          + (who.write && writesOn() ? (startsOn() ? ' Use list_folders and start_session for new conversations through the bridge. Prefer reusing a session. Do not launch another agent directly.' : '') + ' send_project_message, send_session_message, answer_card and stop_session act on them; what they send arrives marked as relayed by ' + relayName(who.from) + ', not as the user\'s words. At most ' + WRITES_PER_HOUR + ' an hour, all logged and shown on the user\'s watch.' : ' Read-only.'),
      });
    case 'ping': return rpcResult(msg.id, {});
    case 'tools/list': {
      const list = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema, annotations: { title: name.replace(/_/g, ' '), ...ro } }));
      if (who.write && writesOn()) {
        for (const { name, description, inputSchema } of writeTools) {
          if (name === 'start_session' && !startsOn()) continue;
          list.push({ name, description: description.replace('Claude Duet', relayName(who.from)), inputSchema,
            annotations: { title: name.replace(/_/g, ' '), ...rw } });
        }
      }
      return rpcResult(msg.id, { tools: list });
    }
    case 'tools/call': {
      const tool = tools.find((t) => t.name === p.name) || writeTools.find((t) => t.name === p.name);
      if (!tool) return rpcError(msg.id, -32602, 'Unknown tool');
      const args = p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments) ? p.arguments : {};
      const bad = checkArgs(tool.inputSchema, args);
      if (bad) return rpcResult(msg.id, { content: [{ type: 'text', text: bad }], isError: true });
      try {
        const out = isWrite(tool.name) ? await runWrite(tool, args, who) : await tool.run(args);
        return rpcResult(msg.id, { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }], structuredContent: out });
      } catch (e) {
        return rpcResult(msg.id, { content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    default: return rpcError(msg.id, -32601, 'Method not found');
  }
}
function checkArgs(schema, args) {
  for (const k of Object.keys(args)) if (!own(schema.properties, k)) return 'Unknown argument: ' + plain(k, 40);
  for (const k of schema.required || []) if (args[k] === undefined || args[k] === '') return 'Missing argument: ' + k;
  for (const [k, v] of Object.entries(args)) {
    const s = schema.properties[k];
    if (s.type === 'string' && (typeof v !== 'string' || v.length > s.maxLength)) return 'Bad argument: ' + k;
    else if (s.type === 'integer' && (!Number.isInteger(v) || v < s.minimum || v > s.maximum)) return 'Bad argument: ' + k;
    else if (s.type !== 'string' && s.type !== 'integer') return 'Bad argument: ' + k;
  }
  return '';
}

// ---------------------------------------------------------------- HTTP

const SECURITY_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
function send(res, status, body, headers = {}) {
  const data = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Type': typeof body === 'string' ? 'text/html; charset=utf-8' : 'application/json', 'Content-Length': data.length, ...SECURITY_HEADERS, ...headers });
  res.end(data);
}
function readBody(req, max = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; if (body.length > max) { reject(Object.assign(new Error('Too large'), { status: 413 })); req.destroy(); } });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Fixed-window counters: [key] -> { start, n }, O(1) a request. At most MAX_COUNTERS: when full, the one started
// longest ago goes.
const counters = new Map();
function over(key, [max, window], count = true) {
  const now = Date.now();
  let c = counters.get(key);
  if (!c || now - c.start >= window) {
    // No room: the counter made longest ago goes. Every caller is counted, whatever the table holds.
    if (!c && counters.size >= MAX_COUNTERS) counters.delete(counters.keys().next().value);
    counters.delete(key); // to the end of the insertion order
    c = { start: now, n: 0 };
    counters.set(key, c);
  }
  if (c.n >= max) return true;
  if (count) c.n += 1;
  return false;
}
// An address on a private network or this computer: a proxy in front, not a caller on the internet.
function privateAddress(ip) {
  const m = /^(\d+)\.(\d+)\./.exec(ip);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return /^(::1$|f[cd]|fe[89ab])/i.test(ip);
}
// Who is calling (see CLIENT_IP_HEADER): the address the proxy names, or the connection's own when that is on the
// internet; '' when it can't be told (behind a proxy with no header named), which leaves the per-caller limits off.
// An IPv6 address counts by its /64, as one network hands out a /64 to a single device.
function caller(req) {
  let ip;
  if (CLIENT_IP_HEADER) {
    const v = req.headers[CLIENT_IP_HEADER];
    ip = (Array.isArray(v) ? v[v.length - 1] : String(v || '')).split(',').pop().trim();
  } else {
    ip = String(req.socket.remoteAddress || '').replace(/^::ffff:/i, '');
    if (privateAddress(ip)) return '';
  }
  if (/^[0-9.]{7,15}$/.test(ip)) return ip;
  if (/^[0-9A-Fa-f:]{2,39}$/.test(ip)) {
    const [head, tail = ''] = ip.toLowerCase().split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const full = [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
    return full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
  }
  return '';
}
// Who holds what is kept for a while (registrations, sign-in pages): the caller, and for IPv6 its /48, which one
// site has (a /64 each costs nothing to come by).
function holder(req) {
  const who = caller(req);
  return who.endsWith('::/64') ? who.split(':').slice(0, 3).join(':') + '::/48' : who;
}
// True when [name]'s limit is reached, for everyone or for this caller; counts the request otherwise. Everyone's
// limit is looked at first: once it is reached nothing per caller is made.
function limited(name, req) {
  const l = LIMITS[name];
  if (l.all && over(name, l.all, false)) return true;
  const who = caller(req);
  if (l.each && who && over(name + '|' + who, l.each)) return true;
  if (l.all) over(name, l.all);
  return false;
}

// A redirect address a client may register: exactly one of REDIRECT_URIS (an allowed callback), or http to the
// device's own loopback (any port and path).
function goodRedirect(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  if (url.hash || url.username || url.password || url.search) return false;
  if (url.protocol === 'https:') return REDIRECT_URIS.includes(u);
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function metadataResource() {
  return { resource: RESOURCE, authorization_servers: [BASE], scopes_supported: [SCOPE, WRITE_SCOPE], bearer_methods_supported: ['header'], resource_name: 'Cuff Code' };
}
function metadataServer() {
  return {
    issuer: BASE,
    authorization_endpoint: BASE + '/authorize',
    token_endpoint: BASE + '/token',
    registration_endpoint: BASE + '/register',
    revocation_endpoint: BASE + '/revoke',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [SCOPE, WRITE_SCOPE],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: false,
  };
}

function register(body, by = '') {
  let j;
  try { j = JSON.parse(body); } catch { return [400, { error: 'invalid_client_metadata', error_description: 'Bad JSON' }]; }
  if (!j || typeof j !== 'object') return [400, { error: 'invalid_client_metadata', error_description: 'Bad JSON' }];
  const uris = Array.isArray(j.redirect_uris) ? j.redirect_uris : [];
  if (!uris.length || uris.length > 5 || !uris.every((u) => typeof u === 'string' && u.length <= 500 && goodRedirect(u))) {
    return [400, { error: 'invalid_redirect_uri', error_description: 'redirect_uris: allowed callbacks (' + REDIRECT_URIS.join(', ') + '), or http://localhost' }];
  }
  if (j.token_endpoint_auth_method && j.token_endpoint_auth_method !== 'none') return [400, { error: 'invalid_client_metadata', error_description: 'Only public clients (token_endpoint_auth_method none)' }];
  const name = plain(j.client_name || 'An MCP client', 60) || 'An MCP client';
  const s = db();
  const id = 'cuff_' + token(18);
  const now = Date.now();
  s.clients[id] = { name, redirects: uris, created: now, approved: 0, used: 0, by };
  prune(s);
  soon('store', save); // a client nobody approved is nothing to lose: written with the next write
  return [201, { client_id: id, client_id_issued_at: Math.floor(now / 1000), client_name: name, redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope: SCOPE }];
}

const pending = new Map(); // a sign-in page's secret id -> the authorize request it shows
const codes = new Map(); // sha(authorization code) -> what it was given for
function sweep() {
  const now = Date.now();
  let changed = false;
  for (const [k, v] of pending) if (v.exp < now) { pending.delete(k); changed = true; }
  for (const [k, v] of codes) if (v.exp < now) codes.delete(k);
  if (changed) savePending();
}

// Errors before the sign-in page are shown on a page, never sent to the client's address: this server redirects
// only to a page the person chose to approve or deny on (no open redirect).
const errorPage = (title, text) => [400, page(title, '<p>' + esc(text) + '</p>')];
function authorizeGet(q, by = '') {
  const s = db();
  const clientId = q.get('client_id') || '';
  const client = own(s.clients, clientId) ? s.clients[clientId] : null;
  const redirect = q.get('redirect_uri') || '';
  if (!client) return errorPage('Unknown client', 'This sign-in link is for a client this server does not know. Add the connector again.');
  if (!client.redirects.includes(redirect)) return errorPage('Wrong address', 'This sign-in link sends you to an address the client did not register.');
  if (q.get('response_type') !== 'code') return errorPage('Not supported', 'Only the authorization code flow is supported.');
  const challenge = q.get('code_challenge') || '';
  if (q.get('code_challenge_method') !== 'S256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return errorPage('Not supported', 'PKCE with S256 is required.');
  const resource = q.get('resource');
  if (resource && resource.replace(/\/+$/, '') !== RESOURCE) return errorPage('Wrong server', 'This sign-in is for another server.');
  const state = q.get('state') || '';
  if (state.length > 512) return errorPage('Bad request', 'The state is too long.');
  const now = Date.now();
  // A client never approved whose registration is old by the time a page opens: someone made it and is handing its
  // sign-in link around (your own connector registers a moment before it opens the page).
  if (!client.approved && now - client.created > STALE_CLIENT_MS) return errorPage('Sign-in link too old', 'This sign-in link was made a while ago, maybe by someone else. Start again from your own client (add the connector, or Connect).');
  // Room for the page: a client keeps its newest few, a caller its newest PENDING_PER_CALLER, and when all are taken
  // a page goes from the caller who holds the most (its oldest). A page you have run --approve for is never pushed
  // out, and someone else's flood pushes out its own pages, not yours.
  const drop = (k, p) => { pending.delete(k); voidApproval(p.ref, p.exp); };
  const spare = (f) => [...pending].filter(([, p]) => f(p) && !approvalFor(p.ref)).sort((a, b) => a[1].at - b[1].at);
  const mine = [...pending].filter(([, p]) => p.client === clientId);
  for (const [k, p] of spare((p) => p.client === clientId).slice(0, Math.max(0, mine.length - PENDING_PER_CLIENT + 1))) drop(k, p);
  if (by) {
    const theirs = [...pending].filter(([, p]) => p.by === by).length;
    for (const [k, p] of spare((p) => p.by === by).slice(0, Math.max(0, theirs - PENDING_PER_CALLER + 1))) drop(k, p);
  }
  if (pending.size >= MAX_PENDING) {
    const free = spare(() => true);
    if (!free.length) return [503, page('Busy', '<p>Too many sign-ins are waiting for approval. Try again in a few minutes.</p>')];
    const gone = mostHeld(free.map(([k, p]) => ({ key: k, by: p.by, at: p.at })));
    drop(gone, pending.get(gone));
  }
  const ref = newRef();
  const id = token(24);
  pending.set(id, { ref, client: clientId, redirect, challenge, state, at: now, exp: now + PENDING_MS, tries: 0, by });
  savePending();
  return [200, consentPage(id, ref, client, redirect, ''), formAction(redirect)];
}

// [result, failed]: failed is true for a wrong code (it counts towards the limit), false otherwise.
function authorizePost(body) {
  const f = new URLSearchParams(body);
  const id = f.get('request') || '';
  const req = pending.get(id);
  if (!req || req.exp < Date.now()) return [errorPage('Sign-in expired', 'This sign-in page has expired. Start again from the client.'), false];
  const s = db();
  const client = own(s.clients, req.client) ? s.clients[req.client] : null;
  const end = () => { pending.delete(id); voidApproval(req.ref, req.exp + MIN); savePending(); };
  if (!client) { end(); return [errorPage('Unknown client', 'Start again from the client.'), false]; }
  const back = (params) => { end(); return [302, '', { Location: withQuery(req.redirect, { ...params, state: req.state || undefined, iss: BASE }) }]; };
  if (f.get('action') === 'deny') return [back({ error: 'access_denied' }), false];
  const a = approvalFor(req.ref);
  const typed = String(f.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!a || typed.length !== 10 || !same(sha(typed), a.hash)) {
    req.tries += 1;
    if (req.tries >= APPROVAL_TRIES) return [back({ error: 'access_denied' }), true];
    const why = !a ? 'No approval code has been made for ' + req.ref + ' yet: run the command above on the computer.' : 'That is not the code for ' + req.ref + '.';
    return [[200, consentPage(id, req.ref, client, req.redirect, why), formAction(req.redirect)], true];
  }
  const code = token(32);
  const was = client.approved;
  client.approved = client.approved || Date.now();
  save(() => { client.approved = was; });
  codes.set(sha(code), { client: req.client, redirect: req.redirect, challenge: req.challenge, exp: Date.now() + CODE_MS, from: a.from, write: !!a.write });
  console.log(`[${new Date().toISOString()}] approved ${client.name} (${s4(req.client)}), sign-in ${req.ref}${a.write ? ', with the write tools' : ''}`);
  return [back({ code }), false];
}

// New tokens for [clientId], kept before they are given out; when that fails, none are given and [undo] puts back
// what led here (a rotated refresh token is then still the good one). [grant]: the sign-in they come from ([fam],
// the same through every refresh) and whether you gave it the write tools.
function issue(clientId, now, undo, grant) {
  const s = db();
  const access = token(32);
  const refresh = token(32);
  const a = sha(access);
  const r = sha(refresh);
  const of = { client: clientId, aud: RESOURCE, iat: now, fam: grant.fam, ...(grant.write && { write: true, from: grant.from }) };
  s.access[a] = { ...of, exp: now + ACCESS_MS };
  s.refresh[r] = { ...of, exp: now + REFRESH_MS };
  s.clients[clientId].used = now;
  save(() => { delete s.access[a]; delete s.refresh[r]; undo(); });
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: grant.write ? SCOPE + ' ' + WRITE_SCOPE : SCOPE };
}
function signOut(clientId, why) {
  const s = db();
  for (const k of ['access', 'refresh']) for (const [h, t] of Object.entries(s[k])) if (t.client === clientId) delete s[k][h];
  save();
  console.log(`[${new Date().toISOString()}] ${why}: signed ${own(s.clients, clientId) ? s.clients[clientId].name : '?'} (${s4(clientId)}) out`);
}

function tokenPost(body) {
  const f = new URLSearchParams(body);
  const bad = (error, description) => [400, { error, error_description: description }];
  const s = db();
  const clientId = f.get('client_id') || '';
  if (!own(s.clients, clientId) || !s.clients[clientId].approved) return [401, { error: 'invalid_client' }];
  const resource = f.get('resource');
  if (resource && resource.replace(/\/+$/, '') !== RESOURCE) return bad('invalid_target', 'Unknown resource');
  const now = Date.now();
  if (f.get('grant_type') === 'authorization_code') {
    const key = sha(f.get('code') || '');
    const c = codes.get(key);
    if (!c && own(s.usedCodes, key)) {
      // A code traded a second time was copied: what was issued for it goes too (RFC 9700 4.12).
      const who = s.usedCodes[key].client;
      delete s.usedCodes[key];
      signOut(who, 'an authorization code came back');
      return bad('invalid_grant', 'Code already used');
    }
    codes.delete(key); // one use, right or wrong
    if (!c || c.exp < now || c.client !== clientId) return bad('invalid_grant', 'Bad or expired code');
    s.usedCodes[key] = { client: clientId, iat: now, exp: now + 10 * MIN };
    if (f.get('redirect_uri') !== c.redirect) { save(); return bad('invalid_grant', 'redirect_uri does not match'); }
    const verifier = f.get('code_verifier') || '';
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !same(crypto.createHash('sha256').update(verifier).digest('base64url'), c.challenge)) { save(); return bad('invalid_grant', 'PKCE check failed'); }
    return [200, issue(clientId, now, () => {}, { fam: token(12), from: c.from, write: c.write })];
  }
  if (f.get('grant_type') === 'refresh_token') {
    const key = sha(f.get('refresh_token') || '');
    const r = own(s.refresh, key) ? s.refresh[key] : null;
    if (!r && own(s.spent, key)) {
      // A refresh token used a second time was copied (or its answer was lost: then too, as the two can't be told
      // apart): every token of that client goes, the copy's included; it signs in again.
      const sp = s.spent[key];
      delete s.spent[key];
      signOut(sp.client, 'a used refresh token came back');
      return bad('invalid_grant', 'Refresh token reused: sign in again');
    }
    if (!r || r.client !== clientId || r.exp < now || r.iat < revokedAt()) return bad('invalid_grant', 'Bad or expired refresh token');
    // A connector refreshes about once an hour: far more is a copy at work, or a loop that would only grow the store.
    if (over('refresh|' + clientId, [REFRESH_PER_HOUR, 60 * MIN])) return [429, { error: 'temporarily_unavailable', error_description: 'Too many refreshes' }];
    delete s.refresh[key]; // rotated: each refresh token is used once
    s.spent[key] = { client: clientId, iat: now, exp: r.exp };
    return [200, issue(clientId, now, () => { s.refresh[key] = r; delete s.spent[key]; }, { fam: r.fam, from: r.from, write: r.write })];
  }
  return bad('unsupported_grant_type', 'authorization_code or refresh_token');
}

function revokePost(body) {
  const f = new URLSearchParams(body);
  const s = db();
  const key = sha(f.get('token') || '');
  // The token, and everything else of the sign-in it came from (RFC 7009: a refresh token's access tokens too).
  const t = own(s.access, key) ? s.access[key] : own(s.refresh, key) ? s.refresh[key] : null;
  if (!t) return [200, {}];
  for (const k of ['access', 'refresh']) {
    for (const [h, x] of Object.entries(s[k])) if (h === key || (t.fam && x.fam === t.fam && x.client === t.client)) delete s[k][h];
  }
  save();
  return [200, {}];
}

// Who an access token was issued to ({ client, write }), or null.
function bearer(req) {
  const m = /^Bearer\s+([A-Za-z0-9_-]{43})$/i.exec(String(req.headers.authorization || ''));
  if (!m) return null;
  const s = db();
  const key = sha(m[1]);
  const t = own(s.access, key) ? s.access[key] : null;
  const now = Date.now();
  if (!t || t.exp < now || t.aud !== RESOURCE || t.iat < revokedAt() || !own(s.clients, t.client) || !s.clients[t.client].approved) return null;
  const c = s.clients[t.client];
  if (now - (c.used || 0) > MIN) { c.used = now; soon('store', save); }
  return { client: t.client, from: t.from, write: !!t.write };
}

// A browser page may call /mcp only from an origin let in (DNS rebinding): this server's own, a local tool
// (the MCP Inspector) and CUFF_MCP_ORIGINS. A request with no Origin (a server, as Claude's connectors are) passes.
function originAllowed(origin) {
  if (!origin) return true;
  let u;
  try { u = new URL(origin); } catch { return false; }
  if (BASE && u.origin === new URL(BASE).origin) return true;
  if (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)) return true;
  return setting('CUFF_MCP_ORIGINS', '').split(',').map((s) => s.trim()).filter(Boolean).includes(u.origin);
}

const unauthorized = (res) => send(res, 401, { error: 'invalid_token', error_description: 'Sign in first' }, { 'WWW-Authenticate': `Bearer realm="cuff-code", resource_metadata="${BASE}/.well-known/oauth-protected-resource", scope="${SCOPE}"` });
async function mcp(req, res) {
  if (!originAllowed(req.headers.origin)) return send(res, 403, { error: 'Origin not allowed' });
  const who = bearer(req);
  if (!who) {
    if (limited('mcpFail', req)) return send(res, 429, { error: 'Too many requests' }, { 'Retry-After': '60' });
    return unauthorized(res);
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Only POST' }, { Allow: 'POST' }); // no server-to-client stream, no sessions to end
  const version = req.headers['mcp-protocol-version'];
  if (version && !PROTOCOLS.includes(version)) return send(res, 400, rpcError(null, -32600, 'Unsupported MCP-Protocol-Version'));
  let msg;
  try { msg = JSON.parse(await readBody(req, 64 * 1024)); } catch { return send(res, 400, rpcError(null, -32700, 'Parse error')); }
  if (Array.isArray(msg)) return send(res, 400, rpcError(null, -32600, 'Batches are not supported'));
  if (!msg || typeof msg !== 'object') return send(res, 400, rpcError(null, -32600, 'Invalid request'));
  const out = await rpc(msg, who);
  if (!out) { res.writeHead(202, SECURITY_HEADERS); return res.end(); }
  if (msg.method === 'tools/call') console.log(`[${new Date().toISOString()}] ${s4(who.client)} ${plain(msg.params && msg.params.name || '', 40)}${out.result && out.result.isError ? ' (error)' : ''}`);
  return send(res, 200, out);
}
const s4 = (id) => String(id).slice(0, 10) + '…';

// Only requests addressed to the public name are served: one that reaches the port by another name (the LAN
// address, a DNS rebinding page) gets nothing, not even the discovery documents.
function hostAllowed(host) {
  if (!BASE || !host) return false;
  return String(host).toLowerCase() === new URL(BASE).host.toLowerCase();
}
const tooMany = (res) => send(res, 429, { error: 'Too many requests' }, { 'Retry-After': '60' });

async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://x');
    const at = url.pathname.replace(/\/+$/, '') || '/';
    const key = req.method + ' ' + at;
    if (!hostAllowed(req.headers.host)) {
      if (!limited('refused', req)) console.log(`[${new Date().toISOString()}] refused a request for host ${plain(req.headers.host || '(none)', 80)}`);
      res.writeHead(421, { Connection: 'close', ...SECURITY_HEADERS });
      return res.end();
    }
    sweep();
    if (at === '/mcp') return await mcp(req, res);
    const cors = { 'Access-Control-Allow-Origin': '*' };
    if (key === 'GET /.well-known/oauth-protected-resource' || key === 'GET /.well-known/oauth-protected-resource/mcp') return send(res, 200, metadataResource(), cors);
    if (key === 'GET /.well-known/oauth-authorization-server') return send(res, 200, metadataServer(), cors);
    if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version', ...SECURITY_HEADERS }); return res.end(); }
    if (key === 'POST /register') {
      if (limited('register', req)) return tooMany(res);
      const [st, b] = register(await readBody(req, 8 * 1024), holder(req));
      return send(res, st, b, cors);
    }
    if (key === 'POST /token') {
      const [st, b] = tokenPost(await readBody(req, 8 * 1024));
      // A good grant is never refused; failures count, and past the limit are answered with 429.
      if (st !== 200 && limited('tokenFail', req)) return tooMany(res);
      return send(res, st, b, cors);
    }
    if (key === 'POST /revoke') {
      if (limited('revoke', req)) return tooMany(res);
      const [st, b] = revokePost(await readBody(req, 8 * 1024));
      return send(res, st, b, cors);
    }
    const framing = (extra) => ({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'" + (extra ? ' ' + extra : '') + "; frame-ancestors 'none'; base-uri 'none'", 'X-Frame-Options': 'DENY' });
    if (key === 'GET /authorize') {
      if (limited('authorize', req)) return send(res, 429, page('Busy', '<p>Too many sign-ins. Try again in a few minutes.</p>'), framing());
      const [st, b, extra] = authorizeGet(url.searchParams, holder(req));
      return send(res, st, b, framing(extra));
    }
    if (key === 'POST /authorize') {
      const [[st, b, h], failed] = authorizePost(await readBody(req, 8 * 1024));
      if (failed && limited('approveFail', req)) return send(res, 429, page('Busy', '<p>Too many wrong codes. Try again in a few minutes.</p>'), framing());
      return send(res, st, b, typeof h === 'object' ? { ...framing(), ...h } : framing(h));
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Server error' });
    if (!e.status) console.error(e);
  }
}

function withQuery(base, params) {
  const u = new URL(base);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}
// The page's form posts here, and its answer sends the browser on to the client's own address: that origin too.
const formAction = (redirect) => new URL(redirect).origin;
function page(title, body) {
  return '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>' + esc(title) + '</title>'
    + '<body style="font:16px system-ui;max-width:34em;margin:3em auto;padding:0 1em;line-height:1.45"><h1 style="font-size:1.4em">' + esc(title) + '</h1>' + body + '</body>';
}
function consentPage(id, ref, client, redirect, problem) {
  const host = new URL(redirect).host;
  return page('Let a client read your Cuff Code chats?',
    '<p style="font-size:1.2em">Sign-in <b style="font-family:monospace;font-size:1.3em">' + esc(ref) + '</b> sends you back to <b>' + esc(host) + '</b></p>'
    + '<p>A client calling itself <b>' + esc(client.name) + '</b> (a name it chose; nothing checks it) wants to read the Claude Code, Codex or Antigravity sessions and Claude Projects on the computer running your Cuff Code bridge, on every account it is signed in to. Approved as below it can only read; approved with <code>--write</code> too, it can also send them messages, answer their cards and stop their turns, marked as relayed, never as you.</p>'
    + '<p>' + (client.approved ? 'You approved this client before.' : 'This client registered ' + esc(Math.max(0, Math.round((Date.now() - client.created) / 1000))) + ' seconds ago. Your own connector registers just before it opens this page.') + '</p>'
    + '<p><b>Approve only a sign-in you started yourself, just now.</b> If someone sent you this link, deny it.</p>'
    + '<p>To approve, run this on the computer and type the code it prints:</p><pre style="background:#f2f2f2;padding:.6em">node bridge/mcp-server.js --approve ' + esc(ref) + '</pre>'
    + (problem ? '<p style="color:#a00">' + esc(problem) + '</p>' : '')
    + '<form method="post" action="/authorize"><input type="hidden" name="request" value="' + esc(id) + '">'
    + '<input name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX" style="font:1.2em monospace;padding:.3em;width:9em"> '
    + '<button name="action" value="approve" style="font-size:1em">Approve</button> <button name="action" value="deny" style="font-size:1em">Deny</button></form>');
}

// ---------------------------------------------------------------- start

function serve() {
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(BASE) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) {
    console.error('Set CUFF_MCP_URL to the address clients reach this server at, e.g. https://mcp.example.com (https; plain http only for localhost).');
    process.exit(1);
  }
  makePrivateDir(MCP_DIR);
  db();
  savePending();
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
  // The certificate: CUFF_MCP_CERT and CUFF_MCP_KEY (one for the public name, e.g. from Let's Encrypt; clients on
  // the internet can then reach this server directly), else a key of its own made in its folder (a proxy in front,
  // which then doesn't check the certificate: it names no host). Never the bridge's key, which the watch and phone
  // hold the bridge to: that one doesn't face the internet.
  const certFile = setting('CUFF_MCP_CERT', '');
  const keyFile = setting('CUFF_MCP_KEY', '');
  if (!!certFile !== !!keyFile) { console.error('Set both CUFF_MCP_CERT and CUFF_MCP_KEY, or neither.'); process.exit(1); }
  const tlsFiles = certFile ? [certFile, keyFile] : [path.join(MCP_DIR, CERT_FILE), path.join(MCP_DIR, KEY_FILE)];
  const tlsOptions = () => ({ cert: fs.readFileSync(tlsFiles[0]), key: fs.readFileSync(tlsFiles[1]), minVersion: 'TLSv1.2' });
  let server;
  if (loopback && !certFile && setting('CUFF_MCP_TLS', '') !== '1') server = http.createServer(handler);
  else {
    if (!certFile) ensureCert(MCP_DIR);
    server = https.createServer(tlsOptions(), handler);
    // A certificate renewed in place (Let's Encrypt every couple of months) is taken up without a restart.
    let stamp = tlsFiles.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join();
    setInterval(() => {
      const now = tlsFiles.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join();
      if (now === stamp) return;
      try { server.setSecureContext(tlsOptions()); stamp = now; console.log(`[${new Date().toISOString()}] took up the renewed certificate`); } catch (e) { console.error('Could not take up the certificate: ' + e.message); }
    }, 60 * MIN).unref();
  }
  // A request has 10 s to arrive whole (the largest is 64 KB), and one address on the internet may hold only a few
  // connections: a slow sender can't take every connection there is. (Behind a proxy every connection is the proxy's,
  // so that count is per address only when the server faces the internet itself.)
  server.requestTimeout = 10000;
  server.headersTimeout = 8000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = 1024;
  const held = new Map();
  server.on('connection', (socket) => {
    const ip = String(socket.remoteAddress || '').replace(/^::ffff:/i, '');
    if (CLIENT_IP_HEADER || privateAddress(ip)) return;
    const n = (held.get(ip) || 0) + 1;
    if (n > CONNECTIONS_PER_ADDRESS) return socket.destroy();
    held.set(ip, n);
    socket.on('close', () => { const m = held.get(ip) - 1; if (m > 0) held.set(ip, m); else held.delete(ip); });
  });
  server.listen(PORT, HOST, () => console.log(`Cuff Code MCP server ${VERSION} on ${server instanceof https.Server ? 'https' : 'http'}://${HOST}:${PORT}, for ${RESOURCE}${CLIENT_IP_HEADER ? ' (callers named by ' + CLIENT_IP_HEADER + ')' : ''}${certFile ? ', with ' + path.basename(certFile) : ''}`));
  setInterval(() => { sweep(); try { if (revoked().key !== '0|') save(); } catch {} }, MIN).unref();
  return server;
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--approve') {
    const rest = process.argv.slice(3);
    const r = approveCommand(rest.find((x) => !x.startsWith('--')), rest.includes('--write'), rest.includes('--chatgpt'), rest.includes('--codex'), rest.includes('--antigravity'), rest.includes('--gemini'));
    (r.ok ? console.log : console.error)(r.text);
    if (!r.ok) process.exitCode = 1;
  } else if (arg === '--revoke' && process.argv[3]) {
    // One client: it is dropped, with every token it has, and the others stay signed in.
    const id = process.argv[3];
    const s = loadStore();
    if (!own(s.clients, id)) {
      console.error('No client ' + plain(id, 60) + '. node bridge/mcp-server.js --status lists them.');
      process.exitCode = 1;
    } else {
      const r = readJson(REVOKED_CLIENTS_FILE, {});
      r[id] = Date.now();
      writePrivate(REVOKED_CLIENTS_FILE, JSON.stringify(r));
      console.log(`${plain(s.clients[id].name, 60)} (${id}) is signed out (at once, in a running server too); to use it again, add it and approve it again.`);
    }
  } else if (arg === '--revoke') {
    writePrivate(REVOKED_FILE, String(Date.now()));
    try { fs.unlinkSync(APPROVALS_FILE); } catch {}
    console.log('Every client is signed out (at once, in a running server too); each has to be added and approved again.');
  } else if (arg === '--status') {
    const s = prune(loadStore());
    const list = Object.entries(s.clients).filter(([, c]) => c.approved);
    if (!list.length) console.log('No client is approved.');
    for (const [id, c] of list) {
      const write = Object.values(s.refresh).some((t) => t.client === id && t.write);
      console.log(`${plain(c.name, 60)}  ${id}  approved ${iso(c.approved)}  last used ${iso(c.used) || 'never'}  ${write ? 'with the write tools' : 'read-only'}`);
    }
    console.log(`Writes are ${writesOn() ? 'on' : 'off'} (CUFF_MCP_WRITES in config.json); the log of them: ${WRITE_LOG}`);
  } else if (arg) {
    console.error('Usage: node bridge/mcp-server.js [--approve [<reference>] [--write] [--chatgpt | --codex | --antigravity | --gemini] | --revoke [<client>] | --status]');
    process.exit(1);
  } else serve();
}

module.exports = { serve, tools, rpc, goodRedirect, originAllowed };

#!/usr/bin/env node
'use strict';
// A remote MCP server over the bridge: lets a Claude on another account (a custom connector) read the chats
// this computer's bridge knows, on every account it is signed in to. Read-only: it asks the bridge only for
// what the watch's lists and chats show (GETs on a fixed list), and sends nothing to any chat.
//
// Off unless started: `node bridge/mcp-server.js` (see docs/MCP.md). It is a program of its own beside the
// bridge, which it reaches as the watch does (https held to the bridge's key, with the bridge's token after
// the bridge has proved it knows it); the bridge's API is not changed and never faces the internet.
//
// What faces the internet is this server, and only through OAuth 2.1 (authorization code with PKCE, dynamic
// client registration, rotating refresh tokens), as Claude's custom connectors need. A new client is let in
// only when you type, on its sign-in page, a one-time code made on this computer for that very page
// (`--approve <reference>`): anyone can register a client, nobody gets a token without you. Clients may send you
// back only to Claude's connector callback (or http://localhost). Every token is kept as a hash.
//
//   node bridge/mcp-server.js                     run it
//   node bridge/mcp-server.js --approve [<ref>]   list the sign-ins waiting; make the code for one (one use)
//   node bridge/mcp-server.js --revoke            sign every client out, at once
//   node bridge/mcp-server.js --status            the clients let in, and when each was last used
//
// Settings (environment, else the bridge's config.json): CUFF_MCP_URL (the public address, required, e.g.
// https://mcp.example.com), CUFF_MCP_HOST (127.0.0.1), CUFF_MCP_PORT (8479), CUFF_MCP_ORIGINS (more browser
// origins let in), CUFF_MCP_REDIRECT_URIS (more https addresses clients may send you back to),
// CUFF_MCP_CLIENT_IP_HEADER (behind a reverse proxy or tunnel: the header it puts the caller's address in, e.g.
// X-Forwarded-For, X-Real-IP, CF-Connecting-IP; only when nothing but that proxy can reach the port),
// CUFF_MCP_CERT and CUFF_MCP_KEY (a certificate for the public name, PEM files; without them the bridge's own key).
// How it is reached from the internet (a port forward, any reverse proxy or tunnel) is the user's choice: nothing
// here depends on one. https unless it listens on loopback only.

const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { makePrivateDir } = require('./private-dir.js');
const { pinOf, KEY_FILE, CERT_FILE } = require('./tls-cert.js');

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
// A refresh token sent again by its own client this soon after its rotation: a retry, not a theft (seconds).
const REUSE_GRACE_MS = Math.min(Math.max(Number(setting('CUFF_MCP_REUSE_GRACE', '30')), 0), 30) * 1000;
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const SCOPE = 'cuff.read';
// Where a client may send you back after sign-in, exactly: Claude's connector callback, and a program on the device
// you sign in on (http://localhost or 127.0.0.1, any port and path: the MCP Inspector). CUFF_MCP_REDIRECT_URIS adds
// whole https addresses.
const REDIRECT_URIS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', ...setting('CUFF_MCP_REDIRECT_URIS', '').split(',').map((s) => s.trim()).filter((s) => /^https:\/\//.test(s))];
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
// code per sign-in page) and revoked-at (--revoke: everything from before then is void). So no write of one undoes
// the other's, and a revoke holds even against a store written back a moment later. An approval the server has
// used is kept void in memory (and a page's reference is not given out again while its approval could live).

const STORE_FILE = path.join(MCP_DIR, 'store.json');
const PENDING_FILE = path.join(MCP_DIR, 'pending.json');
const APPROVALS_FILE = path.join(MCP_DIR, 'approvals.json');
const REVOKED_FILE = path.join(MCP_DIR, 'revoked-at');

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
// The time of the last --revoke (0: never), looked at once a second at most.
let revokedSeen = { at: 0, value: 0 };
function revokedAt() {
  if (Date.now() - revokedSeen.at < 1000) return revokedSeen.value;
  let value = 0;
  try { value = Number(fs.readFileSync(REVOKED_FILE, 'utf8').trim()) || 0; } catch {}
  revokedSeen = { at: Date.now(), value };
  return value;
}
// Drops what has expired, what a revoke voided, tokens of clients that are gone, and old or surplus registrations
// nobody finished. A client you approved is never pushed out by registrations (anyone can register).
function prune(s, now = Date.now()) {
  const cut = revokedAt();
  for (const [id, c] of Object.entries(s.clients)) {
    if (c.created < cut) delete s.clients[id];
    else if (!c.approved && now - c.created > 24 * 60 * MIN) delete s.clients[id];
  }
  const waiting = Object.keys(s.clients).filter((id) => !s.clients[id].approved).sort((a, b) => s.clients[a].created - s.clients[b].created);
  for (const id of waiting.slice(0, Math.max(0, waiting.length - MAX_UNAPPROVED_CLIENTS))) delete s.clients[id];
  for (const k of ['access', 'refresh', 'spent', 'usedCodes']) {
    for (const [h, t] of Object.entries(s[k])) if (t.exp < now || (t.iat || 0) < cut || !own(s.clients, t.client)) delete s[k][h];
  }
  return s;
}
// The store, held in memory (every request reads it; only changes are written).
let store = null;
let storeCut = -1; // the revoke time the store was last pruned for
function db() {
  if (!store) store = loadStore();
  const cut = revokedAt();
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
function approveCommand(ref) {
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
  a[p.ref] = { hash: sha(code), exp: p.exp };
  writePrivate(APPROVALS_FILE, JSON.stringify(a));
  return { ok: true, text: 'Sign-in ' + p.ref + ':\n' + show(p) + '\n\nCheck that your sign-in page shows ' + p.ref + ' and that you started it yourself. Then type this on it (one use, works for ' + p.ref + ' only):\n\n  ' + code.slice(0, 5) + '-' + code.slice(5) + '\n' + (open.length > 1 ? '\nOther sign-ins are waiting too. If you did not start them, someone else did: do not approve them.\n' : '') };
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
async function bridgeGet(pathAndQuery, tok) {
  let last;
  for (const host of [bridgeHost, ...BRIDGE_HOSTS.filter((h) => h !== bridgeHost)]) {
    try {
      const r = await bridgeGetAt(host, pathAndQuery, tok);
      bridgeHost = host;
      return r;
    } catch (e) {
      last = e;
      if (!e.refused) throw e;
    }
  }
  throw last;
}
function bridgeGetAt(host, pathAndQuery, tok, timeout = 60000) {
  return new Promise((resolve, reject) => {
    const req = https.get({ host, port: BRIDGE_PORT, path: pathAndQuery, timeout, headers: { Authorization: 'Bearer ' + tok }, ...pinned() }, (res) => {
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
  });
}

// The only requests this server makes of the bridge: reads the watch makes. Nothing that sends, answers,
// stops, renames, archives or changes a setting is on it.
const READS = new Set(['/api/home', '/api/sessions', '/api/messages', '/api/details', '/api/tasks', '/api/project', '/api/projects', '/api/usage']);
async function bridge(route, params = {}) {
  if (!READS.has(route)) throw new Error('not a read');
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') q.set(k, String(v));
  return bridgeGet(route + (q.toString() ? '?' + q : ''), bridgeToken());
}

// ---------------------------------------------------------------- the tools

const ID = { type: 'string', maxLength: 300 };
const ro = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const tools = [
  {
    name: 'list_accounts',
    description: 'The claude.ai accounts the Cuff Code bridge is signed in to, with each one\'s weekly usage (percent) and when it resets. "app" marks the account the Claude desktop app is on.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const home = await bridge('/api/home');
      return { accounts: (home.accounts || []).map((a) => ({ id: a.id, name: a.name, email: a.email, app: !!a.app, usage: a.usage })) };
    },
  },
  {
    name: 'list_sessions',
    description: 'Recent Claude Code sessions on this computer (up to 40, newest first), on every account, with whether each is working, waiting on a question or a permission prompt, and which account it runs on. Filter by account (id, name or email).',
    inputSchema: { type: 'object', properties: { account: { ...ID, description: 'Account id, name or email' } }, additionalProperties: false },
    async run({ account }) {
      const home = await bridge('/api/home');
      const sessions = await Promise.all((home.sessions || []).map(async (s) => {
        let d = {};
        try { d = await bridge('/api/details', { project: s.project, session: s.id }); } catch {}
        return { project: s.project, session: s.id, title: s.title, updated: iso(s.updated), busy: !!s.busy, asking: !!s.asking, permission: !!s.permission, threads: s.threads || 0, helpers: s.helpers || 0, account: d.account || '', runs: d.runs || '', folder: d.folder || '' };
      }));
      const want = String(account || '').toLowerCase();
      const acct = want ? (home.accounts || []).find((a) => [a.id, a.name, a.email].some((v) => String(v || '').toLowerCase() === want)) : null;
      const names = acct ? [acct.email, acct.name].filter(Boolean).map((v) => v.toLowerCase()) : [want];
      return { sessions: want ? sessions.filter((s) => names.includes(s.account.toLowerCase())) : sessions };
    },
  },
  {
    name: 'list_folders',
    description: 'The folders on this computer that have Claude Code sessions, with how many each has. Use list_folder_sessions for one folder\'s sessions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run() {
      const r = await bridge('/api/projects');
      return { folders: (r.projects || []).map((p) => ({ project: p.id, name: p.name, sessions: p.sessions, updated: iso(p.updated) })) };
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
        title: d.title, folder: d.folder, account: d.account, runs: d.runs, model: m.model || d.model, started: iso(d.started), updated: iso(d.updated),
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
        cards: (p.cards || []).map((c) => ({ question: c.question, options: (c.options || []).map((o) => o.label), recommended: c.recommended, time: iso(c.time) })),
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
      return { account: u.account, weekly: u.weekly, resets: iso(u.resets), fiveHour: u.fiveHour, fable: u.fable, fableResets: iso(u.fableResets) };
    },
  },
];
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

async function rpc(msg) {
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
        instructions: 'Read-only view of the Claude Code sessions and Claude Projects on the computer running the Cuff Code bridge, across every claude.ai account it is signed in to. Start with list_accounts, list_sessions or recent_updates; get_session and get_project read one chat.',
      });
    case 'ping': return rpcResult(msg.id, {});
    case 'tools/list': return rpcResult(msg.id, { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema, annotations: { title: name.replace(/_/g, ' '), ...ro } })) });
    case 'tools/call': {
      const tool = tools.find((t) => t.name === p.name);
      if (!tool) return rpcError(msg.id, -32602, 'Unknown tool');
      const args = p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments) ? p.arguments : {};
      const bad = checkArgs(tool.inputSchema, args);
      if (bad) return rpcResult(msg.id, { content: [{ type: 'text', text: bad }], isError: true });
      try {
        const out = await tool.run(args);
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

// Fixed-window counters: [key] -> { start, n }, O(1) a request. At most MAX_COUNTERS: when full, the ones whose
// window has passed go, in insertion order, a few at a time; a caller who finds it still full is counted only in
// the limit for everyone.
const counters = new Map();
function over(key, [max, window], count = true) {
  const now = Date.now();
  let c = counters.get(key);
  if (!c || now - c.start >= window) {
    if (!c && counters.size >= MAX_COUNTERS) {
      let n = 0;
      for (const [k, v] of counters) { if (++n > 50) break; if (now - v.start >= 60 * MIN) counters.delete(k); }
      if (counters.size >= MAX_COUNTERS) return null; // no room: not counted
    }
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

// A redirect address a client may register: exactly one of REDIRECT_URIS (Claude's callback), or http to the
// device's own loopback (any port and path).
function goodRedirect(u) {
  let url;
  try { url = new URL(u); } catch { return false; }
  if (url.hash || url.username || url.password || url.search) return false;
  if (url.protocol === 'https:') return REDIRECT_URIS.includes(u);
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function metadataResource() {
  return { resource: RESOURCE, authorization_servers: [BASE], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'Cuff Code' };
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
    scopes_supported: [SCOPE],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: false,
  };
}

function register(body) {
  let j;
  try { j = JSON.parse(body); } catch { return [400, { error: 'invalid_client_metadata', error_description: 'Bad JSON' }]; }
  if (!j || typeof j !== 'object') return [400, { error: 'invalid_client_metadata', error_description: 'Bad JSON' }];
  const uris = Array.isArray(j.redirect_uris) ? j.redirect_uris : [];
  if (!uris.length || uris.length > 5 || !uris.every((u) => typeof u === 'string' && u.length <= 500 && goodRedirect(u))) {
    return [400, { error: 'invalid_redirect_uri', error_description: 'redirect_uris: Claude\'s callback (' + REDIRECT_URIS.join(', ') + '), or http://localhost' }];
  }
  if (j.token_endpoint_auth_method && j.token_endpoint_auth_method !== 'none') return [400, { error: 'invalid_client_metadata', error_description: 'Only public clients (token_endpoint_auth_method none)' }];
  const name = plain(j.client_name || 'An MCP client', 60) || 'An MCP client';
  const s = db();
  const id = 'cuff_' + token(18);
  const now = Date.now();
  s.clients[id] = { name, redirects: uris, created: now, approved: 0, used: 0 };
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
function authorizeGet(q) {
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
  // Room for the page: a client keeps its newest few, and when all are taken the oldest page nobody has made an
  // approval code for goes. A page you have run --approve for is never pushed out.
  const mine = [...pending].filter(([, p]) => p.client === clientId);
  const spare = mine.filter(([, p]) => !approvalFor(p.ref)).sort((a, b) => a[1].at - b[1].at);
  for (const [k, p] of spare.slice(0, Math.max(0, mine.length - PENDING_PER_CLIENT + 1))) { pending.delete(k); voidApproval(p.ref, p.exp); }
  if (pending.size >= MAX_PENDING) {
    const oldest = [...pending].filter(([, p]) => !approvalFor(p.ref)).sort((a, b) => a[1].at - b[1].at)[0];
    if (!oldest) return [503, page('Busy', '<p>Too many sign-ins are waiting for approval. Try again in a few minutes.</p>')];
    pending.delete(oldest[0]);
    voidApproval(oldest[1].ref, oldest[1].exp);
  }
  const ref = newRef();
  const id = token(24);
  pending.set(id, { ref, client: clientId, redirect, challenge, state, at: now, exp: now + PENDING_MS, tries: 0 });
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
  codes.set(sha(code), { client: req.client, redirect: req.redirect, challenge: req.challenge, exp: Date.now() + CODE_MS });
  console.log(`[${new Date().toISOString()}] approved ${client.name} (${s4(req.client)}), sign-in ${req.ref}`);
  return [back({ code }), false];
}

// New tokens for [clientId], kept before they are given out; when that fails, none are given and [undo] puts back
// what led here (a rotated refresh token is then still the good one).
function issue(clientId, now = Date.now(), undo = () => {}) {
  const s = db();
  const access = token(32);
  const refresh = token(32);
  const a = sha(access);
  const r = sha(refresh);
  s.access[a] = { client: clientId, aud: RESOURCE, iat: now, exp: now + ACCESS_MS };
  s.refresh[r] = { client: clientId, aud: RESOURCE, iat: now, exp: now + REFRESH_MS };
  s.clients[clientId].used = now;
  save(() => { delete s.access[a]; delete s.refresh[r]; undo(); });
  return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: SCOPE };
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
    return [200, issue(clientId, now)];
  }
  if (f.get('grant_type') === 'refresh_token') {
    const key = sha(f.get('refresh_token') || '');
    const r = own(s.refresh, key) ? s.refresh[key] : null;
    if (!r && own(s.spent, key)) {
      const sp = s.spent[key];
      // Sent again by its own client within moments of its rotation: the answer was lost on the way (a dropped
      // connection), not a copy. Refused, but nobody is signed out.
      if (sp.client === clientId && now - sp.iat < REUSE_GRACE_MS) return bad('invalid_grant', 'Refresh token already used');
      // A refresh token used a second time was copied: every token of that client goes; it signs in again.
      delete s.spent[key];
      signOut(sp.client, 'a used refresh token came back');
      return bad('invalid_grant', 'Refresh token reused: sign in again');
    }
    if (!r || r.client !== clientId || r.exp < now || r.iat < revokedAt()) return bad('invalid_grant', 'Bad or expired refresh token');
    delete s.refresh[key]; // rotated: each refresh token is used once
    s.spent[key] = { client: clientId, iat: now, exp: r.exp };
    return [200, issue(clientId, now, () => { s.refresh[key] = r; delete s.spent[key]; })];
  }
  return bad('unsupported_grant_type', 'authorization_code or refresh_token');
}

function revokePost(body) {
  const f = new URLSearchParams(body);
  const s = db();
  const key = sha(f.get('token') || '');
  let gone = false;
  for (const k of ['access', 'refresh']) if (own(s[k], key)) { delete s[k][key]; gone = true; }
  if (gone) save();
  return [200, {}];
}

// The client an access token was issued to, or null.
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
  return t.client;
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
  const client = bearer(req);
  if (!client) {
    if (limited('mcpFail', req)) return send(res, 429, { error: 'Too many requests' }, { 'Retry-After': '60' });
    return unauthorized(res);
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Only POST' }, { Allow: 'POST' }); // no server-to-client stream, no sessions to end
  const version = req.headers['mcp-protocol-version'];
  if (version && !PROTOCOLS.includes(version)) return send(res, 400, rpcError(null, -32600, 'Unsupported MCP-Protocol-Version'));
  let msg;
  try { msg = JSON.parse(await readBody(req, 64 * 1024)); } catch { return send(res, 400, rpcError(null, -32700, 'Parse error')); }
  if (Array.isArray(msg)) return send(res, 400, rpcError(null, -32600, 'Batches are not supported'));
  const out = await rpc(msg);
  if (!out) { res.writeHead(202, SECURITY_HEADERS); return res.end(); }
  if (msg.method === 'tools/call') console.log(`[${new Date().toISOString()}] ${s4(client)} ${plain(msg.params && msg.params.name || '', 40)}${out.result && out.result.isError ? ' (error)' : ''}`);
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
      const [st, b] = register(await readBody(req, 8 * 1024));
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
      const [st, b, extra] = authorizeGet(url.searchParams);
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
    + '<p>A client calling itself <b>' + esc(client.name) + '</b> (a name it chose; nothing checks it) wants to read the Claude Code sessions and Claude Projects on the computer running your Cuff Code bridge, on every account it is signed in to. It cannot send messages or change anything.</p>'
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
  // the internet can then reach this server directly), else the bridge's own key (a proxy in front, which then
  // doesn't check the certificate: it names no host).
  const certFile = setting('CUFF_MCP_CERT', '');
  const keyFile = setting('CUFF_MCP_KEY', '');
  if (!!certFile !== !!keyFile) { console.error('Set both CUFF_MCP_CERT and CUFF_MCP_KEY, or neither.'); process.exit(1); }
  const tlsFiles = certFile ? [certFile, keyFile] : [path.join(STATE_DIR, CERT_FILE), path.join(STATE_DIR, KEY_FILE)];
  const tlsOptions = () => ({ cert: fs.readFileSync(tlsFiles[0]), key: fs.readFileSync(tlsFiles[1]), minVersion: 'TLSv1.2' });
  let server;
  if (loopback && !certFile && setting('CUFF_MCP_TLS', '') !== '1') server = http.createServer(handler);
  else {
    server = https.createServer(tlsOptions(), handler);
    // A certificate renewed in place (Let's Encrypt every couple of months) is taken up without a restart.
    let stamp = tlsFiles.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join();
    setInterval(() => {
      const now = tlsFiles.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } }).join();
      if (now === stamp) return;
      try { server.setSecureContext(tlsOptions()); stamp = now; console.log(`[${new Date().toISOString()}] took up the renewed certificate`); } catch (e) { console.error('Could not take up the certificate: ' + e.message); }
    }, 60 * MIN).unref();
  }
  server.requestTimeout = 30000;
  server.headersTimeout = 10000;
  server.keepAliveTimeout = 5000;
  server.maxConnections = 256;
  server.listen(PORT, HOST, () => console.log(`Cuff Code MCP server ${VERSION} on ${server instanceof https.Server ? 'https' : 'http'}://${HOST}:${PORT}, for ${RESOURCE}${CLIENT_IP_HEADER ? ' (callers named by ' + CLIENT_IP_HEADER + ')' : ''}${certFile ? ', with ' + path.basename(certFile) : ''}`));
  setInterval(() => { sweep(); try { if (revokedAt() > 0) save(); } catch {} }, MIN).unref();
  return server;
}

if (require.main === module) {
  const arg = process.argv[2];
  if (arg === '--approve') {
    const r = approveCommand(process.argv[3]);
    (r.ok ? console.log : console.error)(r.text);
    if (!r.ok) process.exitCode = 1;
  } else if (arg === '--revoke') {
    writePrivate(REVOKED_FILE, String(Date.now()));
    try { fs.unlinkSync(APPROVALS_FILE); } catch {}
    console.log('Every client is signed out (at once, in a running server too); each has to be added and approved again.');
  } else if (arg === '--status') {
    const s = prune(loadStore());
    const list = Object.entries(s.clients).filter(([, c]) => c.approved);
    if (!list.length) console.log('No client is approved.');
    for (const [id, c] of list) console.log(`${plain(c.name, 60)}  ${id}  approved ${iso(c.approved)}  last used ${iso(c.used) || 'never'}`);
  } else if (arg) {
    console.error('Usage: node bridge/mcp-server.js [--approve [<reference>] | --revoke | --status]');
    process.exit(1);
  } else serve();
}

module.exports = { serve, tools, rpc, goodRedirect, originAllowed };

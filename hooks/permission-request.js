#!/usr/bin/env node
// Claude Code PermissionRequest hook: a session is about to show a permission prompt. Ask the bridge,
// which sends it to the watch (Allow / Deny), and wait for the answer. No answer in time, or no
// bridge: print nothing, and the prompt shows on the computer as usual.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const quiet = () => process.exit(0);
process.on('uncaughtException', quiet);

const state = process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(state, 'config.json'), 'utf8').replace(/^﻿/, '')); } catch {}
const port = Number(process.env.CUFF_PORT || config.CUFF_PORT || 8477);
// 8 hours: the prompt also shows at the computer, and whichever answers first wins.
const wait = Number(process.env.CUFF_PERMISSION_WAIT) || 28800;

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { raw += d; });
process.stdin.on('end', () => {
  let body;
  let token;
  try {
    body = JSON.parse(raw);
    token = fs.readFileSync(path.join(state, 'token'), 'utf8').trim();
  } catch { return quiet(); }
  // The token goes only to the real bridge: a program that took the port while the bridge was down
  // could otherwise collect it. The bridge proves it knows the token (an HMAC of a challenge made
  // here) before it is sent; one loopback request, a few milliseconds. No proof: nothing is sent and
  // the prompt shows on the computer as usual.
  verifyBridge(token, (real) => {
    if (!real) return quiet();
    ask(body, token);
  });
});

function verifyBridge(token, done) {
  const challenge = crypto.randomBytes(16).toString('hex');
  const want = crypto.createHmac('sha256', token).update('cuff-code-bridge:' + challenge).digest('hex');
  const req = http.get({ host: '127.0.0.1', port, path: '/api/identity?challenge=' + challenge, timeout: 3000 }, (res) => {
    let out = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { if (out.length < 4096) out += d; });
    res.on('end', () => {
      let proof = '';
      try { proof = String(JSON.parse(out).proof || ''); } catch {}
      done(proof.length === want.length && crypto.timingSafeEqual(Buffer.from(proof), Buffer.from(want)));
    });
    res.on('error', () => done(false));
  });
  req.on('error', () => done(false));
  req.on('timeout', () => { req.destroy(); done(false); });
}

// The answers for an AskUserQuestion dialog, as the bridge sent them ({question text: answer text}) and as
// Claude Code takes them in the input's `answers`; null unless every question of the dialog has one and
// nothing else is named. (Anything doubtful: the dialog stays at the computer.)
function answersFor(input, sent) {
  const qs = input && Array.isArray(input.questions) ? input.questions : null;
  if (!qs || !qs.length || !sent || typeof sent !== 'object' || Array.isArray(sent)) return null;
  const asked = qs.map((q) => q && q.question);
  const keys = Object.keys(sent);
  if (keys.length !== asked.length || !asked.every((q) => typeof q === 'string' && Object.prototype.hasOwnProperty.call(sent, q))) return null;
  const out = Object.create(null);
  for (const q of asked) {
    if (typeof sent[q] !== 'string' || !sent[q] || sent[q].length > 4000) return null;
    out[q] = sent[q];
  }
  return out;
}

// The prompt's own "don't ask again" choice the watch picked, as Claude Code takes it back in an allow
// decision: the suggestion at that place in this hook's own input, never one the bridge sent; null for none.
function suggestionFor(input, n) {
  const all = input && Array.isArray(input.permission_suggestions) ? input.permission_suggestions : null;
  if (!all || !Number.isInteger(n) || n < 0 || n >= all.length) return null;
  const s = all[n];
  return s && typeof s === 'object' && !Array.isArray(s) ? s : null;
}

function ask(body, token) {
  // hookVersion 2: this hook can carry an answer to a question dialog back (see answersFor); the bridge
  // offers the question to the watch only when it hears so. 3: and one of a permission prompt's own
  // choices besides Allow (see suggestionFor), which the bridge offers only then.
  const data = Buffer.from(JSON.stringify({ ...body, wait, hookVersion: 3 }));
  const req = http.request({
    host: '127.0.0.1', port, path: '/api/permission/ask', method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': data.length },
  }, (res) => {
    let out = '';
    res.setEncoding('utf8');
    res.on('data', (d) => { out += d; });
    res.on('end', () => {
      let reply = {};
      try { reply = JSON.parse(out) || {}; } catch {}
      const answer = reply.answer;
      let decision = null;
      if (body.tool_name === 'AskUserQuestion') {
        // A question is answered, never allowed or denied: Allow would skip it. Only a full set of answers counts.
        const answers = answer === 'answers' ? answersFor(body.tool_input, reply.answers) : null;
        if (answers) decision = { behavior: 'allow', updatedInput: { ...body.tool_input, answers } };
      } else if (answer === 'allow') {
        // Allowed with one of the prompt's choices ("always allow …"): Claude Code keeps it as it would
        // had it been picked at the computer. One that is not in the input: a plain Allow.
        const chosen = reply.suggestion === undefined ? null : suggestionFor(body, reply.suggestion);
        decision = chosen ? { behavior: 'allow', updatedPermissions: [chosen] } : { behavior: 'allow' };
      } else if (answer === 'deny') {
        decision = { behavior: 'deny', message: 'Denied from the watch.' };
      }
      if (decision) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } }));
      process.exit(0);
    });
    res.on('error', quiet);
  });
  req.on('error', quiet);
  req.setTimeout((wait + 10) * 1000, () => { req.destroy(); quiet(); });
  req.end(data);
}

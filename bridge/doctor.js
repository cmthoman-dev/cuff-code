'use strict';
// The doctor: looks at this installation and says, one line per check, OK, WARN or FAIL and what to do.
//
//   node bridge/start.js --doctor            (or: node bridge/doctor.js; on Windows: .\doctor.ps1)
//     --fast   do not read the large model files through (compare their sizes only)
//     --json   print the results as JSON
//
// It only reads: it changes no setting, starts nothing and stops nothing. It never prints the access
// token or the setup key (a test checks that). It ends with a non-zero code when a check FAILs.
//
// Every outside thing a check needs (files, the clock, ports, programs) comes in through [d], so the
// tests (doctor.test.js) run the same code on made-up machines. realDeps() is the real one.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { speechHome } = require('./releases.js');

const FIREWALL_RULE = 'Cuff Code bridge (LAN)'; // the name install.ps1 gives its rule (uninstall.ps1 removes only that name)
const MIN_NODE = 18;
const NODE_LINK = 'https://nodejs.org/en/download';
const CLAUDE_LINK = 'https://claude.com/claude-code';

// Accounts that may hold access to the state folder: you, the system itself, the administrators, and the
// placeholder for "whoever creates the file". Anyone else with access is reported.
const ALLOWED_SIDS = new Set(['S-1-5-18', 'S-1-5-32-544', 'S-1-3-0']);
const SID_NAMES = { 'S-1-1-0': 'Everyone', 'S-1-5-11': 'Authenticated Users', 'S-1-5-32-545': 'Users', 'S-1-5-4': 'Interactive' };

const res = (id, status, text, fix = '') => ({ id, status, text, fix });
const ok = (id, text) => res(id, 'OK', text);
const warn = (id, text, fix) => res(id, 'WARN', text, fix);
const fail = (id, text, fix) => res(id, 'FAIL', text, fix);

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|localhost|\[::1\])$/i;
const ALL_INTERFACES = /^(0\.0\.0\.0|::|\[::\]|)$/;
const isLoopback = (h) => LOOPBACK.test(String(h).trim());
const isAllInterfaces = (h) => ALL_INTERFACES.test(String(h).trim());
/** An address on a private network (10/8, 172.16/12, 192.168/16, link-local, the carrier-grade 100.64/10 of tunnels). */
function isPrivateAddress(h) {
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(String(h).trim());
  if (!m) return /^f[cd][0-9a-f]{2}:/i.test(String(h)) || /^fe80:/i.test(String(h));
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
}

/** The setting [name]: the environment first, then config.json (the bridge's own order), then [def]. */
function setting(d, config, name, def = '') {
  if (d.env[name] !== undefined && d.env[name] !== '') return String(d.env[name]);
  if (config && config[name] !== undefined && config[name] !== null) return String(config[name]);
  return def;
}

const humanBytes = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');

// ---- pure evaluators (the parts worth testing on their own) --------------------------------------------

/** Who has access, from [acl] = { user: SID of the current user, entries: [{ sid, type, rights }] }: the names (or SIDs) of everyone else who is let in. */
function aclOthers(acl) {
  const user = String((acl && acl.user) || '');
  const others = new Set();
  for (const e of (acl && acl.entries) || []) {
    if (String(e.type).toLowerCase() !== 'allow') continue;
    const sid = String(e.sid || '');
    if (!sid || sid === user || ALLOWED_SIDS.has(sid)) continue;
    others.add(SID_NAMES[sid] || sid);
  }
  return [...others].sort();
}

/** What the firewall rules say about this bridge. [rules]: [{ name, enabled, direction, action, profile, program, protocol, localPort, remoteAddress }]. */
function evaluateFirewall(rules, { port, node, exposed }) {
  const id = 'firewall';
  if (!exposed) return ok(id, 'no rule needed: the bridge listens on this computer only');
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const live = (rules || []).filter((r) => same(r.enabled, 'true') && same(r.direction, 'inbound') && same(r.action, 'allow'));
  const ours = live.filter((r) => r.name === FIREWALL_RULE);
  const widths = (r) => {
    const w = [];
    if (/public|domain|any/i.test(String(r.profile))) w.push('profile ' + r.profile);
    if (/^(any|\*)?$/i.test(String(r.remoteAddress || ''))) w.push('from any address');
    return w;
  };
  const wider = live.filter((r) => r.name !== FIREWALL_RULE && same(r.program, node) && widths(r).length);
  const widerText = [...new Set(wider.map((r) => '"' + r.name + '" (' + widths(r).join(', ') + ')'))].join('; ');
  const fix = 'run install.ps1 -Lan (it asks first), or in an elevated PowerShell: New-NetFirewallRule -DisplayName "' + FIREWALL_RULE + '" -Direction Inbound -Action Allow -Profile Private -Protocol TCP -LocalPort ' + port + ' -Program "' + node + '" -RemoteAddress LocalSubnet';
  if (!ours.length) {
    if (wider.length) return warn(id, 'Windows allows this program in more widely than the home network: ' + widerText, 'narrow it to the Private profile and the local subnet, or delete it and use the rule from install.ps1 -Lan');
    return warn(id, 'no firewall rule lets the phone in on port ' + port + ' (Windows blocks it until one exists)', fix);
  }
  const bad = [];
  for (const r of ours) {
    const prof = String(r.profile).split(/[,\s]+/).filter(Boolean).map((x) => x.toLowerCase());
    if (prof.join() !== 'private') bad.push('profile is ' + r.profile + ', not Private only');
    if (!same(r.remoteAddress, 'LocalSubnet')) bad.push('remote address is ' + (r.remoteAddress || 'any') + ', not LocalSubnet');
    if (!same(r.protocol, 'TCP')) bad.push('protocol is ' + r.protocol);
    if (!String(r.localPort || '').split(',').map((x) => x.trim()).includes(String(port))) bad.push('port is ' + (r.localPort || 'any') + ', not ' + port);
    if (node && !same(r.program, node)) bad.push('program is ' + (r.program || 'any') + ', not ' + node);
  }
  if (bad.length) return warn(id, 'the rule "' + FIREWALL_RULE + '" is broader or different than intended: ' + [...new Set(bad)].join('; '), 'run install.ps1 -Lan again (it replaces the rule after asking), or fix it in Windows Defender Firewall');
  if (wider.length) return warn(id, 'the rule "' + FIREWALL_RULE + '" is scoped, but another rule is wider: ' + widerText, 'delete or narrow the other rule');
  return ok(id, 'the rule "' + FIREWALL_RULE + '" allows only the Private profile, TCP ' + port + ', this Node.js program, the local subnet');
}

/**
 * The checks on the bind address, with what the firewall check found (a scoped rule makes 0.0.0.0
 * acceptable on Windows). The network always gets https only, with the bridge's own pinned
 * certificate: plain http is for this computer's own tools.
 */
function evaluateBind(host, firewall) {
  const id = 'bind';
  const h = String(host || '').trim();
  if (isLoopback(h) || h === '') return ok(id, 'listens on ' + (h || '127.0.0.1') + ': this computer only');
  const how = 'over https only (its own certificate, pinned by the phone and watch)';
  if (isAllInterfaces(h)) {
    if (firewall && firewall.status === 'OK') return ok(id, 'listens on all interfaces ' + how + '; the firewall rule limits who can reach it (below)');
    return warn(id, 'listens on all interfaces (0.0.0.0) ' + how + ': anyone on a network this computer joins can reach it and guess at the token', 'set CUFF_HOST to this computer\'s home-network address or 127.0.0.1, or limit the firewall to your home network (install.ps1 -Lan)');
  }
  // One specific network address: the bridge listens on it and, for this computer's own setup page,
  // permission hook and tray icon, on 127.0.0.1 too (bridge/listen.js).
  if (isPrivateAddress(h)) return ok(id, 'listens on ' + h + ' (a home-network address) ' + how + ', and on 127.0.0.1 for this computer');
  return warn(id, 'listens on ' + h + ', which is not a private-network address, ' + how + ', and on 127.0.0.1 for this computer', 'use a home-network address, 127.0.0.1 or a tunnel');
}

// ---- the checks ---------------------------------------------------------------------------------------

async function runChecks(d) {
  const out = {};
  const add = (r) => { out[r.id] = r; return r; };
  const state = d.stateDir;
  const bridgeDir = path.join(d.repoDir, 'bridge');

  // Node.js
  const major = Number(String(d.nodeVersion).replace(/^v/, '').split('.')[0]);
  if (!Number.isFinite(major) || major < MIN_NODE) add(fail('node', 'Node.js ' + d.nodeVersion + ' is older than ' + MIN_NODE, 'install a current Node.js: ' + NODE_LINK));
  else add(ok('node', 'Node.js ' + d.nodeVersion));

  // Settings file
  let config = {};
  const cfgFile = path.join(state, 'config.json');
  const cfgText = d.readFile(cfgFile);
  if (cfgText === null) add(ok('config', 'no config.json (all settings at their defaults)'));
  else {
    try { config = JSON.parse(cfgText.replace(/^﻿/, '')) || {}; add(ok('config', 'config.json reads fine')); } catch (e) { add(fail('config', 'config.json is not valid JSON (' + e.message + '): the bridge ignores all of it', 'fix or delete ' + cfgFile)); }
  }
  const envToken = setting(d, null, 'CUFF_TOKEN');
  if (envToken && envToken.length < 16) add(fail('token-env', 'CUFF_TOKEN is under 16 characters: the bridge will not start with it', 'use a longer one, or unset it so the bridge makes its own'));

  const claude = setting(d, config, 'CUFF_CLAUDE', '1') !== '0';
  if (claude) {
    const claudeBin = setting(d, config, 'CUFF_CLAUDE_BIN', 'claude');
    try {
      const r = await d.run(claudeBin, ['--version'], { timeout: 15000 });
      if (r.code === 0) add(ok('claude', 'Claude Code ' + String(r.stdout).trim().split('\n')[0].slice(0, 60)));
      else add(fail('claude', 'Claude Code ("' + claudeBin + '") ran but failed', 'run "' + claudeBin + ' --version" yourself; reinstall from ' + CLAUDE_LINK));
    } catch (e) {
      add(fail('claude', 'Claude Code ("' + claudeBin + '") was not found', 'install it from ' + CLAUDE_LINK + ' and sign in, or set CUFF_CLAUDE_BIN'));
    }
  }
  if (setting(d, config, 'CUFF_CODEX') === '1') {
    const bin = setting(d, config, 'CUFF_CODEX_BIN', 'codex');
    try {
      const r = await d.run(bin, ['--version'], { timeout: 15000 });
      if (r.code !== 0) throw Error();
      add(ok('codex', 'Codex ' + String(r.stdout).trim().slice(0, 80)));
    } catch {
      add(fail('codex', 'Codex CLI unavailable', 'install Codex or set CUFF_CODEX_BIN to its executable'));
    }
  } else if (!claude) add(fail('providers', 'No chat provider enabled', 'enable Claude or Codex in setup'));

  // The bridge's folder and token: who can read them
  const token = envToken || (d.readFile(path.join(state, 'token')) || '').trim();
  const tokenFile = path.join(state, 'token');
  if (d.platform === 'win32') {
    for (const [id, label, target, need] of [['state-perms', 'state folder', state, true], ['token-perms', 'token file', tokenFile, false]]) {
      if (!d.exists(target)) { add(need ? warn(id, label + ' does not exist yet', 'start the bridge once (node bridge/start.js)') : ok(id, 'no ' + label + ' yet (the bridge makes one on its first start)')); continue; }
      let acl = null;
      try {
        const r = await d.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ACL_SCRIPT], { timeout: 30000, env: { CUFF_TARGET: target } });
        acl = JSON.parse(r.stdout);
      } catch { /* reported below */ }
      if (!acl) { add(warn(id, 'could not read who has access to the ' + label, 'run: icacls "' + target + '"')); continue; }
      const others = aclOthers(acl);
      if (others.length) add(warn(id, label + ' can also be opened by: ' + others.join(', '), 'install.ps1 restricts it to your account; or: icacls "' + target + '" /inheritance:r /grant:r "' + os.userInfo().username + ':(OI)(CI)F"'));
      else add(ok(id, label + ' is limited to your account (and the system)'));
    }
  } else {
    const modeOf = (p) => { const s = d.stat(p); return s ? s.mode & 0o777 : null; };
    const dirMode = modeOf(state);
    if (dirMode === null) add(warn('state-perms', 'state folder does not exist yet', 'start the bridge once (node bridge/start.js)'));
    else if (dirMode & 0o077) add(warn('state-perms', 'state folder is open to other accounts (mode ' + dirMode.toString(8) + ')', 'chmod 700 "' + state + '"'));
    else add(ok('state-perms', 'state folder is limited to your account (mode ' + dirMode.toString(8) + ')'));
    const fileMode = modeOf(tokenFile);
    if (fileMode === null) add(ok('token-perms', 'no token file yet (the bridge makes one on its first start)'));
    else if (fileMode & 0o077) add(warn('token-perms', 'token file is open to other accounts (mode ' + fileMode.toString(8) + ')', 'chmod 600 "' + tokenFile + '"'));
    else add(ok('token-perms', 'token file is limited to your account (mode ' + fileMode.toString(8) + ')'));
  }

  // Where it listens, and the firewall in front of it
  const host = setting(d, config, 'CUFF_HOST', '127.0.0.1');
  const port = Number(setting(d, config, 'CUFF_PORT', '8477')) || 8477;
  const exposed = !isLoopback(host);
  let firewall = null;
  if (d.platform === 'win32') {
    if (!exposed) firewall = evaluateFirewall([], { port, node: d.execPath, exposed });
    else {
      try {
        const r = await d.run('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', FIREWALL_SCRIPT], { timeout: 60000, env: { CUFF_NODE: d.execPath } });
        const parsed = r.stdout.trim() ? JSON.parse(r.stdout) : [];
        firewall = evaluateFirewall(Array.isArray(parsed) ? parsed : [parsed], { port, node: d.execPath, exposed });
      } catch (e) {
        firewall = warn('firewall', 'could not read the firewall rules', 'open Windows Defender Firewall > Advanced settings > Inbound rules and check the rule for Node.js');
      }
    }
    add(firewall);
  } else if (exposed) {
    add(warn('firewall', 'the bridge is open to the network: check this computer\'s firewall allows port ' + port + ' from your home network only (not read here)', 'for example: sudo ufw allow from 192.168.1.0/24 to any port ' + port + ' proto tcp (your network\'s range)'));
  } else add(ok('firewall', 'no rule needed: the bridge listens on this computer only'));
  add(evaluateBind(host, d.platform === 'win32' ? firewall : null));

  // Does the port answer, and is it the bridge
  const target = isLoopback(host) || isAllInterfaces(host) ? '127.0.0.1' : host;
  const up = await d.tcp(target, port);
  if (!up) {
    add(fail('port', 'nothing answers on ' + target + ':' + port + ': the bridge is not running', 'start it: node bridge/start.js (on Windows .\\bridge\\start.ps1)'));
  } else {
    add(ok('port', 'something answers on ' + target + ':' + port));
    const challenge = d.randomHex(16);
    let reply = null;
    // Asked in plain http (the identity question is one of the few things plain http is for), so on
    // 127.0.0.1, where a bridge with one network address listens too: the network address itself
    // answers plain http with "pair again" (it speaks https to the network).
    const asked = target === '127.0.0.1' || await d.tcp('127.0.0.1', port) ? '127.0.0.1' : target;
    try { reply = await d.http(asked, port, '/api/identity?challenge=' + challenge); } catch { /* none */ }
    let proof = '';
    try { proof = JSON.parse(reply && reply.body).proof || ''; } catch { /* none */ }
    if (reply && reply.status === 401) add(warn('identity', 'the program on port ' + port + ' answers "Bad token" to the identity question: most likely a bridge from before that check existed, so it cannot be told apart from another program', 'update and restart the bridge (git pull, then node bridge/start.js --restart), then run this again'));
    else if (!reply || reply.status !== 200 || !proof) add(fail('identity', 'the program on port ' + port + ' does not answer like the Cuff Code bridge', 'something else is using the port: stop it, or set CUFF_PORT to another port (then pair again)'));
    else if (!token) add(warn('identity', 'the bridge answers, but there is no token here to check it against', 'start the bridge once so it makes a token, or check CUFF_STATE_DIR'));
    else {
      const want = crypto.createHmac('sha256', token).update('cuff-code-bridge:' + challenge).digest('hex');
      const a = Buffer.from(want), b = Buffer.from(String(proof));
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) add(ok('identity', 'it is the Cuff Code bridge with this token (proved without sending the token)'));
      else add(fail('identity', 'the program on port ' + port + ' knows a different token: it is another bridge (another state folder) or something else', 'stop it, or use the state folder it was started with (CUFF_STATE_DIR)'));
    }
  }

  // With one specific network address the bridge also listens on 127.0.0.1: the setup page, the permission
  // hook, the tray icon and start.js all use it. A bridge from before that did not, and they fail.
  if (up && !isLoopback(host) && !isAllInterfaces(host)) {
    if (await d.tcp('127.0.0.1', port)) add(ok('loopback', 'the bridge also answers on 127.0.0.1:' + port + ' (the setup page, permission hook and tray icon use it)'));
    else add(warn('loopback', 'the bridge answers on ' + host + ' but not on 127.0.0.1:' + port + ': the setup page, the permission hook and the tray icon cannot reach it', 'update and restart the bridge (git pull, then node bridge/start.js --restart): newer versions listen on 127.0.0.1 as well'));
  }

  // The speech server (dictation), if installed
  const sttPort = Number(setting(d, config, 'CUFF_STT_PORT', '8791')) || 8791;
  // The speech setup (.venv, models/) is in the speech home: bridge/stt in a checkout, <install folder>/stt in a
  // release install (so every version finds it; releases.js).
  const sttHome = speechHome(bridgeDir, { CUFF_STT_HOME: setting(d, config, 'CUFF_STT_HOME', '') });
  const venvPython = path.join(sttHome, '.venv', d.platform === 'win32' ? 'Scripts' : 'bin', d.platform === 'win32' ? 'python.exe' : 'python');
  const dictation = d.exists(venvPython);
  if (d.platform !== 'win32') add(ok('speech', 'dictation on this computer is Windows-only: not used here'));
  else if (!dictation) add(ok('speech', 'dictation is not installed (no ' + path.join(sttHome, '.venv') + '; optional: install.ps1 -Dictation)'));
  else if (!(await d.tcp('127.0.0.1', sttPort))) add(ok('speech', 'the speech server is not running (the bridge starts it the first time you dictate)'));
  else {
    const key = (d.readFile(path.join(state, 'stt-secret')) || '').trim();
    if (!/^[0-9a-f]{32,}$/.test(key)) add(warn('speech', 'something listens on port ' + sttPort + ' but there is no valid stt-secret to check it with', 'restart the bridge (node bridge/start.js --restart)'));
    else {
      const ts = d.now();
      const nonce = d.randomHex(8);
      const hm = (label, v) => crypto.createHmac('sha256', key).update(label + ':' + v).digest('hex');
      let line = null;
      try { line = await d.rpc('127.0.0.1', sttPort, JSON.stringify({ hello: true, nonce, ts, auth: hm('cuff-code-stt', ts) }) + '\n'); } catch { /* none */ }
      let j = null;
      try { j = JSON.parse(line); } catch { /* none */ }
      if (j && typeof j.proof === 'string' && j.proof === hm('server', nonce)) add(ok('speech', 'the speech server is running and knows this bridge\'s key'));
      else add(warn('speech', 'something on port ' + sttPort + ' is not this bridge\'s speech server (it did not prove the key)', 'stop it, or restart the bridge (node bridge/start.js --restart)'));
    }
  }

  // Model files against their SHA-256
  for (const r of await checkModels(d, config, { bridgeDir, sttHome, dictation })) add(r);

  const order = ['node', 'claude', 'codex', 'providers', 'config', 'token-env', 'state-perms', 'token-perms', 'bind', 'firewall', 'port', 'loopback', 'identity', 'speech', 'speaker-model'];
  const rest = Object.keys(out).filter((k) => !order.includes(k));
  return [...order, ...rest].filter((k) => out[k]).map((k) => out[k]);
}

async function checkModels(d, config, { bridgeDir, sttHome = path.join(bridgeDir, 'stt'), dictation }) {
  const results = [];
  let pins = null;
  try { pins = JSON.parse(d.readFile(path.join(bridgeDir, 'stt', 'models.json'))); } catch { /* below */ }
  if (!pins) return [fail('speaker-model', 'bridge/stt/models.json (the expected model checksums) is missing or unreadable', 'restore it from the repository (git checkout bridge/stt/models.json)')];
  const quick = !!d.quick;
  const sha = async (file) => d.sha256File(file);

  // Voice match's speaker model
  const spk = path.join(sttHome, ...pins.speaker.file.split('/'));
  const st = d.stat(spk);
  // Why the speech server last refused it (server.py writes this beside the model; the expected file in place removes it).
  let refused = null;
  try { refused = JSON.parse(d.readFile(spk + '.refused.json')); } catch { /* none */ }
  const pinned = pins.speaker.size + ' bytes, SHA-256 ' + pins.speaker.sha256;
  if (!st && refused && refused.reason) results.push(fail('speaker-model', 'speaker model missing: Voice match cannot record a voice sample. The last try' + (refused.time ? ' (' + refused.time + ')' : '') + ' was refused: ' + refused.reason, 'put the expected file (' + pinned + ') at ' + spk + ', for example from another computer where Voice match works; a different file is never used (docs/SETUP.md, Voice match)'));
  else if (!st) results.push(ok('speaker-model', dictation ? 'speaker model (Voice match) not downloaded yet: it downloads when you first set up Voice match' : 'speaker model not downloaded (needs dictation)'));
  else if (st.size !== pins.speaker.size) results.push(fail('speaker-model', 'speaker model has the wrong size (' + st.size + ', expected ' + pins.speaker.size + ')', 'delete ' + spk + ' so the speech server downloads it again'));
  else if ((await sha(spk)) !== pins.speaker.sha256) results.push(fail('speaker-model', 'speaker model does not match its SHA-256: the speech server will not use it', 'delete ' + spk + ' so it downloads again'));
  else results.push(ok('speaker-model', 'speaker model matches its SHA-256 (' + humanBytes(st.size) + ')'));

  // The Hugging Face models, at their pinned commits, in the Hugging Face cache
  const hub = d.hfCacheDir;
  const wanted = setting(d, config, 'CUFF_STT_MODEL', 'distil-small.en');
  for (const m of pins.huggingface) {
    const id = 'model-' + m.name;
    const folder = path.join(hub, 'models--' + m.repo.replace(/\//g, '--'));
    const snap = path.join(folder, 'snapshots', m.revision);
    const inUse = m.role === 'punctuation' || [m.name, ...(m.aliases || [])].includes(wanted) || m.name === 'distil-small.en';
    if (!d.exists(snap)) {
      if (d.exists(folder)) results.push(warn(id, m.name + ': the cached copy is not the pinned version (' + m.revision.slice(0, 8) + '); the pinned one downloads the next time it is needed', 'nothing to do; or delete ' + folder + ' to free the old copy'));
      else if (dictation && inUse) results.push(ok(id, m.name + ' not downloaded yet (about ' + humanBytes(m.files.reduce((n, f) => n + f.size, 0)) + '; downloads on first use)'));
      continue;
    }
    const problems = [];
    let hashed = 0;
    for (const f of m.files) {
      const file = path.join(snap, f.name);
      const s = d.stat(file);
      if (!s) { problems.push(f.name + ' is missing'); continue; }
      if (s.size !== f.size) { problems.push(f.name + ' has the wrong size'); continue; }
      if (quick && f.size > 5e6) continue; // size only
      hashed++;
      if ((await sha(file)) !== f.sha256) problems.push(f.name + ' does not match its SHA-256');
    }
    const label = m.name + ' @' + m.revision.slice(0, 8);
    if (problems.length) results.push(fail(id, label + ': ' + problems.join('; '), 'delete ' + folder + ' so it downloads again'));
    else results.push(ok(id, label + ': ' + m.files.length + ' files ' + (quick ? 'have the right sizes' + (hashed ? ' (small ones checked by SHA-256)' : '') : 'match their SHA-256')));
  }
  return results;
}

// ---- PowerShell used on Windows (read only) ------------------------------------------------------------
// Both read their target from an environment variable, so no path is ever put into script text.
const ACL_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  '$acl = Get-Acl -LiteralPath $env:CUFF_TARGET',
  '$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
  '$rows = @($acl.Access | ForEach-Object { $sid = try { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { [string]$_.IdentityReference }; [pscustomobject]@{ sid = $sid; type = [string]$_.AccessControlType; rights = [string]$_.FileSystemRights } })',
  '[pscustomobject]@{ user = $me; entries = $rows } | ConvertTo-Json -Compress -Depth 4',
].join('; ');

const FIREWALL_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  '$found = @()',
  "$found += Get-NetFirewallRule -DisplayName 'Cuff Code bridge*'",
  'Get-NetFirewallApplicationFilter | Where-Object { $_.Program -and $_.Program -ieq $env:CUFF_NODE } | ForEach-Object { $found += Get-NetFirewallRule -AssociatedNetFirewallApplicationFilter $_ }',
  '$rows = @($found | Sort-Object -Property Name -Unique | ForEach-Object { $a = $_ | Get-NetFirewallApplicationFilter; $p = $_ | Get-NetFirewallPortFilter; $r = $_ | Get-NetFirewallAddressFilter; [pscustomobject]@{ name = [string]$_.DisplayName; enabled = [string]$_.Enabled; direction = [string]$_.Direction; action = [string]$_.Action; profile = [string]$_.Profile; program = [string]$a.Program; protocol = [string]$p.Protocol; localPort = (@($p.LocalPort) -join \',\'); remoteAddress = (@($r.RemoteAddress) -join \',\') } })',
  "if ($rows.Count -eq 0) { '[]' } else { ConvertTo-Json -InputObject $rows -Compress -Depth 4 }",
].join('; ');

// ---- the real machine -----------------------------------------------------------------------------------

function realDeps(args = []) {
  const readFile = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
  const stat = (p) => { try { const s = fs.statSync(p); return { size: s.size, mode: s.mode, isDir: s.isDirectory() }; } catch { return null; } };
  const hf = process.env.HF_HUB_CACHE || (process.env.HF_HOME ? path.join(process.env.HF_HOME, 'hub') : path.join(os.homedir(), '.cache', 'huggingface', 'hub'));
  return {
    platform: process.platform,
    nodeVersion: process.version,
    execPath: process.execPath,
    env: process.env,
    quick: args.includes('--fast'),
    stateDir: process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode'),
    repoDir: path.resolve(__dirname, '..'),
    hfCacheDir: hf,
    readFile,
    stat,
    exists: (p) => stat(p) !== null,
    now: Date.now,
    randomHex: (n) => crypto.randomBytes(n).toString('hex'),
    sha256File: (p) => new Promise((resolve, reject) => {
      const h = crypto.createHash('sha256');
      fs.createReadStream(p).on('data', (c) => h.update(c)).on('error', reject).on('end', () => resolve(h.digest('hex')));
    }),
    run: (cmd, argv, opts = {}) => new Promise((resolve, reject) => {
      execFile(cmd, argv, { timeout: opts.timeout || 10000, windowsHide: true, encoding: 'utf8', env: { ...process.env, ...(opts.env || {}) }, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return reject(err);
        resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || '', stderr: stderr || '' });
      });
    }),
    tcp: (host, port) => new Promise((resolve) => {
      const s = net.connect(port, host);
      s.setTimeout(1500);
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
      s.once('timeout', () => { s.destroy(); resolve(false); });
    }),
    http: (host, port, p) => new Promise((resolve, reject) => {
      const req = http.get({ host, port, path: p, timeout: 3000 }, (r) => {
        let body = '';
        r.on('data', (c) => { body += c; if (body.length > 65536) req.destroy(); });
        r.on('end', () => resolve({ status: r.statusCode, body }));
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
    }),
    rpc: (host, port, line) => new Promise((resolve) => {
      let out = '';
      const s = net.connect(port, host);
      const done = (v) => { clearTimeout(timer); s.destroy(); resolve(v); };
      const timer = setTimeout(() => done(null), 2000);
      s.once('connect', () => s.write(line));
      s.on('data', (c) => { out += c; if (out.includes('\n')) done(out.split('\n')[0]); });
      s.once('error', () => done(null));
      s.once('close', () => done(null));
    }),
  };
}

/** One line per check; [fix] on a line of its own under it. */
function format(results) {
  const lines = [];
  for (const r of results) {
    lines.push(r.status.padEnd(4) + '  ' + r.id + ': ' + r.text);
    if (r.fix && r.status !== 'OK') lines.push('      -> ' + r.fix);
  }
  const fails = results.filter((r) => r.status === 'FAIL').length;
  const warns = results.filter((r) => r.status === 'WARN').length;
  lines.push('', fails ? fails + ' failed, ' + warns + ' warnings.' : warns ? 'No failures, ' + warns + ' warning' + (warns > 1 ? 's' : '') + '.' : 'All good.');
  return lines.join('\n');
}

async function main(args = process.argv.slice(2), deps = null, print = console.log) {
  const d = deps || realDeps(args);
  const results = await runChecks(d);
  print(args.includes('--json') ? JSON.stringify(results, null, 2) : format(results));
  return results.some((r) => r.status === 'FAIL') ? 1 : 0;
}

module.exports = { runChecks, evaluateFirewall, evaluateBind, aclOthers, isPrivateAddress, isLoopback, isAllInterfaces, format, main, realDeps, FIREWALL_RULE };

if (require.main === module) main().then((code) => { process.exitCode = code; });

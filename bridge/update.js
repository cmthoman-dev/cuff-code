#!/usr/bin/env node
// Updates the bridge to a release, checks that the new one comes up, and goes back by itself if it does not.
// One command instead of "git pull, then restart". The way in is the bridge itself:
//
//   node bridge/bridge.js --update          the newest published release
//   node bridge/bridge.js --check-update    say what is installed and what is newest; change nothing
//   node bridge/bridge.js --rollback        back to the version before the last update
//   node bridge/bridge.js --update --version 2.1.0   a particular release (older ones too)
//   node bridge/bridge.js --update --pre    the newest published release OR pre-release (a release candidate,
//                                           2.2.0-rc.1): for testing what comes next. Without --pre a
//                                           pre-release is never taken; --version 2.2.0-rc.1 names one.
//   node bridge/bridge.js --update --switch-to-releases   move a git checkout (or an unpacked bundle) over to
//                                           releases: install, re-point the logon task, move the dictation setup
//
// bridge.js hands these to this file and exits: it starts no server, so it never clashes with the bridge
// that is running (which this restarts). `node bridge/update.js [--check] [--rollback] ...` is the same
// thing run directly, and start.js --update / start.ps1 -Update are aliases. Options:
//   --no-restart  switch, but leave the running bridge alone (restart it yourself). Nothing is deleted then.
//   --force       do it even when that version is already the current one (unpacks it again if it is not
//                 the one in use; restarts the bridge either way)
//   --root DIR    the folder of versions (default below; CUFF_INSTALL_DIR does the same)
//
// What it does: asks GitHub for the release's bridge bundle (bridge-bundle-vX.Y.Z.tar.gz), its SHA256SUMS
// and SHA256SUMS.sig. It checks the signatures of SHA256SUMS against the public keys in release-key.pub of
// the copy that is running (release-keys.js: Ed25519 always; ML-DSA-65 too on Node 24.6.0 or later, where it
// is enforced), and refuses to go on without good ones. Only then does it believe the bundle's hash in
// SHA256SUMS and check the bundle against it. Then it unpacks it into <root>/versions/X.Y.Z (a version
// already there is not touched), checks it holds that version, points <root>/current at it and restarts the
// bridge with start.js --restart. Then the health check: for about 15 seconds (CUFF_UPDATE_HEALTH_SEC) it
// asks the bridge's port for /api/identity, wants the proof that it knows the token, and wants the bridge
// that answers to be the new version (the state folder's running.json). If it does not come up, `current`
// goes back to the version before, that one is restarted, and the update reports failure. Only after a
// healthy restart are old versions deleted: the current one, the previous one (for --rollback) and the one
// the running bridge was started from are always kept; a folder is renamed to .trash-* before it is deleted,
// so a file Windows keeps locked never leaves half a version behind under its real name. The bridge's own
// folder (~/.cuffcode: token, settings, logs) is only read, never changed.
//
// A git checkout is developer mode: there you update with git, and this says so and does nothing (unless
// you name a folder of versions with --root or CUFF_INSTALL_DIR, or switch it with --switch-to-releases). No
// dependencies: HTTPS, gzip, Ed25519 and ML-DSA are Node's own, the tar reader is tar.js.
//
// The signature is what shows the release is the maintainer's: a changed bundle, a changed SHA256SUMS or a
// release made by anyone else fails it. The build attestation (docs/SETUP.md, "Verifying a download") is
// an extra check by hand, of which commit and workflow built the files. Its limits (no protection against
// being held back on an old release, and a takeover of the maintainer's GitHub account): SECURITY.md.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const releases = require('./releases.js');
const releaseKeys = require('./release-keys.js');
const tar = require('./tar.js');
const { parse, compare, isCandidate, isGitCheckout } = require('./version.js');

const DEFAULT_API = 'https://api.github.com/repos/cmthoman-dev/cuff-code';
const MAX_JSON = 2 * 1024 * 1024;
const MAX_BUNDLE = 100 * 1024 * 1024;
const LOCK_STALE_MS = 15 * 60 * 1000;
const LOGON_TASK = 'Cuff Code bridge'; // the name docs/SETUP.md gives the logon task (uninstall.ps1 removes it)

class UpdateError extends Error {}
const fail = (message) => { throw new UpdateError(message); };

const isLoopback = (host) => /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/i.test(host);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// GET a URL into a Buffer. https only (plain http only for this computer's own address, which is what a
// test server uses). Follows a few redirects (GitHub serves downloads from another host); the token
// goes only to the host it was meant for, never along a redirect to another.
function get(url, { token = '', accept = '', max = MAX_JSON, hops = 5, origin = null } = {}) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch { return reject(new UpdateError('Not a web address: ' + url)); }
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLoopback(u.hostname))) {
      return reject(new UpdateError('Refusing ' + u.protocol + '//' + u.host + ': updates are fetched over https only.'));
    }
    const first = origin || u.origin;
    const headers = { 'User-Agent': 'cuff-code-update', Accept: accept || 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    // A token is optional (a public repository needs none): it only raises GitHub's rate limit for the API.
    if (token && u.origin === first) headers.Authorization = 'Bearer ' + token;
    const req = (u.protocol === 'https:' ? https : http).get(u, { headers, timeout: 60_000 }, (res) => {
      const status = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        res.resume();
        if (hops <= 0) return reject(new UpdateError('Too many redirects from ' + u.host + '.'));
        return resolve(get(new URL(res.headers.location, u).href, { token, accept, max, hops: hops - 1, origin: first }));
      }
      if (status !== 200) {
        res.resume();
        return reject(Object.assign(new UpdateError('GitHub answered ' + status + ' for ' + u.host + u.pathname + '.'), { status }));
      }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > max) { req.destroy(new UpdateError('The download from ' + u.host + ' is larger than ' + max + ' bytes: stopped.')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new UpdateError('No answer from ' + u.host + ' within a minute.')));
    req.on('error', (e) => reject(e instanceof UpdateError ? e : new UpdateError('Could not reach ' + u.host + ': ' + (e.code || e.message))));
  });
}

async function getJson(url, token) {
  const body = await get(url, { token });
  try { return JSON.parse(body.toString('utf8')); } catch { return fail('GitHub did not send JSON for ' + url + '.'); }
}

// The sum for `name` in a SHA256SUMS file ("<64 hex>  name", or "<64 hex> *name"), or ''.
function sumFor(text, name) {
  for (const line of text.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
    if (m && m[2] === name) return m[1].toLowerCase();
  }
  return '';
}

// Where the versions are: --root, then CUFF_INSTALL_DIR, then the folder this copy sits in when it is
// <root>/versions/<v>/bridge, then the platform default.
function rootFor(opts, env, bridgeDir) {
  if (opts.root) return path.resolve(opts.root);
  if (env.CUFF_INSTALL_DIR) return releases.installRoot(env);
  return releases.releaseRootOf(bridgeDir) || releases.installRoot(env);
}

function parseArgs(argv) {
  const o = { check: false, rollback: false, restart: true, force: false, switch: false, pre: false, version: '', root: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') o.check = true;
    else if (a === '--rollback') o.rollback = true;
    else if (a === '--no-restart') o.restart = false;
    else if (a === '--force') o.force = true;
    else if (a === '--pre') o.pre = true;
    else if (a === '--switch-to-releases') o.switch = true;
    else if (a === '--version' || a === '--root') {
      if (!argv[i + 1]) fail(a + ' needs a value.');
      o[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--version=')) o.version = a.slice(10);
    else if (a.startsWith('--root=')) o.root = a.slice(7);
    else fail('Unknown option ' + a + '. Options: --check, --pre, --version X.Y.Z, --rollback, --switch-to-releases, --no-restart, --force, --root DIR.');
  }
  if (o.version && !parse(o.version)) fail('"' + o.version + '" is not a version: write it like 2.1.0 (or 2.1.0-rc.1 for a release candidate).');
  if (o.rollback && (o.version || o.check || o.switch || o.pre)) fail('--rollback goes to the previous version; it takes no --version, --pre, --check or --switch-to-releases.');
  if (o.switch && o.check) fail('--switch-to-releases changes things; it takes no --check.');
  if (o.switch && !o.restart) fail('--switch-to-releases restarts the bridge to check the release works before it moves anything; it takes no --no-restart.');
  return o;
}

// One update at a time; a lock left behind by a run that died is taken over after a while.
function lock(root) {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, 'update.lock');
  for (let tries = 0; tries < 2; tries++) {
    try {
      fs.writeFileSync(file, String(process.pid), { flag: 'wx' });
      return () => { try { fs.unlinkSync(file); } catch {} };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let age = 0;
      try { age = Date.now() - fs.statSync(file).mtimeMs; } catch {}
      if (age < LOCK_STALE_MS) fail('Another update is running (' + file + '). If it is not, delete that file.');
      try { fs.unlinkSync(file); } catch {}
    }
  }
  return fail('Could not take the update lock ' + file + '.');
}

// --- the bridge that runs: where its state is, which version it is, and whether it answers ---

const stateDirOf = (env) => env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}
// The bridge's port, the way start.js works it out: CUFF_PORT, then config.json, then 8477.
function bridgePort(env) {
  const config = readJson(path.join(stateDirOf(env), 'config.json')) || {};
  return Number(env.CUFF_PORT || config.CUFF_PORT || 8477);
}
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// What the bridge wrote when it started listening (running.json in its state folder): { pid, version, dir },
// or null when there is none or that process has ended.
function runningBridge(env) {
  const r = readJson(path.join(stateDirOf(env), 'running.json'));
  return r && pidAlive(r.pid) && typeof r.dir === 'string' ? r : null;
}
// The version folder under `root` that the running bridge was started from, or ''.
function runningVersion(root, env) {
  const r = runningBridge(env);
  if (!r) return '';
  const rr = releases.releaseRootOf(r.dir);
  return rr && path.resolve(rr).toLowerCase() === path.resolve(root).toLowerCase() ? path.basename(path.dirname(r.dir)) : '';
}

// Whether a bridge that knows the token answers /api/identity on the port (the check the plugin's hook makes
// before it hands the token over). Without a readable token any well-formed proof counts.
function identityAnswers(port, token) {
  return new Promise((resolve) => {
    const challenge = crypto.randomBytes(16).toString('hex');
    const req = http.get({ host: '127.0.0.1', port, path: '/api/identity?challenge=' + challenge, timeout: 2000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (body.length < 4096) body += c; });
      res.on('end', () => {
        let proof = '';
        try { proof = String(JSON.parse(body).proof || ''); } catch {}
        if (res.statusCode !== 200 || !/^[0-9a-f]{64}$/.test(proof)) return resolve(false);
        resolve(!token || proof === crypto.createHmac('sha256', token).update('cuff-code-bridge:' + challenge).digest('hex'));
      });
      res.on('error', () => resolve(false));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

function healthSeconds(env) {
  const n = Number(env.CUFF_UPDATE_HEALTH_SEC);
  return Number.isFinite(n) && n >= 1 && n <= 300 ? n : 15;
}

// After a restart: does the bridge of `version` (in `root`) answer on its port within the health time?
async function healthy(root, version, env) {
  const port = bridgePort(env);
  let token = '';
  try { token = fs.readFileSync(path.join(stateDirOf(env), 'token'), 'utf8').trim(); } catch {}
  const want = path.resolve(releases.versionDir(root, version), 'bridge').toLowerCase();
  const end = Date.now() + healthSeconds(env) * 1000;
  do {
    const r = runningBridge(env);
    if (r && path.resolve(r.dir).toLowerCase() === want && (await identityAnswers(port, token))) return true;
    await sleep(500);
  } while (Date.now() < end);
  return false;
}

function restartWith(start, label, env, log) {
  log('Restarting the bridge on ' + label + ' (start.js --restart).');
  const r = spawnSync(process.execPath, [start, '--restart'], { stdio: 'inherit', env, windowsHide: true, timeout: 120_000 });
  if (r.error || r.status !== 0) { log('start.js --restart did not finish cleanly (' + (r.error ? r.error.message : 'exit ' + r.status) + ').'); return false; }
  return true;
}
const startOf = (root, version) => path.join(releases.versionDir(root, version), 'bridge', 'start.js');
const isUnpacked = (root, version) => !!version && fs.existsSync(path.join(releases.versionDir(root, version), 'bridge', 'bridge.js'));

// --- deleting versions ---

// Renames `dir` out of the way (to .trash-<name>-<random> beside it) and then deletes it. A rename is all or
// nothing, so a file Windows keeps locked never leaves half a version under its real name: what cannot be
// deleted now stays as .trash-*, and the next prune tries again. Throws when even the rename fails.
function trash(dir) {
  const aside = path.join(path.dirname(dir), '.trash-' + path.basename(dir).replace(/^\.(trash|incoming)-/, '') + '-' + crypto.randomBytes(4).toString('hex'));
  fs.renameSync(dir, aside);
  try { fs.rmSync(aside, { recursive: true, force: true }); } catch {}
  return aside;
}

// Keeps the current and previous versions and the one the running bridge was started from; deletes the rest
// (and leftovers: half-unpacked .incoming-* and .trash-* folders). Called only after a restart that the health
// check confirmed. A folder that is in use stays for the next time.
function prune(root, env, log = () => {}) {
  const keep = new Set([releases.readPointer(root, 'current'), releases.readPointer(root, 'previous'), runningVersion(root, env)].filter(Boolean));
  let names = [];
  try { names = fs.readdirSync(releases.versionsDir(root)); } catch { return; }
  for (const n of names) {
    if (keep.has(n)) continue;
    const dir = path.join(releases.versionsDir(root), n);
    if (n.startsWith('.trash-')) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} continue; }
    if (!parse(n) && !n.startsWith('.incoming-')) continue;
    try { trash(dir); if (parse(n)) log('Deleted the old version ' + n + '.'); } catch (e) { log('Could not delete the old version ' + n + ' (' + (e.code || e.message) + '): it stays until the next update.'); }
  }
}

// --- after the pointers have moved: restart, check, and go back on failure ---

// `before`: { current, previous } as they were before this run changed them. `fallbackStart`: the start.js to
// restart when there is no version to go back to (the copy that ran before, e.g. a git checkout being switched).
async function finish(root, version, before, ctx, opts) {
  const { env, log } = ctx;
  if (!opts.restart) {
    log('Not restarting (--no-restart): the running bridge keeps its old version until you run  node ' + startOf(root, version) + ' --restart  (nothing was deleted; old versions are cleared after the next restart that this command checks).');
    return true;
  }
  if (restartWith(startOf(root, version), version, env, log) && (await healthy(root, version, env))) {
    log('The bridge is up on ' + version + ' and answers on port ' + bridgePort(env) + '.');
    prune(root, env, log);
    return true;
  }
  log('The bridge on ' + version + ' did not come up within ' + healthSeconds(env) + ' seconds (see bridge.log and bridge.err.log in ' + stateDirOf(env) + ').');
  const back = before.current && before.current !== version && isUnpacked(root, before.current) ? before.current : '';
  if (before.current) releases.writePointer(root, 'current', before.current); else releases.clearPointer(root, 'current');
  if (before.previous) releases.writePointer(root, 'previous', before.previous); else releases.clearPointer(root, 'previous');
  if (back) {
    log('Going back to ' + back + ', the version before.');
    const ok = restartWith(startOf(root, back), back, env, log) && (await healthy(root, back, env));
    log(ok ? 'Back on ' + back + ', and it answers. ' + version + ' stays unpacked in ' + releases.versionDir(root, version) + ' for a look; nothing else changed.'
      : 'The bridge on ' + back + ' did not come up either: look at bridge.err.log, then run  node ' + startOf(root, back) + ' --restart');
  } else if (ctx.fallbackStart) {
    log('Starting the copy that ran before (' + path.dirname(path.dirname(ctx.fallbackStart)) + ').');
    restartWith(ctx.fallbackStart, 'the copy that ran before', env, log);
  } else {
    log('There is no version to go back to: ' + version + ' stays unpacked in ' + releases.versionDir(root, version) + ' but is not current.');
  }
  return false;
}

// --- installing a release ---

// The release to install: the one named, else the newest published release (GitHub's "latest", which is never a
// pre-release), or with `pre` the newest published release of either kind, a release candidate included.
async function findRelease(api, version, token, pre = false) {
  const tag = version ? 'v' + version : '';
  let release;
  try {
    if (!tag && pre) {
      const list = await getJson(api + '/releases?per_page=30', token);
      const published = (Array.isArray(list) ? list : []).filter((r) => r && !r.draft && parse(r.tag_name));
      published.sort((a, b) => compare(b.tag_name, a.tag_name));
      if (!published.length) fail('There is no published release or pre-release yet.');
      release = published[0];
    } else {
      release = await getJson(api + (tag ? '/releases/tags/' + tag : '/releases/latest'), token);
    }
  } catch (e) {
    if (e instanceof UpdateError && !e.status) throw e;
    if (e.status === 404) fail(tag ? 'There is no published release ' + tag + '.' : 'There is no published release yet (a draft is not visible: publish it on GitHub first).');
    if (e.status === 403 || e.status === 429) fail(e.message + ' GitHub may be limiting requests from this address: try again later, or set GITHUB_TOKEN (any token, no scopes) to raise the limit.');
    throw e;
  }
  if (release.draft) fail('The release ' + release.tag_name + ' is still a draft: publish it first.');
  const name = String(release.tag_name || '').replace(/^v/, '');
  if (!parse(name)) fail('The release is tagged "' + release.tag_name + '", which is not a version.');
  if (version && name !== version) fail('GitHub answered with release ' + release.tag_name + ' for ' + tag + '.');
  return { tag: 'v' + name, version: name, assets: Array.isArray(release.assets) ? release.assets : [] };
}

const PQ_MARK = 'pq-verified';

// Downloads, checks and unpacks `release` into its version folder.
async function unpackRelease(release, dir, ctx) {
  const { root, env, log } = ctx;
  const assetName = 'bridge-bundle-' + release.tag + '.tar.gz';
  const bundle = release.assets.find((a) => a.name === assetName);
  const sums = release.assets.find((a) => a.name === 'SHA256SUMS');
  const sigAsset = release.assets.find((a) => a.name === 'SHA256SUMS.sig');
  if (!bundle) fail('Release ' + release.tag + ' has no ' + assetName + ' (it was made before bridge bundles existed): update with git, or pick a newer release.');
  if (!sums) fail('Release ' + release.tag + ' has no SHA256SUMS: not installing a download that cannot be checked.');
  if (!sigAsset) fail('Release ' + release.tag + ' has no SHA256SUMS.sig, the maintainer\'s signature: not installing an unsigned release.');
  const trusted = ctx.keys;
  if (!trusted.length) fail('This copy has no release signing key (' + ctx.keyFile + ' lists none), so a release cannot be verified and is not installed. Update this copy with git, or unpack a release you have checked by hand.');
  // The post-quantum check is enforced wherever Node can make it, and never given up quietly.
  if (ctx.pqMode === 'broken') fail('This Node.js (' + process.version + ') should check the post-quantum (ML-DSA) signature (it is ' + releaseKeys.MIN_NODE_FOR_ML_DSA + ' or later), but its crypto could not start ML-DSA. Refusing rather than checking Ed25519 alone: reinstall Node.js from nodejs.org. Nothing was installed.');
  const pqMark = path.join(root, PQ_MARK);
  if (ctx.pqMode !== 'check' && fs.existsSync(pqMark)) fail('This install has checked post-quantum (ML-DSA) signatures before (' + pqMark + '), and this Node.js (' + process.version + ') cannot: it needs ' + releaseKeys.MIN_NODE_FOR_ML_DSA + ' or later. Refusing to drop to an Ed25519-only check. Run the update with a newer Node.js (or, if you really mean to, delete that file). Nothing was installed.');
  const fetchAsset = (a) => get(a.browser_download_url, { max: MAX_BUNDLE });
  log('Downloading ' + assetName + '.');
  const [bytes, sumText, sig] = await Promise.all([fetchAsset(bundle), fetchAsset(sums), fetchAsset(sigAsset)]);
  // Before any hash in SHA256SUMS is believed: it must carry a signature of a key this copy trusts.
  const verdict = releaseKeys.verifyRelease(sumText, sig.toString('utf8'), trusted, { pq: ctx.pqMode === 'check' });
  if (!verdict.ok) fail(verdict.error + ' Nothing was installed.');
  log('SHA256SUMS is signed by ' + verdict.signers.join(' and ') + '.');
  for (const w of verdict.warnings) log('WARNING: ' + w);
  const want = sumFor(sumText.toString('utf8'), assetName);
  if (!want) fail('SHA256SUMS does not list ' + assetName + '.');
  const got = crypto.createHash('sha256').update(bytes).digest('hex');
  if (got !== want) fail('The download does not match SHA256SUMS (got ' + got + ', expected ' + want + '). Nothing was installed.');
  log('SHA-256 matches the signed SHA256SUMS.');

  let entries;
  try { entries = tar.unpackGz(bytes, { strip: 1 }); } catch (e) { fail('The bundle cannot be unpacked: ' + e.message); }
  const files = new Map(entries.filter((e) => !e.dir).map((e) => [e.path, e]));
  for (const need of ['VERSION', 'bridge/bridge.js', 'bridge/start.js', 'bridge/update.js']) {
    if (!files.has(need)) fail('The bundle has no ' + need + ': not installing it.');
  }
  // A candidate's bundle says which candidate it is in CANDIDATE, beside the VERSION it is a candidate for.
  const candidate = files.has('CANDIDATE') ? files.get('CANDIDATE').data.toString('utf8').trim() : '';
  const inside = files.get('VERSION').data.toString('utf8').trim() + (candidate ? '-' + candidate : '');
  if (inside !== release.version) fail('The bundle says it is version ' + inside + ', but the release is ' + release.version + '. Nothing was installed.');

  fs.mkdirSync(releases.versionsDir(root), { recursive: true });
  const staging = path.join(releases.versionsDir(root), '.incoming-' + process.pid + '-' + crypto.randomBytes(4).toString('hex'));
  try {
    tar.writeEntries(staging, entries);
    if (fs.existsSync(dir)) {
      // --force over a folder that is there: renamed aside first, so the swap is two renames and never half a folder.
      try { trash(dir); } catch (e) { fail('The folder ' + dir + ' is in use (' + (e.code || e.message) + '), so it was not replaced: a process (the speech server?) has a file in it open. Stop it and run this again. Nothing was changed.'); }
    }
    fs.renameSync(staging, dir);
  } finally {
    try { if (fs.existsSync(staging)) trash(staging); } catch {}
  }
  if (verdict.pqChecked && !fs.existsSync(pqMark)) {
    try { fs.writeFileSync(pqMark, 'A post-quantum (ML-DSA) signature was checked here on ' + new Date().toISOString().slice(0, 10) + ' (release ' + release.tag + ', Node.js ' + process.version + '). From now on an update that cannot check one is refused.\n'); } catch {}
  }
  log('Unpacked into ' + dir + '.');
  return env;
}

// Finds, checks and installs the release and moves the pointers. Returns { version, before, changed }, or null
// when there is nothing to do.
async function install(opts, ctx) {
  const { root, api, token, log, env } = ctx;
  const before = { current: releases.readPointer(root, 'current'), previous: releases.readPointer(root, 'previous') };
  const current = before.current;
  const release = await findRelease(api, opts.version, token, opts.pre);
  log('Installed: ' + (current || 'none') + '. ' + (opts.version ? 'Asked for: ' : opts.pre ? 'Newest release or pre-release: ' : 'Newest release: ') + release.version + '.');
  if (opts.check) {
    const order = current ? compare(release.version, current) : 1;
    log(order > 0 ? 'An update is available: node bridge/bridge.js --update' + (opts.pre ? ' --pre' : '') : 'Up to date.' + (!opts.pre && isCandidate(current) ? ' (' + current + ' is a release candidate: --pre looks at pre-releases too.)' : ''));
    return null;
  }
  const dir = releases.versionDir(root, release.version);
  const unpacked = isUnpacked(root, release.version);
  if (current === release.version && unpacked && !opts.force && !opts.switch) { log('Already on ' + current + '. Nothing to do.'); return null; }
  if (!opts.version && current && compare(release.version, current) < 0 && !opts.force) {
    log('The newest release (' + release.version + ') is older than the installed ' + current + ': nothing to do. --version ' + release.version + ' installs it anyway.' + (!opts.pre && isCandidate(current) ? ' The installed one is a release candidate: --update --pre takes the next candidate, and a plain --update takes the release once it is published.' : ''));
    return null;
  }
  if (!unpacked || (opts.force && current !== release.version)) {
    if (unpacked && runningVersion(root, env) === release.version) fail('Version ' + release.version + ' is the one the bridge runs now, so --force does not unpack it again. Nothing was changed.');
    await unpackRelease(release, dir, ctx);
  } else {
    log('Version ' + release.version + ' is already unpacked in ' + dir + '.');
  }
  if (current !== release.version) {
    if (current) releases.writePointer(root, 'previous', current);
    releases.writePointer(root, 'current', release.version);
  }
  releases.writeLaunchers(root);
  log('Current version: ' + release.version + (current && current !== release.version ? ' (before: ' + current + '; --rollback goes back)' : '') + '.');
  return { version: release.version, before };
}

async function update(opts, ctx) {
  const done = await install(opts, ctx);
  if (!done) return 0;
  return (await finish(ctx.root, done.version, done.before, ctx, opts)) ? 0 : 1;
}

async function rollback(opts, ctx) {
  const { root, log } = ctx;
  const before = { current: releases.readPointer(root, 'current'), previous: releases.readPointer(root, 'previous') };
  const { current, previous } = before;
  if (!previous) fail('There is no previous version to go back to' + (current ? ' (the installed one is ' + current + ')' : ' (nothing is installed in ' + root + ')') + '.');
  if (!isUnpacked(root, previous)) fail('The previous version (' + previous + ') is no longer in ' + releases.versionsDir(root) + '.');
  if (current) releases.writePointer(root, 'previous', current); else releases.clearPointer(root, 'previous');
  releases.writePointer(root, 'current', previous);
  releases.writeLaunchers(root);
  log('Rolled back: current is ' + previous + (current ? ' (it was ' + current + '; running --rollback again returns to it)' : '') + '.');
  return (await finish(root, previous, before, ctx, opts)) ? 0 : 1;
}

// --- moving a git checkout (or an unpacked bundle) over to releases ---

// Ends the speech server that runs from `venv` (it holds files in it open, and Windows will not move a folder
// with open files). Windows only, where dictation runs; only a process whose command line names that venv.
function stopSpeechServer(venv, env, log) {
  if (process.platform !== 'win32') return;
  const script = "$v=$env:CUFF_MOVE_VENV; Get-CimInstance Win32_Process -Filter \"Name='python.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($v, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.CommandLine -match 'server\\.py' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30_000, env: { ...process.env, CUFF_MOVE_VENV: venv + path.sep } });
  const pids = String(r.stdout || '').split(/\s+/).filter(Boolean);
  if (pids.length) log('Stopped the speech server (process ' + pids.join(', ') + ') so its folder can move; the bridge starts it again when you next dictate.');
}

// Moves the dictation setup (.venv and models/) from the copy's own bridge/stt to the install folder's stt/,
// where every release finds it. Leaves what is already there alone.
function moveSpeechSetup(fromHome, toHome, env, log) {
  if (path.resolve(fromHome).toLowerCase() === path.resolve(toHome).toLowerCase()) return true;
  const parts = ['.venv', 'models'].filter((p) => fs.existsSync(path.join(fromHome, p)));
  if (!parts.length) { log('No dictation setup to move (' + fromHome + ' has no .venv or models).'); return true; }
  fs.mkdirSync(toHome, { recursive: true });
  let ok = true;
  for (const p of parts) {
    const from = path.join(fromHome, p);
    const to = path.join(toHome, p);
    if (fs.existsSync(to)) { log(to + ' is there already: ' + from + ' is left where it is (delete it if you do not need it).'); continue; }
    if (p === '.venv') stopSpeechServer(from, env, log);
    try {
      fs.renameSync(from, to);
      log('Moved ' + from + ' to ' + to + '.');
    } catch (e) {
      ok = false;
      log('Could not move ' + from + ' to ' + to + ' (' + (e.code || e.message) + (e.code === 'EXDEV' ? ': another drive' : e.code === 'EPERM' || e.code === 'EBUSY' ? ': a file in it is open' : '') + '). Dictation will not work until it is there: close what uses it and run this again, or move the folder yourself, or make it anew with install.ps1 -Dictation from ' + path.join(releases.installRoot(env), 'versions', '<version>') + '.');
    }
  }
  return ok;
}

// Points the logon task that starts the bridge (docs/SETUP.md) at the install folder's start.ps1, if it now
// points at this copy's bridge\start.ps1. CUFF_LOGON_TASK names another task (the tests use a name that does
// not exist, so a test never touches a real task).
function repointLogonTask(oldStart, newStart, env, log) {
  if (process.platform !== 'win32') return;
  const name = env.CUFF_LOGON_TASK || LOGON_TASK;
  const script = [
    '$t = Get-ScheduledTask -TaskName $env:CUFF_TASK -ErrorAction SilentlyContinue | Where-Object { $_.TaskName -eq $env:CUFF_TASK } | Select-Object -First 1',
    "if (-not $t) { 'none'; exit 0 }",
    '$a = $t.Actions | Select-Object -First 1',
    "if (-not $a -or -not $a.Arguments -or $a.Arguments.IndexOf($env:CUFF_OLD, [StringComparison]::OrdinalIgnoreCase) -lt 0) { 'other'; exit 0 }",
    '$i = $a.Arguments.IndexOf($env:CUFF_OLD, [StringComparison]::OrdinalIgnoreCase)',
    '$args2 = $a.Arguments.Substring(0, $i) + $env:CUFF_NEW + $a.Arguments.Substring($i + $env:CUFF_OLD.Length)',
    '$n = New-ScheduledTaskAction -Execute $a.Execute -Argument $args2',
    'Set-ScheduledTask -TaskName $env:CUFF_TASK -Action $n | Out-Null',
    "'moved'",
  ].join('\n');
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, CUFF_TASK: name, CUFF_OLD: oldStart, CUFF_NEW: newStart } });
  const said = String(r.stdout || '').trim().split(/\s+/).pop();
  if (said === 'moved') log('The logon task "' + name + '" now starts ' + newStart + ' (the version in use, whichever that is).');
  else if (said === 'other') log('The logon task "' + name + '" does not start ' + oldStart + ': left as it is.');
  else if (said === 'none') log('No logon task "' + name + '" (the plugin starts the bridge, or you start it yourself).');
  else log('Could not look at the logon task "' + name + '" (' + (String(r.stderr || '').trim().split('\n')[0] || 'no answer') + '): point it at ' + newStart + ' yourself (docs/SETUP.md).');
}

async function switchToReleases(opts, ctx) {
  const { root, log, env, source } = ctx;
  const checkout = isGitCheckout(source);
  log('Switching ' + source + (checkout ? ' (a git checkout)' : '') + ' over to releases in ' + root + '.');
  const done = await install({ ...opts, switch: true }, ctx);
  const version = releases.readPointer(root, 'current');
  if (!done && !version) return 1;
  const before = done ? done.before : { current: version, previous: releases.readPointer(root, 'previous') };
  if (checkout) releases.setSwitched(root, source, true);
  releases.writeLaunchers(root);
  const ok = await finish(root, version, before, { ...ctx, fallbackStart: path.join(source, 'bridge', 'start.js') }, { ...opts, restart: true });
  if (!ok) {
    if (checkout) releases.setSwitched(root, source, false);
    log('The switch was undone: ' + source + ' runs as before. Nothing else was changed.');
    return 1;
  }
  const moved = moveSpeechSetup(path.join(source, 'bridge', 'stt'), releases.speechHome(path.join(releases.versionDir(root, version), 'bridge'), env), env, log);
  repointLogonTask(path.join(source, 'bridge', 'start.ps1'), path.join(root, 'start.ps1'), env, log);
  log('');
  log('Done: the bridge runs release ' + version + ' from ' + root + '. Update it from now on with');
  log('  node ' + path.join(root, 'start.js') + ' --update');
  if (checkout) log(source + ' is no longer what runs: its start.js and start.ps1 start the release (--here starts the checkout itself), and you may delete it once you do not need it.');
  log('The Claude Code plugin follows releases from GitHub. If you installed it from this folder (claude plugin marketplace add .), switch it so that it does not depend on the folder:');
  log('  claude plugin marketplace remove cuff-code');
  log('  claude plugin marketplace add cmthoman-dev/cuff-code');
  log('  claude plugin install cuff-code@cuff-code');
  return moved ? 0 : 1;
}

// The public keys to trust: release-key.pub next to this file. Another file (CUFF_RELEASE_KEY_FILE) only
// when the release source is this computer's own address, which is how the tests use throwaway keys: a
// setting like that must not be a way to make a real update trust a key of someone else's.
function trustedKeys(env, api, bridgeDir) {
  let host = '';
  try { host = new URL(api).hostname; } catch {}
  const file = env.CUFF_RELEASE_KEY_FILE && isLoopback(host) ? env.CUFF_RELEASE_KEY_FILE : path.join(bridgeDir, 'release-key.pub');
  try { return { file, keys: releaseKeys.readKeyFile(file) }; } catch (e) { return fail(e.message); }
}

// `pqMode`: 'check', 'unavailable' or 'broken' (release-keys.js, pqMode); the default asks the running Node. The tests
// say `pq: false` to stand in for a Node before 24.6.0, and pqMode 'broken' for one whose ML-DSA does not start.
// A packaged Windows app (one installed from the Store or an MSIX, the Claude desktop app among them) does not write
// to the real %LOCALAPPDATA%: Windows keeps what it and the programs it starts write there in the app's own folder
// (Packages\<app>\LocalCache\Local), where no other program finds it. An install made from such a window would be
// one only that app can see. So, before anything is installed in the default folder: write one small file there
// and look whether it turned up in a package's folder instead. Returns that folder, or '' when the write was real.
function redirectedTo(root, env = process.env, { platform = process.platform, write = (f) => fs.writeFileSync(f, '') } = {}) {
  if (platform !== 'win32' || !env.LOCALAPPDATA) return '';
  const rel = path.relative(env.LOCALAPPDATA, root);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return '';
  const packages = path.join(env.LOCALAPPDATA, 'Packages');
  const name = '.write-test-' + require('crypto').randomBytes(6).toString('hex');
  const made = !fs.existsSync(root);
  let found = '';
  try {
    fs.mkdirSync(root, { recursive: true });
    write(path.join(root, name));
    let apps = [];
    try { apps = fs.readdirSync(packages); } catch {}
    for (const app of apps) {
      const copy = path.join(packages, app, 'LocalCache', 'Local', rel);
      if (fs.existsSync(path.join(copy, name))) { found = copy; break; }
    }
  } catch { /* cannot tell: the install itself says what is wrong */ }
  for (const dir of [found, root]) { if (dir) try { fs.rmSync(path.join(dir, name), { force: true }); } catch {} }
  for (const dir of [found, made ? root : '']) { if (dir) try { fs.rmdirSync(dir); } catch {} } // only if empty
  return found;
}

async function main(argv, { env = process.env, log = (m) => console.log(m), bridgeDir = __dirname, pq, pqMode } = {}) {
  let release = () => {};
  try {
    const opts = parseArgs(argv);
    const checkout = path.dirname(bridgeDir);
    const mode = pqMode || (pq === undefined ? releaseKeys.pqMode() : pq ? 'check' : 'unavailable');
    if (isGitCheckout(checkout) && !opts.root && !env.CUFF_INSTALL_DIR && !opts.switch && !releases.isSwitched(releases.installRoot(env), checkout)) {
      log('This is a git checkout (' + checkout + '), the developer setup: it is updated with git, not with this command.');
      log('  git pull');
      log('  node bridge/start.js --restart');
      log('To move it over to releases (installed in ' + releases.installRoot(env) + ', updated with --update, with the logon task and the dictation setup moved along):');
      log('  node bridge/bridge.js --update --switch-to-releases');
      return 0;
    }
    const root = rootFor(opts, env, bridgeDir);
    if (!opts.root && !opts.check) {
      const copy = redirectedTo(root, env);
      if (copy) fail('This window belongs to a packaged Windows app, so Windows would put the install in that app\'s own folder (' + copy + ') and not in ' + root + ', where nothing else would find it.\nRun the same command from an ordinary PowerShell window (Start menu, PowerShell), not from inside the app.');
    }
    const api = (env.CUFF_UPDATE_API || DEFAULT_API).replace(/\/+$/, '');
    const trust = trustedKeys(env, api, bridgeDir);
    const ctx = { root, api, token: env.GITHUB_TOKEN || env.GH_TOKEN || '', log, env, keys: trust.keys, keyFile: trust.file, pqMode: mode, source: checkout };
    if (opts.rollback) { release = lock(root); return await rollback(opts, ctx); }
    if (opts.switch) {
      if (releases.releaseRootOf(bridgeDir)) fail('This copy already is a release install (' + root + '): use --update.');
      release = lock(root);
      return await switchToReleases(opts, ctx);
    }
    if (!opts.check) release = lock(root);
    return await update(opts, ctx);
  } catch (e) {
    if (!(e instanceof UpdateError)) log('Update failed: ' + (e && e.stack || e)); else log(e.message);
    return 1;
  } finally { release(); }
}

module.exports = { main, redirectedTo, sumFor, parseArgs, rootFor, get, trustedKeys, prune, healthy, runningVersion, moveSpeechSetup };

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });

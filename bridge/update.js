#!/usr/bin/env node
// Updates the bridge to a release, and goes back if the new one is worse. One command instead of
// "git pull, then restart". The way in is the bridge itself:
//
//   node bridge/bridge.js --update          the newest published release
//   node bridge/bridge.js --check-update    say what is installed and what is newest; change nothing
//   node bridge/bridge.js --rollback        back to the version before the last update
//   node bridge/bridge.js --update --version 2.1.0   a particular release (older ones too)
//
// bridge.js hands these to this file and exits: it starts no server, so it never clashes with the bridge
// that is running (which this restarts). `node bridge/update.js [--check] [--rollback] ...` is the same
// thing run directly, and start.js --update / start.ps1 -Update are aliases. Options:
//   --no-restart  switch, but leave the running bridge alone (restart it yourself)
//   --force       do it even when that version is already the current one (unpacks it again if it is not
//                 the one in use; restarts the bridge either way)
//   --root DIR    the folder of versions (default below; CUFF_INSTALL_DIR does the same)
//
// What it does: asks GitHub for the release's bridge bundle (bridge-bundle-vX.Y.Z.tar.gz), its SHA256SUMS
// and SHA256SUMS.sig. It checks the signatures of SHA256SUMS against the public keys in release-key.pub of
// the copy that is running (release-keys.js: Ed25519 and, from Node 24.6.0, ML-DSA-65 too, made by the release
// workflow), and refuses to go on without good ones. Only then does it believe the bundle's hash in SHA256SUMS and check the bundle
// against it. Then it unpacks it into <root>/versions/X.Y.Z (a version already there is not touched),
// checks it holds that version, points <root>/current at it and restarts the bridge with
// start.js --restart. The version before stays for --rollback; older ones are deleted. The bridge's own
// folder (~/.cuffcode: token, settings, logs) is never touched.
//
// A git checkout is developer mode: there you update with git, and this says so and does nothing
// (unless you name a folder of versions with --root or CUFF_INSTALL_DIR). No dependencies: HTTPS, gzip
// and Ed25519 are Node's own, the tar reader is tar.js.
//
// The signature is what shows the release is the maintainer's: a changed bundle, a changed SHA256SUMS or a
// release made by anyone else fails it. The build attestation (docs/SETUP.md, "Verifying a download") is
// an extra check by hand, of which commit and workflow built the files.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const { spawnSync } = require('child_process');
const releases = require('./releases.js');
const releaseKeys = require('./release-keys.js');
const tar = require('./tar.js');
const { parse, compare, isGitCheckout } = require('./version.js');

const DEFAULT_API = 'https://api.github.com/repos/cmthoman-dev/cuff-code';
const MAX_JSON = 2 * 1024 * 1024;
const MAX_BUNDLE = 100 * 1024 * 1024;
const LOCK_STALE_MS = 15 * 60 * 1000;

class UpdateError extends Error {}
const fail = (message) => { throw new UpdateError(message); };

const isLoopback = (host) => /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/i.test(host);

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
  const versions = path.dirname(path.dirname(bridgeDir));
  if (path.basename(versions) === 'versions' && parse(path.basename(path.dirname(bridgeDir)))) return path.dirname(versions);
  return releases.installRoot(env);
}

function parseArgs(argv) {
  const o = { check: false, rollback: false, restart: true, force: false, version: '', root: '' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--check') o.check = true;
    else if (a === '--rollback') o.rollback = true;
    else if (a === '--no-restart') o.restart = false;
    else if (a === '--force') o.force = true;
    else if (a === '--version' || a === '--root') {
      if (!argv[i + 1]) fail(a + ' needs a value.');
      o[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--version=')) o.version = a.slice(10);
    else if (a.startsWith('--root=')) o.root = a.slice(7);
    else fail('Unknown option ' + a + '. Options: --check, --version X.Y.Z, --rollback, --no-restart, --force, --root DIR.');
  }
  if (o.version && !parse(o.version)) fail('"' + o.version + '" is not a version: write it like 2.1.0.');
  if (o.rollback && (o.version || o.check)) fail('--rollback goes to the previous version; it takes no --version or --check.');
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

function restartBridge(root, version, env, log) {
  const start = path.join(releases.versionDir(root, version), 'bridge', 'start.js');
  log('Restarting the bridge on ' + version + ' (start.js --restart).');
  const r = spawnSync(process.execPath, [start, '--restart'], { stdio: 'inherit', env, windowsHide: true, timeout: 120_000 });
  if (r.error || r.status !== 0) {
    log('The bridge did not restart cleanly (' + (r.error ? r.error.message : 'exit ' + r.status) + '). The new version is in place: run  node ' + start + ' --restart  yourself, or --rollback.');
    return false;
  }
  return true;
}

// Keep the current and previous versions, delete the rest (a leftover half-unpacked folder too).
// One that is in use (Windows refuses) stays for the next time.
function prune(root) {
  const keep = new Set([releases.readPointer(root, 'current'), releases.readPointer(root, 'previous')]);
  let names = [];
  try { names = fs.readdirSync(releases.versionsDir(root)); } catch { return; }
  for (const n of names) {
    if (keep.has(n)) continue;
    try { fs.rmSync(path.join(releases.versionsDir(root), n), { recursive: true, force: true }); } catch {}
  }
}

async function findRelease(api, version, token) {
  const tag = version ? 'v' + version : '';
  let release;
  try {
    release = await getJson(api + (tag ? '/releases/tags/' + tag : '/releases/latest'), token);
  } catch (e) {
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

async function update(opts, ctx) {
  const { root, api, token, log, env } = ctx;
  const current = releases.readPointer(root, 'current');
  const release = await findRelease(api, opts.version, token);
  log('Installed: ' + (current || 'none') + '. ' + (opts.version ? 'Asked for: ' : 'Newest release: ') + release.version + '.');
  if (opts.check) {
    const order = current ? compare(release.version, current) : 1;
    log(order > 0 ? 'An update is available: node bridge/bridge.js --update' : 'Up to date.');
    return 0;
  }
  const dir = releases.versionDir(root, release.version);
  const unpacked = fs.existsSync(path.join(dir, 'bridge', 'bridge.js'));
  if (current === release.version && unpacked && !opts.force) { log('Already on ' + current + '. Nothing to do.'); return 0; }
  if (!opts.version && current && compare(release.version, current) < 0 && !opts.force) {
    log('The newest release (' + release.version + ') is older than the installed ' + current + ': nothing to do. --version ' + release.version + ' installs it anyway.');
    return 0;
  }

  if (!unpacked || (opts.force && current !== release.version)) {
    const assetName = 'bridge-bundle-' + release.tag + '.tar.gz';
    const bundle = release.assets.find((a) => a.name === assetName);
    const sums = release.assets.find((a) => a.name === 'SHA256SUMS');
    const sigAsset = release.assets.find((a) => a.name === 'SHA256SUMS.sig');
    if (!bundle) fail('Release ' + release.tag + ' has no ' + assetName + ' (it was made before bridge bundles existed): update with git, or pick a newer release.');
    if (!sums) fail('Release ' + release.tag + ' has no SHA256SUMS: not installing a download that cannot be checked.');
    if (!sigAsset) fail('Release ' + release.tag + ' has no SHA256SUMS.sig, the maintainer\'s signature: not installing an unsigned release.');
    const trusted = ctx.keys;
    if (!trusted.length) fail('This copy has no release signing key (' + ctx.keyFile + ' lists none), so a release cannot be verified and is not installed. Update this copy with git, or unpack a release you have checked by hand.');
    const fetchAsset = (a) => get(a.browser_download_url, { max: MAX_BUNDLE });
    log('Downloading ' + assetName + '.');
    const [bytes, sumText, sig] = await Promise.all([fetchAsset(bundle), fetchAsset(sums), fetchAsset(sigAsset)]);
    // Before any hash in SHA256SUMS is believed: it must carry a signature of a key this copy trusts.
    const verdict = releaseKeys.verifyRelease(sumText, sig.toString('utf8'), trusted, { pq: ctx.pq });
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
    const inside = files.get('VERSION').data.toString('utf8').trim();
    if (inside !== release.version) fail('The bundle says it is version ' + inside + ', but the release is ' + release.version + '. Nothing was installed.');

    fs.mkdirSync(releases.versionsDir(root), { recursive: true });
    const staging = path.join(releases.versionsDir(root), '.incoming-' + process.pid + '-' + crypto.randomBytes(4).toString('hex'));
    try {
      tar.writeEntries(staging, entries);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
      fs.renameSync(staging, dir);
    } finally {
      try { fs.rmSync(staging, { recursive: true, force: true }); } catch {}
    }
    log('Unpacked into ' + dir + '.');
  } else {
    log('Version ' + release.version + ' is already unpacked in ' + dir + '.');
  }

  if (current !== release.version) {
    if (current) releases.writePointer(root, 'previous', current);
    releases.writePointer(root, 'current', release.version);
  }
  log('Current version: ' + release.version + (current && current !== release.version ? ' (before: ' + current + '; --rollback goes back)' : '') + '.');
  prune(root);
  if (!opts.restart) { log('Not restarting (--no-restart): the running bridge keeps its old version until you run  node ' + path.join(dir, 'bridge', 'start.js') + ' --restart'); return 0; }
  return restartBridge(root, release.version, env, log) ? 0 : 1;
}

function rollback(opts, ctx) {
  const { root, log, env } = ctx;
  const current = releases.readPointer(root, 'current');
  const previous = releases.readPointer(root, 'previous');
  if (!previous) fail('There is no previous version to go back to' + (current ? ' (the installed one is ' + current + ')' : ' (nothing is installed in ' + root + ')') + '.');
  if (!fs.existsSync(path.join(releases.versionDir(root, previous), 'bridge', 'bridge.js'))) fail('The previous version (' + previous + ') is no longer in ' + releases.versionsDir(root) + '.');
  if (current) releases.writePointer(root, 'previous', current); else releases.clearPointer(root, 'previous');
  releases.writePointer(root, 'current', previous);
  log('Rolled back: current is ' + previous + (current ? ' (it was ' + current + '; running --rollback again returns to it)' : '') + '.');
  if (!opts.restart) { log('Not restarting (--no-restart): restart the bridge yourself.'); return 0; }
  return restartBridge(root, previous, env, log) ? 0 : 1;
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

// `pq`: whether to check the post-quantum (ML-DSA) signature, which this Node can only do from 24.6.0; the
// default asks the running Node, and the tests say false to stand in for an older one.
async function main(argv, { env = process.env, log = (m) => console.log(m), bridgeDir = __dirname, pq = releaseKeys.mlDsaSupported() } = {}) {
  let release = () => {};
  try {
    const opts = parseArgs(argv);
    const checkout = path.dirname(bridgeDir);
    if (isGitCheckout(checkout) && !opts.root && !env.CUFF_INSTALL_DIR) {
      log('This is a git checkout (' + checkout + '), the developer setup: it is updated with git, not with this command.');
      log('  git pull');
      log('  node bridge/start.js --restart');
      log('To use releases instead, unpack a release\'s bridge bundle somewhere else and run its bridge.js --update, or name a folder of versions with --root DIR.');
      return 0;
    }
    const root = rootFor(opts, env, bridgeDir);
    const api = (env.CUFF_UPDATE_API || DEFAULT_API).replace(/\/+$/, '');
    const trust = trustedKeys(env, api, bridgeDir);
    const ctx = { root, api, token: env.GITHUB_TOKEN || env.GH_TOKEN || '', log, env, keys: trust.keys, keyFile: trust.file, pq };
    if (opts.rollback) { release = lock(root); return rollback(opts, ctx); }
    if (!opts.check) release = lock(root);
    return await update(opts, ctx);
  } catch (e) {
    if (!(e instanceof UpdateError)) log('Update failed: ' + (e && e.stack || e)); else log(e.message);
    return 1;
  } finally { release(); }
}

module.exports = { main, sumFor, parseArgs, rootFor, get, trustedKeys };

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });

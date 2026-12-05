'use strict';
// bridge/update.js against a fake release: a throwaway HTTP server that serves release JSON, bridge
// bundles and SHA256SUMS, throwaway folders for the versions, and no real bridge (--no-restart, or a
// stand-in start.js that only leaves a note). Nothing here touches ~/.cuffcode or the real install.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn, execFile } = require('child_process');
const update = require('./update.js');
const tar = require('./tar.js');
const releases = require('./releases.js');
const releaseKeys = require('./release-keys.js');
const { PQ_PUBLIC_PEM } = require('./release-fixture.test.js');
const { build } = require('../scripts/build-bridge-bundle.js');

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const listens = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });

const tmp = (t, prefix = 'cuff-upd-') => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
  return dir;
};
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// A repository's worth of the files a bundle takes, at `version`. Its start.js is a stand-in that only
// writes down how it was run (so a test can see what update.js started, without starting a bridge).
function fakeSource(t, version) {
  const dir = tmp(t, 'cuff-src-');
  put(path.join(dir, 'VERSION'), version + '\n');
  put(path.join(dir, 'bridge', 'bridge.js'), '// bridge ' + version + '\n');
  put(path.join(dir, 'bridge', 'update.js'), '// update\n');
  put(path.join(dir, 'bridge', 'start.js'), "require('fs').writeFileSync(process.env.CUFF_TEST_MARK, process.argv.slice(2).join(' ') + '\\n' + __dirname);\n");
  put(path.join(dir, 'bridge', 'bridge.test.js'), '// a test: not in the bundle\n');
  put(path.join(dir, 'hooks', 'hooks.json'), '{}');
  put(path.join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ version }));
  for (const f of ['LICENSE', 'NOTICE', 'install.ps1', 'install.sh', 'uninstall.ps1', 'doctor.ps1', 'scripts/common.ps1']) put(path.join(dir, f), '# ' + f + '\n');
  return dir;
}
const bundleOf = (t, version) => build({ root: fakeSource(t, version) }).bytes;

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// Throwaway signing keys, made here: the maintainer's real keys never come near a test. KEY is what the
// "installed copy" trusts: an Ed25519 key and an ML-DSA key (on a Node that has none, only a fixture public key:
// the release is then signed with Ed25519 alone, which is what such a Node checks). The key file is named by
// CUFF_RELEASE_KEY_FILE, which only a loopback release source may do. OTHER is a stranger's.
const PQ = releaseKeys.mlDsaSupported();
const gen = (alg) => {
  const k = crypto.generateKeyPairSync(alg);
  return { alg, pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }), id: releaseKeys.fingerprint(k.publicKey) };
};
const hybrid = () => ({ ed: gen('ed25519'), pq: PQ ? gen('ml-dsa-65') : { alg: 'ml-dsa-65', pub: PQ_PUBLIC_PEM, priv: null } });
const KEY = hybrid();
const OTHER = hybrid();
const pubsOf = (...sets) => sets.map((s) => s.ed.pub + '\n' + s.pq.pub).join('\n');
const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-keys-'));
process.on('exit', () => { try { fs.rmSync(keyDir, { recursive: true, force: true }); } catch {} });
const KEY_FILE = path.join(keyDir, 'release-key.pub');
fs.writeFileSync(KEY_FILE, '# throwaway test keys\n' + pubsOf(KEY));
const linesOf = (data, ...parts) => releaseKeys.signLines(Buffer.from(data), parts.filter((x) => x.priv).map((x) => ({ alg: x.alg, id: x.id, key: crypto.createPrivateKey(x.priv) })));
// SHA256SUMS.sig as the release workflow would make it: every private key we have (ML-DSA only where this Node has it).
const sign = (data, who = KEY) => linesOf(data, who.ed, who.pq);

// The API server. `rels`: { '2.1.0': { bundle, sums?, draft?, noBundle?, noSums?, noSig?, sig?, signedSums?, signWith? } }; `latest` is
// what /releases/latest names. SHA256SUMS.sig is, unless said otherwise, KEY's signature of the SHA256SUMS served
// (signedSums: sign other text; signWith: another key; sig: these bytes as they are; noSig: no such asset).
async function releaseServer(t, rels, latest) {
  const seen = { auth: [], paths: [] };
  const cdnSeen = { auth: [], paths: [] };
  const cdn = http.createServer((req, res) => {
    cdnSeen.auth.push(req.headers.authorization || '');
    cdnSeen.paths.push(req.url);
    const m = /^\/cdn\/v([\d.]+)\/(.+)$/.exec(req.url);
    const rel = m && rels[m[1]];
    if (!rel) { res.writeHead(404); res.end(); return; }
    const sums = rel.sums !== undefined ? rel.sums : sha(rel.bundle) + '  bridge-bundle-v' + m[1] + '.tar.gz\n';
    const body = m[2] === 'SHA256SUMS' ? Buffer.from(sums)
      : m[2] === 'SHA256SUMS.sig' ? Buffer.from(rel.sig !== undefined ? rel.sig : sign(rel.signedSums !== undefined ? rel.signedSums : sums, rel.signWith))
        : rel.bundle;
    res.writeHead(200, { 'Content-Length': body.length });
    res.end(body);
  });
  await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
  const cdnBase = 'http://127.0.0.1:' + cdn.address().port;
  let base = '';
  const api = http.createServer((req, res) => {
    seen.auth.push(req.headers.authorization || '');
    seen.paths.push(req.url);
    const json = (code, body) => { const b = Buffer.from(JSON.stringify(body)); res.writeHead(code, { 'Content-Type': 'application/json', 'Content-Length': b.length }); res.end(b); };
    const asset = (v, name) => ({ name, url: base + '/assets/v' + v + '/' + name, browser_download_url: base + '/dl/v' + v + '/' + name });
    const describe = (v) => {
      const r = rels[v];
      const assets = [];
      if (!r.noBundle) assets.push(asset(v, 'bridge-bundle-v' + v + '.tar.gz'));
      if (!r.noSums) assets.push(asset(v, 'SHA256SUMS'));
      if (!r.noSig) assets.push(asset(v, 'SHA256SUMS.sig'));
      return { tag_name: r.tagName || 'v' + v, draft: !!r.draft, assets };
    };
    let m;
    if (req.url === '/repos/o/r/releases/latest') return latest ? json(200, describe(latest)) : json(404, {});
    if ((m = /^\/repos\/o\/r\/releases\/tags\/v([\d.]+)$/.exec(req.url))) return rels[m[1]] ? json(200, describe(m[1])) : json(404, {});
    if ((m = /^\/dl\/v([\d.]+)\/(.+)$/.exec(req.url))) { res.writeHead(302, { Location: cdnBase + '/cdn/v' + m[1] + '/' + m[2] }); res.end(); return; }
    if ((m = /^\/assets\/v([\d.]+)\/(.+)$/.exec(req.url))) { res.writeHead(302, { Location: cdnBase + '/cdn/v' + m[1] + '/' + m[2] }); res.end(); return; }
    json(404, {});
  });
  await new Promise((r) => api.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + api.address().port;
  t.after(() => { api.close(); cdn.close(); api.closeAllConnections?.(); cdn.closeAllConnections?.(); });
  return { api: base + '/repos/o/r', seen, cdnSeen };
}

// One run of the updater, in this process: its output lines, its exit code, and where things are.
async function run(t, server, root, args = [], extraEnv = {}, mainOpts = {}) {
  const lines = [];
  const bridgeDir = path.join(tmp(t, 'cuff-copy-'), 'bridge'); // a copy that is no git checkout
  const env = { ...process.env, CUFF_INSTALL_DIR: root, CUFF_UPDATE_API: server.api, CUFF_RELEASE_KEY_FILE: KEY_FILE, GITHUB_TOKEN: '', GH_TOKEN: '', ...extraEnv };
  const code = await update.main(['--no-restart', ...args], { env, log: (m) => lines.push(m), bridgeDir, ...mainOpts });
  return { code, out: lines.join('\n') };
}

test('a first update installs the newest release, checked against SHA256SUMS, and makes it current', async (t) => {
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  const r = await run(t, server, root);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /SHA-256 matches/);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.1.0');
  assert.strictEqual(releases.readPointer(root, 'previous'), '');
  const v = path.join(root, 'versions', '2.1.0');
  assert.strictEqual(fs.readFileSync(path.join(v, 'VERSION'), 'utf8').trim(), '2.1.0');
  assert.ok(fs.existsSync(path.join(v, 'bridge', 'bridge.js')));
  assert.ok(fs.existsSync(path.join(v, 'hooks', 'hooks.json')));
  assert.ok(!fs.existsSync(path.join(v, 'bridge', 'bridge.test.js')), 'tests are not in the bundle');
  // The download went through a redirect to another host, which got no token (there was none) and no lock is left.
  assert.ok(server.cdnSeen.paths.length >= 2);
  assert.ok(!fs.existsSync(path.join(root, 'update.lock')));
  // A second run has nothing to do.
  const again = await run(t, server, root);
  assert.strictEqual(again.code, 0);
  assert.match(again.out, /Already on 2\.1\.0/);
});

test('a token, if given, goes to the API only (it raises the rate limit), never along a redirect or to a download', async (t) => {
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  const r = await run(t, server, root, [], { GITHUB_TOKEN: 'secret-token-1234' });
  assert.strictEqual(r.code, 0, r.out);
  const apiCalls = server.seen.paths.map((p, i) => [p, server.seen.auth[i]]).filter(([p]) => p.startsWith('/repos/'));
  assert.ok(apiCalls.length > 0 && apiCalls.every(([, a]) => a === 'Bearer secret-token-1234'), 'the API got the token');
  assert.ok(server.seen.paths.map((p, i) => [p, server.seen.auth[i]]).filter(([p]) => !p.startsWith('/repos/')).every(([, a]) => a === ''), 'a download did not');
  assert.ok(!server.seen.paths.some((p) => p.startsWith('/assets/')), 'downloads use the public address');
  assert.ok(server.cdnSeen.auth.length > 0 && server.cdnSeen.auth.every((a) => a === ''), 'the other host got no token');
});

test('a later update keeps the version before for --rollback and deletes the older ones', async (t) => {
  const root = tmp(t);
  const rels = { '2.1.0': { bundle: bundleOf(t, '2.1.0') }, '2.2.0': { bundle: bundleOf(t, '2.2.0') }, '2.3.0': { bundle: bundleOf(t, '2.3.0') } };
  const server = await releaseServer(t, rels, '2.1.0');
  assert.strictEqual((await run(t, server, root)).code, 0);
  const s2 = await releaseServer(t, rels, '2.2.0');
  assert.strictEqual((await run(t, s2, root)).code, 0);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.2.0');
  assert.strictEqual(releases.readPointer(root, 'previous'), '2.1.0');
  const s3 = await releaseServer(t, rels, '2.3.0');
  assert.strictEqual((await run(t, s3, root)).code, 0);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.3.0');
  assert.strictEqual(releases.readPointer(root, 'previous'), '2.2.0');
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'versions')).sort(), ['2.2.0', '2.3.0']);

  const back = await run(t, s3, root, ['--rollback']);
  assert.strictEqual(back.code, 0, back.out);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.2.0');
  assert.strictEqual(releases.readPointer(root, 'previous'), '2.3.0');
  const fwd = await run(t, s3, root, ['--rollback']);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.3.0', fwd.out);
});

test('--rollback with nothing to go back to says so and changes nothing', async (t) => {
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  assert.strictEqual((await run(t, server, root)).code, 0);
  const r = await run(t, server, root, ['--rollback']);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /no previous version/);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.1.0');
});

test('a named version is installed, older ones too; the newest release older than the installed one is left alone', async (t) => {
  const root = tmp(t);
  const rels = { '2.0.0': { bundle: bundleOf(t, '2.0.0') }, '2.1.0': { bundle: bundleOf(t, '2.1.0') } };
  const server = await releaseServer(t, rels, '2.0.0');
  assert.strictEqual((await run(t, await releaseServer(t, rels, '2.1.0'), root)).code, 0);
  const none = await run(t, server, root); // "latest" is 2.0.0, older than the installed 2.1.0
  assert.strictEqual(none.code, 0);
  assert.match(none.out, /older than the installed 2\.1\.0/);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.1.0');
  const named = await run(t, server, root, ['--version', '2.0.0']);
  assert.strictEqual(named.code, 0, named.out);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.0.0');
  assert.strictEqual(releases.readPointer(root, 'previous'), '2.1.0');
});

test('--check reports and changes nothing', async (t) => {
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  const r = await run(t, server, root, ['--check']);
  assert.strictEqual(r.code, 0);
  assert.match(r.out, /Installed: none/);
  assert.match(r.out, /update is available/);
  assert.ok(!fs.existsSync(path.join(root, 'versions')));
});

test('a download that does not match SHA256SUMS is not installed', async (t) => {
  const root = tmp(t);
  const bundle = bundleOf(t, '2.1.0');
  const server = await releaseServer(t, { '2.1.0': { bundle, sums: '0'.repeat(64) + '  bridge-bundle-v2.1.0.tar.gz\n' } }, '2.1.0');
  const r = await run(t, server, root);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /does not match SHA256SUMS/);
  assert.strictEqual(releases.readPointer(root, 'current'), '');
  assert.deepStrictEqual(releases.installedVersions(root), []);
});

test('a release without SHA256SUMS, without a bundle, without a signature, or whose sums leave the bundle out is refused', async (t) => {
  const bundle = bundleOf(t, '2.1.0');
  for (const [rel, want] of [
    [{ bundle, noSums: true }, /no SHA256SUMS/],
    [{ bundle, noBundle: true }, /no bridge-bundle-v2\.1\.0\.tar\.gz/],
    [{ bundle, noSig: true }, /no SHA256SUMS\.sig/],
    [{ bundle, sums: sha(bundle) + '  something-else.tar.gz\n' }, /does not list/],
  ]) {
    const root = tmp(t);
    const r = await run(t, await releaseServer(t, { '2.1.0': rel }, '2.1.0'), root);
    assert.strictEqual(r.code, 1);
    assert.match(r.out, want);
    assert.strictEqual(releases.readPointer(root, 'current'), '');
  }
});

// --- signatures ---

test('a signed release says which keys signed it', async (t) => {
  const root = tmp(t);
  const r = await run(t, await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0'), root);
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /SHA256SUMS is signed by Ed25519 key [0-9a-f]{16}/);
  if (PQ) assert.match(r.out, /and ML-DSA key [0-9a-f]{16}/);
  assert.strictEqual(/WARNING/.test(r.out), !PQ, 'a warning exactly when this Node cannot check ML-DSA');
});

test('a SHA256SUMS changed after it was signed (a different bundle, with its own hash) is refused', async (t) => {
  const root = tmp(t);
  const real = bundleOf(t, '2.1.0');
  const evil = bundleOf(t, '2.1.0'); // would pass every hash check, if the hash could be believed
  const signedText = sha(real) + '  bridge-bundle-v2.1.0.tar.gz\n';
  const server = await releaseServer(t, { '2.1.0': { bundle: evil, sums: sha(Buffer.concat([evil, Buffer.from('x')])) + '  bridge-bundle-v2.1.0.tar.gz\n', signedSums: signedText } }, '2.1.0');
  const r = await run(t, server, root);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /not a good signature/);
  assert.deepStrictEqual(releases.installedVersions(root), []);
  // Even when the bundle and sums agree: only the signature makes the sums worth believing.
  const evil2 = bundleOf(t, '2.1.0');
  const server2 = await releaseServer(t, { '2.1.0': { bundle: evil2, signedSums: 'something else\n' } }, '2.1.0');
  const r2 = await run(t, server2, tmp(t));
  assert.strictEqual(r2.code, 1);
  assert.match(r2.out, /not a good signature/);
});

test('signatures by keys this copy does not know, garbage, an empty file or the old bare form are refused', async (t) => {
  for (const rel of [{ signWith: OTHER }, { sig: 'not base64 at all!\n' }, { sig: '' }, { sig: Buffer.alloc(64).toString('base64') + '\n' }]) {
    const root = tmp(t);
    const r = await run(t, await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0'), ...rel } }, '2.1.0'), root);
    assert.strictEqual(r.code, 1, JSON.stringify(rel) + ' ' + r.out);
    assert.match(r.out, /no good Ed25519 signature|not in the expected form/);
    assert.strictEqual(releases.readPointer(root, 'current'), '');
    assert.deepStrictEqual(releases.installedVersions(root), []);
  }
});

test('a bad Ed25519 signature is refused, whatever else is good', async (t) => {
  const sums = (bundle) => sha(bundle) + '  bridge-bundle-v2.1.0.tar.gz\n';
  const bundle = bundleOf(t, '2.1.0');
  const good = sign(sums(bundle)).trim().split('\n');
  const [alg, id, b64] = good.find((l) => l.startsWith('ed25519')).split(' ');
  const flipped = Buffer.from(b64, 'base64'); flipped[3] ^= 1;
  const sig = [alg + ' ' + id + ' ' + flipped.toString('base64'), ...good.filter((l) => !l.startsWith('ed25519'))].join('\n') + '\n';
  const root = tmp(t);
  const r = await run(t, await releaseServer(t, { '2.1.0': { bundle, sig } }, '2.1.0'), root);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /Ed25519 signature of key [0-9a-f]{16}[\s\S]*not a good signature/);
  assert.deepStrictEqual(releases.installedVersions(root), []);
});

test('a bad ML-DSA signature is refused even with a good Ed25519 one; a missing one is refused', { skip: PQ ? false : 'this Node.js has no ML-DSA' }, async (t) => {
  const bundle = bundleOf(t, '2.1.0');
  const sums = sha(bundle) + '  bridge-bundle-v2.1.0.tar.gz\n';
  const [alg, id, b64] = linesOf(sums, KEY.pq).trim().split(' ');
  const flipped = Buffer.from(b64, 'base64'); flipped[10] ^= 1;
  const spoiled = linesOf(sums, KEY.ed) + alg + ' ' + id + ' ' + flipped.toString('base64') + '\n';
  let root = tmp(t);
  let r = await run(t, await releaseServer(t, { '2.1.0': { bundle, sig: spoiled } }, '2.1.0'), root);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /ML-DSA signature of key [0-9a-f]{16}[\s\S]*not a good signature/);
  assert.deepStrictEqual(releases.installedVersions(root), []);
  root = tmp(t);
  r = await run(t, await releaseServer(t, { '2.1.0': { bundle, sig: linesOf(sums, KEY.ed) } }, '2.1.0'), root);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /no ML-DSA signature/);
  assert.deepStrictEqual(releases.installedVersions(root), []);
});

test('on a Node that cannot check ML-DSA, a release with a good Ed25519 signature installs, with a warning to upgrade', async (t) => {
  const bundle = bundleOf(t, '2.1.0');
  const sums = sha(bundle) + '  bridge-bundle-v2.1.0.tar.gz\n';
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle, sig: linesOf(sums, KEY.ed) } }, '2.1.0');
  const r = await run(t, server, root, [], {}, { pq: false }); // pq: false stands in for a Node before 24.6.0
  assert.strictEqual(r.code, 0, r.out);
  assert.match(r.out, /WARNING: This Node\.js \([^)]+\) cannot check the post-quantum \(ML-DSA\) signature[\s\S]*24\.6\.0[\s\S]*Upgrade Node\.js/);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.1.0');
  // The warning does not make a bad Ed25519 signature acceptable.
  const bad = await run(t, await releaseServer(t, { '2.1.0': { bundle, sig: linesOf(sums, OTHER.ed) } }, '2.1.0'), tmp(t), [], {}, { pq: false });
  assert.strictEqual(bad.code, 1);
});

test('a copy with the placeholder key file (no key) installs nothing, however good the release', async (t) => {
  const none = path.join(keyDir, 'placeholder.pub');
  fs.writeFileSync(none, '# PLACEHOLDER: no release signing key has been made yet.\n');
  const root = tmp(t);
  const r = await run(t, await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0'), root, [], { CUFF_RELEASE_KEY_FILE: none });
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /no release signing key/);
  assert.deepStrictEqual(releases.installedVersions(root), []);
});

test('rotation: a release signed by the old and the new keys installs on a copy that knows either', async (t) => {
  const bundle = bundleOf(t, '2.1.0');
  const sums = sha(bundle) + '  bridge-bundle-v2.1.0.tar.gz\n';
  const onlyOld = path.join(keyDir, 'old.pub');
  fs.writeFileSync(onlyOld, pubsOf(KEY));
  const onlyNew = path.join(keyDir, 'new.pub');
  fs.writeFileSync(onlyNew, pubsOf(OTHER));
  const sig = sign(sums, KEY) + sign(sums, OTHER);
  for (const file of [onlyOld, onlyNew]) {
    const r = await run(t, await releaseServer(t, { '2.1.0': { bundle, sums, sig } }, '2.1.0'), tmp(t), [], { CUFF_RELEASE_KEY_FILE: file });
    assert.strictEqual(r.code, 0, r.out);
  }
  // A later release signed with the new keys only: refused by a copy that knows only the old ones.
  const later = await run(t, await releaseServer(t, { '2.1.0': { bundle, sums, sig: sign(sums, OTHER) } }, '2.1.0'), tmp(t), [], { CUFF_RELEASE_KEY_FILE: onlyOld });
  assert.strictEqual(later.code, 1);
});

test('the key file named by CUFF_RELEASE_KEY_FILE counts only for a release source on this computer', () => {
  const dir = tmp({ after() {} }, 'cuff-bd-');
  fs.writeFileSync(path.join(dir, 'release-key.pub'), pubsOf(KEY));
  const env = { CUFF_RELEASE_KEY_FILE: path.join(keyDir, 'both.pub') };
  assert.strictEqual(update.trustedKeys(env, 'https://api.github.com/repos/o/r', dir).file, path.join(dir, 'release-key.pub'));
  assert.strictEqual(update.trustedKeys(env, 'http://127.0.0.1:9/repos/o/r', dir).file, env.CUFF_RELEASE_KEY_FILE);
  assert.strictEqual(update.trustedKeys({}, 'https://api.github.com/repos/o/r', dir).keys.length, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the bridge itself updates: bridge.js --update, --check-update and --rollback run the updater and start no server', async (t) => {
  const root = tmp(t);
  const state = tmp(t, 'cuff-state-');
  const port = await freePort();
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  const env = { ...process.env, CUFF_STATE_DIR: state, CUFF_PORT: String(port), CUFF_INSTALL_DIR: root, CUFF_UPDATE_API: server.api, CUFF_RELEASE_KEY_FILE: KEY_FILE, GITHUB_TOKEN: '', GH_TOKEN: '' };
  const bridgeJs = (...args) => new Promise((resolve) => execFile(process.execPath, [path.join(__dirname, 'bridge.js'), ...args], { env, timeout: 30000, windowsHide: true },
    (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: String(stdout) + String(stderr) })));
  const check = await bridgeJs('--check-update');
  assert.strictEqual(check.code, 0, check.out);
  assert.match(check.out, /Installed: none[\s\S]*update is available: node bridge\/bridge\.js --update/);
  const up = await bridgeJs('--update', '--root', root, '--no-restart');
  assert.strictEqual(up.code, 0, up.out);
  assert.match(up.out, /signed by Ed25519 key/);
  assert.strictEqual(releases.readPointer(root, 'current'), '2.1.0');
  const back = await bridgeJs('--rollback', '--no-restart');
  assert.strictEqual(back.code, 1);
  assert.match(back.out, /no previous version/);
  assert.ok(!(await listens(port)), 'no server was started');
  assert.deepStrictEqual(fs.readdirSync(state), [], 'the bridge folder was not touched (no token made)');
});

test('a bundle that says it is another version than its release is refused', async (t) => {
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.0.9') } }, '2.1.0');
  const r = await run(t, server, root);
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /says it is version 2\.0\.9, but the release is 2\.1\.0/);
  assert.deepStrictEqual(releases.installedVersions(root), []);
});

test('a bundle that tries to leave its folder, or holds a link, is refused and leaves nothing behind', async (t) => {
  const evil = (name, type = '0') => {
    const entries = tar.pack([{ path: 'x/VERSION', data: Buffer.from('2.1.0\n') }]);
    const tampered = Buffer.from(entries);
    // Rewrite the first entry's header: a new name (and type), then fix the checksum.
    const h = tampered.subarray(0, 512);
    h.fill(0, 0, 100); h.write(name, 0, 'utf8'); h.write(type, 156, 'latin1');
    h.fill(0x20, 148, 156);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
    return zlib.gzipSync(tampered);
  };
  for (const [bundle, want] of [[evil('../../escape.txt'), /unsafe path/], [evil('/etc/passwd'), /unsafe path/], [evil('x/link', '2'), /not a plain file/]]) {
    const root = tmp(t);
    const server = await releaseServer(t, { '2.1.0': { bundle } }, '2.1.0');
    const r = await run(t, server, root);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, want);
    assert.deepStrictEqual(releases.installedVersions(root), []);
    assert.ok(!fs.existsSync(path.join(root, '..', 'escape.txt')));
  }
});

test('a draft, a missing release, and a plain-http address that is not this computer are refused', async (t) => {
  const bundle = bundleOf(t, '2.1.0');
  const server = await releaseServer(t, { '2.1.0': { bundle, draft: true } }, '2.1.0');
  let r = await run(t, server, tmp(t));
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /still a draft/);
  r = await run(t, await releaseServer(t, {}, null), tmp(t));
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /no published release/);
  r = await run(t, server, tmp(t), ['--version', '9.9.9']);
  assert.match(r.out, /no published release v9\.9\.9/);
  r = await run(t, { api: 'http://updates.example.com/repos/o/r' }, tmp(t));
  assert.strictEqual(r.code, 1);
  assert.match(r.out, /https only/);
});

test('options are checked', async (t) => {
  const server = await releaseServer(t, {}, null);
  assert.match((await run(t, server, tmp(t), ['--version', 'banana'])).out, /not a version/);
  assert.match((await run(t, server, tmp(t), ['--frobnicate'])).out, /Unknown option/);
  assert.match((await run(t, server, tmp(t), ['--rollback', '--version', '2.0.0'])).out, /takes no/);
});

test('in a git checkout it says to use git and does nothing, unless a folder of versions is named', async (t) => {
  const checkout = tmp(t, 'cuff-git-');
  fs.mkdirSync(path.join(checkout, '.git'));
  const lines = [];
  const env = { ...process.env, CUFF_INSTALL_DIR: '', CUFF_UPDATE_API: 'http://127.0.0.1:1/never' };
  const code = await update.main([], { env, log: (m) => lines.push(m), bridgeDir: path.join(checkout, 'bridge') });
  assert.strictEqual(code, 0);
  assert.match(lines.join('\n'), /git checkout[\s\S]*git pull/);
  // With a folder named it goes on (and here fails to reach the unreachable server, which proves it tried).
  const named = [];
  const code2 = await update.main(['--root', tmp(t)], { env, log: (m) => named.push(m), bridgeDir: path.join(checkout, 'bridge') });
  assert.strictEqual(code2, 1);
  assert.doesNotMatch(named.join('\n'), /git checkout/);
});

test('run from <root>/versions/<v>/bridge it updates its own root', (t) => {
  const root = path.join(os.tmpdir(), 'cuff-root-x');
  const dir = path.join(root, 'versions', '2.1.0', 'bridge');
  assert.strictEqual(update.rootFor({}, {}, dir), root);
  assert.strictEqual(update.rootFor({ root: '/elsewhere' }, {}, dir), path.resolve('/elsewhere'));
  assert.strictEqual(update.rootFor({}, { CUFF_INSTALL_DIR: '/set' }, dir), path.resolve('/set'));
});

test('SHA256SUMS lines are read the way sha256sum writes them', () => {
  const h = 'ab'.repeat(32);
  assert.strictEqual(update.sumFor(h + '  a.apk\n' + 'cd'.repeat(32) + ' *b.tar.gz\r\n', 'b.tar.gz'), 'cd'.repeat(32));
  assert.strictEqual(update.sumFor(h + '  a.apk\n', 'c'), '');
  assert.strictEqual(update.sumFor('short  a.apk\n', 'a.apk'), '');
});

test('after switching it restarts the bridge of the new version with start.js --restart', async (t) => {
  const root = tmp(t);
  const mark = path.join(tmp(t), 'mark.txt');
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  const copy = tmp(t, 'cuff-copy-'); // update.js from a copy that is no git checkout
  const out = await new Promise((resolve) => {
    fs.mkdirSync(path.join(copy, 'bridge'), { recursive: true });
    for (const f of ['update.js', 'releases.js', 'tar.js', 'version.js', 'release-keys.js']) fs.copyFileSync(path.join(__dirname, f), path.join(copy, 'bridge', f));
    execFile(process.execPath, [path.join(copy, 'bridge', 'update.js')], {
      env: { ...process.env, CUFF_INSTALL_DIR: root, CUFF_UPDATE_API: server.api, CUFF_TEST_MARK: mark, CUFF_RELEASE_KEY_FILE: KEY_FILE, GITHUB_TOKEN: '', GH_TOKEN: '' }, timeout: 30000, windowsHide: true,
    }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, text: String(stdout) + String(stderr) }));
  });
  assert.strictEqual(out.code, 0, out.text);
  const [args, dir] = fs.readFileSync(mark, 'utf8').split('\n');
  assert.strictEqual(args, '--restart');
  assert.strictEqual(fs.realpathSync(dir), fs.realpathSync(path.join(root, 'versions', '2.1.0', 'bridge')));
});

// --- start.js follows the install ---

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const runStart = (copy, env, ...args) => new Promise((resolve) => {
  execFile(process.execPath, [path.join(copy, 'bridge', 'start.js'), ...args], { env: { ...process.env, ...env }, timeout: 30000, windowsHide: true },
    (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: String(stdout) + String(stderr) }));
});

test('installedBridge: a git checkout and --here run themselves; another copy defers to the current release', (t) => {
  const root = tmp(t);
  const env = { CUFF_INSTALL_DIR: root };
  const installed = path.join(root, 'versions', '2.1.0', 'bridge');
  put(path.join(installed, 'bridge.js'), '//');
  releases.writePointer(root, 'current', '2.1.0');

  const copy = tmp(t, 'cuff-copy-');
  put(path.join(copy, 'bridge', 'bridge.js'), '//');
  const there = releases.installedBridge(path.join(copy, 'bridge'), { env });
  assert.strictEqual(there.bridge, path.join(installed, 'bridge.js'));
  assert.strictEqual(there.version, '2.1.0');
  assert.strictEqual(releases.installedBridge(path.join(copy, 'bridge'), { env, here: true }), null);
  assert.strictEqual(releases.installedBridge(installed, { env }), null, 'the current release is itself');
  fs.mkdirSync(path.join(copy, '.git'));
  assert.strictEqual(releases.installedBridge(path.join(copy, 'bridge'), { env }), null, 'a git checkout is developer mode');
  fs.rmSync(path.join(copy, '.git'), { recursive: true });
  releases.writePointer(root, 'current', '2.9.9'); // a pointer to a version that is not there
  assert.strictEqual(releases.installedBridge(path.join(copy, 'bridge'), { env }), null);
});

test('start.js from a copy that is no git checkout starts the release in use', async (t) => {
  const root = tmp(t);
  const state = tmp(t, 'cuff-state-');
  const port = await freePort();
  // The release in use: a stand-in bridge that listens and notes its process number, as the real one does.
  const standIn = "const fs=require('fs'),path=require('path');fs.writeFileSync(path.join(process.env.CUFF_STATE_DIR,'bridge.pid'),String(process.pid));fs.writeFileSync(path.join(process.env.CUFF_STATE_DIR,'which.txt'),__dirname);require('net').createServer().listen(+process.env.CUFF_PORT,'127.0.0.1');";
  put(path.join(root, 'versions', '2.1.0', 'bridge', 'bridge.js'), standIn);
  releases.writePointer(root, 'current', '2.1.0');
  // This copy: start.js and what it loads, with a bridge.js of its own that must NOT be the one started.
  const copy = tmp(t, 'cuff-copy-');
  for (const f of ['start.js', 'main-checkout.js', 'port-owner.js', 'releases.js', 'version.js']) put(path.join(copy, 'bridge', f), fs.readFileSync(path.join(__dirname, f), 'utf8'));
  put(path.join(copy, 'bridge', 'bridge.js'), standIn.replace('which.txt', 'wrong.txt'));
  const env = { CUFF_STATE_DIR: state, CUFF_PORT: String(port), CUFF_INSTALL_DIR: root };
  const r = await runStart(copy, env);
  try {
  assert.match(r.out, /Starting the installed release 2\.1\.0/);
  for (let i = 0; i < 40 && !fs.existsSync(path.join(state, 'which.txt')); i++) await sleep(100);
  assert.ok(fs.existsSync(path.join(state, 'which.txt')), r.out);
  assert.ok(!fs.existsSync(path.join(state, 'wrong.txt')));
  assert.strictEqual(fs.realpathSync(fs.readFileSync(path.join(state, 'which.txt'), 'utf8')), fs.realpathSync(path.join(root, 'versions', '2.1.0', 'bridge')));
  assert.ok(await listens(port));
  } finally { await runStart(copy, env, '--stop'); }
});

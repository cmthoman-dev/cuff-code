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
const { build } = require('../scripts/build-bridge-bundle.js');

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

// The API server. `rels`: { '2.1.0': { bundle, sums?, draft?, noBundle?, noSums? } }; `latest` is what /releases/latest names.
async function releaseServer(t, rels, latest) {
  const seen = { auth: [], paths: [] };
  const cdnSeen = { auth: [], paths: [] };
  const cdn = http.createServer((req, res) => {
    cdnSeen.auth.push(req.headers.authorization || '');
    cdnSeen.paths.push(req.url);
    const m = /^\/cdn\/v([\d.]+)\/(.+)$/.exec(req.url);
    const rel = m && rels[m[1]];
    if (!rel) { res.writeHead(404); res.end(); return; }
    const body = m[2] === 'SHA256SUMS' ? Buffer.from(rel.sums !== undefined ? rel.sums : sha(rel.bundle) + '  bridge-bundle-v' + m[1] + '.tar.gz\n') : rel.bundle;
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
async function run(t, server, root, args = [], extraEnv = {}) {
  const lines = [];
  const bridgeDir = path.join(tmp(t, 'cuff-copy-'), 'bridge'); // a copy that is no git checkout
  const env = { ...process.env, CUFF_INSTALL_DIR: root, CUFF_UPDATE_API: server.api, GITHUB_TOKEN: '', GH_TOKEN: '', ...extraEnv };
  const code = await update.main(['--no-restart', ...args], { env, log: (m) => lines.push(m), bridgeDir });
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

test('the token goes to the API and not along a redirect to another host, and a private download uses the asset address', async (t) => {
  const root = tmp(t);
  const server = await releaseServer(t, { '2.1.0': { bundle: bundleOf(t, '2.1.0') } }, '2.1.0');
  const r = await run(t, server, root, [], { GITHUB_TOKEN: 'secret-token-1234' });
  assert.strictEqual(r.code, 0, r.out);
  assert.ok(server.seen.auth.every((a) => a === 'Bearer secret-token-1234'), 'the API got the token');
  assert.ok(server.seen.paths.some((p) => p.startsWith('/assets/v2.1.0/')), 'with a token, the asset is asked for by its API address');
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

test('a release without SHA256SUMS, without a bundle, or whose sums leave the bundle out is refused', async (t) => {
  const bundle = bundleOf(t, '2.1.0');
  for (const [rel, want] of [
    [{ bundle, noSums: true }, /no SHA256SUMS/],
    [{ bundle, noBundle: true }, /no bridge-bundle-v2\.1\.0\.tar\.gz/],
    [{ bundle, sums: sha(bundle) + '  something-else.tar.gz\n' }, /does not list/],
  ]) {
    const root = tmp(t);
    const r = await run(t, await releaseServer(t, { '2.1.0': rel }, '2.1.0'), root);
    assert.strictEqual(r.code, 1);
    assert.match(r.out, want);
    assert.strictEqual(releases.readPointer(root, 'current'), '');
  }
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
    for (const f of ['update.js', 'releases.js', 'tar.js', 'version.js']) fs.copyFileSync(path.join(__dirname, f), path.join(copy, 'bridge', f));
    execFile(process.execPath, [path.join(copy, 'bridge', 'update.js')], {
      env: { ...process.env, CUFF_INSTALL_DIR: root, CUFF_UPDATE_API: server.api, CUFF_TEST_MARK: mark, GITHUB_TOKEN: '', GH_TOKEN: '' }, timeout: 30000, windowsHide: true,
    }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, text: String(stdout) + String(stderr) }));
  });
  assert.strictEqual(out.code, 0, out.text);
  const [args, dir] = fs.readFileSync(mark, 'utf8').split('\n');
  assert.strictEqual(args, '--restart');
  assert.strictEqual(fs.realpathSync(dir), fs.realpathSync(path.join(root, 'versions', '2.1.0', 'bridge')));
});

// --- start.js follows the install ---

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const listens = (port) => new Promise((resolve) => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(true); }); s.once('error', () => resolve(false)); });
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

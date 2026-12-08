'use strict';
// One version for the whole product: the VERSION file, what agrees with it, what the bridge says about
// itself. Runs its own bridge on a throwaway port and state folder.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const testHttps = require('./test-https.js'); // the app API is https only, held to the bridge's key
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { parse, compare, readVersion, bridgeVersion, isGitCheckout } = require('./version.js');

const ROOT = path.resolve(__dirname, '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();

test('parse and compare read x.y.z as numbers', () => {
  // The fourth number is a release candidate's (2.1.0-rc.3), and Infinity for the release itself.
  assert.deepStrictEqual(parse('2.1.0'), [2, 1, 0, Infinity]);
  assert.deepStrictEqual(parse('v2.1.10\n'), [2, 1, 10, Infinity]);
  assert.deepStrictEqual(parse('2.1.0-rc.3'), [2, 1, 0, 3]);
  for (const bad of ['2.1', '2.1.0-rc1', '', null, 'v', '1.2.3.4']) assert.strictEqual(parse(bad), null, String(bad));
  assert.ok(compare('2.1.10', '2.1.9') > 0, 'numbers, not text');
  assert.ok(compare('2.0.9', '2.1.0') < 0);
  assert.strictEqual(compare('v2.1.0', '2.1.0'), 0);
  assert.strictEqual(compare('x', '2.1.0'), null);
});

test('the VERSION file is a version, and the plugin, the bridge and the release check agree with it', () => {
  assert.ok(parse(VERSION), 'VERSION holds ' + VERSION);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version, VERSION);
  assert.strictEqual(bridgeVersion(__dirname), VERSION);
  assert.strictEqual(readVersion(ROOT), VERSION);
  const check = path.join(ROOT, 'scripts', 'check-version.js');
  const said = execFileSync(process.execPath, [check, '--tag', 'v' + VERSION], { encoding: 'utf8' });
  assert.ok(said.includes('Version ' + VERSION), said);
  const [major, minor, patch] = parse(VERSION);
  assert.strictEqual(execFileSync(process.execPath, [check, '--print'], { encoding: 'utf8' }).trim(), 'versionName=' + VERSION + '\nversionCode=' + (major * 10000 + minor * 100 + patch));
});

test('the release check fails for a tag that is not the version', () => {
  const check = path.join(ROOT, 'scripts', 'check-version.js');
  for (const tag of ['v' + VERSION + '1', 'v0.0.1', VERSION, '']) {
    assert.throws(() => execFileSync(process.execPath, [check, '--tag', tag], { stdio: 'pipe' }), /Command failed|status 1/, 'tag ' + tag);
  }
});

test('a release must be newer than the one before: the version bump is enforced when tagging, not per pull request', () => {
  const check = path.join(ROOT, 'scripts', 'check-version.js');
  const [major, minor, patch] = VERSION.split('.').map(Number);
  const run = (prev) => execFileSync(process.execPath, [check, '--tag', 'v' + VERSION, '--previous', prev], { stdio: 'pipe', encoding: 'utf8' });
  assert.match(run(major > 0 ? 'v' + (major - 1) + '.9.9' : 'v0.0.0'), /newer than/);
  assert.match(run(''), /tag matches/, 'the first release has none before it');
  for (const prev of ['v' + VERSION, 'v' + major + '.' + minor + '.' + (patch + 1), 'v' + (major + 1) + '.0.0', 'banana']) {
    assert.throws(() => run(prev), /Command failed|status 1/, 'previous ' + prev);
  }
});

test('the plugin follows releases: the marketplace takes it from the release branch, not from main', () => {
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const plugin = market.plugins.find((p) => p.name === 'cuff-code');
  assert.deepStrictEqual(plugin.source, { source: 'github', repo: 'cmthoman-dev/cuff-code', ref: 'release' });
  const publish = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'publish.yml'), 'utf8');
  assert.match(publish, /types: \[published\]/);
  assert.match(publish, /refs\/heads\/release/);
});

test('a bridge copy with no VERSION file is "unknown", and a git checkout is told by its .git', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-ver-'));
  try {
    fs.mkdirSync(path.join(dir, 'bridge'));
    assert.strictEqual(bridgeVersion(path.join(dir, 'bridge')), 'unknown');
    fs.writeFileSync(path.join(dir, 'VERSION'), 'not a version\n');
    assert.strictEqual(bridgeVersion(path.join(dir, 'bridge')), 'unknown');
    fs.writeFileSync(path.join(dir, 'VERSION'), '3.4.5\r\n');
    assert.strictEqual(bridgeVersion(path.join(dir, 'bridge')), '3.4.5');
    assert.strictEqual(isGitCheckout(dir), false);
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: elsewhere'); // a linked worktree has a file
    assert.strictEqual(isGitCheckout(dir), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// --- what the running bridge says ---

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });

test('a running bridge reports its version on /api/settings (with the token) and in its first log line', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-ver-run-'));
  const port = await freePort();
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const proc = spawn(process.execPath, [path.join(__dirname, 'bridge.js')], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...own, CUFF_STATE_DIR: path.join(root, 'state'), CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), CUFF_DESKTOP_DIR: path.join(root, 'desktop'), CUFF_HOST: '127.0.0.1', CUFF_PORT: String(port), CUFF_TOKEN: '1234567890123456', CUFF_TRAY: '0', CUFF_STT_HOME: path.join(root, 'stt') },
  });
  let out = '';
  t.after(async () => { proc.kill(); await new Promise((r) => proc.once('exit', r)); try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 150 && !out.includes('listening'); i++) await new Promise((r) => setTimeout(r, 100));
  assert.ok(out.includes('Cuff Code bridge ' + VERSION + ' listening'), out);
  const get = (auth) => new Promise((resolve, reject) => {
    testHttps.get(path.join(root, 'state'), { host: '127.0.0.1', port, path: '/api/settings', headers: auth ? { Authorization: 'Bearer 1234567890123456' } : {} }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
  const ok = await get(true);
  assert.strictEqual(ok.status, 200);
  const json = JSON.parse(ok.body);
  assert.strictEqual(json.version, VERSION);
  assert.strictEqual(json.channel, 'git', 'this copy is a git checkout');
  assert.ok(json.workers, 'the settings are still there');
  assert.strictEqual((await get(false)).status, 401, 'the version is not given without the token');
  // What is set up on this computer, for the watch's "not set up" screens: asked for with the token, starts nothing.
  const askSetup = () => new Promise((resolve, reject) => {
    testHttps.get(path.join(root, 'state'), { host: '127.0.0.1', port, path: '/api/setup', headers: { Authorization: 'Bearer 1234567890123456' } }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(body || '{}') }));
    }).on('error', reject);
  });
  const asked = Date.now();
  const setup = await askSetup();
  assert.strictEqual(setup.status, 200);
  assert.strictEqual(setup.json.dictation, false, 'no speech environment in the folder this bridge was pointed at');
  // The voice server is looked for briefly: found or not, or left out when the look took too long. The watch has
  // a screen open on this answer, so it never waits out the 20 seconds a cold WSL may take.
  assert.ok(setup.json.voice === undefined || typeof setup.json.voice === 'boolean');
  assert.ok(Date.now() - asked < 10_000, 'the answer does not wait for WSL');
  const again = Date.now();
  await askSetup();
  if (setup.json.voice === false) assert.ok(Date.now() - again < 1500, '"not installed" is remembered, not looked up again');
  // For the updater: which copy runs, noted in the state folder.
  const running = JSON.parse(fs.readFileSync(path.join(root, 'state', 'running.json'), 'utf8'));
  assert.strictEqual(running.pid, proc.pid);
  assert.strictEqual(running.version, VERSION);
  assert.strictEqual(fs.realpathSync(running.dir), fs.realpathSync(__dirname));
});

test('a copy from a release bundle (no .git) says channel "release"', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-ver-rel-'));
  const copy = path.join(root, 'cuff-code-bridge-' + VERSION);
  fs.cpSync(path.join(__dirname), path.join(copy, 'bridge'), { recursive: true, filter: (src) => !/\.test\.js$|[\\/](\.venv|models|node_modules|__pycache__)$/.test(src) });
  fs.copyFileSync(path.join(ROOT, 'VERSION'), path.join(copy, 'VERSION'));
  const port = await freePort();
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const proc = spawn(process.execPath, [path.join(copy, 'bridge', 'bridge.js')], {
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...own, CUFF_STATE_DIR: path.join(root, 'state'), CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), CUFF_DESKTOP_DIR: path.join(root, 'desktop'), CUFF_HOST: '127.0.0.1', CUFF_PORT: String(port), CUFF_TOKEN: '1234567890123456', CUFF_TRAY: '0' },
  });
  let out = '';
  t.after(async () => { proc.kill(); await new Promise((r) => proc.once('exit', r)); try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 150 && !out.includes('listening'); i++) await new Promise((r) => setTimeout(r, 100));
  const body = await new Promise((resolve, reject) => {
    testHttps.get(path.join(root, 'state'), { host: '127.0.0.1', port, path: '/api/settings', headers: { Authorization: 'Bearer 1234567890123456' } }, (res) => {
      let b = '';
      res.on('data', (d) => { b += d; });
      res.on('end', () => resolve(b));
    }).on('error', reject);
  });
  assert.strictEqual(JSON.parse(body).channel, 'release', out);
});

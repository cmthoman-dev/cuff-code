'use strict';
// Run with: node --test bridge/
//
// Where the bridge listens (bridge/listen.js): with one specific network address as CUFF_HOST it
// also listens on 127.0.0.1, with the same handler and the same token check, and the setup page stays
// loopback-only. Real bridges on free ports with state folders of their own; nothing running is touched.
// The app API is asked over https, holding the bridge to its own key as the apps do, on every address
// (plain http to it is refused, from the network and from loopback alike: tls.test.js); the setup page
// and the identity question, this computer's own tools, over plain http on loopback.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const tlsCert = require('./tls-cert.js');
const { spawn } = require('child_process');
const listen = require('./listen.js');

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789abcdef';

// An address of this computer that is not loopback (null when it has none: those tests are skipped).
const LAN = (() => {
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) return n.address;
  return null;
})();
const needLan = LAN ? {} : { skip: 'this computer has no network address besides loopback' };

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

async function startBridge(host) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-lis-'));
  for (const d of ['state', 'cfg/projects', 'desktop']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const port = await freePort();
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const env = {
    ...own,
    CUFF_CLAUDE_BIN: process.execPath,
    CLAUDE_CONFIG_DIR: path.join(root, 'cfg'),
    CUFF_STATE_DIR: path.join(root, 'state'),
    CUFF_DESKTOP_DIR: path.join(root, 'desktop'),
    CUFF_PORT: String(port),
    CUFF_TOKEN: TOKEN,
    CUFF_TRAY: '0',
  };
  if (host) env.CUFF_HOST = host;
  const proc = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const b = { root, port, state: path.join(root, 'state'), output: () => out, stop() { proc.kill(); try { fs.rmSync(root, { recursive: true, force: true }); } catch {} } };
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start: ' + out)), 15000);
    const check = () => { if (out.includes('listening on') && (host && listen.needsLoopbackListener(host) ? out.includes('Also listening') : true)) { clearTimeout(t); resolve(); } };
    proc.stdout.on('data', check);
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge ended: ' + out)); });
  });
  b.cert = fs.readFileSync(path.join(b.state, tlsCert.CERT_FILE), 'utf8');
  b.pin = tlsCert.pinOf(new crypto.X509Certificate(b.cert));
  return b;
}

/**
 * A request to [address]:port of bridge [b]: https with the pinned key on the network and for the app
 * API; plain http on loopback for the setup page and the identity question, as the local tools ask.
 */
function request(b, address, method, url, { headers = {}, body } = {}) {
  const secure = !listen.isLoopbackAddress(address) || (url.startsWith('/api/') && !url.startsWith('/api/identity'));
  const pinned = secure ? { ca: b.cert, checkServerIdentity: (h, c) => (tlsCert.pinOf(new crypto.X509Certificate(c.raw)) === b.pin ? undefined : new Error('not the pinned key')) } : {};
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({ host: address, port: b.port, path: url, method, headers, ...pinned }, (res) => {
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, body: text, json }); });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const authed = { Authorization: 'Bearer ' + TOKEN };
const refused = (b, address) => new Promise((resolve) => {
  const s = net.connect(b.port, address);
  s.on('connect', () => { s.destroy(); resolve(false); });
  s.on('error', () => resolve(true));
});

test('which hosts get a second, loopback listener', () => {
  assert.deepStrictEqual(listen.listenHosts('127.0.0.1'), ['127.0.0.1']);
  assert.deepStrictEqual(listen.listenHosts('localhost'), ['localhost']);
  assert.deepStrictEqual(listen.listenHosts('::1'), ['::1']);
  assert.deepStrictEqual(listen.listenHosts('0.0.0.0'), ['0.0.0.0']);
  assert.deepStrictEqual(listen.listenHosts('::'), ['::']);
  assert.deepStrictEqual(listen.listenHosts('192.168.1.20'), ['192.168.1.20', '127.0.0.1']);
  assert.deepStrictEqual(listen.listenHosts('10.0.0.5'), ['10.0.0.5', '127.0.0.1']);
  assert.strictEqual(listen.needsLoopbackListener(undefined), false);
  assert.strictEqual(listen.needsLoopbackListener(''), false);
});

test('loopback addresses, as a socket reports them', () => {
  for (const a of ['127.0.0.1', '127.1.2.3', '::1', '::ffff:127.0.0.1']) assert.ok(listen.isLoopbackAddress(a), a);
  for (const a of ['192.168.1.20', '::ffff:192.168.1.20', '', undefined, '10.0.0.1']) assert.ok(!listen.isLoopbackAddress(a), String(a));
});

test('default host: one listener on 127.0.0.1, nothing on the network address', needLan, async () => {
  const b = await startBridge('');
  try {
    assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/api/permissions', { headers: authed })).status, 200);
    assert.ok(await refused(b, LAN), 'not reachable on the network address');
    assert.ok(!b.output().includes('Also listening'));
  } finally { b.stop(); }
});

test('0.0.0.0: behaves as before, one listener answering on both addresses', needLan, async () => {
  const b = await startBridge('0.0.0.0');
  try {
    for (const a of ['127.0.0.1', LAN]) assert.strictEqual((await request(b, a, 'GET', '/api/permissions', { headers: authed })).status, 200, a);
    assert.ok(!b.output().includes('Also listening'));
  } finally { b.stop(); }
});

test('a specific network address: both listeners answer, with the same token check', needLan, async () => {
  const b = await startBridge(LAN);
  try {
    assert.match(b.output(), /Also listening on 127\.0\.0\.1:/);
    const seen = [];
    for (const a of ['127.0.0.1', LAN]) {
      const no = await request(b, a, 'GET', '/api/permissions');
      const bad = await request(b, a, 'GET', '/api/permissions', { headers: { Authorization: 'Bearer wrong' } });
      const yes = await request(b, a, 'GET', '/api/permissions', { headers: authed });
      const proof = await request(b, a, 'GET', '/api/identity?challenge=' + 'a'.repeat(32));
      assert.strictEqual(no.status, 401, a);
      assert.strictEqual(bad.status, 401, a);
      assert.strictEqual(yes.status, 200, a);
      assert.strictEqual(proof.status, 200, a);
      seen.push([no.body, bad.body, JSON.stringify(yes.json), proof.body]);
    }
    assert.deepStrictEqual(seen[0], seen[1], 'the same answers on both');
    // Another program on this computer's own loopback address still needs the token for the API.
    assert.strictEqual((await request(b, '127.0.0.1', 'POST', '/api/permission', { headers: { 'Content-Type': 'application/json' }, body: {} })).status, 401);
  } finally { b.stop(); }
});

test('a specific network address: the setup page works on loopback and is refused on the network listener, cookie or not', needLan, async () => {
  const b = await startBridge(LAN);
  try {
    const key = fs.readFileSync(path.join(b.state, 'setup-key'), 'utf8').trim();
    // The network listener never trades the key for a cookie, whatever the Host header says...
    for (const host of [LAN + ':' + b.port, 'localhost:' + b.port, '127.0.0.1:' + b.port]) {
      const r = await request(b, LAN, 'GET', '/setup?key=' + key, { headers: { Host: host } });
      assert.strictEqual(r.status, 403, host);
    }
    assert.strictEqual(fs.readFileSync(path.join(b.state, 'setup-key'), 'utf8').trim(), key, 'the key was not used up');
    // ... loopback does, and the cookie it gets opens the setup routes there only.
    const first = await request(b, '127.0.0.1', 'GET', '/setup?key=' + key, { headers: { Host: 'localhost:' + b.port } });
    assert.strictEqual(first.status, 200);
    const cookie = String(first.headers['set-cookie']).split(';')[0];
    const onLoop = await request(b, '127.0.0.1', 'GET', '/setup/state', { headers: { Host: 'localhost:' + b.port, Cookie: cookie } });
    assert.strictEqual(onLoop.status, 200);
    assert.strictEqual(onLoop.json.host, LAN);
    for (const [method, url] of [['GET', '/setup'], ['GET', '/setup/state'], ['GET', '/setup/pairing'], ['POST', '/setup/restart']]) {
      for (const host of [LAN + ':' + b.port, 'localhost:' + b.port]) {
        const r = await request(b, LAN, method, url, { headers: { Host: host, Cookie: cookie, 'X-Cuff-Setup': '1', 'Content-Type': 'application/json' }, body: method === 'POST' ? {} : undefined });
        assert.strictEqual(r.status, 403, method + ' ' + url + ' as ' + host);
        assert.ok(!r.body.includes(TOKEN));
      }
    }
  } finally { b.stop(); }
});

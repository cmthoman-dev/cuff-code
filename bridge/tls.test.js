'use strict';
// Run with: node --test bridge/
//
// https on the home network: the bridge's own certificate (tls-cert.js), written in DER by hand and
// read back by Node's own X.509 parser; the one-port listener that takes https and plain http
// (listen.js); and a real bridge on a free port with a state folder of its own: plain http only for
// this computer, https with the pinned key for the network, the pin in the pairing link, kept-open
// connections and resumed sessions. Nothing running is touched.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const https = require('https');
const tls = require('tls');
const { spawn } = require('child_process');
const tlsCert = require('./tls-cert.js');
const listen = require('./listen.js');

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789abcdef';
const DAY = 24 * 60 * 60 * 1000;
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

const LAN = (() => {
  for (const list of Object.values(os.networkInterfaces())) for (const n of list || []) if (n.family === 'IPv4' && !n.internal) return n.address;
  return null;
})();
const needLan = LAN ? {} : { skip: 'this computer has no network address besides loopback' };
const HYBRID = (() => { try { tls.createSecureContext({ ecdhCurve: 'X25519MLKEM768' }); return true; } catch { return false; } })();

// ---- DER ----

test('DER: lengths, integers, object ids and times are encoded as X.690 says', () => {
  const { len, int, oid, time } = tlsCert._der;
  assert.deepStrictEqual([...len(5)], [5]);
  assert.deepStrictEqual([...len(127)], [127]);
  assert.deepStrictEqual([...len(128)], [0x81, 0x80]);
  assert.deepStrictEqual([...len(300)], [0x82, 0x01, 0x2c]);
  assert.deepStrictEqual([...int([2])], [0x02, 0x01, 0x02]);
  assert.deepStrictEqual([...int([0x80])], [0x02, 0x02, 0x00, 0x80], 'a set top bit gets a zero in front');
  assert.deepStrictEqual([...int([0, 0, 0x7f])], [0x02, 0x01, 0x7f], 'needless leading zeros go');
  assert.deepStrictEqual([...int([0, 0, 0x80])], [0x02, 0x02, 0x00, 0x80]);
  assert.deepStrictEqual([...int([])], [0x02, 0x01, 0x00]);
  assert.strictEqual(oid('1.2.840.10045.4.3.2').toString('hex'), '06082a8648ce3d040302');
  assert.strictEqual(oid('2.5.29.19').toString('hex'), '0603551d13');
  assert.strictEqual(oid('1.3.6.1.5.5.7.3.1').toString('hex'), '06082b06010505070301');
  assert.strictEqual(time(new Date(Date.UTC(2026, 11, 5, 10, 20, 30, 999))).toString('latin1'), '\x17\x0d261205102030Z');
  assert.strictEqual(time(new Date(Date.UTC(2050, 0, 1))).toString('latin1'), '\x18\x0f20500101000000Z', 'from 2050: GeneralizedTime');
});

test('the certificate: Node parses it, it is self-signed by its key, for a server, not a CA', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const from = new Date(Date.UTC(2026, 0, 2, 3, 4, 5));
  const der = tlsCert.makeCertificate(privateKey, { notBefore: from, days: 10, serial: Buffer.from([0x80, 1, 2]) });
  const x = new crypto.X509Certificate(der);
  assert.strictEqual(x.subject, 'O=Cuff Code\nCN=Cuff Code bridge');
  assert.strictEqual(x.issuer, x.subject);
  assert.ok(x.verify(publicKey), 'signed by its own key');
  assert.ok(x.checkPrivateKey(privateKey));
  assert.strictEqual(x.ca, false);
  assert.deepStrictEqual(x.keyUsage, ['1.3.6.1.5.5.7.3.1']);
  assert.match(x.serialNumber, /^(00)?800102$/i);
  assert.strictEqual(new Date(x.validFrom).getTime(), from.getTime());
  assert.strictEqual(new Date(x.validTo).getTime(), from.getTime() + 10 * DAY);
  assert.strictEqual(x.publicKey.export({ type: 'spki', format: 'der' }).toString('hex'), publicKey.export({ type: 'spki', format: 'der' }).toString('hex'));
  // PEM round trip, as the bridge stores it.
  assert.strictEqual(new crypto.X509Certificate(tlsCert.toPem(der, 'CERTIFICATE')).fingerprint256, x.fingerprint256);
  assert.throws(() => tlsCert.makeCertificate(crypto.generateKeyPairSync('ed25519').privateKey), /P-256/);
});

test('the pin is base64url SHA-256 of the public key, the same from the key, the certificate or its PEM', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const cert = new crypto.X509Certificate(tlsCert.makeCertificate(privateKey));
  const want = crypto.createHash('sha256').update(publicKey.export({ type: 'spki', format: 'der' })).digest('base64url');
  assert.match(want, /^[A-Za-z0-9_-]{43}$/);
  assert.strictEqual(tlsCert.pinOf(privateKey), want);
  assert.strictEqual(tlsCert.pinOf(publicKey), want);
  assert.strictEqual(tlsCert.pinOf(cert), want);
  assert.strictEqual(tlsCert.pinOf(publicKey.export({ type: 'spki', format: 'pem' })), want);
});

test('ensure: made once and kept; renewed for the same key near its end; a bad key is replaced', () => {
  const dir = tmp('cw-tls-');
  try {
    const a = tlsCert.ensure(dir);
    assert.ok(a.created);
    assert.ok(fs.existsSync(path.join(dir, tlsCert.KEY_FILE)) && fs.existsSync(path.join(dir, tlsCert.CERT_FILE)));
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(path.join(dir, tlsCert.KEY_FILE)).mode & 0o777, 0o600);
    const b = tlsCert.ensure(dir);
    assert.ok(!b.created && !b.renewed);
    assert.strictEqual(b.cert, a.cert);
    assert.strictEqual(b.pin, a.pin);
    // Close to its end: a new certificate, the same key, so the pin (and every paired phone) stays.
    const late = new Date(Date.now() + (tlsCert.VALID_DAYS - tlsCert.RENEW_DAYS + 1) * DAY);
    const c = tlsCert.ensure(dir, { now: late });
    assert.ok(c.renewed && !c.created);
    assert.notStrictEqual(c.cert, a.cert);
    assert.strictEqual(c.pin, a.pin);
    assert.ok(new Date(c.notAfter).getTime() > late.getTime() + 300 * DAY);
    // A certificate that is not for the key (or not a certificate) is made again, still the same pin.
    fs.writeFileSync(path.join(dir, tlsCert.CERT_FILE), 'not a certificate');
    const d = tlsCert.ensure(dir);
    assert.ok(d.renewed);
    assert.strictEqual(d.pin, a.pin);
    // A key that can't be read: a new key, so a new pin (pairing again is needed then, and only then).
    fs.writeFileSync(path.join(dir, tlsCert.KEY_FILE), 'not a key');
    const e = tlsCert.ensure(dir);
    assert.ok(e.created);
    assert.notStrictEqual(e.pin, a.pin);
    assert.ok(new crypto.X509Certificate(e.cert).checkPrivateKey(crypto.createPrivateKey(e.key)));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the hybrid post-quantum group is offered where OpenSSL has it, X25519 otherwise', () => {
  assert.strictEqual(listen.tlsGroups(() => true), 'X25519MLKEM768:X25519:P-256:P-384');
  assert.strictEqual(listen.tlsGroups(() => false), 'X25519:P-256:P-384');
});

// ---- The one-port listener ----

test('one port: TLS goes to the https server, plain http to the http server when allowed, else refused unread', async () => {
  const dir = tmp('cw-tls-');
  const c = tlsCert.ensure(dir);
  const seen = [];
  const handler = (req, res) => { seen.push(req.headers.authorization || ''); res.end(JSON.stringify({ tls: !!req.socket.encrypted })); };
  let allow = true;
  const refused = [];
  const server = listen.sniffing({
    plain: http.createServer(handler),
    secure: https.createServer({ key: c.key, cert: c.cert }, handler),
    plainAllowed: () => allow,
    refusePlain: (s) => { refused.push(s.remoteAddress); s.resume(); s.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 2\r\n\r\nno'); },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const own = { ca: c.cert, checkServerIdentity: (h, x) => (tlsCert.pinOf(new crypto.X509Certificate(x.raw)) === c.pin ? undefined : new Error('not the pinned key')) };
  const get = (mod, extra = {}) => new Promise((resolve, reject) => {
    const req = mod.request({ host: '127.0.0.1', port, path: '/x', method: 'POST', headers: { Authorization: 'Bearer secret' }, agent: false, ...extra }, (res) => {
      let t = ''; res.on('data', (d) => { t += d; }); res.on('end', () => resolve({ status: res.statusCode, body: t }));
    });
    req.on('error', reject);
    req.end('x'.repeat(100000)); // a body larger than one read
  });
  try {
    assert.deepStrictEqual(await get(http), { status: 200, body: '{"tls":false}' });
    assert.deepStrictEqual(await get(https, own), { status: 200, body: '{"tls":true}' });
    allow = false;
    assert.deepStrictEqual(await get(http), { status: 426, body: 'no' });
    assert.strictEqual(refused.length, 1);
    assert.deepStrictEqual(await get(https, own), { status: 200, body: '{"tls":true}' }, 'https is never refused');
    assert.strictEqual(seen.length, 3, 'the refused request never reached the handler');
  } finally { server.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- A real bridge ----

const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

async function startBridge(env = {}) {
  const root = tmp('cw-tlsb-');
  for (const d of ['state', 'cfg/projects', 'desktop']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const port = await freePort();
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const full = {
    ...own,
    CUFF_CLAUDE_BIN: process.execPath,
    CLAUDE_CONFIG_DIR: path.join(root, 'cfg'),
    CUFF_STATE_DIR: path.join(root, 'state'),
    CUFF_DESKTOP_DIR: path.join(root, 'desktop'),
    CUFF_HOST: '127.0.0.1',
    CUFF_PORT: String(port),
    CUFF_TOKEN: TOKEN,
    CUFF_TRAY: '0',
    ...env,
  };
  const proc = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: full });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  const host = full.CUFF_HOST;
  const b = { root, port, state: path.join(root, 'state'), output: () => out, stop() { proc.kill(); try { fs.rmSync(root, { recursive: true, force: true }); } catch {} } };
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the bridge did not start: ' + out)), 15000);
    const check = () => { if (out.includes('listening on') && (!listen.needsLoopbackListener(host) || out.includes('Also listening'))) { clearTimeout(t); resolve(); } };
    proc.stdout.on('data', check);
    proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge ended: ' + out)); });
  });
  b.cert = fs.readFileSync(path.join(b.state, tlsCert.CERT_FILE), 'utf8');
  b.pin = tlsCert.pinOf(new crypto.X509Certificate(b.cert));
  return b;
}

/**
 * Accepts the server's certificate only if its key has [pin]: what the apps do (BridgeTls.kt). Node
 * checks the identity only of a certificate it trusts, so the bridge's own is named as the one
 * authority, and the check that follows compares the pin (and nothing about names).
 */
const pinned = (b, pin = b.pin) => ({
  ca: b.cert,
  checkServerIdentity: (host, cert) => (tlsCert.pinOf(new crypto.X509Certificate(cert.raw)) === pin ? undefined : new Error('not the pinned key')),
});

function request(b, address, method, url, { secure = false, pin = b.pin, headers = {}, body, agent = false } = {}) {
  return new Promise((resolve, reject) => {
    const mod = secure ? https : http;
    const req = mod.request({ host: address, port: b.port, path: url, method, headers, agent, ...(secure ? pinned(b, pin) : {}) }, (res) => {
      let text = '';
      const socket = res.socket; // gone from res by its end
      res.on('data', (d) => { text += d; });
      res.on('end', () => { let json = null; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, headers: res.headers, body: text, json, socket }); });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const authed = { Authorization: 'Bearer ' + TOKEN };

async function setupCookie(b) {
  const key = fs.readFileSync(path.join(b.state, 'setup-key'), 'utf8').trim();
  const r = await request(b, '127.0.0.1', 'GET', '/setup?key=' + key, { headers: { Host: 'localhost:' + b.port } });
  assert.strictEqual(r.status, 200);
  return String(r.headers['set-cookie']).split(';')[0];
}
const pairing = async (b, cookie, url) => request(b, '127.0.0.1', 'GET', '/setup/pairing' + (url === undefined ? '' : '?url=' + encodeURIComponent(url)), { headers: { Host: 'localhost:' + b.port, Cookie: cookie } });

test('loopback: the app API over https only (plain http gets 426, token or not); the key is in the state folder', async () => {
  const b = await startBridge();
  try {
    assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/api/permissions', { secure: true })).status, 401);
    assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/api/permissions', { secure: true, headers: authed })).status, 200);
    // Plain http to the app API, even from this computer (a tunnel or proxy pointed at http://localhost):
    // refused before the token is looked at, and noted for the setup page.
    for (const [method, at] of [['GET', '/api/permissions'], ['GET', '/api/home'], ['POST', '/api/sync'], ['POST', '/api/permission'], ['GET', '/api/permission/ask']]) {
      for (const headers of [authed, {}]) {
        const r = await request(b, '127.0.0.1', method, at, { headers });
        assert.strictEqual(r.status, 426, method + ' ' + at);
        assert.strictEqual(r.json.https, true);
        assert.match(r.json.error, /pair the watch again/);
      }
    }
    assert.match(b.output(), /Refused the app API over plain http from 127\.0\.0\.1: .*must pass https through/);
    // The identity question works both ways (the hook and doctor.js ask it in plain http).
    for (const secure of [false, true]) assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/api/identity?challenge=' + 'b'.repeat(32), { secure })).status, 200, 'secure=' + secure);
    // This computer's own tools keep plain http on loopback: the hook's question reaches the handler (and
    // its token check), and the setup page trades its key for a cookie and serves its routes.
    assert.strictEqual((await request(b, '127.0.0.1', 'POST', '/api/permission/ask', { headers: { 'Content-Type': 'application/json' }, body: {} })).status, 401);
    const cookie = await setupCookie(b);
    assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/setup/state', { headers: { Host: 'localhost:' + b.port, Cookie: cookie } })).status, 200);
    assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/setup', { headers: { Host: 'localhost:' + b.port, Cookie: cookie } })).status, 200);
    // A client holding a different pin does not get through.
    await assert.rejects(request(b, '127.0.0.1', 'GET', '/api/permissions', { secure: true, pin: 'A'.repeat(43), headers: authed }), /pinned key/);
    // Nor does one that trusts only the usual certificate authorities.
    await assert.rejects(new Promise((resolve, reject) => https.get({ host: '127.0.0.1', port: b.port, path: '/api/permissions', headers: authed, agent: false }, resolve).on('error', reject)), /self[- ]signed|certificate/i);
    assert.ok(fs.readFileSync(path.join(b.state, tlsCert.KEY_FILE), 'utf8').includes('PRIVATE KEY'));
  } finally { b.stop(); }
});

test('https: one connection carries many requests, and a new connection resumes the session', async () => {
  const b = await startBridge();
  try {
    // The pin check goes on the agent, which then keeps the connection (given with each request, it does not).
    const agent = new https.Agent({ keepAlive: true, maxSockets: 1, ...pinned(b) });
    const keep = () => new Promise((resolve, reject) => {
      const req = https.request({ host: '127.0.0.1', port: b.port, path: '/api/permissions', headers: authed, agent }, (res) => {
        const socket = res.socket;
        assert.strictEqual(tlsCert.pinOf(new crypto.X509Certificate(socket.getPeerCertificate().raw)), b.pin);
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, socket }));
      });
      req.on('error', reject);
      req.end();
    });
    const one = await keep();
    const two = await keep();
    const three = await keep();
    assert.deepStrictEqual([one.status, two.status, three.status], [200, 200, 200]);
    assert.ok(one.socket && one.socket === two.socket && two.socket === three.socket, 'kept open between requests');
    assert.match(String(one.headers['keep-alive'] || ''), /timeout=65/);
    agent.destroy();
    // Resumption: a second connection offers the first one's session (as Android's TLS stack does).
    const first = await new Promise((resolve, reject) => {
      const s = tls.connect({ host: '127.0.0.1', port: b.port, ...pinned(b) });
      s.once('session', (session) => { s.end(); resolve(session); });
      s.on('secureConnect', () => s.write('GET /api/permissions HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
      s.on('data', () => {});
      s.on('error', reject);
    });
    const again = await new Promise((resolve, reject) => {
      const s = tls.connect({ host: '127.0.0.1', port: b.port, session: first, ...pinned(b) }, () => { resolve(s.isSessionReused()); s.destroy(); });
      s.on('error', reject);
    });
    assert.strictEqual(again, true, 'the session was resumed');
  } finally { b.stop(); }
});

test('https offers the hybrid post-quantum key exchange where this Node has it', async () => {
  const b = await startBridge();
  try {
    const info = await new Promise((resolve, reject) => {
      const s = tls.connect({ host: '127.0.0.1', port: b.port, ...pinned(b) }, () => { resolve(s.getEphemeralKeyInfo()); s.destroy(); });
      s.on('error', reject);
    });
    assert.strictEqual(info.name, HYBRID ? 'X25519MLKEM768' : 'X25519');
    // A client without it still gets in, with X25519.
    const old = await new Promise((resolve, reject) => {
      const s = tls.connect({ host: '127.0.0.1', port: b.port, ecdhCurve: 'X25519:P-256', ...pinned(b) }, () => { resolve(s.getEphemeralKeyInfo()); s.destroy(); });
      s.on('error', reject);
    });
    assert.strictEqual(old.name, 'X25519');
  } finally { b.stop(); }
});

test('the pairing link: https only, and the pin of the key whatever the address', async () => {
  const b = await startBridge();
  try {
    const cookie = await setupCookie(b);
    const def = await pairing(b, cookie);
    assert.strictEqual(def.status, 200, def.body);
    assert.match(def.json.url, /^https:\/\//);
    const lan = await pairing(b, cookie, 'https://192.168.1.20:' + b.port);
    assert.strictEqual(lan.json.pin, b.pin);
    const link = new URL(lan.json.link);
    assert.strictEqual(link.protocol, 'cuffcode:');
    assert.strictEqual(link.searchParams.get('url'), 'https://192.168.1.20:' + b.port);
    assert.strictEqual(link.searchParams.get('token'), TOKEN);
    assert.strictEqual(link.searchParams.get('pin'), b.pin);
    assert.match(lan.json.adb, new RegExp('--es pin "' + b.pin + '"'));
    for (const direct of ['https://[fd00::5]:8477', 'https://mypc:8477', 'https://mypc.local:8477', 'https://' + os.hostname() + ':8477']) {
      assert.strictEqual((await pairing(b, cookie, direct)).json.pin, b.pin, direct);
    }
    // However the user routes to the bridge (a public name, a tunnel, a public certificate authority's
    // certificate in front of it), the code holds the pin: the apps check the bridge's own key on every
    // route, so the route must pass https through to the bridge.
    for (const other of ['https://bridge.example.com', 'https://some-words.example.net:443', 'https://203.0.113.9:8477']) {
      const r = await pairing(b, cookie, other);
      assert.strictEqual(r.status, 200, other);
      assert.strictEqual(r.json.pin, b.pin, other);
      assert.strictEqual(new URL(r.json.link).searchParams.get('pin'), b.pin, other);
    }
    // Plain http would be refused by the apps, so no code is made for it, not even for this computer.
    for (const plainUrl of ['http://192.168.1.20:' + b.port, 'http://127.0.0.1:' + b.port, 'http://bridge.example.com']) {
      const plain = await pairing(b, cookie, plainUrl);
      assert.strictEqual(plain.status, 400, plainUrl);
      assert.match(plain.json.error, /https only: use https:\/\//, plainUrl);
    }
    const state = await request(b, '127.0.0.1', 'GET', '/setup/state', { headers: { Host: 'localhost:' + b.port, Cookie: cookie } });
    assert.strictEqual(state.json.tls.pin, b.pin);
    assert.strictEqual(state.json.lanHttp, undefined, 'CUFF_LAN_HTTP is gone');
  } finally { b.stop(); }
});

test('the network: https with the pinned key; plain http is refused unread and logged, whatever CUFF_LAN_HTTP says', needLan, async () => {
  const b = await startBridge({ CUFF_HOST: LAN });
  try {
    assert.strictEqual((await request(b, LAN, 'GET', '/api/permissions', { secure: true, headers: authed })).status, 200);
    assert.strictEqual((await request(b, LAN, 'GET', '/api/permissions', { secure: true })).status, 401);
    const plain = await request(b, LAN, 'GET', '/api/permissions', { headers: authed });
    assert.strictEqual(plain.status, 426);
    assert.match(plain.json.error, /pair the watch again/);
    assert.match(b.output(), /Refused plain http from/);
    const cookie = await setupCookie(b);
    const state = await request(b, '127.0.0.1', 'GET', '/setup/state', { headers: { Host: 'localhost:' + b.port, Cookie: cookie } });
    assert.strictEqual(state.json.plainRefused.from, LAN);
    // The app API is not served plain on loopback either; the setup page (above) is.
    assert.strictEqual((await request(b, '127.0.0.1', 'GET', '/api/permissions', { headers: authed })).status, 426);
    // The setup page stays loopback-only over https too.
    assert.strictEqual((await request(b, LAN, 'GET', '/setup/state', { secure: true, headers: { Host: 'localhost:' + b.port, Cookie: cookie } })).status, 403);
  } finally { b.stop(); }
  // The old setting no longer lets plain http in.
  const old = await startBridge({ CUFF_HOST: LAN, CUFF_LAN_HTTP: '1' });
  try {
    assert.strictEqual((await request(old, LAN, 'GET', '/api/permissions', { headers: authed })).status, 426);
    assert.strictEqual((await request(old, LAN, 'GET', '/api/permissions', { secure: true, headers: authed })).status, 200);
  } finally { old.stop(); }
});

test('node tls-cert.js --pin: the pin for pair.ps1, or nothing before the bridge made its key', () => {
  const { spawnSync } = require('child_process');
  const dir = tmp('cw-tls-');
  try {
    const cli = () => spawnSync(process.execPath, [path.join(__dirname, 'tls-cert.js'), '--pin', dir], { encoding: 'utf8' }).stdout.trim();
    assert.strictEqual(cli(), '', 'no certificate yet');
    const c = tlsCert.ensure(dir);
    assert.strictEqual(cli(), c.pin);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('one port: a stalled request still times out (the inner servers keep their timeouts)', async () => {
  const plain = http.createServer({ headersTimeout: 500, requestTimeout: 500, connectionsCheckingInterval: 100 }, (q, r) => r.end('x'));
  const server = listen.sniffing({ plain, secure: null, plainAllowed: () => true, refusePlain: (s) => s.destroy() });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const answer = await new Promise((resolve) => {
      const c = net.connect(server.address().port, '127.0.0.1', () => c.write('GET / HTTP/1.1\r\nHost: x\r\n')); // never finished
      let got = '';
      c.on('data', (d) => { got += d; });
      c.on('close', () => resolve(got));
      setTimeout(() => { c.destroy(); resolve('still open'); }, 5000);
    });
    assert.match(answer, /^HTTP\/1\.1 408/);
  } finally { server.close(); }
});

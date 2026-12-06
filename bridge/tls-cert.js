'use strict';
// The bridge's own TLS key and certificate, for https on the home network (see listen.js).
//
// Node can make keys and sign, but has no way to write an X.509 certificate, and the bridge takes no
// npm packages and does not ask for openssl. A self-signed certificate is a small, fixed structure,
// so this writes it in DER itself: an ECDSA P-256 key (which every Android version the apps run on
// accepts), signed with SHA-256 by crypto.sign.
//
// Nothing trusts the certificate because of who signed it. The pairing link carries the SHA-256 of
// its public key (the "pin"), and the phone and watch accept this bridge's key and no other. The key
// is kept; when the certificate nears its end (checked at each start and once a day while the bridge
// runs) a new one is made for the same key, so the pin, and every paired phone, stay as they are. A
// key is only made when there is no key file at all: one that can't be read is left alone.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY_FILE = 'tls-key.pem';
const CERT_FILE = 'tls-cert.pem';
const DAY = 24 * 60 * 60 * 1000;
/** How long a certificate is made for, and how close to its end it is made again (same key). */
const VALID_DAYS = 825;
const RENEW_DAYS = 30;

// ---- DER, as much of it as a certificate needs ----

function len(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  for (let v = n; v > 0; v = Math.floor(v / 256)) bytes.unshift(v & 0xff);
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
/** One element: its tag, its length, its contents. */
function tlv(tag, ...parts) {
  const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
}
const seq = (...parts) => tlv(0x30, ...parts);
const set = (...parts) => tlv(0x31, ...parts);
/** A non-negative INTEGER from its big-endian bytes: no needless leading zeros, and one added where the top bit is set. */
function int(bytes) {
  let b = Buffer.from(bytes);
  let i = 0;
  while (i < b.length - 1 && b[i] === 0 && !(b[i + 1] & 0x80)) i++;
  b = b.subarray(i);
  if (b.length === 0) b = Buffer.from([0]);
  if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]);
  return tlv(0x02, b);
}
function oid(text) {
  const n = text.split('.').map(Number);
  if (n.length < 2 || n.some((x) => !Number.isSafeInteger(x) || x < 0)) throw new Error('Bad OID ' + text);
  const out = [40 * n[0] + n[1]];
  for (const x of n.slice(2)) {
    const groups = [];
    let v = x;
    do { groups.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
    for (let i = 0; i < groups.length - 1; i++) groups[i] |= 0x80;
    out.push(...groups);
  }
  return tlv(0x06, Buffer.from(out));
}
const utf8 = (s) => tlv(0x0c, Buffer.from(String(s), 'utf8'));
const bool = (v) => tlv(0x01, Buffer.from([v ? 0xff : 0]));
const octets = (b) => tlv(0x04, b);
/** A BIT STRING of whole bytes (no unused bits). */
const bits = (b, unused = 0) => tlv(0x03, Buffer.from([unused]), b);
/** UTCTime up to 2049, GeneralizedTime from 2050 (RFC 5280, 4.1.2.5). Whole seconds, in UTC. */
function time(d) {
  const iso = new Date(Math.floor(d.getTime() / 1000) * 1000).toISOString(); // 2026-12-05T10:20:30.000Z
  const digits = iso.slice(0, 19).replace(/[-T:]/g, '') + 'Z'; // 20261205102030Z
  return d.getUTCFullYear() < 2050 ? tlv(0x17, Buffer.from(digits.slice(2))) : tlv(0x18, Buffer.from(digits));
}
const explicit = (n, inner) => tlv(0xa0 + n, inner);

const OID = {
  ecdsaWithSHA256: '1.2.840.10045.4.3.2',
  commonName: '2.5.4.3',
  organization: '2.5.4.10',
  basicConstraints: '2.5.29.19',
  keyUsage: '2.5.29.15',
  extKeyUsage: '2.5.29.37',
  serverAuth: '1.3.6.1.5.5.7.3.1',
  subjectKeyId: '2.5.29.14',
};

function name(cn) {
  return seq(
    set(seq(oid(OID.organization), utf8('Cuff Code'))),
    set(seq(oid(OID.commonName), utf8(cn))),
  );
}

/**
 * A self-signed certificate for [privateKey] (an EC P-256 KeyObject), as DER. [notBefore] and
 * [days] set its validity; [serial] its serial number (random 16 bytes when not given).
 */
function makeCertificate(privateKey, { cn = 'Cuff Code bridge', notBefore = new Date(Date.now() - DAY), days = VALID_DAYS, serial } = {}) {
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') throw new Error('The key must be EC P-256');
  const spki = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const sigAlg = seq(oid(OID.ecdsaWithSHA256)); // no parameters for ECDSA (RFC 5758)
  const sn = serial || (() => { const b = crypto.randomBytes(16); b[0] &= 0x7f; b[0] |= 0x01; return b; })();
  const notAfter = new Date(notBefore.getTime() + days * DAY);
  // The key's own id: SHA-1 of the public key bits, as RFC 5280 suggests (an id, not a security measure).
  const keyBits = publicKeyBits(spki);
  const extensions = seq(
    seq(oid(OID.basicConstraints), bool(true), octets(seq())), // critical, not a CA
    seq(oid(OID.keyUsage), bool(true), octets(bits(Buffer.from([0x80]), 7))), // critical, digitalSignature
    seq(oid(OID.extKeyUsage), octets(seq(oid(OID.serverAuth)))),
    seq(oid(OID.subjectKeyId), octets(octets(crypto.createHash('sha1').update(keyBits).digest()))),
  );
  const tbs = seq(
    explicit(0, int([2])), // v3
    int(sn),
    sigAlg,
    name(cn),
    seq(time(notBefore), time(notAfter)),
    name(cn),
    spki,
    explicit(3, extensions),
  );
  const signature = crypto.sign('sha256', tbs, privateKey); // DER-encoded ECDSA signature
  return seq(tbs, sigAlg, bits(signature));
}

/** The subjectPublicKey bits inside a DER SubjectPublicKeyInfo. */
function publicKeyBits(spki) {
  // SEQUENCE { AlgorithmIdentifier, BIT STRING }: skip the outer header and the first element.
  let i = headerLength(spki, 0);
  i += headerLength(spki, i) + contentLength(spki, i);
  const start = i + headerLength(spki, i);
  return spki.subarray(start + 1, start + contentLength(spki, i)); // past the unused-bits byte
}
function headerLength(b, i) { return b[i + 1] < 0x80 ? 2 : 2 + (b[i + 1] & 0x7f); }
function contentLength(b, i) {
  if (b[i + 1] < 0x80) return b[i + 1];
  let n = 0;
  for (let k = 0; k < (b[i + 1] & 0x7f); k++) n = n * 256 + b[i + 2 + k];
  return n;
}

const toPem = (der, label) => '-----BEGIN ' + label + '-----\n' + der.toString('base64').replace(/.{1,64}/g, '$&\n') + '-----END ' + label + '-----\n';

/**
 * The pin of a public key: base64url (no padding) of the SHA-256 of its DER SubjectPublicKeyInfo.
 * The same thing the apps compute from the certificate the bridge shows them ([BridgeTls.pinOf]).
 * [key] is a KeyObject (public or private), an X509Certificate, or PEM text of either.
 */
function pinOf(key) {
  const pub = key instanceof crypto.X509Certificate ? key.publicKey
    : key instanceof crypto.KeyObject && key.type === 'public' ? key : crypto.createPublicKey(key);
  return crypto.createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('base64url');
}

/** Writes [text] to [file], readable by its owner only where the system allows that (not on Windows, whose user folder already is). */
function writePrivate(file, text, fsx = fs) {
  const tmp = file + '.' + process.pid + '.tmp';
  fsx.writeFileSync(tmp, text, { mode: 0o600 });
  fsx.renameSync(tmp, file);
}

/** The key in PEM [text] when it is an EC P-256 private key; null for anything else. */
function parseKey(text) {
  try {
    const key = crypto.createPrivateKey(text);
    if (key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails.namedCurve === 'prime256v1') return key;
  } catch {}
  return null;
}

/** Blocks for [ms]: only at start, while another bridge may be writing the key. */
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * The key file's text, or null when there is no key file (ENOENT). Any other failure (busy or locked
 * by a virus scan or a backup, access denied, a folder in its place) throws with code KEY_UNREADABLE:
 * the key is there, so it is never replaced for that, and https stays off until it can be read.
 */
function readKeyFile(file, fsx) {
  try {
    return fsx.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    const err = new Error(`could not read the https key ${file} (${e.code || e.message}). It is left as it is, and https stays off (the phone and watch can't reach the bridge) until the bridge can read it: let whatever holds the file (a virus scan, a backup) finish, then restart the bridge. Paired phones and watches work again then, with no new pairing`);
    err.code = 'KEY_UNREADABLE';
    err.cause = e;
    throw err;
  }
}

/** How long to wait, each time, for a key file that does not hold a key yet (another bridge writing it). */
const KEY_WAITS = [50, 100, 200, 400, 800];

/**
 * The bridge's key from [keyFile], made only when there is no key file at all. A new key is written
 * with exclusive create and then read back, so two bridges starting together settle on one key. A
 * key file that can't be read is left alone ([readKeyFile] throws). One that reads but holds no usable
 * key, still after a short wait (another bridge may be writing it), is renamed aside to
 * tls-key.pem.bad-<time> and a new key made: [replaced] names that file, and every paired phone has to
 * pair again.
 */
function loadKey(keyFile, { fsx = fs, waits = KEY_WAITS } = {}) {
  let created = false;
  let replaced = '';
  let tries = 0;
  for (;;) {
    const text = readKeyFile(keyFile, fsx);
    if (text === null) {
      const fresh = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
      try {
        fsx.writeFileSync(keyFile, fresh.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
        created = true;
      } catch (e) {
        if (e.code !== 'EEXIST') throw e; // another bridge made one first: read theirs
      }
      continue;
    }
    const key = parseKey(text);
    if (key) return { key, created, replaced };
    if (tries < waits.length) { pause(waits[tries++]); continue; }
    if (replaced) throw new Error(`the https key ${keyFile}, made just now, does not read back as a key`);
    const bad = keyFile + '.bad-' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    fsx.renameSync(keyFile, bad); // if this fails nothing is overwritten, and https stays off
    replaced = path.basename(bad);
    tries = 0;
  }
}

/**
 * The certificate for [key] (a KeyObject or PEM) from [dir], made again for the same key when it is
 * missing, unreadable, not for that key, or within [RENEW_DAYS] of its end. Never touches the key. A
 * certificate that can't be saved is still used (it is made from the key: the pin is the same).
 * Returns { cert (PEM text), notAfter, renewed }.
 */
function renewCert(dir, key, { now = new Date(), fsx = fs } = {}) {
  const certFile = path.join(dir, CERT_FILE);
  const k = key instanceof crypto.KeyObject ? key : crypto.createPrivateKey(key);
  try {
    const text = fsx.readFileSync(certFile, 'utf8');
    const x = new crypto.X509Certificate(text);
    if (x.checkPrivateKey(k) && new Date(x.validTo).getTime() - now.getTime() > RENEW_DAYS * DAY) return { cert: text, notAfter: x.validTo, renewed: false };
  } catch {}
  const cert = toPem(makeCertificate(k, { notBefore: new Date(now.getTime() - DAY) }), 'CERTIFICATE');
  try { writePrivate(certFile, cert, fsx); } catch {}
  return { cert, notAfter: new crypto.X509Certificate(cert).validTo, renewed: true };
}

/**
 * The key and certificate in [dir]: the key made only when there is no key file ([loadKey]), the
 * certificate made again for the same key when needed ([renewCert]; the bridge also checks it once a
 * day while it runs). Returns { key (PEM), cert (PEM text), pin, notAfter, created, renewed, replaced }.
 * Throws, and changes nothing, when the key file is there but can't be read (code KEY_UNREADABLE).
 * [now], [fs] and [waits] are for tests.
 */
function ensure(dir, { now = new Date(), fs: fsx = fs, waits } = {}) {
  const { key, created, replaced } = loadKey(path.join(dir, KEY_FILE), { fsx, waits });
  const c = renewCert(dir, key, { now, fsx });
  const x = new crypto.X509Certificate(c.cert);
  return { key: key.export({ type: 'pkcs8', format: 'pem' }), cert: c.cert, pin: pinOf(x), notAfter: x.validTo, created, renewed: c.renewed && !created && !replaced, replaced };
}

module.exports = { ensure, renewCert, makeCertificate, pinOf, toPem, KEY_FILE, CERT_FILE, VALID_DAYS, RENEW_DAYS, _der: { len, tlv, int, oid, time } };

// `node tls-cert.js --pin <state folder>`: the pin of the bridge's key, which every pairing carries
// whatever the address (bridge/pair.ps1); nothing when the bridge has no certificate yet.
if (require.main === module && process.argv[2] === '--pin') {
  let pin = '';
  try { pin = pinOf(new crypto.X509Certificate(fs.readFileSync(path.join(process.argv[3], CERT_FILE)))); } catch {}
  process.stdout.write(pin + '\n');
}

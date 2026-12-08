'use strict';
// Release signatures, hybrid. Every release's SHA256SUMS is signed by the release workflow twice: with an
// Ed25519 key (small, long established) and with an ML-DSA-65 key (NIST's post-quantum signature, FIPS 204).
// The private halves live only in the repository's secret store. The public halves are committed in
// bridge/release-key.pub (and ship inside every bundle). update.js checks SHA256SUMS.sig against them before
// it believes any hash in SHA256SUMS, and so before it installs anything. Node's own crypto does the work: no
// dependencies. Why both: a signature that only a future quantum computer can forge is still a signature
// nobody can forge today, and Ed25519 alone is exactly what such a computer breaks. A forger would have to
// break both.
//
// Policy (verifyRelease):
//   - Ed25519 must always verify.
//   - ML-DSA must verify too on Node 24.6.0 or later, which has it: the hybrid check is enforced there and only
//     there. A release with no ML-DSA signature is refused then, and so is everything when such a Node's ML-DSA
//     fails to start (pqMode 'broken': never a quiet fall back to Ed25519 alone). On an older Node the ML-DSA
//     signature cannot be checked: the Ed25519 one alone is accepted, with a warning that says to upgrade
//     Node.js, unless this install has checked an ML-DSA signature before (update.js keeps that in
//     <install folder>/pq-verified), which it then refuses.
//   - A signature that is present for a key we trust and does not verify is always a refusal, of either kind.
//   - Signatures of keys we do not know are ignored (a release signed by an old and a new key, while this copy
//     knows only the old one: key rotation).
//   - There is no way to switch any of this off.
//
// bridge/release-key.pub holds public keys, each a PEM block ("-----BEGIN PUBLIC KEY-----", Ed25519 or ML-DSA;
// the algorithm is read from the key itself), with "#" comment lines around them. No key in it (the placeholder
// before the maintainer made them) means nothing can be verified.
//
// SHA256SUMS.sig has one line per signature: "<algorithm> <key id> <base64 signature>", for example
//   ed25519 3fa91c0d5e7b2a44 MEUCIQ...
//   ml-dsa-65 9c01aa5f3b72d8e1 Mq0v...
// The key id is the first 16 hex digits of the SHA-256 of the key's SPKI form (the file's comments show it too).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY_FILE = path.join(__dirname, 'release-key.pub');
const PUBLIC_RE = /-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+?-----END PUBLIC KEY-----/g;
const PRIVATE_RE = /-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\s]+?-----END PRIVATE KEY-----/g;
const MIN_NODE_FOR_ML_DSA = '24.6.0';

// The algorithm identifier (OID) of each key type we know, as hex DER content bytes.
const ALGS = {
  '2b6570': 'ed25519',
  '608648016503040311': 'ml-dsa-44',
  '608648016503040312': 'ml-dsa-65',
  '608648016503040313': 'ml-dsa-87',
};
const isPq = (alg) => alg.startsWith('ml-dsa-');

let pqCache = null;
// Whether this Node's crypto can make and check ML-DSA signatures (Node 24.6.0 and later).
function mlDsaSupported() {
  if (pqCache === null) {
    try {
      const k = crypto.generateKeyPairSync('ml-dsa-65');
      pqCache = crypto.verify(null, Buffer.from('x'), k.publicKey, crypto.sign(null, Buffer.from('x'), k.privateKey)) === true;
    } catch { pqCache = false; }
  }
  return pqCache;
}

// Whether Node `version` ("v24.6.0") is `min` ("24.6.0") or later.
function nodeAtLeast(version, min) {
  const a = String(version).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const b = String(min).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((a[i] || 0) !== b[i]) return (a[i] || 0) > b[i];
  return true;
}

// What this Node can do about the post-quantum signature: 'check' (it has ML-DSA: the check is enforced),
// 'unavailable' (a Node before 24.6.0: it cannot), or 'broken' (24.6.0 or later, which should have it, but ML-DSA
// failed to start: refused rather than quietly checking Ed25519 alone).
function pqMode(version = process.version, supported = mlDsaSupported()) {
  if (supported) return 'check';
  return nodeAtLeast(version, MIN_NODE_FOR_ML_DSA) ? 'broken' : 'unavailable';
}

// One DER element at `at`: { tag, start, end }.
function der(buf, at) {
  if (at + 2 > buf.length) throw new Error('truncated');
  const tag = buf[at];
  let len = buf[at + 1], start = at + 2;
  if (len & 0x80) {
    const n = len & 0x7f;
    if (n < 1 || n > 3 || start + n > buf.length) throw new Error('bad length');
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[start + i];
    start += n;
  }
  if (start + len > buf.length) throw new Error('truncated');
  return { tag, start, end: start + len };
}

// The algorithm of a public key in PEM form, read from its SPKI bytes (so a key of a kind this Node cannot load
// is still told apart): 'ed25519', 'ml-dsa-65' ..., or '' for anything else. Also its DER bytes.
function describe(pem) {
  const body = pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
  const buf = Buffer.from(body, 'base64');
  try {
    const outer = der(buf, 0);
    const algId = der(buf, outer.start);
    const oid = der(buf, algId.start);
    if (outer.tag !== 0x30 || algId.tag !== 0x30 || oid.tag !== 0x06) return { alg: '', der: buf };
    return { alg: ALGS[buf.subarray(oid.start, oid.end).toString('hex')] || '', der: buf };
  } catch { return { alg: '', der: buf }; }
}

// sha256 of the key's SPKI bytes, the first 16 hex characters: tells keys apart in messages, the file and the .sig.
function fingerprintOf(spkiDer) {
  return crypto.createHash('sha256').update(spkiDer).digest('hex').slice(0, 16);
}
const fingerprint = (key) => fingerprintOf(key.export({ type: 'spki', format: 'der' }));

// The trusted public keys in `text`: [{ alg, id, key }]. key is a KeyObject, or null for an ML-DSA key this Node
// cannot load (it still counts as a key of the file). Throws on a block that is no Ed25519 or ML-DSA public key (a
// typo in the file must not quietly leave fewer keys).
function parseKeys(text) {
  const out = [];
  for (const pem of String(text || '').match(PUBLIC_RE) || []) {
    const { alg, der: spki } = describe(pem);
    if (!alg) throw new Error('a public key in the release key file is neither an Ed25519 nor an ML-DSA key');
    let key = null;
    if (alg === 'ed25519' || mlDsaSupported()) {
      try { key = crypto.createPublicKey(pem); } catch (e) { throw new Error('a public key in the release key file cannot be read: ' + e.message); }
    }
    out.push({ alg, id: fingerprintOf(spki), key });
  }
  return out;
}

function readKeyFile(file = KEY_FILE) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return parseKeys(text);
}

// The lines of a SHA256SUMS.sig: [{ alg, id, sig }]. Throws on a line that is not "<alg> <id> <base64>".
function parseSignatures(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([a-z0-9-]+) ([0-9a-f]{16}) ([A-Za-z0-9+/]+={0,2})$/.exec(line);
    if (!m) throw new Error('SHA256SUMS.sig is not in the expected form (one "<algorithm> <key id> <signature>" per line)');
    out.push({ alg: m[1], id: m[2], sig: Buffer.from(m[3], 'base64') });
  }
  return out;
}

// Applies the policy above. Returns { ok, error, signers: ['Ed25519 key <id>', ...], warnings: [...] }.
// `pq`: whether this Node can check ML-DSA (default: it can iff Node's crypto has it); tests pass false to
// stand in for an old Node.
function verifyRelease(data, sigText, keys, { pq = mlDsaSupported() } = {}) {
  const refuse = (error) => ({ ok: false, error, signers: [], warnings: [] });
  let lines;
  try { lines = parseSignatures(sigText); } catch (e) { return refuse(e.message + '.'); }
  const edKeys = keys.filter((k) => k.alg === 'ed25519');
  const pqKeys = keys.filter((k) => isPq(k.alg));
  if (!edKeys.length) return refuse('The trusted release keys include no Ed25519 key.');
  if (!pqKeys.length) return refuse('The trusted release keys include no ML-DSA key, so a release cannot be checked as hybrid-signed.');
  const signers = [];
  const warnings = [];
  let edGood = false, pqGood = false;
  for (const line of lines) {
    const key = keys.find((k) => k.id === line.id && k.alg === line.alg);
    if (!key) continue; // not a key we know: ignored
    if (isPq(key.alg) && !pq) continue; // cannot be checked here: said below
    let good = false;
    try { good = crypto.verify(null, data, key.key, line.sig); } catch { good = false; }
    if (!good) return refuse('The ' + (isPq(key.alg) ? 'ML-DSA' : 'Ed25519') + ' signature of key ' + key.id + ' in SHA256SUMS.sig is not a good signature of SHA256SUMS: the release was not signed by the maintainer, or was changed.');
    signers.push((isPq(key.alg) ? 'ML-DSA' : 'Ed25519') + ' key ' + key.id);
    if (isPq(key.alg)) pqGood = true; else edGood = true;
  }
  if (!edGood) return refuse('SHA256SUMS.sig has no good Ed25519 signature by a key this copy trusts (' + edKeys.map((k) => k.id).join(', ') + '): the release was not signed by the maintainer, or was changed.');
  if (pq && !pqGood) return refuse('SHA256SUMS.sig has no ML-DSA signature by a key this copy trusts (' + pqKeys.map((k) => k.id).join(', ') + '), which this Node.js can check: a release must carry both signatures.');
  if (!pq) warnings.push('This Node.js (' + process.version + ') cannot check the post-quantum (ML-DSA) signature, which needs Node.js ' + MIN_NODE_FOR_ML_DSA + ' or later, so the release was accepted on its Ed25519 signature alone. Upgrade Node.js to have releases checked against both.');
  return { ok: true, error: '', signers, warnings, pqChecked: pqGood };
}

// The private keys in a secret's text (one or more "-----BEGIN PRIVATE KEY-----" blocks): [{ alg, id, key }].
// Needs a Node that has the algorithms; throws on a block it cannot use.
function privateKeysIn(text) {
  const out = [];
  for (const pem of String(text || '').replace(/\r\n/g, '\n').match(PRIVATE_RE) || []) {
    const key = crypto.createPrivateKey(pem);
    const alg = key.asymmetricKeyType;
    if (alg !== 'ed25519' && !isPq(alg)) throw new Error('a signing key is neither an Ed25519 nor an ML-DSA key');
    out.push({ alg, id: fingerprint(crypto.createPublicKey(key)), key });
  }
  return out;
}

// The SHA256SUMS.sig lines for `data`, one per private key given.
function signLines(data, privates) {
  return privates.map((p) => p.alg + ' ' + p.id + ' ' + crypto.sign(null, data, p.key).toString('base64') + '\n').join('');
}

module.exports = {
  KEY_FILE, MIN_NODE_FOR_ML_DSA, mlDsaSupported, nodeAtLeast, pqMode, describe, fingerprint, fingerprintOf, parseKeys, readKeyFile,
  parseSignatures, verifyRelease, privateKeysIn, signLines,
};

'use strict';
// Release signatures. Every release's SHA256SUMS is signed by the release workflow with an Ed25519 key that
// only GitHub's secret store holds; the public half is committed in bridge/release-key.pub (and ships inside
// every bridge bundle). update.js checks SHA256SUMS.sig against it before it believes any hash in SHA256SUMS,
// and so before it installs anything. Node's own crypto does the work: no dependencies.
//
// bridge/release-key.pub holds one or more public keys, each a PEM block ("-----BEGIN PUBLIC KEY-----"),
// with "#" comment lines allowed around them. A list so a key can be replaced without stranding anyone:
// a release signed with the old key ships both keys, and later releases may be signed with the new one.
// No PEM block in it (the placeholder before the maintainer made a key) means nothing can be verified.
//
// SHA256SUMS.sig is the signature over the exact bytes of SHA256SUMS, in base64 (raw 64 bytes also work).
// It may hold several, one per line, and one that a trusted key verifies is enough.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const KEY_FILE = path.join(__dirname, 'release-key.pub');
const PEM_RE = /-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+?-----END PUBLIC KEY-----/g;

// The trusted public keys in `text`: [{ key: KeyObject, id }], id being a short fingerprint. Throws on a
// block that is not an Ed25519 public key (a typo in the file must not quietly leave fewer keys).
function parseKeys(text) {
  const out = [];
  for (const pem of String(text || '').match(PEM_RE) || []) {
    let key;
    try { key = crypto.createPublicKey(pem); } catch (e) { throw new Error('a public key in the release key file cannot be read: ' + e.message); }
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('a public key in the release key file is not an Ed25519 key');
    out.push({ key, id: fingerprint(key) });
  }
  return out;
}

// sha256 of the key's DER form, the first 16 hex characters: to tell keys apart in messages and the file.
function fingerprint(key) {
  return crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
}

function readKeyFile(file = KEY_FILE) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return parseKeys(text);
}

// The signatures in a SHA256SUMS.sig, as Buffers (base64 per line, or one raw 64-byte signature).
function signaturesOf(sig) {
  const buf = Buffer.isBuffer(sig) ? sig : Buffer.from(String(sig), 'latin1');
  if (buf.length === 64) return [buf];
  const out = [];
  for (const line of buf.toString('latin1').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(t)) return [];
    const raw = Buffer.from(t, 'base64');
    if (raw.length === 64) out.push(raw);
  }
  return out;
}

// The id of the trusted key that signed `data`, or '' when none did (no keys, no signature, or a bad one).
function verifySums(data, sig, keys) {
  for (const s of signaturesOf(sig)) {
    for (const k of keys) {
      try { if (crypto.verify(null, data, k.key, s)) return k.id; } catch { /* not this one */ }
    }
  }
  return '';
}

// Signs `data` with a private key in PEM form (the release workflow's secret): the base64 line for SHA256SUMS.sig.
function signSums(data, privatePem) {
  const key = crypto.createPrivateKey(privatePem);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('the signing key is not an Ed25519 key');
  return crypto.sign(null, data, key).toString('base64') + '\n';
}

module.exports = { KEY_FILE, parseKeys, fingerprint, readKeyFile, signaturesOf, verifySums, signSums };

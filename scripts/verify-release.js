#!/usr/bin/env node
// Checks a Cuff Code release you downloaded, by hand, before you run anything from it: the signatures of its
// SHA256SUMS (Ed25519 and the post-quantum ML-DSA-65) against the release's public keys, and every file you
// downloaded against SHA256SUMS. It is one file with no dependencies and requires nothing else from the
// repository, so you can fetch it alone, at a commit you chose, and read it first:
//
//   node verify-release.js --keys release-key.pub [--fingerprint <sha256>]... [DIR]
//
// DIR (default: the current folder) holds SHA256SUMS, SHA256SUMS.sig and the files you downloaded.
// --keys       the public keys: bridge/release-key.pub of the repository (at the release's commit).
// --fingerprint  the SHA-256 fingerprint of a key you trust, as published in README.md and SECURITY.md (and in the
//              release notes). Give both. Then a key file that is not those keys is refused; without them the
//              script only prints the fingerprints, for you to compare yourself.
// --ed25519-only accept the Ed25519 signature alone when this Node.js has no ML-DSA (before 24.6.0). Without it
//              such a Node refuses, because the post-quantum signature could not be checked.
//
// Exit code 0 only when everything checked out. docs/SETUP.md, "Verifying a download", has the same checks with
// openssl instead.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ALGS = { '2b6570': 'ed25519', '608648016503040311': 'ml-dsa-44', '608648016503040312': 'ml-dsa-65', '608648016503040313': 'ml-dsa-87' };
const out = (m) => console.log(m);
const die = (m) => { console.error('FAILED: ' + m); process.exit(1); };

function args(argv) {
  const o = { keys: '', fingerprints: [], edOnly: false, dir: '.' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--keys') o.keys = argv[++i] || '';
    else if (a === '--fingerprint') o.fingerprints.push(String(argv[++i] || '').toLowerCase().replace(/[^0-9a-f]/g, ''));
    else if (a === '--ed25519-only') o.edOnly = true;
    else if (a === '--help' || a === '-h') { out(fs.readFileSync(__filename, 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.slice(3)).join('\n')); process.exit(0); }
    else if (a.startsWith('--')) die('unknown option ' + a);
    else o.dir = a;
  }
  if (!o.keys) die('--keys release-key.pub is needed (the public keys from the repository, at the release\'s commit).');
  return o;
}

// The DER element at `at`: { tag, start, end }.
function der(buf, at) {
  const tag = buf[at];
  let len = buf[at + 1], start = at + 2;
  if (len & 0x80) { const n = len & 0x7f; len = 0; for (let i = 0; i < n; i++) len = len * 256 + buf[start + i]; start += n; }
  if (start + len > buf.length) throw new Error('truncated');
  return { tag, start, end: start + len };
}

function keysIn(text) {
  const keys = [];
  for (const pem of text.match(/-----BEGIN PUBLIC KEY-----[A-Za-z0-9+/=\s]+?-----END PUBLIC KEY-----/g) || []) {
    const spki = Buffer.from(pem.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ''), 'base64');
    let alg = '';
    try { const outer = der(spki, 0); const id = der(spki, outer.start); const oid = der(spki, id.start); alg = ALGS[spki.subarray(oid.start, oid.end).toString('hex')] || ''; } catch {}
    if (!alg) die('a key in the key file is neither an Ed25519 nor an ML-DSA public key.');
    const fp = crypto.createHash('sha256').update(spki).digest('hex');
    let key = null;
    try { key = crypto.createPublicKey(pem); } catch { /* an ML-DSA key on a Node without ML-DSA */ }
    keys.push({ alg, fp, id: fp.slice(0, 16), key });
  }
  return keys;
}

const o = args(process.argv.slice(2));
const keys = keysIn(fs.readFileSync(o.keys, 'utf8'));
if (!keys.length) die(o.keys + ' holds no public key.');
out('Keys in ' + o.keys + ':');
for (const k of keys) out('  ' + k.alg + '  id ' + k.id + '  SHA-256 ' + k.fp);
if (o.fingerprints.length) {
  for (const k of keys) if (!o.fingerprints.includes(k.fp)) die('the ' + k.alg + ' key ' + k.id + ' is not one of the fingerprints you gave: this is not the published key file.');
  for (const f of o.fingerprints) if (!keys.some((k) => k.fp === f)) die('no key in the file has the fingerprint ' + f + '.');
  out('The keys are the ones whose fingerprints you gave.');
} else {
  out('Compare these fingerprints with the ones in README.md and SECURITY.md (and the release notes), or pass them with --fingerprint.');
}

const sums = fs.readFileSync(path.join(o.dir, 'SHA256SUMS'));
const sigText = fs.readFileSync(path.join(o.dir, 'SHA256SUMS.sig'), 'utf8');
const pqHere = keys.some((k) => k.alg.startsWith('ml-dsa-') && k.key);
let ed = false, pq = false;
for (const line of sigText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))) {
  const m = /^([a-z0-9-]+) ([0-9a-f]{16}) ([A-Za-z0-9+/]+={0,2})$/.exec(line);
  if (!m) die('SHA256SUMS.sig is not in the expected form.');
  const k = keys.find((x) => x.id === m[2] && x.alg === m[1]);
  if (!k) { out('  (a signature by key ' + m[2] + ', which is not in the key file: ignored)'); continue; }
  if (!k.key) continue;
  if (!crypto.verify(null, sums, k.key, Buffer.from(m[3], 'base64'))) die('the ' + k.alg + ' signature of key ' + k.id + ' does not verify: SHA256SUMS was changed, or not signed with that key.');
  out('Good ' + k.alg + ' signature of SHA256SUMS by key ' + k.id + '.');
  if (k.alg === 'ed25519') ed = true; else pq = true;
}
if (!ed) die('no good Ed25519 signature by a key in the file.');
if (!pq) {
  if (pqHere) die('no good ML-DSA signature by a key in the file.');
  if (!o.edOnly) die('this Node.js (' + process.version + ') cannot check ML-DSA (it needs 24.6.0 or later), so the post-quantum signature was not checked. Use a newer Node.js, or openssl 3.5 (docs/SETUP.md), or pass --ed25519-only to accept Ed25519 alone.');
  out('WARNING: the ML-DSA signature was NOT checked (this Node.js has no ML-DSA); accepted on Ed25519 alone (--ed25519-only).');
}

let checked = 0;
for (const line of sums.toString('utf8').split(/\r?\n/)) {
  const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
  if (!m) continue;
  const file = path.join(o.dir, m[2]);
  if (!fs.existsSync(file)) continue;
  const got = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (got !== m[1].toLowerCase()) die(m[2] + ' does not match SHA256SUMS (got ' + got + ').');
  out('OK  ' + m[2]);
  checked++;
}
if (!checked) die('none of the files listed in SHA256SUMS is in ' + path.resolve(o.dir) + '.');
out('All good: ' + checked + ' file(s) match the signed SHA256SUMS.');

#!/usr/bin/env node
// Signs a release's SHA256SUMS in the Release workflow, with the private keys in the RELEASE_SIGNING_KEY
// secret: an Ed25519 key and an ML-DSA-65 key, two PEM blocks one after the other, from scripts/make-release-key.js.
//
//   node scripts/sign-release.js --check        the secret is there and holds both kinds, bridge/release-key.pub has the
//                                               matching public keys, and a test signature verifies the way the updater will
//   node scripts/sign-release.js dist/SHA256SUMS   writes dist/SHA256SUMS.sig (one line per key), then verifies it with
//                                               the updater's own rules
//
// It needs Node.js 24.6.0 or later (ML-DSA). It fails, with a message, on anything missing or wrong, and never
// prints a key.
'use strict';
const fs = require('fs');
const path = require('path');
const keys = require('../bridge/release-keys.js');

const fail = (m) => { console.error('::error::' + m); process.exit(1); };

const secret = process.env.RELEASE_SIGNING_KEY || '';
if (!secret.trim()) fail('The RELEASE_SIGNING_KEY secret is missing from the \'release\' environment. Make the keys with `node scripts/make-release-key.js` and add the two private keys as that one secret (docs/SETUP.md, "The signing key (once)"). Nothing was built.');
if (!keys.mlDsaSupported()) fail('This Node.js (' + process.version + ') has no ML-DSA in its crypto (it needs ' + keys.MIN_NODE_FOR_ML_DSA + ' or later), so the release cannot be signed.');

let trusted;
try { trusted = keys.readKeyFile(process.env.CUFF_RELEASE_KEY_FILE || keys.KEY_FILE); } catch (e) { fail(e.message); }
if (!trusted.length) fail('bridge/release-key.pub still has no public key (it is the placeholder). Run `node scripts/make-release-key.js`, commit the file and merge it before tagging a release (docs/SETUP.md, "The signing key (once)"). Nothing was built.');
if (!trusted.some((k) => k.alg === 'ed25519') || !trusted.some((k) => k.alg.startsWith('ml-dsa-'))) fail('bridge/release-key.pub must list an Ed25519 key and an ML-DSA key; it has ' + trusted.map((k) => k.alg).join(', ') + '. Nothing was built.');

// The keys' fingerprints are published in README.md and SECURITY.md, for people who check a download by hand
// (scripts/verify-release.js --fingerprint): a release is not signed with a key that is not published there.
if (!process.env.CUFF_RELEASE_KEY_FILE) {
  const root = path.resolve(__dirname, '..');
  for (const k of trusted) {
    const fp = require('crypto').createHash('sha256').update(k.key.export({ type: 'spki', format: 'der' })).digest('hex');
    for (const doc of ['README.md', 'SECURITY.md']) {
      if (!fs.readFileSync(path.join(root, doc), 'utf8').includes(fp)) fail(doc + ' does not list the ' + k.alg + ' key\'s fingerprint ' + fp + ' (key ' + k.id + '). Put both fingerprints there (node scripts/make-release-key.js prints them) in the same pull request as bridge/release-key.pub. Nothing was built.');
    }
  }
}

let privates;
try { privates = keys.privateKeysIn(secret); } catch (e) { fail('RELEASE_SIGNING_KEY is not usable (' + e.message.split('\n')[0] + '). It must hold an Ed25519 and an ML-DSA private key in PEM form.'); }
if (!privates.some((p) => p.alg === 'ed25519') || !privates.some((p) => p.alg.startsWith('ml-dsa-'))) fail('RELEASE_SIGNING_KEY must hold both an Ed25519 and an ML-DSA private key (it has ' + (privates.map((p) => p.alg).join(', ') || 'none') + ').');
for (const p of privates) {
  if (!trusted.some((k) => k.id === p.id && k.alg === p.alg)) fail('A ' + p.alg + ' private key in the RELEASE_SIGNING_KEY secret (key ' + p.id + ') is not the private half of any key in bridge/release-key.pub (' + trusted.map((k) => k.alg + ' ' + k.id).join(', ') + '): installed copies would refuse the release. Fix the secret or the file.');
}

const target = process.argv[2];
const data = target && target !== '--check' ? fs.readFileSync(target) : Buffer.from('cuff-code release signing check');
const lines = keys.signLines(data, privates);
// Exactly what an installed copy does, with the keys it will have (the file's).
const verdict = keys.verifyRelease(data, lines, trusted, { pq: true });
if (!verdict.ok) fail('The signature just made does not verify: ' + verdict.error);

if (target && target !== '--check') {
  fs.writeFileSync(target + '.sig', lines);
  console.log('Signed ' + path.basename(target) + ' with ' + verdict.signers.join(' and ') + ' -> ' + path.basename(target) + '.sig');
} else {
  console.log('The signing secret matches bridge/release-key.pub: ' + verdict.signers.join(' and ') + '.');
}

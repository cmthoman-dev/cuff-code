#!/usr/bin/env node
// Signs a release's SHA256SUMS in the Release workflow, with the private key in the RELEASE_SIGNING_KEY
// secret (an Ed25519 key in PEM form, from scripts/make-release-key.js).
//
//   node scripts/sign-release.js --check        the secret is there, bridge/release-key.pub has a key, and they match
//   node scripts/sign-release.js dist/SHA256SUMS   writes dist/SHA256SUMS.sig, then verifies it the way the updater will
//
// It fails, with a message, on anything missing or wrong, and never prints the key.
'use strict';
const fs = require('fs');
const path = require('path');
const keys = require('../bridge/release-keys.js');

const fail = (m) => { console.error('::error::' + m); process.exit(1); };

const pem = (process.env.RELEASE_SIGNING_KEY || '').replace(/\r\n/g, '\n').trim();
if (!pem) fail('The RELEASE_SIGNING_KEY secret is missing from the \'release\' environment. Make the key with `node scripts/make-release-key.js` and add the private key as that secret (docs/SETUP.md, "Releases"). Nothing was built.');

let trusted;
try { trusted = keys.readKeyFile(process.env.CUFF_RELEASE_KEY_FILE || keys.KEY_FILE); } catch (e) { fail(e.message); }
if (!trusted.length) fail('bridge/release-key.pub still has no public key (it is the placeholder). Run `node scripts/make-release-key.js`, commit the file and merge it before tagging a release (docs/SETUP.md, "Releases"). Nothing was built.');

const target = process.argv[2];
const data = target && target !== '--check' ? fs.readFileSync(target) : Buffer.from('cuff-code release signing check');
let sig;
try { sig = keys.signSums(data, pem); } catch (e) { fail('RELEASE_SIGNING_KEY is not a usable Ed25519 private key in PEM form (' + e.message.split('\n')[0] + ').'); }
const signer = keys.verifySums(data, sig, trusted);
if (!signer) fail('The RELEASE_SIGNING_KEY secret is not the private half of any key in bridge/release-key.pub (' + trusted.map((k) => k.id).join(', ') + '): installed copies would refuse the release. Fix the secret or the file.');

if (target && target !== '--check') {
  fs.writeFileSync(target + '.sig', sig);
  console.log('Signed ' + path.basename(target) + ' with key ' + signer + ' -> ' + path.basename(target) + '.sig');
} else {
  console.log('The signing secret matches key ' + signer + ' in bridge/release-key.pub.');
}

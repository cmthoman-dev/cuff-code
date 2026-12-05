#!/usr/bin/env node
// Makes the release signing key. Run it yourself, once, on your own computer:
//
//   node scripts/make-release-key.js            first key (refuses if bridge/release-key.pub already has one)
//   node scripts/make-release-key.js --add      a new key next to the old ones (key rotation, see below)
//   node scripts/make-release-key.js --replace  start the list again with only the new key
//
// It generates an Ed25519 key pair, writes the PUBLIC key into bridge/release-key.pub (commit that file) and
// PRINTS THE PRIVATE KEY ONCE, to the screen only: it is never written to a file, so copy it from the
// screen straight into the repository's secret and then clear the screen. Nothing is sent anywhere.
//
// Rotation: --add keeps the old public keys. Make a release signed with the OLD key (the secret not yet
// changed) so that installed copies receive the list with both keys; then change the secret to the new
// private key and sign later releases with that. Anyone who updated through the first release trusts both.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { KEY_FILE, parseKeys, fingerprint } = require('../bridge/release-keys.js');

// CUFF_RELEASE_KEY_FILE names another file (the tests do).
const KEY_PATH = process.env.CUFF_RELEASE_KEY_FILE || KEY_FILE;
const args = process.argv.slice(2);
const add = args.includes('--add');
const replace = args.includes('--replace');
for (const a of args) if (a !== '--add' && a !== '--replace') { console.error('Unknown option ' + a); process.exit(1); }
if (add && replace) { console.error('Choose --add or --replace, not both.'); process.exit(1); }

let existingText = '';
try { existingText = fs.readFileSync(KEY_PATH, 'utf8'); } catch {}
let existing;
try { existing = parseKeys(existingText); } catch (e) { console.error(e.message); process.exit(1); }
if (existing.length && !add && !replace) {
  console.error(path.relative(process.cwd(), KEY_PATH) + ' already has ' + existing.length + ' key(s): ' + existing.map((k) => k.id).join(', ') + '.');
  console.error('Nothing was changed. --add puts a new key next to them (rotation); --replace drops them. Read the notes at the top of this script first.');
  process.exit(1);
}

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).trim();
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).trim();
const id = fingerprint(publicKey);

const header = [
  '# Cuff Code release signing keys (Ed25519, public halves). One "-----BEGIN PUBLIC KEY-----" block per key.',
  '# `node bridge/bridge.js --update` installs a release only when its SHA256SUMS.sig verifies against one of these.',
  '# The private keys are in the repository\'s RELEASE_SIGNING_KEY secret and nowhere else. See docs/SETUP.md, "Releases".',
  '',
].join('\n');
const block = '# key ' + id + ', made ' + new Date().toISOString().slice(0, 10) + '\n' + publicPem + '\n';
const kept = add && existing.length ? existingText.trimEnd() + '\n\n' : header;
fs.writeFileSync(KEY_PATH, kept + block);

console.log('Wrote the public key ' + id + ' to ' + path.relative(process.cwd(), KEY_PATH) + (add && existing.length ? ' (added to ' + existing.length + ' earlier key(s))' : '') + '.');
console.log('');
console.log('NEXT, in this order:');
console.log('  1. Copy the private key below, everything from BEGIN to END, lines included.');
console.log('  2. On GitHub: Settings > Environments > release > Environment secrets > Add secret.');
console.log('     Name: RELEASE_SIGNING_KEY    Value: the private key.   (Replace the value if one exists.)');
console.log('  3. Clear this screen and your clipboard. The key is shown only now and is not saved anywhere;');
console.log('     keep a copy in your password manager if you want one, because a lost key means a new one (--add).');
console.log('  4. Commit bridge/release-key.pub in a pull request, and merge it BEFORE tagging a release.');
console.log('');
console.log(privatePem);
console.log('');

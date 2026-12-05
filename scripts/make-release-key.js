#!/usr/bin/env node
// Makes the release signing keys. Run it yourself, once, on your own computer, with Node.js 24.6.0 or later
// (Node's crypto must have ML-DSA):
//
//   node scripts/make-release-key.js            first keys (refuses if bridge/release-key.pub already has some)
//   node scripts/make-release-key.js --add      new keys next to the old ones (key rotation, see below)
//   node scripts/make-release-key.js --replace  start the list again with only the new keys
//
// Releases are signed twice, with an Ed25519 key and with an ML-DSA-65 key (hybrid: a forger has to break both;
// ML-DSA is the post-quantum one). So it makes a key pair of each kind, writes the two PUBLIC keys into
// bridge/release-key.pub (commit that file) and PRINTS THE TWO PRIVATE KEYS ONCE, to the screen only: they are
// never written to a file, so copy them from the screen straight into the repository's ONE secret,
// RELEASE_SIGNING_KEY (both blocks together, one after the other), and then clear the screen. Nothing is sent anywhere.
//
// Rotation: --add keeps the old public keys and adds a new pair. Put the new private keys into the secret
// NEXT TO the old ones (four blocks) for one release: that release is signed by both pairs, and installed copies,
// which only know the old keys, verify the old signatures and ignore the new ones, while the bundle they install
// carries both pairs of public keys. From then on remove the old private keys from the secret (and, once no
// installed copy is older than that release, run --replace so the file lists the new pair alone).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { KEY_FILE, MIN_NODE_FOR_ML_DSA, mlDsaSupported, parseKeys, fingerprint } = require('../bridge/release-keys.js');

// CUFF_RELEASE_KEY_FILE names another file (the tests do).
const KEY_PATH = process.env.CUFF_RELEASE_KEY_FILE || KEY_FILE;
const args = process.argv.slice(2);
const add = args.includes('--add');
const replace = args.includes('--replace');
for (const a of args) if (a !== '--add' && a !== '--replace') { console.error('Unknown option ' + a); process.exit(1); }
if (add && replace) { console.error('Choose --add or --replace, not both.'); process.exit(1); }
if (!mlDsaSupported()) { console.error('This Node.js (' + process.version + ') has no ML-DSA in its crypto: it needs ' + MIN_NODE_FOR_ML_DSA + ' or later. Nothing was changed.'); process.exit(1); }

let existingText = '';
try { existingText = fs.readFileSync(KEY_PATH, 'utf8'); } catch {}
let existing;
try { existing = parseKeys(existingText); } catch (e) { console.error(e.message); process.exit(1); }
if (existing.length && !add && !replace) {
  console.error(path.relative(process.cwd(), KEY_PATH) + ' already has ' + existing.length + ' key(s): ' + existing.map((k) => k.alg + ' ' + k.id).join(', ') + '.');
  console.error('Nothing was changed. --add puts new keys next to them (rotation); --replace drops them. Read the notes at the top of this script first.');
  process.exit(1);
}

const ed = crypto.generateKeyPairSync('ed25519');
const pq = crypto.generateKeyPairSync('ml-dsa-65');
const pub = (k) => k.publicKey.export({ type: 'spki', format: 'pem' }).trim();
const priv = (k) => k.privateKey.export({ type: 'pkcs8', format: 'pem' }).trim();
const day = new Date().toISOString().slice(0, 10);

const header = [
  '# Cuff Code release signing keys (public halves): an Ed25519 key and an ML-DSA-65 (post-quantum) key.',
  '# Every release is signed with both. `node bridge/bridge.js --update` installs a release only when its',
  '# SHA256SUMS.sig verifies against these (the Ed25519 one always, the ML-DSA one too on Node.js ' + MIN_NODE_FOR_ML_DSA + ' or later).',
  '# The private keys are in the repository\'s RELEASE_SIGNING_KEY secret and nowhere else. See docs/SETUP.md, "Releases".',
  '',
].join('\n');
const block = '# Ed25519 key ' + fingerprint(ed.publicKey) + ', made ' + day + '\n' + pub(ed) + '\n\n'
  + '# ML-DSA-65 key ' + fingerprint(pq.publicKey) + ', made ' + day + '\n' + pub(pq) + '\n';
const kept = add && existing.length ? existingText.trimEnd() + '\n\n' : header + '\n';
fs.writeFileSync(KEY_PATH, kept + block);

console.log('Wrote the public keys Ed25519 ' + fingerprint(ed.publicKey) + ' and ML-DSA-65 ' + fingerprint(pq.publicKey) + ' to ' + path.relative(process.cwd(), KEY_PATH) + (add && existing.length ? ' (added to ' + existing.length + ' earlier key(s))' : '') + '.');
console.log('');
console.log('NEXT, in this order:');
console.log('  1. Copy BOTH private keys below as one piece: from the first BEGIN to the last END, both blocks, lines included.');
console.log('  2. On GitHub: Settings > Environments > release > Environment secrets > Add secret.');
console.log('     Name: RELEASE_SIGNING_KEY    Value: the two private keys.' + (add && existing.length ? '' : '   (Replace the value if one exists.)'));
if (add && existing.length) console.log('     Rotation: add these blocks to the secret\'s existing value, keeping the old blocks for one release.');
console.log('  3. Clear this screen and your clipboard. The keys are shown only now and are not saved anywhere;');
console.log('     keep a copy in your password manager if you want one, because lost keys mean new ones (--add).');
console.log('  4. Put the two fingerprints below in the "Release signing keys" tables of README.md and SECURITY.md');
console.log('     (people checking a download by hand compare them; the Release workflow refuses keys not listed there).');
const sha = (k) => crypto.createHash('sha256').update(k.publicKey.export({ type: 'spki', format: 'der' })).digest('hex');
console.log('       | Ed25519 | `' + fingerprint(ed.publicKey) + '` | `' + sha(ed) + '` |');
console.log('       | ML-DSA-65 | `' + fingerprint(pq.publicKey) + '` | `' + sha(pq) + '` |');
console.log('  5. Commit bridge/release-key.pub, README.md and SECURITY.md in a pull request, and merge it BEFORE tagging a release.');
console.log('');
console.log(priv(ed));
console.log(priv(pq));
console.log('');

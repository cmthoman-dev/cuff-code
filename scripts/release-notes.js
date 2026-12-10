#!/usr/bin/env node
// The part of a release's notes that the Release workflow writes itself (GitHub adds the list of changes after
// it): the signing keys' ids and SHA-256 fingerprints, read from bridge/release-key.pub, and how to check the
// download by hand, with openssl or with scripts/verify-release.js fetched at the release's own commit.
//
//   node scripts/release-notes.js --tag v2.1.0 [--commit <sha>] [--keys bridge/release-key.pub] [--notes docs/releases]
// The tag may be a release candidate's, v2.1.0-rc.1.
//
// The version's own notes go first: docs/releases/X.Y.Z.md, what is new and what someone must know before
// updating (a release candidate gets its version's). Every release has them: with --require-notes a release's tag
// (not a candidate's) whose version has none is refused, which is how the Release workflow and the dry run of the
// staging-to-main pull request run this.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const keys = require('../bridge/release-keys.js');

const arg = (flag, fallback) => { const i = process.argv.indexOf(flag); return i === -1 ? fallback : process.argv[i + 1] || fallback; };
const tag = arg('--tag', '');
const commit = arg('--commit', tag);
const file = path.resolve(arg('--keys', keys.KEY_FILE));
if (!/^v\d+\.\d+\.\d+(-rc\.\d+)?$/.test(tag)) { console.error('--tag vX.Y.Z (or vX.Y.Z-rc.N) is needed'); process.exit(1); }

// The fingerprint is the SHA-256 of the key's SPKI (DER) form; the id is its first 16 hex digits.
const list = keys.readKeyFile(file).map((k) => {
  const fp = k.key ? crypto.createHash('sha256').update(k.key.export({ type: 'spki', format: 'der' })).digest('hex') : '';
  return { alg: k.alg === 'ed25519' ? 'Ed25519' : k.alg.toUpperCase(), id: k.id, fp };
});
if (!list.length) { console.error(file + ' has no keys'); process.exit(1); }
const raw = 'https://raw.githubusercontent.com/cmthoman-dev/cuff-code/' + commit;
const own = path.join(path.resolve(arg('--notes', path.join(__dirname, '..', 'docs', 'releases'))), tag.replace(/^v/, '').replace(/-rc\.\d+$/, '') + '.md');
if (fs.existsSync(own)) console.log(fs.readFileSync(own, 'utf8').replace(/\r\n/g, '\n').trimEnd() + '\n');
else if (process.argv.includes('--require-notes') && !/-rc\.\d+$/.test(tag)) {
  console.error('No release notes for ' + tag + ': write ' + path.relative(process.cwd(), own) + ' (what is new, and what to do before updating, if anything).');
  process.exit(1);
}

console.log([
  '## Checking this release',
  '',
  '`SHA256SUMS` lists every file of the release; `SHA256SUMS.sig` signs it twice. The signing keys (the same ones as in',
  'README.md and SECURITY.md; compare them there, which is a second place to see them):',
  '',
  '| Key | Id | SHA-256 fingerprint of the public key |',
  '| --- | --- | --- |',
  ...list.map((k) => '| ' + k.alg + ' | `' + k.id + '` | `' + k.fp + '` |'),
  '',
  '`node bridge/bridge.js --update` checks all of this by itself. To check by hand before you run anything (Node.js 24.6.0',
  'or later, for the post-quantum signature), in the folder with the downloads (in Windows PowerShell, write `curl.exe`',
  'where it says `curl`):',
  '',
  '```',
  'curl -fsSLO ' + raw + '/scripts/verify-release.js',
  'curl -fsSLO ' + raw + '/bridge/release-key.pub',
  'node verify-release.js --keys release-key.pub ' + list.map((k) => '--fingerprint ' + k.fp).join(' '),
  '```',
  '',
  'Or with OpenSSL (3.0 or later for Ed25519, 3.5 or later for ML-DSA), after `curl` of `release-key.pub` as above:',
  '',
  '```',
  "awk '/BEGIN PUBLIC KEY/{n++; f=1} f{print > (\"key\" n \".pem\")} /END PUBLIC KEY/{f=0}' release-key.pub",
  'openssl pkey -pubin -in key1.pem -outform DER | openssl dgst -sha256      # the Ed25519 fingerprint above',
  'openssl pkey -pubin -in key2.pem -outform DER | openssl dgst -sha256      # the ML-DSA-65 fingerprint above',
  "grep '^ed25519 ' SHA256SUMS.sig | cut -d' ' -f3 | base64 -d > ed25519.sig",
  "grep '^ml-dsa-65 ' SHA256SUMS.sig | cut -d' ' -f3 | base64 -d > ml-dsa-65.sig",
  'openssl pkeyutl -verify -pubin -inkey key1.pem -rawin -in SHA256SUMS -sigfile ed25519.sig',
  'openssl pkeyutl -verify -pubin -inkey key2.pem -rawin -in SHA256SUMS -sigfile ml-dsa-65.sig',
  'sha256sum --check --ignore-missing SHA256SUMS',
  '```',
  '',
  'Both must say "Signature Verified Successfully". What these signatures do and do not protect against: SECURITY.md.',
  '',
].join('\n'));

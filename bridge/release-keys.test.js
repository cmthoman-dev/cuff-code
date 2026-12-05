'use strict';
// The release signing keys: the key file's format, signing and verifying, and the two scripts the maintainer
// and the Release workflow run (scripts/make-release-key.js, scripts/sign-release.js). Only throwaway keys, in
// throwaway files; the repository's own bridge/release-key.pub is read, never written.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const keys = require('./release-keys.js');

const ROOT = path.resolve(__dirname, '..');
const MAKE = path.join(ROOT, 'scripts', 'make-release-key.js');
const SIGN = path.join(ROOT, 'scripts', 'sign-release.js');

const dirFor = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-rk-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const run = (script, args, env) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, RELEASE_SIGNING_KEY: '', CUFF_RELEASE_KEY_FILE: '', ...env }, windowsHide: true });
const pem = (t) => { const k = crypto.generateKeyPairSync('ed25519'); return { pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }) }; };

test("the repository's own key file is either the placeholder (no key) or valid Ed25519 keys", () => {
  const list = keys.readKeyFile();
  for (const k of list) assert.match(k.id, /^[0-9a-f]{16}$/);
  if (list.length === 0) assert.match(fs.readFileSync(keys.KEY_FILE, 'utf8'), /PLACEHOLDER/);
});

test('a key file may hold comments and several keys; a broken or foreign key is an error, not a smaller list', () => {
  const a = pem(), b = pem();
  assert.strictEqual(keys.parseKeys('# nothing yet\n').length, 0);
  assert.strictEqual(keys.parseKeys('# one\n' + a.pub + '\n# two\n' + b.pub).length, 2);
  assert.throws(() => keys.parseKeys('-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----'), /cannot be read/);
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => keys.parseKeys(rsa), /not an Ed25519/);
});

test('a signature verifies only for the exact bytes and a trusted key', () => {
  const a = pem(), b = pem();
  const trusted = keys.parseKeys(a.pub);
  const data = Buffer.from('abc123  bridge-bundle-v2.1.0.tar.gz\n');
  const sig = keys.signSums(data, a.priv);
  assert.ok(keys.verifySums(data, sig, trusted));
  assert.ok(keys.verifySums(data, Buffer.from(sig, 'base64').subarray(0, 64), trusted), 'a raw signature works too');
  assert.strictEqual(keys.verifySums(Buffer.from('abc123  bridge-bundle-v2.1.0.tar.gz\r\n'), sig, trusted), '', 'one byte more');
  assert.strictEqual(keys.verifySums(data, keys.signSums(data, b.priv), trusted), '', 'another key');
  assert.strictEqual(keys.verifySums(data, sig, []), '', 'no keys trusts nothing');
  assert.strictEqual(keys.verifySums(data, '', trusted), '');
  assert.strictEqual(keys.verifySums(data, 'AAAA\n', trusted), '');
  assert.throws(() => keys.signSums(data, crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' })), /not an Ed25519/);
});

test('make-release-key: writes the public key to the file, prints the private key once, saves it nowhere, and does not overwrite', (t) => {
  const d = dirFor(t);
  const file = path.join(d, 'release-key.pub');
  fs.writeFileSync(file, '# PLACEHOLDER\n');
  const r = run(MAKE, [], { CUFF_RELEASE_KEY_FILE: file });
  assert.strictEqual(r.status, 0, r.stderr);
  const priv = /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/.exec(r.stdout);
  assert.ok(priv, 'the private key is on the screen');
  assert.match(r.stdout, /RELEASE_SIGNING_KEY/);
  const written = fs.readFileSync(file, 'utf8');
  assert.ok(!/PRIVATE/.test(written), 'no private key in the file');
  assert.ok(!r.stderr.includes('PRIVATE'));
  assert.deepStrictEqual(fs.readdirSync(d), ['release-key.pub'], 'nothing else was written');
  const first = keys.parseKeys(written);
  assert.strictEqual(first.length, 1);
  // The printed key is the private half of the written one.
  const sig = keys.signSums(Buffer.from('x'), priv[0]);
  assert.ok(keys.verifySums(Buffer.from('x'), sig, first));
  // A second run refuses; --add keeps the first key and adds another; --replace starts over.
  const again = run(MAKE, [], { CUFF_RELEASE_KEY_FILE: file });
  assert.strictEqual(again.status, 1);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), written);
  assert.strictEqual(run(MAKE, ['--add'], { CUFF_RELEASE_KEY_FILE: file }).status, 0);
  const two = keys.parseKeys(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(two.length, 2);
  assert.strictEqual(two[0].id, first[0].id);
  assert.strictEqual(run(MAKE, ['--replace'], { CUFF_RELEASE_KEY_FILE: file }).status, 0);
  assert.strictEqual(keys.parseKeys(fs.readFileSync(file, 'utf8')).length, 1);
  assert.strictEqual(run(MAKE, ['--add', '--replace'], { CUFF_RELEASE_KEY_FILE: file }).status, 1);
});

test('sign-release: fails with a clear message without the secret, with the placeholder, or with the wrong key; signs and verifies with the right one', (t) => {
  const d = dirFor(t);
  const file = path.join(d, 'release-key.pub');
  const sums = path.join(d, 'SHA256SUMS');
  fs.writeFileSync(sums, 'abc  a.apk\n');
  const mine = pem(), other = pem();

  fs.writeFileSync(file, '# PLACEHOLDER\n');
  let r = run(SIGN, ['--check'], { CUFF_RELEASE_KEY_FILE: file });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /RELEASE_SIGNING_KEY secret is missing/);
  r = run(SIGN, ['--check'], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: mine.priv });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /still has no public key/);

  fs.writeFileSync(file, mine.pub);
  r = run(SIGN, ['--check'], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: other.priv });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /not the private half/);
  r = run(SIGN, ['--check'], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: 'not a key' });
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /not a usable Ed25519 private key/);
  assert.ok(!r.stderr.includes('not a key'), 'what was given is not echoed');

  r = run(SIGN, ['--check'], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: mine.priv });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(sums + '.sig'), '--check signs nothing on disk');
  r = run(SIGN, [sums], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: mine.priv.replace(/\n/g, '\r\n') });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(keys.verifySums(fs.readFileSync(sums), fs.readFileSync(sums + '.sig'), keys.parseKeys(mine.pub)));
  assert.ok(!r.stdout.includes('PRIVATE') && !r.stderr.includes('PRIVATE'), 'the key is never printed');
});

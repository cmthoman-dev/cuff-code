'use strict';
// The hybrid release signing keys: the key file's format, the verification policy (Ed25519 always, ML-DSA too where
// this Node can), and the two scripts the maintainer and the Release workflow run (scripts/make-release-key.js,
// scripts/sign-release.js). Only throwaway keys, in throwaway files; the repository's own bridge/release-key.pub
// is read, never written. Tests that need a real ML-DSA signature are skipped on a Node.js that has none (before
// 24.6.0): there the test that stands in for it (pq: false) and the Ed25519-only ones run.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const keys = require('./release-keys.js');
const { PQ_PUBLIC_PEM } = require('./release-fixture.test.js');

const ROOT = path.resolve(__dirname, '..');
const MAKE = path.join(ROOT, 'scripts', 'make-release-key.js');
const SIGN = path.join(ROOT, 'scripts', 'sign-release.js');
const PQ = keys.mlDsaSupported();
const needPq = { skip: PQ ? false : 'this Node.js has no ML-DSA (needs 24.6.0)' };

const dirFor = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-rk-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
};
const run = (script, args, env) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env: { ...process.env, RELEASE_SIGNING_KEY: '', CUFF_RELEASE_KEY_FILE: '', ...env }, windowsHide: true });
const gen = (alg) => {
  const k = crypto.generateKeyPairSync(alg);
  return { pub: k.publicKey.export({ type: 'spki', format: 'pem' }), priv: k.privateKey.export({ type: 'pkcs8', format: 'pem' }), id: keys.fingerprint(k.publicKey), alg };
};
// A set of trusted keys and the matching private keys: a hybrid pair, or (no ML-DSA here) Ed25519 and the fixture.
const hybrid = () => {
  const ed = gen('ed25519');
  const pq = PQ ? gen('ml-dsa-65') : { pub: PQ_PUBLIC_PEM, priv: null };
  return { ed, pq, trusted: keys.parseKeys(ed.pub + '\n' + pq.pub) };
};
const sigOf = (data, ...parts) => keys.signLines(data, parts.map((p) => ({ alg: p.alg, id: p.id, key: crypto.createPrivateKey(p.priv) })));
const DATA = Buffer.from('abc123  bridge-bundle-v2.1.0.tar.gz\n');

test("the repository's own key file is either the placeholder (no key) or an Ed25519 key with an ML-DSA key", () => {
  const list = keys.readKeyFile();
  if (list.length === 0) return assert.match(fs.readFileSync(keys.KEY_FILE, 'utf8'), /PLACEHOLDER/);
  assert.ok(list.some((k) => k.alg === 'ed25519') && list.some((k) => k.alg.startsWith('ml-dsa-')));
  for (const k of list) assert.match(k.id, /^[0-9a-f]{16}$/);
});

test('key types are told apart by their own bytes, even where this Node cannot load them', () => {
  assert.strictEqual(keys.describe(gen('ed25519').pub).alg, 'ed25519');
  assert.strictEqual(keys.describe(PQ_PUBLIC_PEM).alg, 'ml-dsa-65');
  assert.strictEqual(keys.describe(crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' })).alg, '');
  const parsed = keys.parseKeys('# comment\n' + PQ_PUBLIC_PEM);
  assert.strictEqual(parsed.length, 1);
  assert.strictEqual(parsed[0].alg, 'ml-dsa-65');
  assert.match(parsed[0].id, /^[0-9a-f]{16}$/);
});

test('a key file may hold comments and several keys; a broken or foreign key is an error, not a smaller list', () => {
  const a = gen('ed25519'), b = gen('ed25519');
  assert.strictEqual(keys.parseKeys('# nothing yet\n').length, 0);
  assert.strictEqual(keys.parseKeys('# one\n' + a.pub + '\n# two\n' + b.pub + PQ_PUBLIC_PEM).length, 3);
  assert.throws(() => keys.parseKeys('-----BEGIN PUBLIC KEY-----\nAAAA\n-----END PUBLIC KEY-----'), /neither an Ed25519 nor an ML-DSA/);
  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
  assert.throws(() => keys.parseKeys(rsa), /neither an Ed25519 nor an ML-DSA/);
});

test('signature lines are "<algorithm> <key id> <signature>", one per signature', () => {
  assert.deepStrictEqual(keys.parseSignatures('# c\n\ned25519 0123456789abcdef AAAA\n').map((s) => [s.alg, s.id]), [['ed25519', '0123456789abcdef']]);
  for (const bad of ['AAAA\n', 'ed25519 short AAAA\n', 'ed25519 0123456789abcdef not base64!\n', 'ed25519 0123456789abcdef\n']) assert.throws(() => keys.parseSignatures(bad), /not in the expected form/, bad);
});

test('Ed25519 alone, on a Node that cannot check ML-DSA: accepted, with a warning to upgrade Node.js', () => {
  const { ed, trusted } = hybrid();
  const v = keys.verifyRelease(DATA, sigOf(DATA, ed), trusted, { pq: false });
  assert.strictEqual(v.ok, true, v.error);
  assert.strictEqual(v.warnings.length, 1);
  assert.match(v.warnings[0], /cannot check the post-quantum \(ML-DSA\) signature[\s\S]*24\.6\.0[\s\S]*Upgrade Node\.js/);
  assert.deepStrictEqual(v.signers, ['Ed25519 key ' + ed.id]);
});

test('Ed25519 is always required: a bad one, a missing one, another key, or changed data is refused', () => {
  const { ed, trusted } = hybrid();
  const other = gen('ed25519');
  const [alg, id, b64] = sigOf(DATA, ed).trim().split(' ');
  const flipped = Buffer.from(b64, 'base64'); flipped[0] ^= 1;
  for (const bad of [
    alg + ' ' + id + ' ' + flipped.toString('base64') + '\n', // a bad signature
    '', // none
    sigOf(DATA, other), // a key this copy does not know: ignored, so none is good
    sigOf(Buffer.from('other data'), ed), // a signature of something else
  ]) {
    const v = keys.verifyRelease(DATA, bad, trusted, { pq: false });
    assert.strictEqual(v.ok, false, bad);
    assert.match(v.error, /Ed25519/);
  }
});

test('hybrid: a bad Ed25519 signature is refused even when the ML-DSA one is good', needPq, () => {
  const { ed, pq, trusted } = hybrid();
  const [alg, id, b64] = sigOf(DATA, ed).trim().split(' ');
  const flipped = Buffer.from(b64, 'base64'); flipped[0] ^= 1;
  const v = keys.verifyRelease(DATA, alg + ' ' + id + ' ' + flipped.toString('base64') + '\n' + sigOf(DATA, pq), trusted);
  assert.strictEqual(v.ok, false);
  assert.match(v.error, /Ed25519/);
});

test('hybrid: both signatures good is accepted, with no warning', needPq, () => {
  const { ed, pq, trusted } = hybrid();
  const v = keys.verifyRelease(DATA, sigOf(DATA, ed, pq), trusted);
  assert.strictEqual(v.ok, true, v.error);
  assert.deepStrictEqual(v.warnings, []);
  assert.deepStrictEqual(v.signers, ['Ed25519 key ' + ed.id, 'ML-DSA key ' + pq.id]);
});

test('hybrid: a bad ML-DSA signature is refused even when the Ed25519 one is good', needPq, () => {
  const { ed, pq, trusted } = hybrid();
  const [alg, id, b64] = sigOf(DATA, pq).trim().split(' ');
  const flipped = Buffer.from(b64, 'base64'); flipped[5] ^= 1;
  const v = keys.verifyRelease(DATA, sigOf(DATA, ed) + alg + ' ' + id + ' ' + flipped.toString('base64') + '\n', trusted);
  assert.strictEqual(v.ok, false);
  assert.match(v.error, /ML-DSA signature of key [0-9a-f]{16}[\s\S]*not a good signature/);
});

test('hybrid: a missing ML-DSA signature is refused when this Node can check it, and warned about when it cannot', needPq, () => {
  const { ed, trusted } = hybrid();
  const v = keys.verifyRelease(DATA, sigOf(DATA, ed), trusted);
  assert.strictEqual(v.ok, false);
  assert.match(v.error, /no ML-DSA signature[\s\S]*both signatures/);
  assert.strictEqual(keys.verifyRelease(DATA, sigOf(DATA, ed), trusted, { pq: false }).ok, true);
});

test('hybrid: an ML-DSA signature by a stranger, or of other data, does not stand in for ours', needPq, () => {
  const { ed, pq, trusted } = hybrid();
  const stranger = gen('ml-dsa-65');
  assert.strictEqual(keys.verifyRelease(DATA, sigOf(DATA, ed, stranger), trusted).ok, false);
  const v = keys.verifyRelease(DATA, sigOf(DATA, ed) + sigOf(Buffer.from('other'), pq), trusted);
  assert.strictEqual(v.ok, false);
  assert.match(v.error, /ML-DSA/);
});

test('rotation: signatures of keys this copy does not know yet are ignored, so a release signed by old and new keys installs; the new ones count once trusted', needPq, () => {
  const oldK = hybrid(), newK = hybrid();
  const both = sigOf(DATA, oldK.ed, oldK.pq, newK.ed, newK.pq);
  assert.strictEqual(keys.verifyRelease(DATA, both, oldK.trusted).ok, true, 'a copy that knows only the old keys');
  assert.strictEqual(keys.verifyRelease(DATA, both, newK.trusted).ok, true, 'a copy that knows only the new keys');
  const all = keys.parseKeys(oldK.ed.pub + oldK.pq.pub + newK.ed.pub + newK.pq.pub);
  assert.strictEqual(keys.verifyRelease(DATA, sigOf(DATA, newK.ed, newK.pq), all).ok, true, 'a later release, new keys only, by a copy that was given both');
  assert.strictEqual(keys.verifyRelease(DATA, sigOf(DATA, newK.ed, newK.pq), oldK.trusted).ok, false, 'but a copy that knows only the old keys needs an old signature');
  // Mixed pairs: the Ed25519 of one generation with the ML-DSA of the other is fine, each is checked on its own.
  assert.strictEqual(keys.verifyRelease(DATA, sigOf(DATA, oldK.ed, newK.pq), all).ok, true);
});

test('no keys, or a key list that is not hybrid, verifies nothing', () => {
  const ed = gen('ed25519');
  assert.match(keys.verifyRelease(DATA, sigOf(DATA, ed), [], { pq: false }).error, /no Ed25519 key/);
  assert.match(keys.verifyRelease(DATA, sigOf(DATA, ed), keys.parseKeys(ed.pub), { pq: false }).error, /no ML-DSA key/);
  assert.match(keys.verifyRelease(DATA, sigOf(DATA, ed), keys.parseKeys(PQ_PUBLIC_PEM), { pq: false }).error, /no Ed25519 key/);
  assert.match(keys.verifyRelease(DATA, 'garbage\n', hybrid().trusted, { pq: false }).error, /not in the expected form/);
});

test('make-release-key: writes both public keys, prints both private keys once, saves them nowhere, and does not overwrite', needPq, (t) => {
  const d = dirFor(t);
  const file = path.join(d, 'release-key.pub');
  fs.writeFileSync(file, '# PLACEHOLDER\n');
  const r = run(MAKE, [], { CUFF_RELEASE_KEY_FILE: file });
  assert.strictEqual(r.status, 0, r.stderr);
  const privs = r.stdout.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/g) || [];
  assert.strictEqual(privs.length, 2, 'both private keys are on the screen');
  assert.match(r.stdout, /RELEASE_SIGNING_KEY/);
  const written = fs.readFileSync(file, 'utf8');
  assert.ok(!/PRIVATE/.test(written), 'no private key in the file');
  assert.ok(!r.stderr.includes('PRIVATE'));
  assert.deepStrictEqual(fs.readdirSync(d), ['release-key.pub'], 'nothing else was written');
  const first = keys.parseKeys(written);
  assert.deepStrictEqual(first.map((k) => k.alg).sort(), ['ed25519', 'ml-dsa-65']);
  // The printed keys are the private halves of the written ones.
  const v = keys.verifyRelease(DATA, keys.signLines(DATA, keys.privateKeysIn(privs.join('\n'))), first);
  assert.strictEqual(v.ok, true, v.error);
  // A second run refuses; --add keeps the first keys and adds a pair; --replace starts over.
  assert.strictEqual(run(MAKE, [], { CUFF_RELEASE_KEY_FILE: file }).status, 1);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), written);
  assert.strictEqual(run(MAKE, ['--add'], { CUFF_RELEASE_KEY_FILE: file }).status, 0);
  const four = keys.parseKeys(fs.readFileSync(file, 'utf8'));
  assert.strictEqual(four.length, 4);
  assert.deepStrictEqual(four.slice(0, 2).map((k) => k.id).sort(), first.map((k) => k.id).sort());
  assert.strictEqual(run(MAKE, ['--replace'], { CUFF_RELEASE_KEY_FILE: file }).status, 0);
  assert.strictEqual(keys.parseKeys(fs.readFileSync(file, 'utf8')).length, 2);
  assert.strictEqual(run(MAKE, ['--add', '--replace'], { CUFF_RELEASE_KEY_FILE: file }).status, 1);
});

test('sign-release: fails with a clear message without the secret, with the placeholder, with half the keys, or with keys the file does not list; signs and verifies with the right ones', needPq, (t) => {
  const d = dirFor(t);
  const file = path.join(d, 'release-key.pub');
  const sums = path.join(d, 'SHA256SUMS');
  fs.writeFileSync(sums, 'abc  a.apk\n');
  const mine = { ed: gen('ed25519'), pq: gen('ml-dsa-65') };
  const other = { ed: gen('ed25519'), pq: gen('ml-dsa-65') };
  const secret = (k) => k.ed.priv + '\n' + k.pq.priv;
  const check = (key, extra = {}) => run(SIGN, ['--check'], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: key, ...extra });

  fs.writeFileSync(file, '# PLACEHOLDER\n');
  let r = check('');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /RELEASE_SIGNING_KEY secret is missing/);
  r = check(secret(mine));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /still has no public key/);

  fs.writeFileSync(file, mine.ed.pub + '\n' + mine.pq.pub);
  r = check(mine.ed.priv);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /must hold both an Ed25519 and an ML-DSA/);
  r = check(secret(other));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /not the private half of any key/);
  r = check(mine.ed.priv + '\n' + other.pq.priv);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /ml-dsa-65 private key/);
  r = check('not a key');
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /must hold both/);
  assert.ok(!r.stderr.includes('not a key'));
  fs.writeFileSync(file, mine.ed.pub);
  r = check(secret(mine));
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /must list an Ed25519 key and an ML-DSA key/);

  fs.writeFileSync(file, mine.ed.pub + '\n' + mine.pq.pub);
  r = check(secret(mine));
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(sums + '.sig'), '--check signs nothing on disk');
  r = run(SIGN, [sums], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: secret(mine).replace(/\n/g, '\r\n') });
  assert.strictEqual(r.status, 0, r.stderr);
  const sig = fs.readFileSync(sums + '.sig', 'utf8');
  assert.strictEqual(sig.trim().split('\n').length, 2, 'one line per algorithm');
  assert.strictEqual(keys.verifyRelease(fs.readFileSync(sums), sig, keys.parseKeys(fs.readFileSync(file, 'utf8'))).ok, true);
  assert.ok(!r.stdout.includes('PRIVATE') && !r.stderr.includes('PRIVATE'), 'a key is never printed');

  // Rotation: the file lists both generations and the secret holds both; four lines, and either generation alone verifies it.
  fs.writeFileSync(file, mine.ed.pub + '\n' + mine.pq.pub + '\n' + other.ed.pub + '\n' + other.pq.pub);
  r = run(SIGN, [sums], { CUFF_RELEASE_KEY_FILE: file, RELEASE_SIGNING_KEY: secret(mine) + '\n' + secret(other) });
  assert.strictEqual(r.status, 0, r.stderr);
  const four = fs.readFileSync(sums + '.sig', 'utf8');
  assert.strictEqual(four.trim().split('\n').length, 4);
  assert.strictEqual(keys.verifyRelease(fs.readFileSync(sums), four, keys.parseKeys(mine.ed.pub + mine.pq.pub)).ok, true);
  assert.strictEqual(keys.verifyRelease(fs.readFileSync(sums), four, keys.parseKeys(other.ed.pub + other.pq.pub)).ok, true);
});

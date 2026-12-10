'use strict';
// Checking a release by hand: scripts/verify-release.js (standalone, for people), the published key fingerprints,
// and the Release workflow's bridge path run end to end with throwaway keys (scripts/release-dry-run.js).
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const releaseKeys = require('./release-keys.js');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'verify-release.js');
const PQ = releaseKeys.mlDsaSupported();
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

function release(t, { pq = PQ } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-verify-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const pairs = [crypto.generateKeyPairSync('ed25519'), ...(PQ ? [crypto.generateKeyPairSync('ml-dsa-65')] : [])];
  fs.writeFileSync(path.join(dir, 'release-key.pub'), pairs.map((k) => k.publicKey.export({ type: 'spki', format: 'pem' })).join('\n'));
  const fps = pairs.map((k) => sha(k.publicKey.export({ type: 'spki', format: 'der' })));
  const apk = Buffer.from('an apk');
  fs.writeFileSync(path.join(dir, 'phone-app-v9.9.9.apk'), apk);
  const sums = sha(apk) + '  phone-app-v9.9.9.apk\n' + sha(Buffer.from('x')) + '  not-downloaded.apk\n';
  fs.writeFileSync(path.join(dir, 'SHA256SUMS'), sums);
  const signers = pairs.filter((k) => pq || k.publicKey.asymmetricKeyType === 'ed25519')
    .map((k) => ({ alg: k.privateKey.asymmetricKeyType, id: releaseKeys.fingerprint(k.publicKey), key: k.privateKey }));
  fs.writeFileSync(path.join(dir, 'SHA256SUMS.sig'), releaseKeys.signLines(Buffer.from(sums), signers));
  return { dir, fps };
}
const verify = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, '--keys', path.join(dir, 'release-key.pub'), ...args, dir], { encoding: 'utf8' });

test('verify-release.js: a good release passes, with the fingerprints given; it says which keys and files it checked', (t) => {
  const { dir, fps } = release(t);
  const r = verify(dir, ...fps.flatMap((f) => ['--fingerprint', f]), ...(PQ ? [] : ['--ed25519-only']));
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Good ed25519 signature/);
  if (PQ) assert.match(r.stdout, /Good ml-dsa-65 signature/);
  assert.match(r.stdout, /OK {2}phone-app-v9\.9\.9\.apk/);
  for (const f of fps) assert.ok(r.stdout.includes(f), 'prints the fingerprint ' + f);
});

test('verify-release.js: a changed file, a changed SHA256SUMS, or another key file is refused', (t) => {
  let { dir, fps } = release(t);
  fs.writeFileSync(path.join(dir, 'phone-app-v9.9.9.apk'), 'changed');
  assert.notStrictEqual(verify(dir, '--ed25519-only').status, 0);
  ({ dir, fps } = release(t));
  fs.appendFileSync(path.join(dir, 'SHA256SUMS'), '\n');
  assert.match(verify(dir, '--ed25519-only').stderr, /does not verify/);
  ({ dir } = release(t));
  assert.match(verify(dir, '--fingerprint', 'ab'.repeat(32), '--ed25519-only').stderr, /not one of the fingerprints/);
});

test('verify-release.js: no ML-DSA signature is refused where ML-DSA can be checked', { skip: PQ ? false : 'this Node.js has no ML-DSA' }, (t) => {
  const { dir } = release(t, { pq: false });
  const r = verify(dir);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /no good ML-DSA signature/);
});

test('the release signing keys, once made, are published in README.md and SECURITY.md by their full fingerprints', () => {
  const keys = releaseKeys.readKeyFile();
  for (const k of keys) {
    if (!k.key) continue; // an ML-DSA key this Node cannot load: checked on a newer Node
    const fp = sha(k.key.export({ type: 'spki', format: 'der' }));
    for (const doc of ['README.md', 'SECURITY.md']) assert.ok(fs.readFileSync(path.join(ROOT, doc), 'utf8').includes(fp), doc + ' lists ' + k.alg + ' ' + fp);
  }
  // Both documents have the place for them, and say how to check a download by hand.
  for (const doc of ['README.md', 'SECURITY.md']) assert.match(fs.readFileSync(path.join(ROOT, doc), 'utf8'), /Release signing keys/);
});

test('the Release workflow\'s bridge path works end to end with throwaway keys (build, sign, verify)', { skip: PQ ? false : 'this Node.js has no ML-DSA' }, () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-dry-run.js')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /Release dry run passed/);
});

test('the release notes name the keys and how to check by hand, at the release\'s commit', (t) => {
  const { dir, fps } = release(t);
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-notes.js'), '--tag', 'v9.9.9', '--commit', 'c0ffee', '--keys', path.join(dir, 'release-key.pub')], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  for (const f of fps.slice(0, PQ ? 2 : 1)) assert.ok(r.stdout.includes(f));
  assert.match(r.stdout, /cuff-code\/c0ffee\/scripts\/verify-release\.js/);
  assert.match(r.stdout, /openssl pkeyutl -verify -pubin -inkey key2\.pem -rawin/);
  assert.ok(r.stdout.startsWith('## Checking this release'), 'a version with no notes of its own starts with the keys');
});

test('every release has notes of its own: a release without them is refused, a candidate of it is not', (t) => {
  const { dir } = release(t);
  const run = (tag) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-notes.js'), '--tag', tag, '--require-notes', '--keys', path.join(dir, 'release-key.pub')], { encoding: 'utf8' });
  const none = run('v9.9.9');
  assert.strictEqual(none.status, 1);
  assert.match(none.stderr, /No release notes for v9\.9\.9: write .*9\.9\.9\.md/);
  assert.strictEqual(run('v9.9.9-rc.1').status, 0);
  // The version on this branch has its notes.
  const now = 'v' + fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
  assert.strictEqual(run(now).status, 0, now + ' has no docs/releases notes');
});

test('a version\'s own notes come first, for its release candidates too: 2.1.0 says to pair again', (t) => {
  const { dir } = release(t);
  for (const tag of ['v2.1.0', 'v2.1.0-rc.8']) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'release-notes.js'), '--tag', tag, '--keys', path.join(dir, 'release-key.pub')], { encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.ok(r.stdout.startsWith('## Before you update: you will pair the watch again'), tag);
    assert.ok(r.stdout.indexOf('## Checking this release') > 0, tag);
  }
  // The section the notes link to is there.
  assert.match(fs.readFileSync(path.join(ROOT, 'docs', 'SETUP.md'), 'utf8'), /^### Updating to https on the home network$/m);
});

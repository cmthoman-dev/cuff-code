#!/usr/bin/env node
// The Release workflow's bridge path, with throwaway keys, so that a pull request exercises it before a real tag:
//
//   node scripts/release-dry-run.js [--out DIR]
//
// It builds the bridge bundle (scripts/build-bridge-bundle.js) twice and checks the two are the same bytes, writes
// SHA256SUMS, makes a throwaway pair of signing keys with scripts/make-release-key.js (into a temporary key file,
// never bridge/release-key.pub), signs SHA256SUMS with scripts/sign-release.js exactly as the workflow does (the
// private keys handed over in RELEASE_SIGNING_KEY), and verifies the result with scripts/verify-release.js, as a
// person checking a download would, and with the updater's own rules (bridge/release-keys.js). Then it spoils
// SHA256SUMS and checks that verification fails. Needs Node.js 24.6.0 or later (ML-DSA). Nothing is kept: the
// keys and files go with the temporary folder (unless --out names one to keep the files in; never the keys).
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const keys = require(path.join(ROOT, 'bridge', 'release-keys.js'));
const { build } = require('./build-bridge-bundle.js');

const fail = (m) => { console.error('::error::' + m); process.exit(1); };
if (!keys.mlDsaSupported()) fail('This Node.js (' + process.version + ') has no ML-DSA: the dry run needs ' + keys.MIN_NODE_FOR_ML_DSA + ' or later, as the Release workflow does.');

const at = process.argv.indexOf('--out');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-release-dry-'));
const dist = at !== -1 && process.argv[at + 1] ? path.resolve(process.argv[at + 1]) : path.join(work, 'dist');
fs.mkdirSync(dist, { recursive: true });
const keyFile = path.join(work, 'release-key.pub');
const node = (script, args, env = {}) => spawnSync(process.execPath, [path.join(__dirname, script), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });

try {
  // 1. The bundle, built twice: the same bytes (reproducible), with the version inside.
  const a = build({ root: ROOT });
  const b = build({ root: ROOT });
  if (!a.bytes.equals(b.bytes)) fail('Two builds of the bridge bundle differ.');
  fs.writeFileSync(path.join(dist, a.name), a.bytes);
  const sum = crypto.createHash('sha256').update(a.bytes).digest('hex');
  fs.writeFileSync(path.join(dist, 'SHA256SUMS'), sum + '  ' + a.name + '\n');
  console.log('Built ' + a.name + ' (' + a.files + ' files), SHA-256 ' + sum);

  // 2. Throwaway keys, made by the maintainer's own script, into a temporary key file.
  const made = node('make-release-key.js', [], { CUFF_RELEASE_KEY_FILE: keyFile });
  if (made.status !== 0) fail('make-release-key.js failed: ' + made.stderr);
  const secret = (made.stdout.match(/-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----/g) || []).join('\n');
  if ((secret.match(/BEGIN PRIVATE KEY/g) || []).length !== 2) fail('make-release-key.js did not print two private keys.');
  const pubs = keys.readKeyFile(keyFile);
  console.log('Throwaway keys: ' + pubs.map((k) => k.alg + ' ' + k.id).join(', '));

  // 3. Sign as the workflow does (the --check first, then the file).
  for (const args of [['--check'], [path.join(dist, 'SHA256SUMS')]]) {
    const r = node('sign-release.js', args, { RELEASE_SIGNING_KEY: secret, CUFF_RELEASE_KEY_FILE: keyFile });
    if (r.status !== 0) fail('sign-release.js ' + args.join(' ') + ' failed: ' + r.stderr + r.stdout);
    process.stdout.write(r.stdout);
  }

  // 4. Verify as a person would (verify-release.js, with the fingerprints), and as the updater does.
  const fps = pubs.map((k) => crypto.createHash('sha256').update(k.key.export({ type: 'spki', format: 'der' })).digest('hex'));
  const verify = (dir) => node('verify-release.js', ['--keys', keyFile, ...fps.flatMap((f) => ['--fingerprint', f]), dir]);
  const v = verify(dist);
  if (v.status !== 0) fail('verify-release.js refused the release: ' + v.stderr + v.stdout);
  process.stdout.write(v.stdout);
  const verdict = keys.verifyRelease(fs.readFileSync(path.join(dist, 'SHA256SUMS')), fs.readFileSync(path.join(dist, 'SHA256SUMS.sig'), 'utf8'), pubs, { pq: true });
  if (!verdict.ok || !verdict.pqChecked) fail('The updater\'s check refused the release: ' + verdict.error);
  console.log('The updater accepts it: ' + verdict.signers.join(' and ') + '.');

  // 5. A spoiled SHA256SUMS must fail both.
  const spoiled = path.join(work, 'spoiled');
  fs.mkdirSync(spoiled);
  for (const f of fs.readdirSync(dist)) fs.copyFileSync(path.join(dist, f), path.join(spoiled, f));
  fs.appendFileSync(path.join(spoiled, 'SHA256SUMS'), '0'.repeat(64) + '  extra.apk\n');
  if (verify(spoiled).status === 0) fail('verify-release.js accepted a changed SHA256SUMS.');
  if (keys.verifyRelease(fs.readFileSync(path.join(spoiled, 'SHA256SUMS')), fs.readFileSync(path.join(spoiled, 'SHA256SUMS.sig'), 'utf8'), pubs, { pq: true }).ok) fail('The updater accepted a changed SHA256SUMS.');
  console.log('A changed SHA256SUMS is refused by both.');
  // The release notes' key section is made from a key file the same way.
  // On the pull request that is the release (into main), the version must have its notes (docs/releases).
  const notes = [path.join(__dirname, 'release-notes.js'), '--keys', keyFile, '--tag', 'v' + fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim()];
  if (process.env.GITHUB_BASE_REF === 'main') notes.push('--require-notes');
  try { execFileSync(process.execPath, notes, { stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' }); } catch (e) { fail(String(e.stderr || e.message).trim()); }
  console.log('Release dry run passed.');
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}

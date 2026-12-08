// The next release's version, worked out from the pull requests merged since the last one
// (scripts/next-version.js), and the workflows that use it.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'next-version.js');
const { levelOf, nextVersion, pullOfSubject, write } = require(SCRIPT);

test('a pull request says what it is by its branch type, or by a label', () => {
  assert.strictEqual(levelOf({ branch: 'someone/feature/add-a-thing' }), 'minor');
  assert.strictEqual(levelOf({ branch: 'someone/fix/a-thing' }), 'patch');
  assert.strictEqual(levelOf({ branch: 'someone/refactor/a-thing' }), 'patch');
  for (const type of ['docs', 'test', 'chore']) assert.strictEqual(levelOf({ branch: 'someone/' + type + '/a-thing' }), 'none');
  assert.strictEqual(levelOf({ branch: 'fix/a-thing' }), 'patch', 'no user part');
  // `breaking` is a major release whatever the type; a label named as a type stands in for the branch's.
  assert.strictEqual(levelOf({ branch: 'someone/fix/a-thing', labels: ['breaking'] }), 'major');
  assert.strictEqual(levelOf({ branch: 'someone/security/a-thing', labels: ['feature'] }), 'minor');
  assert.strictEqual(levelOf({ branch: 'someone/docs/a-thing', labels: ['Fix'] }), 'patch');
  // Not readable: no type, or one that is not in the list.
  for (const branch of ['', 'a-thing', 'someone/security/a-thing', 'dependabot/npm_and_yarn/demo/x']) assert.strictEqual(levelOf({ branch }), '', branch);
});

test('the next version is the last release raised by the highest change, however many there are', () => {
  const pulls = (...branches) => branches.map((branch, i) => ({ number: i + 1, branch, labels: [] }));
  const next = (previous, list, current = previous) => nextVersion({ previous, pulls: list, current }).version;
  assert.strictEqual(next('2.1.3', pulls('a/fix/x', 'a/fix/y', 'a/docs/z')), '2.1.4');
  assert.strictEqual(next('2.1.3', pulls('a/fix/x', 'a/feature/y', 'a/feature/z')), '2.2.0');
  assert.strictEqual(next('2.1.3', [...pulls('a/feature/x'), { number: 9, branch: 'a/fix/y', labels: ['breaking'] }]), '3.0.0');
  // Worked out again after the version was written: the same answer.
  assert.strictEqual(next('2.1.3', pulls('a/fix/x', 'a/feature/y'), '2.2.0'), '2.2.0');
  // Only docs, tests and chores: nothing to release.
  const quiet = nextVersion({ previous: '2.1.3', pulls: pulls('a/docs/x', 'a/chore/y'), current: '2.1.3' });
  assert.deepStrictEqual([quiet.version, quiet.release, quiet.level], ['2.1.3', false, 'none']);
  assert.strictEqual(nextVersion({ previous: '2.1.3', pulls: [], current: '2.1.3' }).release, false);
  // A VERSION written by hand that is already higher is kept, never lowered.
  const kept = nextVersion({ previous: '2.1.3', pulls: pulls('a/fix/x'), current: '3.0.0' });
  assert.deepStrictEqual([kept.version, kept.kept, kept.release], ['3.0.0', true, true]);
  // A pull request that does not say what it is counts as a fix, and is named.
  const unread = nextVersion({ previous: '2.1.3', pulls: pulls('a/security/x'), current: '2.1.3' });
  assert.deepStrictEqual([unread.version, unread.unread], ['2.1.4', [1]]);
  // The first release.
  assert.strictEqual(next('', pulls('a/feature/x'), ''), '0.1.0');
});

test('pull requests are read from merge commits and from squashed ones', () => {
  assert.deepStrictEqual(pullOfSubject('Merge pull request #15 from someone/someone/fix/a-thing'), { number: 15, branch: 'someone/fix/a-thing' });
  assert.deepStrictEqual(pullOfSubject('Bridge: read replies aloud (#17)'), { number: 17, branch: '' });
  assert.strictEqual(pullOfSubject('Version 2.2.0'), null);
});

test('--check-pr fails a pull request whose type cannot be read, and says what to do', () => {
  const run = (...args) => execFileSync(process.execPath, [SCRIPT, '--check-pr', ...args], { stdio: 'pipe', encoding: 'utf8' });
  assert.match(run('--branch', 'someone/feature/a-thing'), /minor release/);
  assert.match(run('--branch', 'someone/chore/a-thing'), /no release of its own/);
  assert.match(run('--branch', 'someone/security/a-thing', '--labels', 'feature, breaking'), /major release/);
  assert.throws(() => run('--branch', 'someone/security/a-thing'), /Rename the branch, or add a label/);
});

test('writing the version changes VERSION and the plugin together, and nothing else in the plugin file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-next-'));
  try {
    fs.mkdirSync(path.join(dir, '.claude-plugin'));
    fs.writeFileSync(path.join(dir, 'VERSION'), '2.1.3\n');
    fs.writeFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), '{\n  "name": "x",\n  "version": "2.1.3",\n  "other": { "version": "9" }\n}\n');
    write('2.2.0', dir);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'VERSION'), 'utf8'), '2.2.0\n');
    assert.strictEqual(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'), '{\n  "name": "x",\n  "version": "2.2.0",\n  "other": { "version": "9" }\n}\n');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the workflows: pull requests are tested on staging too, a candidate is a pre-release, and only a full release moves the plugin', () => {
  const flow = (name) => fs.readFileSync(path.join(ROOT, '.github', 'workflows', name), 'utf8');
  for (const name of ['apps.yml', 'bridge.yml']) assert.match(flow(name), /branches: \[main, staging\]/, name);
  const release = flow('release.yml');
  assert.match(release, /-rc\\\.\(\[0-9\]\+\)/, 'the Release workflow takes vX.Y.Z-rc.N');
  assert.match(release, /origin\/staging/);
  assert.match(release, /--prerelease/);
  // The plugin's pre-release branch moves with every candidate: the job that pushes it has only the tagged commit,
  // so it fetches the branch and the history before the push (without that, the second candidate's push was refused).
  assert.match(release, /git fetch --no-tags --unshallow[\s\S]{0,400}merge-base --is-ancestor refs\/remotes\/origin\/prerelease "\$GITHUB_SHA"[\s\S]{0,200}git push "\$remote" "\$GITHUB_SHA:refs\/heads\/prerelease"/);
  assert.match(flow('publish.yml'), /if: \$\{\{ !github\.event\.release\.prerelease \}\}/);
  const staging = flow('staging.yml');
  assert.match(staging, /next-version\.js/);
  assert.match(staging, /gh workflow run release\.yml/);
  // Neither workflow that writes to the repository runs for a pull request.
  assert.doesNotMatch(staging, /pull_request/);
  const pr = flow('pull-request.yml');
  assert.match(pr, /next-version\.js --check-pr/);
  assert.doesNotMatch(pr, /pull_request_target/);
});

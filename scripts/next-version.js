#!/usr/bin/env node
// The version of the next release, worked out from what has been merged into `staging` since the last release
// (Semantic Versioning 2.0.0). A pull request says what it is by its branch, `<user>/<type>/<what it does>`
// (CONTRIBUTING.md), or by a label:
//
//   feature                  a minor release   2.1.3 -> 2.2.0
//   fix, refactor            a patch release   2.1.3 -> 2.1.4
//   docs, test, chore        no release of their own: they go out with the next one
//   the label `breaking`     a major release   2.1.3 -> 3.0.0, whatever the type
//   a label named as a type  that type, when the branch's name does not say (or says it wrongly)
//
// The next version is the last release raised by the highest of these, so working it out again gives the same
// answer however many pull requests were merged. A VERSION file that is already higher is kept (a version written
// by hand wins).
//
//   node scripts/next-version.js                        print version=, level=, previous= and changed= (for CI)
//   node scripts/next-version.js --write                ...and write VERSION and .claude-plugin/plugin.json
//   node scripts/next-version.js --previous v2.0.2 --head origin/staging
//   node scripts/next-version.js --check-pr --branch someone/fix/a-thing --labels "breaking,fix"
//                                                       exit 1 when a pull request's type cannot be read
//
// It reads the merges with git and asks GitHub for each pull request's branch and labels with `gh` (GH_TOKEN);
// without `gh` it goes by the branch named in the merge commit. See "Releases" in docs/SETUP.md.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const LEVELS = ['none', 'patch', 'minor', 'major'];
const TYPES = { feature: 'minor', fix: 'patch', refactor: 'patch', docs: 'none', test: 'none', chore: 'none' };
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)$/;

const parse = (v) => { const m = VERSION_RE.exec(String(v || '').trim().replace(/^v/, '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const compare = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

// The type in a branch name: the part before the last one, `user/type/what` (or `type/what`).
function typeOfBranch(branch) {
  const parts = String(branch || '').split('/').filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2].toLowerCase() : '';
}

// What a pull request asks of the next version: 'major', 'minor', 'patch', 'none', or '' when it cannot be read.
function levelOf({ branch = '', labels = [] } = {}) {
  const names = labels.map((l) => String(l).toLowerCase());
  if (names.includes('breaking')) return 'major';
  const fromLabels = names.filter((l) => TYPES[l]).map((l) => TYPES[l]);
  if (fromLabels.length) return highest(fromLabels);
  return TYPES[typeOfBranch(branch)] || '';
}

const highest = (levels) => levels.reduce((a, b) => (LEVELS.indexOf(b) > LEVELS.indexOf(a) ? b : a), 'none');

function bump(previous, level) {
  const [major, minor, patch] = previous;
  if (level === 'major') return [major + 1, 0, 0];
  if (level === 'minor') return [major, minor + 1, 0];
  if (level === 'patch') return [major, minor, patch + 1];
  return previous;
}

// `previous`: the last release ("2.0.2"); `pulls`: [{ number, branch, labels }] merged since; `current`: the
// VERSION file now. A pull request whose type cannot be read counts as a fix, and is named in `unread`.
function nextVersion({ previous, pulls = [], current = '' }) {
  const prev = parse(previous) || [0, 0, 0];
  const unread = [];
  const level = highest(pulls.map((p) => levelOf(p) || (unread.push(p.number), 'patch')));
  let next = bump(prev, level);
  const now = parse(current);
  const kept = !!now && compare(now, next) > 0;
  if (kept) next = now;
  return { version: next.join('.'), level, previous: prev.join('.'), release: compare(next, prev) > 0, kept, unread };
}

// The pull request a commit on the branch's own line came from: GitHub's merge commit, or a squash's "(#12)".
function pullOfSubject(subject) {
  let m = /^Merge pull request #(\d+) from [^/\s]+\/(\S+)/.exec(subject);
  if (m) return { number: Number(m[1]), branch: m[2] };
  m = /\(#(\d+)\)$/.exec(subject);
  return m ? { number: Number(m[1]), branch: '' } : null;
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function lastRelease(cwd) {
  const tags = git(['tag', '-l', 'v*'], cwd).split('\n').map((t) => t.trim()).filter((t) => parse(t) && /^v/.test(t));
  return tags.sort((a, b) => compare(parse(b), parse(a)))[0] || '';
}

function mergedSince(previousTag, head, cwd, ask) {
  const range = previousTag ? previousTag + '..' + head : head;
  const lines = git(['log', '--first-parent', '--format=%s', range], cwd).split('\n').filter(Boolean);
  const pulls = [];
  for (const subject of lines) {
    const pull = pullOfSubject(subject);
    if (!pull || pulls.some((p) => p.number === pull.number)) continue;
    pulls.push({ ...pull, labels: [], ...(ask ? ask(pull.number) : {}) });
  }
  return pulls;
}

// The pull request's branch and labels from GitHub; nothing when `gh` is not there or does not answer.
function askGitHub(number) {
  try {
    const out = JSON.parse(execFileSync('gh', ['pr', 'view', String(number), '--json', 'headRefName,labels'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    return { branch: out.headRefName, labels: (out.labels || []).map((l) => l.name) };
  } catch { return {}; }
}

function write(version, root = ROOT) {
  fs.writeFileSync(path.join(root, 'VERSION'), version + '\n');
  const file = path.join(root, '.claude-plugin', 'plugin.json');
  const text = fs.readFileSync(file, 'utf8');
  const changed = text.replace(/("version"\s*:\s*")[^"]*(")/, (_, a, b) => a + version + b);
  if (changed !== text) fs.writeFileSync(file, changed);
}

module.exports = { levelOf, typeOfBranch, nextVersion, pullOfSubject, mergedSince, write, TYPES };

if (require.main === module) {
  const args = process.argv.slice(2);
  const val = (flag, fallback) => { const i = args.indexOf(flag); return i === -1 ? fallback : args[i + 1] || fallback; };
  if (args.includes('--check-pr')) {
    const branch = val('--branch', '');
    const labels = val('--labels', '').split(',').map((l) => l.trim()).filter(Boolean);
    const level = levelOf({ branch, labels });
    if (!level) {
      console.error('This pull request does not say what it is: its branch "' + branch + '" is not <user>/<type>/<what it does> with a type of ' + Object.keys(TYPES).join(', ') + '. Rename the branch, or add a label named as one of those types (and `breaking` for a change that breaks compatibility).');
      process.exit(1);
    }
    console.log('This pull request asks for ' + (level === 'none' ? 'no release of its own' : 'a ' + level + ' release') + '.');
    process.exit(0);
  }
  const previousTag = val('--previous', '') || lastRelease(ROOT);
  const pulls = mergedSince(previousTag, val('--head', 'HEAD'), ROOT, askGitHub);
  let current = '';
  try { current = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim(); } catch {}
  const next = nextVersion({ previous: previousTag, pulls, current });
  const changed = next.release && next.version !== current;
  if (args.includes('--write') && changed) write(next.version);
  console.log(['version=' + next.version, 'level=' + next.level, 'previous=' + next.previous, 'release=' + next.release, 'changed=' + changed, 'pulls=' + pulls.map((p) => p.number).join(',')].join('\n'));
  for (const n of next.unread) console.error('Pull request ' + n + ' does not say what it is (branch type or label): counted as a fix.');
  if (next.kept) console.error('VERSION already says ' + next.version + ', higher than the merges ask for: kept.');
}

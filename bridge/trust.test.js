// Self-check for bridge/trust.js: a folder trusted on this computer, or one inside it (a worktree),
// is noted as trusted in an account's login folder, so a background chat can start there.
// Run: node --test bridge/trust.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { trustLike } = require('./trust.js');

function setup(baseProjects, accountProjects) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-trust-'));
  const repo = path.join(root, 'repo');
  const wt = path.join(repo, '.claude', 'worktrees', 'some-work');
  fs.mkdirSync(wt, { recursive: true });
  const base = path.join(root, 'base.claude.json');
  const account = path.join(root, 'account');
  fs.mkdirSync(account);
  const fwd = (p) => p.replace(/\\/g, '/');
  fs.writeFileSync(base, JSON.stringify({ projects: baseProjects(fwd(repo), fwd(wt)) }));
  if (accountProjects) fs.writeFileSync(path.join(account, '.claude.json'), JSON.stringify({ projects: accountProjects(fwd(repo), fwd(wt)), other: 1 }));
  const read = () => JSON.parse(fs.readFileSync(path.join(account, '.claude.json'), 'utf8'));
  return { repo, wt, base, account, read, fwd };
}
const quiet = () => {};

test('a worktree inside a trusted folder is trusted in the account', () => {
  const s = setup((repo) => ({ [repo]: { hasTrustDialogAccepted: true } }));
  assert.strictEqual(trustLike(s.account, s.wt, s.base, quiet), s.fwd(path.resolve(s.wt)));
  assert.strictEqual(s.read().projects[s.fwd(path.resolve(s.wt))].hasTrustDialogAccepted, true);
});

test('the trusted folder itself is trusted, and the account keeps its other settings', () => {
  const s = setup((repo) => ({ [repo]: { hasTrustDialogAccepted: true } }), () => ({}));
  trustLike(s.account, s.repo, s.base, quiet);
  const j = s.read();
  assert.strictEqual(j.other, 1);
  assert.strictEqual(j.projects[s.fwd(path.resolve(s.repo))].hasTrustDialogAccepted, true);
});

test('a folder not inside a trusted one is left alone', () => {
  const s = setup((repo, wt) => ({ [wt]: { hasTrustDialogAccepted: true }, [repo + '-other']: { hasTrustDialogAccepted: true } }));
  assert.strictEqual(trustLike(s.account, s.repo, s.base, quiet), '');
  assert.ok(!fs.existsSync(path.join(s.account, '.claude.json')));
});

test('a folder whose trust was not accepted is not copied', () => {
  const s = setup((repo) => ({ [repo]: { hasTrustDialogAccepted: false } }));
  assert.strictEqual(trustLike(s.account, s.wt, s.base, quiet), '');
});

test('nothing is written when the account already trusts the folder', () => {
  const s = setup((repo) => ({ [repo]: { hasTrustDialogAccepted: true } }), (repo, wt) => ({ [wt]: { hasTrustDialogAccepted: true } }));
  assert.strictEqual(trustLike(s.account, s.wt, s.base, quiet), '');
});

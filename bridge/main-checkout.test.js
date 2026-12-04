const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { mainCheckoutOf, resolveBridge } = require('./main-checkout');

// A throwaway repository with a bridge/bridge.js and a linked worktree, built with git itself.
// Nothing here touches the real checkout, state folder or port.
const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
const haveGit = git(os.tmpdir(), '--version').status === 0;

function makeRepo() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-main-checkout-')));
  const main = path.join(tmp, 'main');
  fs.mkdirSync(path.join(main, 'bridge'), { recursive: true });
  fs.writeFileSync(path.join(main, 'bridge', 'bridge.js'), '// bridge\n');
  assert.strictEqual(git(main, 'init', '-q').status, 0);
  assert.strictEqual(git(main, 'add', '-A').status, 0);
  assert.strictEqual(git(main, 'commit', '-q', '-m', 'x').status, 0);
  const wt = path.join(main, '.claude', 'worktrees', 'w1');
  const r = git(main, 'worktree', 'add', '-q', '-b', 'w1', wt);
  assert.strictEqual(r.status, 0, r.stderr);
  return { tmp, main, wt };
}

test('a linked worktree resolves to the main checkout, an ordinary checkout does not', { skip: !haveGit }, () => {
  const { tmp, main, wt } = makeRepo();
  try {
    assert.strictEqual(mainCheckoutOf(wt), main);
    assert.strictEqual(mainCheckoutOf(main), null);
    assert.strictEqual(mainCheckoutOf(path.join(tmp, 'nowhere')), null);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('start from a worktree uses the main checkout bridge; here keeps the worktree one', { skip: !haveGit }, () => {
  const { tmp, main, wt } = makeRepo();
  try {
    const dir = path.join(wt, 'bridge');
    const r = resolveBridge(dir);
    assert.strictEqual(r.bridge, path.join(main, 'bridge', 'bridge.js'));
    assert.strictEqual(r.main, main);
    const h = resolveBridge(dir, { here: true });
    assert.strictEqual(h.bridge, path.join(dir, 'bridge.js'));
    assert.strictEqual(h.main, null);
    // An ordinary checkout runs its own bridge.
    assert.strictEqual(resolveBridge(path.join(main, 'bridge')).main, null);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('falls back to the worktree bridge when the main checkout has none, or the pointer is broken', { skip: !haveGit }, () => {
  const { tmp, main, wt } = makeRepo();
  try {
    const dir = path.join(wt, 'bridge');
    fs.rmSync(path.join(main, 'bridge', 'bridge.js'));
    assert.strictEqual(resolveBridge(dir).bridge, path.join(dir, 'bridge.js'));
    // Broken pointers (plain folders, so nothing writes into a real ".git" of the repository above).
    const bad = path.join(tmp, 'bad');
    fs.mkdirSync(bad);
    fs.writeFileSync(path.join(bad, '.git'), 'garbage\n');
    assert.strictEqual(mainCheckoutOf(bad), null);
    fs.writeFileSync(path.join(bad, '.git'), 'gitdir: ' + path.join(tmp, 'missing') + '\n');
    assert.strictEqual(mainCheckoutOf(bad), null);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

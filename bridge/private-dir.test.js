'use strict';
// The bridge's folder is private from the moment it is made (it holds the token), by whichever of start.js
// and bridge.js makes it; a folder that exists is left as it is.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { makePrivateDir, aclArguments } = require('./private-dir.js');

const tmp = (t) => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-private-'));
  t.after(() => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {} });
  return d;
};

test('a new folder is granted to this account and the system only, with the tie to its parent cut', (t) => {
  const dir = path.join(tmp(t), 'state');
  const calls = [];
  const r = makePrivateDir(dir, { platform: 'win32', env: { USERNAME: 'me', USERDOMAIN: 'PC' }, run: (cmd, args) => { calls.push([cmd, args]); return { status: 0 }; } });
  assert.deepStrictEqual(r, { made: true, private: true });
  assert.ok(fs.statSync(dir).isDirectory());
  assert.deepStrictEqual(calls, [['icacls.exe', [dir, '/inheritance:r', '/grant:r', 'PC\\me:(OI)(CI)F', '/grant:r', '*S-1-5-18:(OI)(CI)F']]]);
  assert.strictEqual(aclArguments(dir, { USERNAME: 'me' })[3], 'me:(OI)(CI)F', 'no domain: the bare name');
});

test('a folder that exists is not touched, and elsewhere than Windows no icacls runs', (t) => {
  const root = tmp(t);
  const run = () => { throw new Error('must not run'); };
  assert.deepStrictEqual(makePrivateDir(root, { platform: 'win32', run }), { made: false, private: false });
  assert.deepStrictEqual(makePrivateDir(path.join(root, 'new'), { platform: 'linux', run }), { made: true, private: true });
});

test('when limiting fails the folder is still there and usable, and the log says so', (t) => {
  const root = tmp(t);
  const said = [];
  let r = makePrivateDir(path.join(root, 'a'), { platform: 'win32', run: () => ({ status: 5 }), log: (m) => said.push(m) });
  assert.deepStrictEqual(r, { made: true, private: false });
  const calls = [];
  r = makePrivateDir(path.join(root, 'b'), { platform: 'win32', run: (c, a) => { calls.push(a); if (calls.length === 1) throw new Error('no icacls'); return { status: 0 }; }, log: (m) => said.push(m) });
  assert.deepStrictEqual(r, { made: true, private: false });
  assert.deepStrictEqual(calls[1], [path.join(root, 'b'), '/reset'], 'put back to what the parent gives');
  assert.strictEqual(said.length, 2);
  assert.match(said[0], /Could not limit .*doctor/);
  assert.ok(fs.existsSync(path.join(root, 'a')) && fs.existsSync(path.join(root, 'b')));
});

test('on Windows, for real: nothing inherited, this account can still write', { skip: process.platform !== 'win32' }, (t) => {
  const dir = path.join(tmp(t), 'state');
  assert.deepStrictEqual(makePrivateDir(dir), { made: true, private: true });
  const acl = execFileSync('icacls.exe', [dir], { encoding: 'utf8' });
  assert.ok(!/\(I\)/.test(acl), 'no inherited entry:\n' + acl);
  assert.strictEqual(acl.split(/\r?\n/).filter((l) => /:\(/.test(l)).length, 2, 'two entries, this account and the system:\n' + acl);
  fs.writeFileSync(path.join(dir, 'token'), 'x');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'token'), 'utf8'), 'x');
});

test('both start.js and bridge.js make the folder this way', () => {
  for (const f of ['start.js', 'bridge.js']) {
    const src = fs.readFileSync(path.join(__dirname, f), 'utf8');
    assert.match(src, /makePrivateDir\(/, f);
  }
});

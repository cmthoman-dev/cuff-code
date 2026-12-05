// Self-check for bridge/shell-path.js and bridge/login-key.js, the fixes for the repository's code
// scanning alerts: a path in a hook command is escaped whole, and a login token is hashed with scrypt.
// Run: node --test bridge/code-scanning.test.js
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { shellPath } = require('./shell-path.js');
const { loginKey } = require('./login-key.js');

test('a Windows path becomes forward slashes between double quotes', () => {
  assert.strictEqual(shellPath('C:\\Program Files\\nodejs\\node.exe', '\\'), '"C:/Program Files/nodejs/node.exe"');
});

test('a backslash, quote, dollar and backtick in a POSIX path are each escaped', () => {
  assert.strictEqual(shellPath('/a\\"b$c`d\\', '/'), '"/a\\\\\\"b\\$c\\`d\\\\"');
});

const sh = spawnSync('sh', ['-c', 'true']).status === 0;
test('a shell reads the path back exactly as it was', { skip: !sh && 'no POSIX shell here' }, () => {
  for (const p of ['/home/x/plain', '/odd/a\\', '/odd/a\\"; echo hacked; "', '/odd/$HOME/`id`/\\$x']) {
    // The command goes in on stdin: on Windows an argument is re-parsed on its way into sh.
    const out = spawnSync('sh', [], { input: 'printf %s ' + shellPath(p, '/'), encoding: 'utf8' }).stdout;
    assert.strictEqual(out, p);
  }
});

test('a login token is keyed by scrypt, not a quick hash, and the same token gives the same key', () => {
  const t = 'made-up-login-token';
  assert.strictEqual(loginKey(t), crypto.scryptSync(t, 'cuff-code logins.json', 16).toString('hex'));
  assert.strictEqual(loginKey(t), loginKey(t));
  assert.notStrictEqual(loginKey(t), loginKey(t + 'x'));
  assert.notStrictEqual(loginKey(t), crypto.createHash('sha256').update(t).digest('hex').slice(0, 32));
});

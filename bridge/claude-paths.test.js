'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { desktopCandidates, findDesktopDir, applyConfigDir } = require('./claude-paths.js');

test('the desktop app\'s data folder: the usual one, a package\'s own, the one with sessions, the one used last', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-claude-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { APPDATA: path.join(home, 'r'), LOCALAPPDATA: path.join(home, 'l') };
  const find = () => findDesktopDir(env, 'win32', home);
  const usual = path.join(home, 'r', 'Claude'), pack = path.join(home, 'l', 'Packages', 'Claude_abc123', 'LocalCache', 'Roaming', 'Claude');
  assert.strictEqual(find(), '');
  fs.mkdirSync(usual, { recursive: true });
  assert.strictEqual(find(), '', 'an empty folder is not the app\'s');
  fs.mkdirSync(pack, { recursive: true });
  fs.mkdirSync(path.join(home, 'l', 'Packages', 'Other.Claude_x', 'LocalCache', 'Roaming', 'Claude', 'claude-code-sessions'), { recursive: true });
  fs.writeFileSync(path.join(pack, 'config.json'), '{}');
  assert.strictEqual(find(), pack);
  fs.writeFileSync(path.join(usual, 'config.json'), '{}');
  fs.utimesSync(path.join(pack, 'config.json'), 1000, 1000);
  assert.strictEqual(find(), usual, 'the one used last');
  fs.mkdirSync(path.join(pack, 'claude-code-sessions'));
  assert.strictEqual(find(), pack, 'the one with sessions');
  assert.strictEqual(desktopCandidates({}, 'darwin', home)[0], path.join(home, 'Library', 'Application Support', 'Claude'));
});

test('the chosen Claude Code folder wins over the one the bridge was started with; the usual one is never named', () => {
  const home = path.resolve(os.tmpdir(), 'h'), a = path.join(home, 'a'), b = path.join(home, 'b');
  const run = (env, saved) => { applyConfigDir(env, saved, home); return env.CLAUDE_CONFIG_DIR; };
  assert.strictEqual(run({ CLAUDE_CONFIG_DIR: b }, {}), b);
  assert.strictEqual(run({ CLAUDE_CONFIG_DIR: b }, { CUFF_CLAUDE_CONFIG_DIR: a }), a);
  assert.strictEqual(run({ CUFF_CLAUDE_CONFIG_DIR: b }, { CUFF_CLAUDE_CONFIG_DIR: a }), b);
  assert.strictEqual(run({ CLAUDE_CONFIG_DIR: b }, { CUFF_CLAUDE_CONFIG_DIR: path.join(home, '.claude') }), undefined);
  assert.strictEqual(run({}, { CUFF_CLAUDE_CONFIG_DIR: 'relative' }), undefined);
});

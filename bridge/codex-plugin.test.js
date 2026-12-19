'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execSync } = require('node:child_process');
const { build } = require('./codex-plugin.js');

test('Codex startup hook uses the chosen bridge and state, without sharing settings or recursion', t => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff test '));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const start = path.join(state, 'test start.js');
  fs.writeFileSync(start, "require('fs').appendFileSync('calls', process.env.CUFF_STATE_DIR + '\\n')");
  const root = build(state, start);
  assert.equal(build(state, start), root);
  const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
  const [entry] = read('.agents/plugins/marketplace.json').plugins;
  const manifest = read(entry.source.path + '/.codex-plugin/plugin.json');
  assert.equal(manifest.name, entry.name);
  const { hooks } = read(entry.source.path + '/hooks/hooks.json');
  assert.deepEqual(Object.keys(hooks), ['SessionStart']);
  const hook = hooks.SessionStart[0];
  assert.equal(hook.matcher, 'startup|resume');
  const run = flag => execSync(hook.hooks[0].command, { cwd: root, env: { ...process.env, CUFF_FROM_BRIDGE: flag } });
  run('0');
  const marker = path.join(state, 'codex-check');
  assert.equal(fs.readFileSync(marker, 'utf8'), '');
  fs.unlinkSync(marker);
  run('1');
  assert.equal(fs.existsSync(marker), false);
  assert.equal(fs.readFileSync(path.join(state, 'calls'), 'utf8'), state + '\n');
  assert.equal(fs.existsSync(path.join(state, 'config.json')), false);
});

test('Codex plugin publishes only the HTTPS MCP endpoint and removes stale configuration', t => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-plugin-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const setup = url => fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ CUFF_MCP_URL: url, token: 'private' }));
  setup('https://example.test/base/');
  const plugin = path.join(build(state, 'start.js'), 'plugins/cuff-code');
  const manifest = () => JSON.parse(fs.readFileSync(path.join(plugin, '.codex-plugin/plugin.json')));
  const file = path.join(plugin, manifest().mcpServers);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), { mcpServers: { 'cuff-code': { url: 'https://example.test/base/mcp' } } });
  build(state, 'start.js', process.execPath, true);
  const both = JSON.parse(fs.readFileSync(file)).mcpServers;
  assert.equal(both['cuff-code'].url, 'https://example.test/base/mcp');
  assert.equal(both['cuff-inbox'].args[1], 'mcp');
  assert.equal(JSON.stringify(both).includes('private'), false);
  const hooks = () => JSON.parse(fs.readFileSync(path.join(plugin, 'hooks/hooks.json'))).hooks;
  assert.ok(hooks().PostToolUse && hooks().SessionStart);
  build(state, 'start.js');
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file)).mcpServers), ['cuff-code']);
  assert.equal(hooks().PostToolUse, undefined);
  setup('https://secret@example.test/');
  assert.throws(() => build(state, 'start.js'), /HTTPS/);
  setup('');
  build(state, 'start.js');
  assert.equal(fs.existsSync(file), false);
  assert.equal(manifest().mcpServers, undefined);
});

test('Unix installer accepts Codex alone and preserves the selection on another run', {
  skip: !['linux', 'darwin'].includes(process.platform)
}, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-install-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const state = path.join(tmp, 'state');
  const bin = path.join(tmp, 'codex');
  fs.writeFileSync(bin, '#!/bin/sh\necho codex-cli\n', { mode: 0o700 });
  const install = (...options) => require('node:child_process').execFileSync('bash', [
    path.join(__dirname, '..', 'install.sh'), '--state-dir', state, '--yes', '--no-start', '--no-browser', ...options
  ], { env: { ...process.env, CUFF_CLAUDE_BIN: path.join(tmp, 'absent'), CUFF_CODEX_BIN: bin }, encoding: 'utf8' });
  install('--provider', 'codex', '--dry-run');
  assert.equal(fs.existsSync(state), false);
  install('--provider', 'codex');
  const cfg = () => JSON.parse(fs.readFileSync(path.join(state, 'config.json'), 'utf8'));
  assert.equal(String(cfg().CUFF_CLAUDE), '0');
  assert.equal(String(cfg().CUFF_CODEX), '1');
  assert.equal(cfg().CUFF_MCP_URL, undefined);
  assert.equal(fs.existsSync(path.join(state, 'codex-marketplace')), false);
  assert.match(install(), /codex-cli/);
});

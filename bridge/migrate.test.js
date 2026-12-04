'use strict';
// migrate-from-claude-watch.js moves an install made before the rename to the Cuff Code names. These
// tests work in throwaway home folders only (--home / the home option), on free ports, with the
// Claude background services and PowerShell stood in for: nothing of the real ~/.claude-watch, the
// real bridge, the real firewall or the real scheduled tasks is read or touched.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { migrate, rewriteConfig, rewritePaths, OLD_RULE, NEW_RULE, OLD_TASK, NEW_TASK } = require('./migrate-from-claude-watch.js');
const { legacyState, stateDir, pendingNotice } = require('./legacy-state.js');

const MIGRATE = path.join(__dirname, 'migrate-from-claude-watch.js');
const BRIDGE = path.join(__dirname, 'bridge.js');
const START = path.join(__dirname, 'start.js');

const freePort = () => new Promise((resolve) => {
  const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const quiet = { log: () => {} };
const noClaude = () => ({ up: [], unreadable: [] });

// A made-up home with an install from before the rename in it.
async function legacyHome(extra = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-migrate-'));
  const old = path.join(home, '.claude-watch');
  fs.mkdirSync(path.join(old, 'accounts', 'work'), { recursive: true });
  fs.mkdirSync(path.join(old, 'runs'), { recursive: true });
  const port = await freePort();
  const stt = await freePort();
  const jsonPath = (p) => JSON.stringify(p).slice(1, -1);
  fs.writeFileSync(path.join(old, 'config.json'), JSON.stringify({
    CLAUDE_WATCH_PORT: String(port), CLAUDE_WATCH_STT_PORT: String(stt), CLAUDE_WATCH_HOST: '0.0.0.0', CLAUDE_WATCH_RC_PREFIX: 'Watch: ',
    CLAUDE_WATCH_ACCOUNTS: path.join(old, 'accounts', 'extra') + ';' + path.join(home, 'elsewhere'), node: process.execPath,
    ...(extra.config || {}),
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(old, 'token'), 'a'.repeat(32));
  fs.writeFileSync(path.join(old, 'accounts', 'work', '.credentials.json'), '{}');
  fs.writeFileSync(path.join(old, 'rc.json'), JSON.stringify({ '11111111-1111-4111-8111-111111111111': { short: 'ab12', project: 'p', cwd: home, dir: path.join(old, 'accounts', 'work') } }));
  fs.writeFileSync(path.join(old, 'runs.json'), JSON.stringify({ runs: { x: { out: path.join(old, 'runs', 'a.out'), err: path.join(old, 'runs', 'a.err') } }, cut: {} }));
  fs.writeFileSync(path.join(old, 'titles.json'), JSON.stringify({ title: 'mentions ' + jsonPath(path.join(old, 'x')) })); // not a file it rewrites
  return { home, old, now: path.join(home, '.cuffcode'), port, stt, cleanup: () => fs.rmSync(home, { recursive: true, force: true }) };
}
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const readJ = (...p) => JSON.parse(read(...p));
const go = (h, opts = {}, deps = {}) => migrate({ home: h.home, env: {}, ...opts, deps: { ...quiet, claudeSessions: noClaude, platform: 'linux', ...deps } });

test('the folder is moved, the old name leads to it, and what holds paths is rewritten', async () => {
  const h = await legacyHome();
  try {
    const r = await go(h);
    assert.strictEqual(r.ok, true, r.refused);
    assert.ok(fs.existsSync(path.join(h.now, 'token')));
    assert.strictEqual(read(h.now, 'token'), 'a'.repeat(32));
    // The old name is a link to the new folder: a path saved by Claude Code still works.
    assert.ok(fs.lstatSync(h.old).isSymbolicLink());
    assert.strictEqual(fs.realpathSync(h.old).toLowerCase(), fs.realpathSync(h.now).toLowerCase());
    assert.ok(fs.existsSync(path.join(h.old, 'accounts', 'work', '.credentials.json')));
    // config.json: keys and paths.
    const cfg = readJ(h.now, 'config.json');
    assert.strictEqual(cfg.CUFF_PORT, String(h.port));
    assert.strictEqual(cfg.CUFF_HOST, '0.0.0.0');
    assert.strictEqual(cfg.CUFF_RC_PREFIX, 'Watch: ');
    assert.strictEqual(cfg.node, process.execPath);
    assert.ok(!Object.keys(cfg).some((k) => /^CLAUDE_WATCH_/.test(k)));
    assert.strictEqual(cfg.CUFF_ACCOUNTS, path.join(h.home, '.cuffcode', 'accounts', 'extra') + ';' + path.join(h.home, 'elsewhere'));
    // The files the bridge writes absolute paths into.
    const rc = Object.values(readJ(h.now, 'rc.json'))[0];
    assert.strictEqual(rc.dir, path.join(h.home, '.cuffcode', 'accounts', 'work'));
    assert.strictEqual(rc.cwd, h.home);
    const runs = readJ(h.now, 'runs.json');
    assert.strictEqual(runs.runs.x.out, path.join(h.home, '.cuffcode', 'runs', 'a.out'));
    // Other files are not looked at, and the first copy of what changed is kept.
    assert.ok(read(h.now, 'titles.json').includes('.claude-watch'));
    assert.ok(read(h.now, 'migrate-backup', 'config.json').includes('CLAUDE_WATCH_PORT'));
    assert.ok(read(h.now, 'migrate-backup', 'rc.json').includes('.claude-watch'));
  } finally { h.cleanup(); }
});

test('run again, it has nothing to do, and it keeps the first backup', async () => {
  const h = await legacyHome();
  try {
    assert.strictEqual((await go(h)).ok, true);
    const lines = [];
    const r = await go(h, {}, { log: (m) => lines.push(m) });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.done, []);
    assert.ok(lines.some((l) => /Nothing to do/.test(l)), lines.join('\n'));
    assert.ok(read(h.now, 'migrate-backup', 'config.json').includes('CLAUDE_WATCH_PORT'));
    assert.strictEqual(legacyState(h.home).status, 'linked');
  } finally { h.cleanup(); }
});

test('a dry run lists the steps and changes nothing', async () => {
  const h = await legacyHome();
  try {
    const before = read(h.old, 'config.json');
    const lines = [];
    const r = await go(h, { dryRun: true }, { log: (m) => lines.push(m) });
    assert.strictEqual(r.ok, true);
    const text = lines.join('\n');
    assert.match(text, /would: move .*\.claude-watch to .*\.cuffcode/);
    assert.match(text, /would: leave a link/);
    assert.match(text, /would: rewrite config\.json/);
    assert.match(text, /would: rewrite rc\.json/);
    assert.ok(!fs.lstatSync(h.old).isSymbolicLink());
    assert.ok(!fs.existsSync(h.now));
    assert.strictEqual(read(h.old, 'config.json'), before);
  } finally { h.cleanup(); }
});

test('it refuses while the bridge runs (bridge.pid names a live process), and changes nothing', async () => {
  const h = await legacyHome();
  try {
    fs.writeFileSync(path.join(h.old, 'bridge.pid'), String(process.pid));
    const r = await go(h);
    assert.strictEqual(r.ok, false);
    assert.match(r.refused, /the bridge is running/);
    assert.ok(!fs.existsSync(h.now));
    assert.ok(!fs.lstatSync(h.old).isSymbolicLink());
    assert.ok(read(h.old, 'config.json').includes('CLAUDE_WATCH_PORT'));
  } finally { h.cleanup(); }
});

test('a stale bridge.pid (no such process) does not stop it', async () => {
  const h = await legacyHome();
  try {
    fs.writeFileSync(path.join(h.old, 'bridge.pid'), '2147483000');
    assert.strictEqual((await go(h, {}, { pidAlive: () => false })).ok, true);
  } finally { h.cleanup(); }
});

test('it refuses while something answers on the bridge\'s port or the speech server\'s port', async () => {
  for (const which of ['port', 'stt']) {
    const h = await legacyHome();
    const server = net.createServer((s) => s.destroy());
    await new Promise((r) => server.listen(h[which], '127.0.0.1', r));
    try {
      const r = await go(h);
      assert.strictEqual(r.ok, false, which);
      assert.match(r.refused, which === 'port' ? /answers on port/ : /speech server is running/);
      assert.ok(!fs.existsSync(h.now));
    } finally { await new Promise((r) => server.close(r)); h.cleanup(); }
  }
});

test('it refuses while a Claude background session is up, or when it cannot ask', async () => {
  const h = await legacyHome();
  try {
    let r = await go(h, {}, { claudeSessions: (dirs) => ({ up: [{ dir: dirs[1], id: 'ab12', name: 'a chat' }], unreadable: [] }) });
    assert.strictEqual(r.ok, false);
    assert.match(r.refused, /a Claude background session is up/);
    r = await go(h, {}, { claudeSessions: (dirs) => ({ up: [], unreadable: [{ dir: dirs[0], why: 'no answer' }] }) });
    assert.strictEqual(r.ok, false);
    assert.match(r.refused, /could not ask/);
    assert.ok(!fs.existsSync(h.now));
    // It asks the base login folder and each account folder, with the new setting names in the old config.
    let asked = null;
    r = await go(h, {}, { claudeSessions: (dirs, o) => { asked = { dirs, bin: o.bin }; return noClaude(); } });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(asked.dirs.slice(0, 2), [path.join(h.home, '.claude'), path.join(h.old, 'accounts', 'work')]);
    assert.strictEqual(asked.bin, 'claude');
  } finally { h.cleanup(); }
  const g = await legacyHome();
  try {
    const r = await go(g, { skipClaudeCheck: true }, { claudeSessions: () => { throw new Error('must not ask'); } });
    assert.strictEqual(r.ok, true);
  } finally { g.cleanup(); }
});

test('two real folders are never merged', async () => {
  const h = await legacyHome();
  try {
    fs.mkdirSync(h.now);
    const r = await go(h);
    assert.strictEqual(r.ok, false);
    assert.match(r.refused, /both .* exist/);
    assert.strictEqual(legacyState(h.home).status, 'conflict');
    assert.ok(read(h.old, 'config.json').includes('CLAUDE_WATCH_PORT'));
  } finally { h.cleanup(); }
});

test('an old name that is a link to somewhere else is not touched', async () => {
  const h = await legacyHome();
  try {
    const elsewhere = path.join(h.home, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.renameSync(h.old, h.now);
    fs.symlinkSync(elsewhere, h.old, process.platform === 'win32' ? 'junction' : 'dir');
    const r = await go(h);
    assert.strictEqual(r.ok, false);
    assert.match(r.refused, /link to something other/);
  } finally { h.cleanup(); }
});

test('nothing to migrate on a fresh computer', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-migrate-'));
  try {
    const lines = [];
    const r = await migrate({ home, env: {}, deps: { log: (m) => lines.push(m), claudeSessions: noClaude, platform: 'linux' } });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.done, []);
    assert.ok(lines.some((l) => /nothing to migrate|Nothing to do/i.test(l)));
    assert.ok(!fs.existsSync(path.join(home, '.cuffcode')) && !fs.existsSync(path.join(home, '.claude-watch')));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

// --- Windows: the firewall rule and the logon task (PowerShell stood in for) ---

function fakePowerShell(probe) {
  const calls = [];
  const runner = (cmd, args, o) => {
    calls.push({ cmd, script: args[args.length - 1], env: o.env });
    const script = args[args.length - 1];
    if (/ConvertTo-Json/.test(script)) return { code: 0, stdout: JSON.stringify(probe) + '\n', stderr: '' };
    return { code: probe.failRename ? 1 : 0, stdout: '', stderr: probe.failRename ? 'Access is denied' : '' };
  };
  return { calls, runner };
}

test('Windows: as an administrator it renames the firewall rule and the logon task', async () => {
  const h = await legacyHome();
  try {
    const ps = fakePowerShell({ admin: true, rulesOld: [OLD_RULE], rulesNew: [], taskOld: true, taskNew: false });
    const r = await go(h, {}, { platform: 'win32', run: ps.runner });
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(r.manual, []);
    const renames = ps.calls.filter((c) => !/ConvertTo-Json/.test(c.script));
    assert.strictEqual(renames.length, 2);
    assert.match(renames[0].script, /Set-NetFirewallRule/);
    assert.match(renames[1].script, /Export-ScheduledTask[\s\S]*Register-ScheduledTask[\s\S]*Unregister-ScheduledTask/);
    // The names go in as environment variables, not into the script.
    assert.strictEqual(renames[0].env.CUFF_OLD_RULE, OLD_RULE);
    assert.strictEqual(renames[0].env.CUFF_NEW_RULE, NEW_RULE);
    assert.strictEqual(renames[1].env.CUFF_OLD_TASK, OLD_TASK);
    assert.strictEqual(renames[1].env.CUFF_NEW_TASK, NEW_TASK);
    assert.ok(!renames[0].script.includes('Claude Watch'));
  } finally { h.cleanup(); }
});

test('Windows: without an administrator the rule is not skipped quietly: it is listed to do by hand', async () => {
  const h = await legacyHome();
  try {
    const ps = fakePowerShell({ admin: false, rulesOld: [OLD_RULE], rulesNew: [], taskOld: false, taskNew: false });
    const lines = [];
    const r = await go(h, {}, { platform: 'win32', run: ps.runner, log: (m) => lines.push(m) });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.manual.length, 1);
    assert.match(r.manual[0], /needs an administrator/);
    assert.ok(r.manual[0].includes(`Set-NetFirewallRule -DisplayName "${OLD_RULE}" -NewDisplayName "${NEW_RULE}"`));
    assert.ok(lines.join('\n').includes('Still to do by hand'));
    assert.strictEqual(ps.calls.filter((c) => !/ConvertTo-Json/.test(c.script)).length, 0, 'it must not try without the right');
  } finally { h.cleanup(); }
});

test('Windows: a task that cannot be renamed is reported with the way to do it by hand', async () => {
  const h = await legacyHome();
  try {
    const ps = fakePowerShell({ admin: false, rulesOld: [], rulesNew: [], taskOld: true, taskNew: false, failRename: true });
    const r = await go(h, {}, { platform: 'win32', run: ps.runner });
    assert.strictEqual(r.manual.length, 1);
    assert.match(r.manual[0], /Could not rename the logon task/);
    assert.match(r.manual[0], /needs an administrator/);
  } finally { h.cleanup(); }
});

test('Windows: nothing to rename, nothing asked; a dry run does not rename', async () => {
  const h = await legacyHome();
  try {
    const none = fakePowerShell({ admin: false, rulesOld: [], rulesNew: [NEW_RULE], taskOld: false, taskNew: true });
    const r = await go(h, { dryRun: true }, { platform: 'win32', run: none.runner });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(none.calls.length, 1, 'only the read');
    const both = fakePowerShell({ admin: true, rulesOld: [OLD_RULE], rulesNew: [], taskOld: true, taskNew: false });
    const lines = [];
    await go(h, { dryRun: true }, { platform: 'win32', run: both.runner, log: (m) => lines.push(m) });
    assert.strictEqual(both.calls.length, 1);
    assert.match(lines.join('\n'), /would: rename the firewall rule/);
    assert.match(lines.join('\n'), /would: rename the logon task/);
  } finally { h.cleanup(); }
});

test('Windows: a firewall query that fails is reported, not skipped', async () => {
  const h = await legacyHome();
  try {
    const r = await go(h, {}, { platform: 'win32', run: () => ({ code: 1, stdout: '', stderr: 'boom' }) });
    assert.strictEqual(r.ok, true);
    assert.match(r.manual[0], /Could not look at the firewall rule/);
  } finally { h.cleanup(); }
});

test('Windows: a rule made by hand with a name that starts like ours is renamed with the same ending', async () => {
  const h = await legacyHome();
  try {
    const ps = fakePowerShell({ admin: true, rulesOld: ['Claude Watch bridge', OLD_RULE], rulesNew: [NEW_RULE], taskOld: false, taskNew: false });
    const r = await go(h, {}, { platform: 'win32', run: ps.runner });
    const renames = ps.calls.filter((c) => !/ConvertTo-Json/.test(c.script));
    assert.strictEqual(renames.length, 1, 'the "(LAN)" one would collide with a new rule that is already there');
    assert.strictEqual(renames[0].env.CUFF_OLD_RULE, 'Claude Watch bridge');
    assert.strictEqual(renames[0].env.CUFF_NEW_RULE, 'Cuff Code bridge');
    assert.strictEqual(r.manual.length, 1);
    assert.match(r.manual[0], /Both the firewall rules/);
  } finally { h.cleanup(); }
});

test('--skip-windows-names asks PowerShell nothing', async () => {
  const h = await legacyHome();
  try {
    const ps = fakePowerShell({ admin: true, rulesOld: [OLD_RULE], rulesNew: [], taskOld: true, taskNew: false });
    assert.strictEqual((await go(h, { skipWindowsNames: true }, { platform: 'win32', run: ps.runner })).ok, true);
    assert.strictEqual(ps.calls.length, 0);
  } finally { h.cleanup(); }
});

// --- what is rewritten ---

test('rewriteConfig renames the keys, lets an existing new key win, keeps layout and the BOM', () => {
  const next = rewriteConfig('\uFEFF{\r\n  "CLAUDE_WATCH_PORT": "9000",\r\n  "CUFF_HOST": "new",\r\n  "CLAUDE_WATCH_HOST": "old",\r\n  "CLAUDE_WATCH_STATE_DIR": "C:\\\\Users\\\\a\\\\.claude-watch\\\\x",\r\n  "node": "n"\r\n}\r\n');
  assert.ok(next.startsWith('\uFEFF'));
  assert.ok(next.includes('\r\n  "CUFF_PORT": "9000"'));
  const o = JSON.parse(next.slice(1));
  assert.deepStrictEqual(Object.keys(o), ['CUFF_PORT', 'CUFF_HOST', 'CUFF_STATE_DIR', 'node']);
  assert.strictEqual(o.CUFF_HOST, 'new');
  assert.strictEqual(o.CUFF_STATE_DIR, 'C:\\Users\\a\\.cuffcode\\x');
  assert.ok(next.endsWith('}\r\n'));
  assert.strictEqual(rewriteConfig('{"CUFF_PORT":"1"}'), null, 'nothing to change');
  assert.strictEqual(rewriteConfig('not json'), null);
  assert.strictEqual(rewriteConfig('[1]'), null);
  assert.strictEqual(rewriteConfig('{"CLAUDE_WATCH_PORT":"1"}'), '{"CUFF_PORT":"1"}');
});

test('only whole path folders called .claude-watch are rewritten', () => {
  assert.strictEqual(rewritePaths('C:\\\\Users\\\\a\\\\.claude-watch\\\\accounts\\\\w'), 'C:\\\\Users\\\\a\\\\.cuffcode\\\\accounts\\\\w');
  assert.strictEqual(rewritePaths('/home/a/.claude-watch/accounts'), '/home/a/.cuffcode/accounts');
  assert.strictEqual(rewritePaths('"/home/a/.claude-watch"'), '"/home/a/.cuffcode"');
  assert.strictEqual(rewritePaths('/home/a/.claude-watcher/x /home/a/x.claude-watch/y .claude-watch'), '/home/a/.claude-watcher/x /home/a/x.claude-watch/y .claude-watch');
});

// --- the command, and what the other programs say about an install not yet moved ---

const exec = (file, args, env) => new Promise((resolve) => {
  execFile(process.execPath, [file, ...args], { env: { ...process.env, ...env }, timeout: 60000, windowsHide: true }, (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout, stderr }));
});
const homeEnv = (home, extra = {}) => ({ HOME: home, USERPROFILE: home, CUFF_STATE_DIR: '', CLAUDE_WATCH_STATE_DIR: '', ...extra });

test('the command: --dry-run, then the real run in a made-up home', async () => {
  const h = await legacyHome();
  try {
    let r = await exec(MIGRATE, ['--home', h.home, '--dry-run', '--skip-claude-check', '--skip-windows-names']);
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /would: move/);
    assert.ok(!fs.existsSync(h.now));
    r = await exec(MIGRATE, ['--home', h.home, '--skip-claude-check', '--skip-windows-names']);
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /done:  moved/);
    assert.match(r.stdout, /Start the bridge/);
    assert.ok(fs.existsSync(path.join(h.now, 'token')));
    r = await exec(MIGRATE, ['--home', h.home, '--skip-claude-check', '--skip-windows-names']);
    assert.strictEqual(r.code, 0);
    assert.match(r.stdout, /Nothing to do/);
    r = await exec(MIGRATE, ['--bogus']);
    assert.strictEqual(r.code, 1);
    assert.match(r.stderr, /Unknown option/);
  } finally { h.cleanup(); }
});

test('the bridge will not start a fresh install next to an old one, and says what to run', async () => {
  const h = await legacyHome();
  try {
    const r = await exec(BRIDGE, [], homeEnv(h.home, { CUFF_PORT: String(await freePort()) }));
    assert.strictEqual(r.code, 1);
    assert.match(r.stderr, /still in .*\.claude-watch/);
    assert.match(r.stderr, /migrate-from-claude-watch\.js/);
    assert.ok(!fs.existsSync(h.now), 'no fresh state folder is made');
    const s = await exec(START, [], homeEnv(h.home, { CUFF_PORT: String(await freePort()) }));
    assert.match(s.stdout, /migrate-from-claude-watch\.js/);
    assert.ok(!fs.existsSync(h.now));
  } finally { h.cleanup(); }
});

test('legacyState, stateDir and pendingNotice', async () => {
  const h = await legacyHome();
  try {
    assert.strictEqual(legacyState(h.home).status, 'pending');
    assert.strictEqual(stateDir({}, h.home), h.old, 'until it is moved, the old folder is where the files are');
    assert.match(pendingNotice({}, h.home), /migrate-from-claude-watch\.js/);
    assert.strictEqual(pendingNotice({ CUFF_STATE_DIR: '/somewhere' }, h.home), null, 'your own folder is yours');
    assert.strictEqual(stateDir({ CUFF_STATE_DIR: '/somewhere' }, h.home), '/somewhere');
    assert.strictEqual((await go(h)).ok, true);
    assert.strictEqual(legacyState(h.home).status, 'linked');
    assert.strictEqual(stateDir({}, h.home), h.now);
    assert.strictEqual(pendingNotice({}, h.home), null);
  } finally { h.cleanup(); }
});

// --- restart-sessions.js --migrate: the same cutover, with the services stopped and restarted around it ---
// `claude` is a program that does not exist here, so no real service is asked or stopped, and --no-bridge
// leaves the bridge out; the firewall and logon task are left alone (--skip-windows-names).

const RESTART = path.join(__dirname, 'restart-sessions.js');
const restartEnv = (h) => homeEnv(h.home, { CUFF_CLAUDE_BIN: path.join(h.home, 'no-such-claude') });

test('restart-sessions --migrate --dry-run lists the migration and moves nothing', async () => {
  const h = await legacyHome();
  try {
    const r = await exec(RESTART, ['--migrate', '--dry-run', '--no-bridge', '--skip-windows-names'], restartEnv(h));
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /migration: the old folder would be moved/);
    assert.match(r.stdout, /would: move .*\.claude-watch to .*\.cuffcode/);
    assert.match(r.stdout, /would: rewrite config\.json/);
    assert.match(r.stdout, /dry run: nothing stopped/);
    assert.ok(!fs.existsSync(h.now));
    assert.ok(!fs.existsSync(path.join(h.home, 'cuff-code-migration.log')));
  } finally { h.cleanup(); }
});

test('restart-sessions --migrate stops what it started, moves the folder and keeps its log', async () => {
  const h = await legacyHome();
  try {
    const r = await exec(RESTART, ['--migrate', '--now', '--no-bridge', '--skip-windows-names'], restartEnv(h));
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /done:  moved/);
    assert.match(r.stdout, /migration done: the login folders are now under .*\.cuffcode/);
    assert.ok(fs.existsSync(path.join(h.now, 'token')));
    assert.ok(fs.lstatSync(h.old).isSymbolicLink());
    assert.ok(read(h.now, 'config.json').includes('CUFF_PORT'));
    assert.match(read(h.now, 'restart-sessions.log'), /migration done/);
  } finally { h.cleanup(); }
});

test('restart-sessions --migrate does not move the folder while the bridge runs, and says so', async () => {
  const h = await legacyHome();
  try {
    fs.writeFileSync(path.join(h.old, 'bridge.pid'), String(process.pid)); // --no-bridge: it does not stop it
    const r = await exec(RESTART, ['--migrate', '--now', '--no-bridge', '--skip-windows-names'], restartEnv(h));
    assert.match(r.stdout, /the bridge is running/);
    assert.match(r.stdout, /the migration did not run, so nothing was moved/);
    assert.ok(!fs.existsSync(h.now));
    assert.ok(read(h.old, 'config.json').includes('CLAUDE_WATCH_PORT'));
  } finally { h.cleanup(); }
});

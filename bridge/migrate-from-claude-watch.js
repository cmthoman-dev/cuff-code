#!/usr/bin/env node
// Moves an install made before the rename (Claude Watch) over to Cuff Code. A deliberate cutover, run
// by you, never by the bridge: moving the folder under running sessions would break them.
//
//   node bridge/migrate-from-claude-watch.js              do it
//   node bridge/migrate-from-claude-watch.js --dry-run    only list what it would do (changes nothing)
//   node bridge/migrate-from-claude-watch.js --skip-claude-check   do not ask Claude's background services
//   node bridge/migrate-from-claude-watch.js --skip-windows-names   leave the firewall rule and logon task alone
//   node bridge/migrate-from-claude-watch.js --home DIR   another home folder (for trying it out)
//
// What it does, in this order, and only what is still to do (run it again and it says "nothing to do"):
//   1. Refuses unless the bridge, the speech server and Claude's background sessions are stopped
//      (bridge.pid, the bridge's and the speech server's ports, `claude agents`). Nothing changes first.
//   2. Moves ~/.claude-watch to ~/.cuffcode (one rename: it is all or nothing).
//   3. Leaves a link at ~/.claude-watch to ~/.cuffcode (a directory junction on Windows, a symbolic
//      link elsewhere), so that paths saved elsewhere keep working: the login folders Claude Code
//      saved for its background sessions (CLAUDE_CONFIG_DIR=~/.claude-watch/accounts/<name>), a
//      scheduled task, the plugin's settings.
//   4. Rewrites, in ~/.cuffcode, config.json (CLAUDE_WATCH_* keys become CUFF_*, and paths through
//      ~/.claude-watch become ~/.cuffcode) and the paths in rc.json, runs.json, worker-hooks.json and
//      private-browser.cmd, which are the files the bridge writes absolute paths into. The first copy
//      of each file it changes is kept in ~/.cuffcode/migrate-backup/.
//   5. Windows: renames the firewall rule "Claude Watch bridge (LAN)" to "Cuff Code bridge (LAN)" and
//      the logon task "Claude Watch bridge" to "Cuff Code bridge", if you have them. The rule needs an
//      administrator: without one it says so and prints the command, it does not skip it quietly.
// It does not touch your login folders' contents, your sessions, or the bridge's other files.
'use strict';
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { legacyState, OLD_DIR_NAME, NEW_DIR_NAME } = require('./legacy-state');

const OLD_RULE = 'Claude Watch bridge (LAN)';
const NEW_RULE = 'Cuff Code bridge (LAN)';
const OLD_TASK = 'Claude Watch bridge';
const NEW_TASK = 'Cuff Code bridge';
// The files the bridge writes absolute paths into (found in bridge.js: the login folder of each
// background chat in rc.json, the output files of each run in runs.json, the hook command in
// worker-hooks.json, the sign-in launcher), besides config.json.
const PATH_FILES = ['rc.json', 'runs.json', 'worker-hooks.json', 'private-browser.cmd'];
const BACKUP_DIR = 'migrate-backup';

// A path segment ".claude-watch" between separators (in JSON the separator is "\\" or "/").
const SEGMENT = /(?<=[\\/])\.claude-watch(?=[\\/"'\s;,]|$)/gi;
const rewritePaths = (text) => text.replace(SEGMENT, NEW_DIR_NAME);

// config.json: the keys CLAUDE_WATCH_* become CUFF_* (a CUFF_ key that is already there wins) and
// the paths in its values move to the new folder. Returns the new text, or null when nothing changes
// (or the file is not a JSON object: it is left alone).
function rewriteConfig(text) {
  const bom = text.charCodeAt(0) === 0xFEFF ? '﻿' : '';
  const body = text.slice(bom.length);
  let obj;
  try { obj = JSON.parse(body); } catch { return null; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const nk = k.replace(/^CLAUDE_WATCH_/, 'CUFF_');
    if (nk !== k && Object.prototype.hasOwnProperty.call(obj, nk)) continue;
    out[nk] = typeof v === 'string' ? rewritePaths(v) : v;
  }
  let json = JSON.stringify(out, null, body.includes('\n') ? 2 : 0);
  if (body.includes('\r\n')) json = json.replace(/\r?\n/g, '\r\n');
  if (/\r?\n$/.test(body)) json += body.endsWith('\r\n') ? '\r\n' : '\n';
  const next = bom + json;
  return next === text ? null : next;
}

const sameFile = (a, b) => {
  try { return fs.realpathSync(a).toLowerCase() === fs.realpathSync(b).toLowerCase(); } catch { return false; }
};
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const readJson = (f) => { try { return JSON.parse((readText(f) || '').replace(/^﻿/, '')); } catch { return {}; } };

function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect(port, host);
    s.setTimeout(1000);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 60_000, ...opts });
  return { code: r.status === null ? -1 : r.status, stdout: r.stdout || '', stderr: (r.stderr || '') + (r.error ? String(r.error.message) : ''), missing: !!(r.error && r.error.code === 'ENOENT') };
}

// The background sessions that are up in each login folder, as restart-sessions.js lists them.
// Returns { up: [{dir, id, name}], unreadable: [{dir, why}] }; a computer without `claude` has none.
function claudeSessions(dirs, { bin, baseConfig, env, run: runner }) {
  const up = [];
  const unreadable = [];
  for (const dir of dirs) {
    const e = dir === baseConfig ? { ...env } : { ...env, CLAUDE_CONFIG_DIR: dir };
    const r = runner(bin, ['agents', '--json', '--all'], { env: e, timeout: 30_000, cwd: os.homedir() });
    if (r.missing) return { up: [], unreadable: [], missing: true };
    let list;
    try { list = JSON.parse(r.stdout); } catch { unreadable.push({ dir, why: (r.stderr || r.stdout).trim().slice(0, 160) }); continue; }
    for (const a of Array.isArray(list) ? list : []) {
      if (a && a.kind !== 'interactive' && a.sessionId && a.pid && a.status) up.push({ dir, id: a.id || a.sessionId, name: a.name || '' });
    }
  }
  return { up, unreadable };
}

// PowerShell, for the two Windows names. The names go in as environment variables, never into the
// script text.
const PS = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command'];
const PS_PROBE = [
  "$ErrorActionPreference = 'Stop'",
  '$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
  'function RuleNames($p) { try { @(Get-NetFirewallRule -DisplayName ($p + "*") -ErrorAction Stop | ForEach-Object { [string]$_.DisplayName }) } catch { @() } }',
  'function HasTask($n) { [bool](Get-ScheduledTask -TaskName $n -ErrorAction SilentlyContinue) }',
  '[pscustomobject]@{ admin = [bool]$admin; rulesOld = @(RuleNames $env:CUFF_OLD_RULE_PREFIX); rulesNew = @(RuleNames $env:CUFF_NEW_RULE_PREFIX); taskOld = [bool](HasTask $env:CUFF_OLD_TASK); taskNew = [bool](HasTask $env:CUFF_NEW_TASK) } | ConvertTo-Json -Compress',
].join('; ');
const PS_RENAME_RULE = "$ErrorActionPreference = 'Stop'; Set-NetFirewallRule -DisplayName $env:CUFF_OLD_RULE -NewDisplayName $env:CUFF_NEW_RULE";
const OLD_RULE_PREFIX = 'Claude Watch bridge'; // the installer's "(LAN)" rule, and one made by hand with a name like it
const NEW_RULE_PREFIX = 'Cuff Code bridge';
const newRuleName = (n) => NEW_RULE_PREFIX + n.slice(OLD_RULE_PREFIX.length);
const PS_RENAME_TASK = [
  "$ErrorActionPreference = 'Stop'",
  '$xml = Export-ScheduledTask -TaskName $env:CUFF_OLD_TASK | Out-String',
  "$xml = $xml -replace '\\.claude-watch', '.cuffcode'",
  'Register-ScheduledTask -TaskName $env:CUFF_NEW_TASK -Xml $xml | Out-Null',
  'Unregister-ScheduledTask -TaskName $env:CUFF_OLD_TASK -Confirm:$false',
].join('; ');
const manualRule = (n) => `administrator PowerShell: Set-NetFirewallRule -DisplayName "${n}" -NewDisplayName "${newRuleName(n)}"`;

// Does everything, or says why it will not. Returns { ok, refused, done: [], todo: [], manual: [] }:
// [done] what was (or, in a dry run, would be) done, [manual] what you still have to do by hand.
//   opts: home, dryRun, skipClaudeCheck (also: the caller has stopped them itself), env,
//         deps: { platform, run, claudeSessions, portInUse, pidAlive, log }
async function migrate(opts = {}) {
  const env = opts.env || process.env;
  const home = path.resolve(opts.home || os.homedir());
  const dry = !!opts.dryRun;
  const d = {
    platform: process.platform, run, claudeSessions, portInUse, pidAlive, log: (m) => console.log(m),
    ...(opts.deps || {}),
  };
  const result = { ok: true, refused: null, done: [], manual: [] };
  const say = (m) => d.log(m);
  const did = (m) => { result.done.push(m); say((dry ? 'would: ' : 'done:  ') + m); };
  const refuse = (m) => { result.ok = false; result.refused = m; say('Not done: ' + m); return result; };

  const st = legacyState(home);
  const { oldDir, newDir } = st;
  if (st.status === 'conflict') {
    return refuse(`both ${oldDir} and ${newDir} exist as folders. Nothing is merged: look at what is in ${newDir} (a bridge started before the migration makes one); if it holds nothing you want, delete it and run this again.`);
  }
  if (st.status === 'linked' && !sameFile(oldDir, newDir)) {
    return refuse(`${oldDir} is a link to something other than ${newDir}. Look at where it points (and remove the link if it is stale), then run this again.`);
  }
  if (st.status === 'linked' && !fs.existsSync(newDir)) {
    return refuse(`${oldDir} is a link, but ${newDir} is not there.`);
  }
  if (st.status === 'none' && !fs.existsSync(newDir)) {
    say('There is no Claude Watch folder (' + oldDir + ') and no Cuff Code folder yet: nothing to migrate.');
    // The Windows names can still be there from an install whose folder is gone.
  }

  const stateNow = st.status === 'pending' ? oldDir : newDir; // where the files are right now
  const config = { ...readJson(path.join(stateNow, 'config.json')) };
  const setting = (name) => env['CUFF_' + name] || env['CLAUDE_WATCH_' + name] || config['CUFF_' + name] || config['CLAUDE_WATCH_' + name];

  // What there is to do.
  const moveFolder = st.status === 'pending';
  const files = []; // { name, text, next }
  const cfgText = readText(path.join(stateNow, 'config.json'));
  if (cfgText !== null) { const next = rewriteConfig(cfgText); if (next !== null) files.push({ name: 'config.json', text: cfgText, next }); }
  for (const name of PATH_FILES) {
    const text = readText(path.join(stateNow, name));
    if (text === null) continue;
    const next = rewritePaths(text);
    if (next !== text) files.push({ name, text, next });
  }
  const changesFolder = moveFolder || files.length > 0;

  // The Windows names (read only here; renamed below).
  let win = null;
  if (d.platform === 'win32' && !opts.skipWindowsNames) {
    const r = d.run('powershell.exe', [...PS, PS_PROBE], { env: { ...env, CUFF_OLD_RULE_PREFIX: OLD_RULE_PREFIX, CUFF_NEW_RULE_PREFIX: NEW_RULE_PREFIX, CUFF_OLD_TASK: OLD_TASK, CUFF_NEW_TASK: NEW_TASK } });
    try { win = JSON.parse(r.stdout.trim().split(/\r?\n/).pop()); } catch { win = null; }
    if (!win) {
      result.manual.push(`Could not look at the firewall rule and logon task (${(r.stderr || r.stdout).trim().slice(0, 150) || 'no answer'}). If you made "${OLD_RULE}" or "${OLD_TASK}", rename them yourself: ${manualRule(OLD_RULE)}; and make the logon task again from docs/SETUP.md under its new name.`);
    }
  }

  // Stopped? Only asked when the folder is going to change.
  if (changesFolder && !opts.skipRunningCheck) {
    const why = [];
    let bridgePid = 0;
    try { bridgePid = Number(fs.readFileSync(path.join(stateNow, 'bridge.pid'), 'utf8').trim()); } catch {}
    if (Number.isInteger(bridgePid) && bridgePid > 0 && d.pidAlive(bridgePid)) why.push(`the bridge is running (process ${bridgePid}, from bridge.pid): stop it with  node bridge/start.js --stop  (if that process is not the bridge, delete ${path.join(stateNow, 'bridge.pid')})`);
    const port = Number(setting('PORT') || 8477);
    const host = setting('HOST');
    if (await d.portInUse(port)) why.push(`something answers on port ${port}: the bridge, or another program: stop it`);
    else if (host && host !== '0.0.0.0' && host !== '127.0.0.1' && await d.portInUse(port, host)) why.push(`something answers on ${host}:${port}: the bridge, or another program: stop it`);
    const sttPort = Number(setting('STT_PORT') || 8791);
    if (await d.portInUse(sttPort)) why.push(`the speech server is running (port ${sttPort}): it keeps a log in the folder; stop the bridge (it stops the server) or the server`);
    if (!opts.skipClaudeCheck) {
      const baseConfig = path.resolve(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'));
      const dirs = [baseConfig];
      try {
        for (const n of fs.readdirSync(path.join(stateNow, 'accounts')).sort()) {
          if (n.startsWith('.') || /\.(lock|tmp|temp|bak|old|backup)$/i.test(n)) continue;
          const dir = path.join(stateNow, 'accounts', n);
          try { if (fs.statSync(dir).isDirectory()) dirs.push(dir); } catch {}
        }
      } catch {}
      for (const x of String(setting('ACCOUNTS') || '').split(';').map((s) => s.trim()).filter(Boolean)) dirs.push(path.resolve(x));
      const bin = setting('CLAUDE_BIN') || 'claude';
      const s = d.claudeSessions([...new Set(dirs)], { bin, baseConfig, env, run: d.run });
      for (const u of s.up) why.push(`a Claude background session is up in ${u.dir} (${u.name || u.id}): stop the services with  claude daemon stop --any  in each login folder (or run  node bridge/restart-sessions.js --migrate, which does it for you)`);
      for (const u of s.unreadable) why.push(`could not ask the background service of ${u.dir} what is running${u.why ? ' (' + u.why + ')' : ''}; if you know nothing runs there, add --skip-claude-check`);
    }
    if (why.length) {
      if (!dry) return refuse('it must not run while things use the folder:\n  - ' + why.join('\n  - '));
      say('Right now it would refuse, because:\n  - ' + why.join('\n  - '));
    }
  }

  // 2. The folder.
  if (moveFolder) {
    if (dry) did(`move ${oldDir} to ${newDir}`);
    else {
      try { fs.renameSync(oldDir, newDir); } catch (e) {
        return refuse(`could not move ${oldDir} to ${newDir} (${e.code || e.message}). Something still has the folder open: a running program, or a terminal whose current folder is inside it. Nothing was changed. Stop it and run this again.`);
      }
      did(`moved ${oldDir} to ${newDir}`);
    }
  }
  // 3. The link at the old name.
  if (moveFolder) {
    if (dry) did(`leave a link at ${oldDir} pointing to ${newDir}`);
    else {
      try { fs.symlinkSync(newDir, oldDir, process.platform === 'win32' ? 'junction' : 'dir'); } catch (e) {
        try { fs.renameSync(newDir, oldDir); } catch {}
        return refuse(`could not make the link at ${oldDir} (${e.code || e.message}), so the folder was moved back and nothing changed.`);
      }
      if (!sameFile(oldDir, newDir)) {
        try { fs.rmdirSync(oldDir); } catch {}
        try { fs.renameSync(newDir, oldDir); } catch {}
        return refuse(`the link at ${oldDir} does not lead to ${newDir}, so the folder was moved back and nothing changed.`);
      }
      did(`left a link at ${oldDir} pointing to ${newDir}`);
    }
  }
  // 4. The files.
  for (const f of files) {
    if (dry) { did(`rewrite ${f.name} in ${NEW_DIR_NAME} (${f.name === 'config.json' ? 'CLAUDE_WATCH_* keys to CUFF_*, paths' : 'paths'} from ${OLD_DIR_NAME} to ${NEW_DIR_NAME})`); continue; }
    try {
      const target = path.join(newDir, f.name);
      const backups = path.join(newDir, BACKUP_DIR);
      fs.mkdirSync(backups, { recursive: true });
      const copy = path.join(backups, f.name);
      if (!fs.existsSync(copy)) fs.writeFileSync(copy, f.text);
      fs.writeFileSync(target, f.next);
      did(`rewrote ${f.name} (the old copy is in ${path.join(NEW_DIR_NAME, BACKUP_DIR, f.name)})`);
    } catch (e) {
      result.ok = false;
      result.manual.push(`Could not rewrite ${path.join(newDir, f.name)} (${e.code || e.message}): change ${f.name === 'config.json' ? 'its CLAUDE_WATCH_ keys to CUFF_ and ' : ''}${OLD_DIR_NAME} to ${NEW_DIR_NAME} in it by hand.`);
    }
  }
  // 5. The Windows names.
  if (win) {
    const names = { ...env, CUFF_OLD_TASK: OLD_TASK, CUFF_NEW_TASK: NEW_TASK };
    const taken = new Set((win.rulesNew || []).map((n) => n.toLowerCase()));
    for (const oldName of win.rulesOld || []) {
      const newName = newRuleName(oldName);
      if (taken.has(newName.toLowerCase())) { result.manual.push(`Both the firewall rules "${oldName}" and "${newName}" exist: remove the old one (administrator PowerShell: Remove-NetFirewallRule -DisplayName "${oldName}").`); continue; }
      if (dry) { did(`rename the firewall rule "${oldName}" to "${newName}"${win.admin ? '' : ' (needs an administrator: this window is not one)'}`); continue; }
      if (!win.admin) { result.manual.push(`The firewall rule "${oldName}" needs an administrator to rename, and this window is not one. In an ${manualRule(oldName)}`); continue; }
      const r = d.run('powershell.exe', [...PS, PS_RENAME_RULE], { env: { ...env, CUFF_OLD_RULE: oldName, CUFF_NEW_RULE: newName } });
      if (r.code === 0) did(`renamed the firewall rule "${oldName}" to "${newName}"`);
      else result.manual.push(`Could not rename the firewall rule "${oldName}" (${(r.stderr || r.stdout).trim().slice(0, 150)}). In an ${manualRule(oldName)}`);
    }
    if (win.taskOld && win.taskNew) result.manual.push(`Both the logon tasks "${OLD_TASK}" and "${NEW_TASK}" exist: remove the old one (Unregister-ScheduledTask -TaskName "${OLD_TASK}").`);
    else if (win.taskOld) {
      if (dry) did(`rename the logon task "${OLD_TASK}" to "${NEW_TASK}" (it is made again under the new name)`);
      else {
        const r = d.run('powershell.exe', [...PS, PS_RENAME_TASK], { env: names });
        if (r.code === 0) did(`renamed the logon task "${OLD_TASK}" to "${NEW_TASK}"`);
        else result.manual.push(`Could not rename the logon task "${OLD_TASK}" (${(r.stderr || r.stdout).trim().slice(0, 150)}${/denied|administrator/i.test(r.stderr + r.stdout) ? '; it needs an administrator' : ''}). Remove it (Unregister-ScheduledTask -TaskName "${OLD_TASK}") and make it again from docs/SETUP.md.`);
      }
    }
  }

  if (!result.done.length && !result.manual.length) say('Nothing to do: this install is already on the Cuff Code names.');
  if (result.manual.length) {
    say('\nStill to do by hand:');
    for (const m of result.manual) say('  - ' + m);
  }
  return result;
}

const NEXT_STEPS = [
  'Next:',
  '  1. Start the bridge:  node bridge/start.js',
  '  2. The plugin has a new id: claude plugin uninstall watch-bridge@watch-bridge, then claude plugin marketplace remove watch-bridge,',
  '     then install it again (docs/SETUP.md, "Upgrading from Claude Watch").',
  '  3. If your CLAUDE.md names the line "[Typed by the user on their watch, relayed by the Claude Watch bridge]", change it to the Cuff Code one.',
  '  4. Install the new watch and phone apps (a new package: the old ones must be uninstalled) and pair them again.',
];

async function main(argv = process.argv.slice(2), env = process.env) {
  const homeAt = argv.indexOf('--home');
  const opts = {
    dryRun: argv.includes('--dry-run'),
    skipClaudeCheck: argv.includes('--skip-claude-check'),
    skipWindowsNames: argv.includes('--skip-windows-names'),
    home: homeAt >= 0 ? argv[homeAt + 1] : undefined,
    env,
  };
  if (homeAt >= 0 && !opts.home) { console.error('--home needs a folder.'); return 1; }
  const known = new Set(['--dry-run', '--skip-claude-check', '--skip-windows-names', '--home', opts.home]);
  const stray = argv.filter((a) => !known.has(a));
  if (stray.length) { console.error('Unknown option: ' + stray.join(' ') + '\nUsage: node bridge/migrate-from-claude-watch.js [--dry-run] [--skip-claude-check] [--skip-windows-names] [--home DIR]'); return 1; }
  if (env.CUFF_STATE_DIR || env.CLAUDE_WATCH_STATE_DIR) console.log('Note: CUFF_STATE_DIR / CLAUDE_WATCH_STATE_DIR is set. This moves only the default folder, ~/.claude-watch.');
  const r = await migrate(opts);
  if (!r.ok) return 1;
  if (!opts.dryRun && r.done.length) NEXT_STEPS.forEach((l) => console.log(l));
  return r.manual.length ? 2 : 0;
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((e) => { console.error(e && e.stack || e); process.exitCode = 1; });
}

module.exports = { migrate, main, rewriteConfig, rewritePaths, claudeSessions, OLD_RULE, NEW_RULE, OLD_TASK, NEW_TASK, OLD_RULE_PREFIX, NEW_RULE_PREFIX, PATH_FILES, NEXT_STEPS };

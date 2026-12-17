#!/usr/bin/env node
// Starts the Cuff Code bridge in the background if it isn't already running: the same job as
// start.ps1, for macOS and Linux (it also runs on Windows). Safe to run any number of times.
//
//   node bridge/start.js            start it, unless it is running
//   node bridge/start.js --stop     stop the running bridge
//   node bridge/start.js --restart  stop it, then start it again (after an update)
//   node bridge/start.js --here     start this copy even from a git worktree (CUFF_HERE=1 does the same)
//   node bridge/start.js --setup    open the setup page in your browser (the link holds a one-time key)
//   node bridge/start.js --doctor   check this installation, one line per check (only reads; --fast, --json)
//   node bridge/start.js --update   alias of: node bridge/bridge.js --update (also --check-update, --rollback; see update.js)
//
// Run from a linked git worktree (.claude/worktrees/<name>), it starts the bridge from the main
// checkout instead: the speech servers' setup folders only exist there. --here starts the worktree's
// own bridge, for testing a change to it.
//
// A copy that is not a git checkout (a release's bridge bundle, the plugin's copy) starts the release in
// use instead when one was installed with update.js (see releases.js); --here starts this copy anyway.
//
// Settings come from ~/.cuffcode/config.json (see docs/BRIDGE.md). Output goes to
// ~/.cuffcode/bridge.log and bridge.err.log (the access token is not written there).
//
// The MCP server (mcp-server.js, docs/MCP.md) is optional: started, stopped and restarted with the bridge only when
// config.json sets CUFF_MCP_URL (install.ps1 -McpUrl does). Its output goes to mcp.log and mcp.err.log.
'use strict';
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { resolveBridge } = require('./main-checkout');
const { portOwners } = require('./port-owner');
const { installedBridge } = require('./releases');

const state = process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
let config = {};
try { config = JSON.parse(fs.readFileSync(path.join(state, 'config.json'), 'utf8').replace(/^﻿/, '')); } catch {}
const port = Number(process.env.CUFF_PORT || config.CUFF_PORT || 8477);
const pidFile = path.join(state, 'bridge.pid');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The MCP server, when it is set up (its address in config.json or the environment, as it reads it).
const mcpSetting = (k, d) => String(process.env[k] || config[k] || d);
const mcp = mcpSetting('CUFF_MCP_URL', '') ? {
  port: Number(mcpSetting('CUFF_MCP_PORT', '8479')),
  host: mcpSetting('CUFF_MCP_HOST', '127.0.0.1').replace(/^0\.0\.0\.0$/, '127.0.0.1').replace(/^::$/, '::1'),
  pidFile: path.join(state, 'mcp.pid'),
} : null;

function listening(at = port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.connect(at, host);
    s.setTimeout(1000);
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.once('timeout', () => { s.destroy(); resolve(false); });
  });
}
async function waitFor(up, seconds) {
  for (let i = 0; i < seconds * 4; i++) {
    if ((await listening()) === up) return true;
    await sleep(250);
  }
  return false;
}

// Ends the bridge, but only the process the bridge itself noted in bridge.pid, and only while that
// process is what holds the port (the same rule as start.ps1 -Stop). Another program on the port, or
// a number left behind by a bridge that crashed and that another program has since been given, is
// left alone and the script says so. Returns true when the bridge is down (or was not running).
async function stop() {
  if (!(await listening())) { console.log('The bridge was not running.'); return true; }
  let pid = 0;
  try { pid = Number(fs.readFileSync(pidFile, 'utf8').trim()); } catch {}
  if (!Number.isInteger(pid) || pid <= 0) {
    console.log('Something is listening on port ' + port + ', but the bridge did not leave its process number (' + pidFile + '): stop it yourself.');
    return false;
  }
  const owners = await portOwners(port);
  if (owners === null) {
    console.log('Something is listening on port ' + port + ', but this computer has no way to tell which process (no netstat, lsof or ss), so it is left alone: stop it yourself.');
    return false;
  }
  if (!owners.includes(pid)) {
    console.log('Port ' + port + ' is held by ' + (owners.length ? 'process ' + owners.join(', ') : 'a process that could not be identified') + ', but ' + pidFile + ' names process ' + pid + ': that is not the bridge, so it is left alone. Stop it yourself.');
    return false;
  }
  try { process.kill(pid); } catch (e) { console.log('Could not stop process ' + pid + ': ' + e.message); return false; }
  const gone = await waitFor(false, 8);
  if (gone) { try { fs.unlinkSync(pidFile); } catch {} console.log('Stopped the bridge (process ' + pid + ').'); }
  else console.log('Process ' + pid + ' is still listening on port ' + port + '.');
  return gone;
}

// The MCP server, by the same rule: only the process this script noted in mcp.pid, and only while it holds the port.
async function stopMcp() {
  if (!mcp || !(await listening(mcp.port, mcp.host))) return true;
  let pid = 0;
  try { pid = Number(fs.readFileSync(mcp.pidFile, 'utf8').trim()); } catch {}
  const owners = pid > 0 ? await portOwners(mcp.port) : null;
  if (!owners || !owners.includes(pid)) { console.log('Something is listening on the MCP server\'s port ' + mcp.port + ', but not the process ' + mcp.pidFile + ' names: left alone.'); return false; }
  try { process.kill(pid); } catch (e) { console.log('Could not stop the MCP server (process ' + pid + '): ' + e.message); return false; }
  for (let i = 0; i < 32 && (await listening(mcp.port, mcp.host)); i++) await sleep(250);
  try { fs.unlinkSync(mcp.pidFile); } catch {}
  console.log('Stopped the MCP server (process ' + pid + ').');
  return true;
}
// Started from the same copy as the bridge, whose own key and token it uses.
async function startMcp(bridge, node) {
  if (!mcp) return;
  if (await listening(mcp.port, mcp.host)) { console.log('The MCP server is already running on port ' + mcp.port + '.'); return; }
  const script = path.join(path.dirname(bridge), 'mcp-server.js');
  if (!fs.existsSync(script)) { console.log('CUFF_MCP_URL is set, but this copy has no MCP server (' + script + '): update Cuff Code.'); return; }
  const out = fs.openSync(path.join(state, 'mcp.log'), 'w');
  const err = fs.openSync(path.join(state, 'mcp.err.log'), 'w');
  const child = spawn(node, [script], { cwd: state, detached: true, stdio: ['ignore', out, err], windowsHide: true });
  child.on('error', (e) => console.log('Could not start the MCP server: ' + e.message));
  if (child.pid) fs.writeFileSync(mcp.pidFile, String(child.pid));
  child.unref();
  for (let i = 0; i < 40 && !(await listening(mcp.port, mcp.host)); i++) await sleep(250);
  if (await listening(mcp.port, mcp.host)) console.log('Started the MCP server on port ' + mcp.port + ' (optional; docs/MCP.md). Log: ' + path.join(state, 'mcp.log'));
  else console.log('Started the MCP server, but port ' + mcp.port + ' is not answering yet: see mcp.log and mcp.err.log in ' + state + '.');
}

async function start() {
  const node = config.node || process.execPath;
  if (await listening()) {
    console.log('The bridge is already running on port ' + port + '.');
    if (fs.existsSync(node)) await startMcp(whichBridge(true).bridge, node);
    return;
  }
  if (!fs.existsSync(node)) { console.log('Node.js not found at "' + node + '": fix "node" in ' + path.join(state, 'config.json') + '.'); return; }
  // Private from the moment it is made: the bridge writes its token there (private-dir.js).
  require('./private-dir.js').makePrivateDir(state, { log: (m) => console.log(m) });
  const log = path.join(state, 'bridge.log');
  const out = fs.openSync(log, 'w');
  const err = fs.openSync(path.join(state, 'bridge.err.log'), 'w');
  const { bridge } = whichBridge(false);
  const child = spawn(node, [bridge], { cwd: state, detached: true, stdio: ['ignore', out, err], windowsHide: true });
  child.on('error', (e) => console.log('Could not start the bridge: ' + e.message));
  child.unref();
  if (await waitFor(true, 10)) console.log('Started the bridge on port ' + port + '. Log: ' + log);
  else console.log('Started the bridge, but port ' + port + ' is not answering yet: see ' + log + ' and bridge.err.log.');
  await startMcp(bridge, node);
}

// The bridge.js to run: this copy's, the main checkout's (from a git worktree) or the installed release's.
function whichBridge(quiet) {
  const here = process.argv.includes('--here') || /^(1|true|yes)$/i.test(process.env.CUFF_HERE || '');
  let { bridge, main } = resolveBridge(__dirname, { here });
  // Not from a git checkout: the release that update.js made current, when there is one.
  const installed = main ? null : installedBridge(__dirname, { here });
  if (installed) {
    bridge = installed.bridge;
    if (!quiet) console.log('Starting the installed release ' + installed.version + ' (' + installed.root + '). --here starts this copy instead.');
  }
  if (main && !quiet) console.log('Run from a git worktree: starting the bridge from the main checkout (' + main + ') so speech to text and text to speech work. --here starts this copy instead.');
  return { bridge };
}

// The setup page opens from a link with a one-time key that the bridge keeps in a file of its own
// (only you can read it), so a program that merely runs on this computer can't open the page.
function setup() {
  let key = '';
  try { key = fs.readFileSync(path.join(state, 'setup-key'), 'utf8').trim(); } catch {}
  if (!/^[0-9a-f]{20,}$/.test(key)) { console.log('No setup key in ' + state + ': is the bridge running? Start it first (node bridge/start.js).'); return; }
  const url = 'http://localhost:' + port + '/setup?key=' + key;
  const opener = process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  const child = spawn(opener[0], opener[1], { stdio: 'ignore', detached: true, windowsHide: true, windowsVerbatimArguments: true });
  child.on('error', () => console.log('Could not open a browser. Open this link (it works once): ' + url));
  child.unref();
  console.log('Opening the setup page in your browser. If it does not open, use this link (it works once): ' + url);
}

(async () => {
  const args = process.argv.slice(2).filter((a) => a !== '--here');
  const arg = args[0] || '';
  if (arg === '--setup') { setup(); return; }
  // The updater is the release's own: this copy's, which fetches the newest bundle and switches to it.
  // (bridge.js --update does the same and is the main way in; this is an alias.)
  if (arg === '--update' || arg === '--check-update' || arg === '--rollback') { process.exitCode = await require('./update.js').main(arg === '--rollback' ? args : arg === '--check-update' ? ['--check', ...args.slice(1)] : args.slice(1)); return; }
  // Only reads: Node and Claude versions, bind address, port and identity, firewall, permissions, models.
  if (arg === '--doctor') { process.exitCode = await require('./doctor.js').main(args.slice(1)); return; }
  // For start.ps1, which starts and stops the bridge itself: the MCP server only, next to the bridge.js it names.
  if (arg === '--mcp-start') { await startMcp(path.resolve(args[1] || path.join(__dirname, 'bridge.js')), config.node || process.execPath); return; }
  if (arg === '--mcp-stop') { await stopMcp(); return; }
  if (arg === '--stop' || arg === '--restart') {
    await stopMcp();
    const ok = await stop();
    if (arg === '--stop' || !ok) return;
  }
  await start();
})();

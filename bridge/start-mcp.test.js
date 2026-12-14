'use strict';
// Run with: node --test bridge/
//
// The MCP server is optional: start.js starts and stops it beside the bridge only when config.json sets CUFF_MCP_URL,
// and stops only the process it noted in mcp.pid. Its own state folder and ports, nothing of the real one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const START = path.join(__dirname, 'start.js');
const BRIDGE = path.join(__dirname, 'bridge.js');
const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const up = (port) => new Promise((resolve) => {
  const s = net.connect(port, '127.0.0.1');
  s.once('connect', () => { s.destroy(); resolve(true); });
  s.once('error', () => resolve(false));
});
const run = (state, ...args) => spawnSync(process.execPath, [START, ...args], { env: { ...process.env, CUFF_STATE_DIR: state, CUFF_MCP_URL: '', CUFF_MCP_PORT: '', CUFF_MCP_HOST: '' }, encoding: 'utf8', timeout: 30000 });

test('not set up: nothing is started', async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-start-mcp-'));
  try {
    const port = await freePort();
    fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ CUFF_MCP_PORT: String(port) }));
    const r = run(state, '--mcp-start', BRIDGE);
    assert.strictEqual(r.stdout.trim(), '');
    assert.strictEqual(await up(port), false);
    assert.ok(!fs.existsSync(path.join(state, 'mcp.pid')));
  } finally { fs.rmSync(state, { recursive: true, force: true }); }
});

test('set up: started beside the bridge, noted in mcp.pid, and stopped with the bridge\'s --stop', async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-start-mcp-'));
  const port = await freePort();
  try {
    fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ CUFF_MCP_URL: 'http://127.0.0.1:' + port, CUFF_MCP_PORT: String(port), CUFF_PORT: String(await freePort()) }));
    let r = run(state, '--mcp-start', BRIDGE);
    assert.match(r.stdout, /Started the MCP server on port/, r.stdout + r.stderr);
    assert.strictEqual(await up(port), true);
    assert.match(fs.readFileSync(path.join(state, 'mcp.log'), 'utf8'), /MCP server/);
    r = run(state, '--mcp-start', BRIDGE);
    assert.match(r.stdout, /already running/, 'a second start starts no second one');
    r = run(state, '--stop'); // the bridge isn't running here; the MCP server is stopped all the same
    assert.match(r.stdout, /Stopped the MCP server/, r.stdout + r.stderr);
    assert.strictEqual(await up(port), false);
    assert.ok(!fs.existsSync(path.join(state, 'mcp.pid')));
  } finally {
    run(state, '--mcp-stop');
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test('a process start.js did not start is left alone', async () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-start-mcp-'));
  const other = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => other.once('listening', r));
  const port = other.address().port;
  try {
    fs.writeFileSync(path.join(state, 'config.json'), JSON.stringify({ CUFF_MCP_URL: 'http://127.0.0.1:' + port, CUFF_MCP_PORT: String(port) }));
    fs.writeFileSync(path.join(state, 'mcp.pid'), '999999');
    const r = run(state, '--mcp-stop');
    assert.match(r.stdout, /left alone/);
    assert.strictEqual(await up(port), true);
  } finally { other.close(); fs.rmSync(state, { recursive: true, force: true }); }
});

'use strict';
// start.js --stop ends the process the bridge noted in bridge.pid only while that process is what
// holds the port. These tests never touch the real bridge: they run start.js against a throwaway
// state folder and a free port, with a stand-in "bridge" that merely listens on it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { parseNetstat, parseLsof, parseSs, portOwners } = require('./port-owner.js');

const START = path.join(__dirname, 'start.js');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function spawnNode(code, args = []) {
  return spawn(process.execPath, ['-e', code, ...args], { stdio: 'ignore', windowsHide: true });
}
async function until(fn, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(50); }
  return false;
}
function listens(port) {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1');
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
  });
}
function runStart(state, port, ...args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [START, ...args], { env: { ...process.env, CUFF_STATE_DIR: state, CUFF_PORT: String(port) }, timeout: 30000, windowsHide: true },
      (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: String(stdout) + String(stderr) }));
  });
}

// A folder for the state, a stand-in bridge on a free port and a bystander that has nothing to do with it.
async function scene(t) {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-stop-'));
  const port = await freePort();
  const listener = spawnNode("require('net').createServer().listen(+process.argv[1], '127.0.0.1')", [String(port)]);
  const bystander = spawnNode('setInterval(() => {}, 1000)');
  t.after(() => { for (const c of [listener, bystander]) { try { c.kill(); } catch {} } fs.rmSync(state, { recursive: true, force: true }); });
  assert.ok(await until(() => listens(port)), 'the stand-in did not start listening');
  return { state, port, listener, bystander, pidFile: path.join(state, 'bridge.pid') };
}

test('--stop leaves alone a process that is not the one holding the port', async (t) => {
  const s = await scene(t);
  fs.writeFileSync(s.pidFile, String(s.bystander.pid));
  const r = await runStart(s.state, s.port, '--stop');
  assert.match(r.out, /left alone/);
  assert.ok(alive(s.bystander.pid), 'the process named in bridge.pid was ended although it does not hold the port');
  assert.ok(await listens(s.port), 'the program on the port was ended');
  assert.ok(fs.existsSync(s.pidFile), 'bridge.pid was removed');
});

test('--restart does not start a second bridge when the stop was refused', async (t) => {
  const s = await scene(t);
  fs.writeFileSync(s.pidFile, String(s.bystander.pid));
  const r = await runStart(s.state, s.port, '--restart');
  assert.match(r.out, /left alone/);
  assert.doesNotMatch(r.out, /Started the bridge|already running/);
  assert.ok(alive(s.bystander.pid));
  assert.ok(await listens(s.port));
});

test('--stop leaves a listener alone when bridge.pid is missing', async (t) => {
  const s = await scene(t);
  const r = await runStart(s.state, s.port, '--stop');
  assert.match(r.out, /did not leave its process number/);
  assert.ok(await listens(s.port));
});

test('--stop ends the process named in bridge.pid while it holds the port', async (t) => {
  const s = await scene(t);
  fs.writeFileSync(s.pidFile, String(s.listener.pid));
  const r = await runStart(s.state, s.port, '--stop');
  assert.match(r.out, /Stopped the bridge/);
  assert.ok(await until(() => !alive(s.listener.pid)), 'the bridge was not ended');
  assert.ok(!(await listens(s.port)));
  assert.ok(!fs.existsSync(s.pidFile), 'bridge.pid was not removed');
  assert.ok(alive(s.bystander.pid), 'an unrelated process was ended');
});

test('portOwners names the process that listens on a port', async (t) => {
  const s = await scene(t);
  const owners = await portOwners(s.port);
  if (owners === null) return t.skip('this computer has no netstat, lsof or ss');
  assert.ok(owners.includes(s.listener.pid), 'owners: ' + JSON.stringify(owners));
  assert.ok(!owners.includes(s.bystander.pid));
});

test('parseNetstat reads listeners by their foreign address, in any language', () => {
  const text = [
    '  Proto  Local Address          Foreign Address        State           PID',
    '  TCP    127.0.0.1:8477         0.0.0.0:0              ABHÖREN         4321',
    '  TCP    [::]:8477              [::]:0                 LISTENING       4321',
    '  TCP    127.0.0.1:18477        0.0.0.0:0              LISTENING       999',
    '  TCP    127.0.0.1:8477         127.0.0.1:50000        ESTABLISHED     777',
    '  TCP    127.0.0.1:50000        127.0.0.1:8477         ESTABLISHED     888',
  ].join('\r\n');
  assert.deepStrictEqual(parseNetstat(text, 8477), [4321]);
  assert.deepStrictEqual(parseNetstat(text, 9), []);
});

test('parseLsof and parseSs read process numbers', () => {
  assert.deepStrictEqual(parseLsof('123\n456\n123\n'), [123, 456]);
  assert.deepStrictEqual(parseLsof(''), []);
  assert.deepStrictEqual(parseSs('LISTEN 0 511 127.0.0.1:8477 0.0.0.0:* users:(("node",pid=2468,fd=19))\n'), [2468]);
});

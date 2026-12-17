'use strict';
// Run with: node --test bridge/
//
// The doctor (doctor.js) on made-up machines: files, ports, programs and the clock are all handed in,
// so nothing here depends on this computer, its firewall, or today's date.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawnSync } = require('child_process');
const doctor = require('./doctor.js');

const ROOT = path.join(path.sep, 'fake', 'cuff-code'); // the repository folder of the made-up machine
const STATE = path.join(path.sep, 'fake', 'home', '.cuffcode');
const HUB = path.join(path.sep, 'fake', 'home', '.cache', 'huggingface', 'hub');
const NODE = path.join(path.sep, 'fake', 'node', 'node.exe');
const TOKEN = 'tok-0123456789abcdef0123456789abcdef';
const SETUP_KEY = 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56';
const STT_KEY = '0f'.repeat(24);
const PINS = JSON.parse(fs.readFileSync(path.join(__dirname, 'stt', 'models.json'), 'utf8'));
const proofFor = (token, challenge) => crypto.createHmac('sha256', token).update('cuff-code-bridge:' + challenge).digest('hex');

/**
 * A made-up machine. [files]: path -> text, or { size, sha } for a big file we need not have the bytes of.
 * Everything is overridable through [o].
 */
function machine(o = {}) {
  const files = new Map(Object.entries({
    [path.join(STATE, 'token')]: TOKEN + '\n',
    [path.join(STATE, 'setup-key')]: SETUP_KEY + '\n',
    [path.join(STATE, 'stt-secret')]: STT_KEY + '\n',
    [path.join(o.repoDir || ROOT, 'bridge', 'stt', 'models.json')]: JSON.stringify(PINS),
    ...(o.files || {}),
  }));
  const dirs = new Set([STATE, ...(o.dirs || [])]);
  const ports = o.ports || {}; // port -> 'bridge' | 'other' | 'stt' | 'sttOther'
  const bridgeToken = o.bridgeToken === undefined ? TOKEN : o.bridgeToken;
  const d = {
    platform: o.platform || 'win32',
    nodeVersion: o.nodeVersion || 'v22.1.0',
    execPath: NODE,
    env: o.env || {},
    quick: !!o.quick,
    stateDir: STATE,
    repoDir: o.repoDir || ROOT,
    hfCacheDir: HUB,
    now: () => Date.UTC(2030, 0, 1),
    randomHex: (n) => 'ab'.repeat(n),
    readFile: (p) => { const f = files.get(p); return f === undefined ? null : typeof f === 'string' ? f : null; },
    stat: (p) => {
      const f = files.get(p);
      if (f !== undefined) return { size: typeof f === 'string' ? Buffer.byteLength(f) : f.size, mode: (o.modes && o.modes[p]) || 0o100600, isDir: false };
      if (dirs.has(p) || [...files.keys()].some((k) => k.startsWith(p + path.sep))) return { size: 0, mode: (o.modes && o.modes[p]) || 0o040700, isDir: true };
      return null;
    },
    exists: (p) => d.stat(p) !== null,
    sha256File: async (p) => {
      const f = files.get(p);
      return typeof f === 'string' ? crypto.createHash('sha256').update(f).digest('hex') : f.sha;
    },
    tcp: async (host, port) => !!ports[port] && !(o.loopbackDown && host === '127.0.0.1'),
    http: async (host, port, p) => {
      if (o.asked) o.asked.push(host);
      if (ports[port] === 'other') return { status: 404, body: 'nope' };
      if (ports[port] === 'old') return { status: 401, body: '{"error":"Bad token"}' };
      const challenge = new URL(p, 'http://x').searchParams.get('challenge');
      return { status: 200, body: JSON.stringify({ proof: proofFor(bridgeToken, challenge) }) };
    },
    rpc: async (host, port, line) => {
      const req = JSON.parse(line);
      const key = ports[port] === 'sttOther' ? 'ff'.repeat(24) : STT_KEY;
      const hm = (label, v) => crypto.createHmac('sha256', key).update(label + ':' + v).digest('hex');
      return JSON.stringify({ pid: 1, proof: hm('server', req.nonce) });
    },
    run: async (cmd, args, opts = {}) => {
      if (o.run) { const r = await o.run(cmd, args, opts); if (r !== undefined) return r; }
      if (cmd === 'codex') return { code: 0, stdout: 'codex-cli' };
      if (/claude/.test(cmd)) { if (o.noClaude) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); return { code: 0, stdout: '2.1.0 (Claude Code)\n', stderr: '' }; }
      if (/powershell/.test(cmd)) {
        if (opts.env && opts.env.CUFF_NODE !== undefined) return { code: 0, stdout: JSON.stringify(o.firewallRules || []), stderr: '' };
        return { code: 0, stdout: JSON.stringify(o.acl || { user: 'S-1-5-21-1', entries: [{ sid: 'S-1-5-21-1', type: 'Allow', rights: 'FullControl' }, { sid: 'S-1-5-18', type: 'Allow', rights: 'FullControl' }] }), stderr: '' };
      }
      throw new Error('unexpected command ' + cmd);
    },
  };
  return d;
}

const byId = (rs) => Object.fromEntries(rs.map((r) => [r.id, r]));
const run = async (o) => byId(await doctor.runChecks(machine(o)));
const config = (obj) => ({ [path.join(STATE, 'config.json')]: JSON.stringify(obj) });
const bridgeUp = { 8477: 'bridge' };

const OUR_RULE = { name: doctor.FIREWALL_RULE, enabled: 'True', direction: 'Inbound', action: 'Allow', profile: 'Private', program: NODE, protocol: 'TCP', localPort: '8477', remoteAddress: 'LocalSubnet' };

test('a healthy machine: loopback, running bridge with the right token, no failures', async () => {
  const r = await run({ ports: bridgeUp });
  for (const id of ['node', 'claude', 'config', 'state-perms', 'token-perms', 'bind', 'firewall', 'port', 'identity']) assert.strictEqual(r[id].status, 'OK', id + ': ' + r[id].text);
  assert.match(r.bind.text, /this computer only/);
  assert.match(r.identity.text, /proved without sending the token/);
});

test('output never holds the token, the setup key or the speech key', async () => {
  const d = machine({ ports: { 8477: 'bridge', 8791: 'stt' }, env: { CUFF_TOKEN: '' }, files: { [path.join(ROOT, 'bridge', 'stt', '.venv', 'Scripts', 'python.exe')]: 'x' } });
  const lines = [];
  const code = await doctor.main(['--json'], d, (s) => lines.push(s));
  const code2 = await doctor.main([], d, (s) => lines.push(s));
  const all = lines.join('\n');
  for (const secret of [TOKEN, SETUP_KEY, STT_KEY]) assert.ok(!all.includes(secret), 'a secret is in the output');
  assert.strictEqual(code, 0);
  assert.strictEqual(code2, 0);
  assert.match(all, /the speech server is running and knows this bridge's key/);
});

test('a token given in the environment is checked, not printed', async () => {
  const d = machine({ ports: bridgeUp, bridgeToken: 'from-the-environment-0123456789', env: { CUFF_TOKEN: 'from-the-environment-0123456789' } });
  const rs = byId(await doctor.runChecks(d));
  assert.strictEqual(rs.identity.status, 'OK');
  assert.ok(!JSON.stringify(rs).includes('from-the-environment'));
});

test('Node older than 18 fails, with the link', async () => {
  const r = await run({ nodeVersion: 'v16.20.0', ports: bridgeUp });
  assert.strictEqual(r.node.status, 'FAIL');
  assert.match(r.node.fix, /nodejs\.org/);
});

test('Claude Code missing fails, with the link', async () => {
  const r = await run({ noClaude: true, ports: bridgeUp });
  assert.strictEqual(r.claude.status, 'FAIL');
  assert.match(r.claude.fix, /claude\.com\/claude-code/);
});

test('a broken config.json fails; a too-short token in the environment fails', async () => {
  const bad = await run({ files: { [path.join(STATE, 'config.json')]: '{ nope' }, ports: bridgeUp });
  assert.strictEqual(bad.config.status, 'FAIL');
  const short = await run({ env: { CUFF_TOKEN: 'short' }, ports: bridgeUp });
  assert.strictEqual(short['token-env'].status, 'FAIL');
});

test('the config file counts, but the environment wins over it', async () => {
  const fromFile = await run({ files: config({ CUFF_PORT: 9100 }), ports: { 9100: 'bridge' } });
  assert.match(fromFile.port.text, /:9100/);
  const env = await run({ files: config({ CUFF_PORT: 9100 }), env: { CUFF_PORT: '9200' }, ports: { 9200: 'bridge' } });
  assert.match(env.port.text, /:9200/);
});

test('nothing on the port: FAIL, and no identity check is attempted', async () => {
  const r = await run({ ports: {} });
  assert.strictEqual(r.port.status, 'FAIL');
  assert.strictEqual(r.identity, undefined);
});

test('another program on the port is not the bridge; a bridge with another token is not either', async () => {
  const other = await run({ ports: { 8477: 'other' } });
  assert.strictEqual(other.identity.status, 'FAIL');
  const wrong = await run({ ports: bridgeUp, bridgeToken: 'a-different-token-0123456789abcdef' });
  assert.strictEqual(wrong.identity.status, 'FAIL');
  assert.match(wrong.identity.text, /different token/);
});

test('a bridge from before the identity check is a warning, not a failure', async () => {
  const r = await run({ ports: { 8477: 'old' } });
  assert.strictEqual(r.identity.status, 'WARN');
});

test('0.0.0.0 with no firewall rule: both warn, and the fix names the scoped rule', async () => {
  const r = await run({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp });
  assert.strictEqual(r.bind.status, 'WARN');
  assert.match(r.bind.text, /https only/);
  assert.strictEqual(r.firewall.status, 'WARN');
  assert.match(r.firewall.fix, /-Profile Private/);
  assert.match(r.firewall.fix, /-RemoteAddress LocalSubnet/);
});

test('0.0.0.0 behind a Private, LocalSubnet, program-and-port rule is fine', async () => {
  const r = await run({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp, firewallRules: [OUR_RULE] });
  assert.strictEqual(r.firewall.status, 'OK');
  assert.strictEqual(r.bind.status, 'OK');
  assert.match(r.bind.text, /https only/);
});

test('the network gets https only, whatever an old config.json says (CUFF_LAN_HTTP is gone)', async () => {
  for (const host of ['0.0.0.0', '192.168.1.20']) {
    const r = await run({ files: config({ CUFF_HOST: host, CUFF_LAN_HTTP: '1' }), ports: bridgeUp, firewallRules: [OUR_RULE] });
    assert.strictEqual(r.bind.status, 'OK', host);
    assert.match(r.bind.text, /https only/);
    assert.doesNotMatch(r.bind.text, /plain HTTP/i);
  }
});

test('a rule that is too broad is called out, field by field', async () => {
  const rule = { ...OUR_RULE, profile: 'Private, Public', remoteAddress: 'Any', program: '' };
  const r = await run({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp, firewallRules: [rule] });
  assert.strictEqual(r.firewall.status, 'WARN');
  assert.match(r.firewall.text, /not Private only/);
  assert.match(r.firewall.text, /not LocalSubnet/);
  assert.match(r.firewall.text, /program is any/);
  assert.strictEqual(r.bind.status, 'WARN');
});

test("Windows' own prompt rule for Node on Public networks is reported, once", async () => {
  const prompt = { name: 'node.exe', enabled: 'True', direction: 'Inbound', action: 'Allow', profile: 'Private, Public', program: NODE.toUpperCase(), protocol: 'TCP', localPort: 'Any', remoteAddress: 'Any' };
  const r = await run({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp, firewallRules: [prompt, { ...prompt, protocol: 'UDP' }] });
  assert.strictEqual(r.firewall.status, 'WARN');
  assert.strictEqual(r.firewall.text.split('"node.exe"').length - 1, 1);
  assert.match(r.firewall.text, /Public/);
});

test('a scoped rule next to a wider one still warns', async () => {
  const prompt = { name: 'node.exe', enabled: 'True', direction: 'Inbound', action: 'Allow', profile: 'Public', program: NODE, protocol: 'TCP', localPort: 'Any', remoteAddress: 'Any' };
  const r = await run({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp, firewallRules: [OUR_RULE, prompt] });
  assert.strictEqual(r.firewall.status, 'WARN');
  assert.match(r.firewall.text, /another rule is wider/);
});

test('a disabled rule does not count', async () => {
  const r = await run({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp, firewallRules: [{ ...OUR_RULE, enabled: 'False' }] });
  assert.strictEqual(r.firewall.status, 'WARN');
  assert.match(r.firewall.text, /no firewall rule/);
});

test('a home-network address is fine, a public one warns; the identity check goes to 127.0.0.1 (plain http is not served to the network)', async () => {
  const asked = [];
  const home = await run({ files: config({ CUFF_HOST: '192.168.1.20' }), ports: bridgeUp, firewallRules: [OUR_RULE], asked });
  assert.strictEqual(home.bind.status, 'OK');
  assert.strictEqual(home.identity.status, 'OK');
  assert.deepStrictEqual(asked, ['127.0.0.1']);
  // A bridge from before it listened on 127.0.0.1 too is asked at its address.
  const older = [];
  await run({ files: config({ CUFF_HOST: '192.168.1.20' }), ports: bridgeUp, firewallRules: [OUR_RULE], loopbackDown: true, asked: older });
  assert.deepStrictEqual(older, ['192.168.1.20']);
  const pub = await run({ files: config({ CUFF_HOST: '8.8.4.4' }), ports: bridgeUp, firewallRules: [OUR_RULE] });
  assert.strictEqual(pub.bind.status, 'WARN');
});

test('a specific network address: the bridge must also answer on 127.0.0.1, for the setup page, hook and tray', async () => {
  const both = await run({ files: config({ CUFF_HOST: '192.168.1.20' }), ports: bridgeUp, firewallRules: [OUR_RULE] });
  assert.strictEqual(both.loopback.status, 'OK');
  assert.match(both.bind.text, /127\.0\.0\.1/);
  const old = await run({ files: config({ CUFF_HOST: '192.168.1.20' }), ports: bridgeUp, firewallRules: [OUR_RULE], loopbackDown: true });
  assert.strictEqual(old.loopback.status, 'WARN');
  assert.match(old.loopback.text, /setup page/);
  assert.match(old.loopback.fix, /restart/);
  // Only when the bridge is up at all; and not for the hosts that already include loopback.
  const down = await run({ files: config({ CUFF_HOST: '192.168.1.20' }), ports: {}, firewallRules: [OUR_RULE] });
  assert.strictEqual(down.loopback, undefined);
  for (const host of ['0.0.0.0', '127.0.0.1']) {
    const r = await run({ files: config({ CUFF_HOST: host }), ports: bridgeUp, firewallRules: [OUR_RULE] });
    assert.strictEqual(r.loopback, undefined, host);
  }
});

test('the firewall is not asked about when the bridge listens on this computer only', async () => {
  let asked = false;
  await run({ ports: bridgeUp, run: async (cmd, args, opts) => { if (opts && opts.env && opts.env.CUFF_NODE !== undefined) asked = true; return undefined; } });
  assert.strictEqual(asked, false);
});

test('state folder open to others (Windows): the names are listed, SYSTEM and Administrators are not', async () => {
  const acl = { user: 'S-1-5-21-1', entries: [
    { sid: 'S-1-5-21-1', type: 'Allow', rights: 'FullControl' }, { sid: 'S-1-5-18', type: 'Allow', rights: 'FullControl' },
    { sid: 'S-1-5-32-544', type: 'Allow', rights: 'FullControl' }, { sid: 'S-1-5-32-545', type: 'Allow', rights: 'ReadAndExecute' },
    { sid: 'S-1-5-11', type: 'Deny', rights: 'Write' }, { sid: 'S-1-5-21-2', type: 'Allow', rights: 'Read' } ] };
  const r = await run({ ports: bridgeUp, acl });
  assert.strictEqual(r['state-perms'].status, 'WARN');
  assert.match(r['state-perms'].text, /S-1-5-21-2, Users/);
  assert.doesNotMatch(r['state-perms'].text, /Authenticated/); // a Deny entry lets nobody in
  assert.deepStrictEqual(doctor.aclOthers({ user: 'u', entries: [{ sid: 'u', type: 'Allow' }, { sid: 'S-1-1-0', type: 'Allow' }] }), ['Everyone']);
});

test('state folder and token on macOS or Linux: group- or world-readable warns', async () => {
  const tokenFile = path.join(STATE, 'token');
  const open = await run({ platform: 'linux', ports: bridgeUp, modes: { [STATE]: 0o040755, [tokenFile]: 0o100644 } });
  assert.strictEqual(open['state-perms'].status, 'WARN');
  assert.match(open['state-perms'].fix, /chmod 700/);
  assert.strictEqual(open['token-perms'].status, 'WARN');
  assert.match(open['token-perms'].fix, /chmod 600/);
  const fine = await run({ platform: 'darwin', ports: bridgeUp });
  assert.strictEqual(fine['state-perms'].status, 'OK');
  assert.strictEqual(fine['token-perms'].status, 'OK');
  assert.strictEqual(fine.speech.status, 'OK');
});

test('speech server: not installed, not running, running with the key, running without it', async () => {
  const venv = { [path.join(ROOT, 'bridge', 'stt', '.venv', 'Scripts', 'python.exe')]: 'x' };
  assert.match((await run({ ports: bridgeUp })).speech.text, /not installed/);
  assert.match((await run({ ports: bridgeUp, files: venv })).speech.text, /not running/);
  const up = await run({ ports: { 8477: 'bridge', 8791: 'stt' }, files: venv });
  assert.strictEqual(up.speech.status, 'OK');
  const foreign = await run({ ports: { 8477: 'bridge', 8791: 'sttOther' }, files: venv });
  assert.strictEqual(foreign.speech.status, 'WARN');
  const noKey = await run({ ports: { 8477: 'bridge', 8791: 'stt' }, files: { ...venv, [path.join(STATE, 'stt-secret')]: '' } });
  assert.strictEqual(noKey.speech.status, 'WARN');
});

test('a release install finds the dictation setup beside its versions, in every version, after an update too', async () => {
  // <install folder>/versions/<v> is the copy; the speech environment and models are in <install folder>/stt.
  const inst = path.join(path.sep, 'fake', 'local', 'cuff-code');
  const shared = {
    [path.join(inst, 'stt', '.venv', 'Scripts', 'python.exe')]: 'x',
    [path.join(inst, 'stt', 'models', 'wespeaker_en_voxceleb_CAM++.onnx')]: { size: PINS.speaker.size, sha: PINS.speaker.sha256 },
  };
  for (const v of ['2.1.0', '2.2.0']) {
    const r = await run({ ports: bridgeUp, repoDir: path.join(inst, 'versions', v), files: shared });
    assert.match(r.speech.text, /not running/, v + ': ' + r.speech.text);
    assert.strictEqual(r['speaker-model'].status, 'OK', v + ': ' + r['speaker-model'].text);
  }
  // Nothing inside the version folder counts: that is what an update replaces.
  const inside = await run({ ports: bridgeUp, repoDir: path.join(inst, 'versions', '2.2.0'), files: { [path.join(inst, 'versions', '2.2.0', 'bridge', 'stt', '.venv', 'Scripts', 'python.exe')]: 'x' } });
  assert.match(inside.speech.text, /not installed/);
});

// ---- models ----

const snap = (m) => path.join(HUB, 'models--' + m.repo.replace(/\//g, '--'), 'snapshots', m.revision);
const cached = (m, tamper = {}) => Object.fromEntries(m.files.map((f) => [path.join(snap(m), f.name), { size: tamper[f.name]?.size ?? f.size, sha: tamper[f.name]?.sha ?? f.sha256 }]));
const pin = (name) => PINS.huggingface.find((m) => m.name === name);

test('models that match their SHA-256 are OK; a missing one is only reported when dictation is installed', async () => {
  const venv = { [path.join(ROOT, 'bridge', 'stt', '.venv', 'Scripts', 'python.exe')]: 'x' };
  const r = await run({ ports: bridgeUp, files: { ...cached(pin('distil-small.en')), ...cached(pin('punct_cap_seg_en')) } });
  assert.strictEqual(r['model-distil-small.en'].status, 'OK');
  assert.match(r['model-distil-small.en'].text, /match their SHA-256/);
  assert.strictEqual(r['model-large-v3-turbo'], undefined);
  const missing = await run({ ports: bridgeUp, files: venv });
  assert.match(missing['model-distil-small.en'].text, /not downloaded yet/);
  assert.strictEqual(missing['model-large-v3-turbo'], undefined);
});

test('a model file with the wrong content or size FAILs, naming the file and the folder to delete', async () => {
  const m = pin('distil-small.en');
  const wrongSha = await run({ ports: bridgeUp, files: cached(m, { 'model.bin': { sha: 'e'.repeat(64) } }) });
  assert.strictEqual(wrongSha['model-distil-small.en'].status, 'FAIL');
  assert.match(wrongSha['model-distil-small.en'].text, /model\.bin does not match its SHA-256/);
  assert.match(wrongSha['model-distil-small.en'].fix, /models--Systran--faster-distil-whisper-small\.en/);
  const wrongSize = await run({ ports: bridgeUp, files: cached(m, { 'tokenizer.json': { size: 1 } }) });
  assert.match(wrongSize['model-distil-small.en'].text, /tokenizer\.json has the wrong size/);
});

test('--fast compares the sizes of big files only: a wrong hash passes, a wrong size does not', async () => {
  const m = pin('distil-small.en');
  const fast = await run({ ports: bridgeUp, quick: true, files: cached(m, { 'model.bin': { sha: 'e'.repeat(64) } }) });
  assert.strictEqual(fast['model-distil-small.en'].status, 'OK');
  assert.match(fast['model-distil-small.en'].text, /right sizes/);
  const size = await run({ ports: bridgeUp, quick: true, files: cached(m, { 'model.bin': { size: 5 } }) });
  assert.strictEqual(size['model-distil-small.en'].status, 'FAIL');
});

test('a cached copy of another version is a warning, not a failure', async () => {
  const m = pin('punct_cap_seg_en');
  const old = path.join(HUB, 'models--' + m.repo.replace(/\//g, '--'), 'snapshots', 'f'.repeat(40), 'config.yaml');
  const r = await run({ ports: bridgeUp, files: { [old]: 'x' } });
  assert.strictEqual(r['model-punct_cap_seg_en'].status, 'WARN');
});

test('the speaker model is compared with the SHA-256 in models.json', async () => {
  const file = path.join(ROOT, 'bridge', 'stt', 'models', 'wespeaker_en_voxceleb_CAM++.onnx');
  const good = await run({ ports: bridgeUp, files: { [file]: { size: PINS.speaker.size, sha: PINS.speaker.sha256 } } });
  assert.strictEqual(good['speaker-model'].status, 'OK');
  const bad = await run({ ports: bridgeUp, files: { [file]: { size: PINS.speaker.size, sha: '0'.repeat(64) } } });
  assert.strictEqual(bad['speaker-model'].status, 'FAIL');
  assert.match(bad['speaker-model'].fix, /delete/);
  const small = await run({ ports: bridgeUp, files: { [file]: { size: 3, sha: PINS.speaker.sha256 } } });
  assert.strictEqual(small['speaker-model'].status, 'FAIL');
});

test('a speaker model download the speech server refused is a FAIL, with its reason and what to do', async () => {
  const file = path.join(ROOT, 'bridge', 'stt', 'models', 'wespeaker_en_voxceleb_CAM++.onnx');
  const note = JSON.stringify({ time: '2026-01-02T03:04:05', reason: 'the speaker model download was refused and not used: it gave 14 bytes with SHA-256 ' + 'a'.repeat(64) });
  const r = await run({ ports: bridgeUp, files: { [file + '.refused.json']: note } });
  assert.strictEqual(r['speaker-model'].status, 'FAIL');
  assert.match(r['speaker-model'].text, /speaker model missing: Voice match cannot record a voice sample\. The last try \(2026-01-02T03:04:05\) was refused: the speaker model download was refused and not used: it gave 14 bytes/);
  assert.ok(r['speaker-model'].fix.includes(PINS.speaker.sha256) && r['speaker-model'].fix.includes(file), r['speaker-model'].fix);
  // The expected file in place: OK, whatever an old note says.
  const fixed = await run({ ports: bridgeUp, files: { [file]: { size: PINS.speaker.size, sha: PINS.speaker.sha256 }, [file + '.refused.json']: note } });
  assert.strictEqual(fixed['speaker-model'].status, 'OK');
  // Never refused, not there: not an error (Voice match not set up yet).
  assert.strictEqual((await run({ ports: bridgeUp }))['speaker-model'].status, 'OK');
});

test('main: the exit code is 1 on a FAIL, 0 with only warnings', async () => {
  const lines = [];
  assert.strictEqual(await doctor.main([], machine({ ports: {} }), (s) => lines.push(s)), 1);
  assert.match(lines.join('\n'), /1 failed/);
  assert.match(lines.join('\n'), /FAIL {2}port: nothing answers/);
  assert.strictEqual(await doctor.main([], machine({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: bridgeUp }), () => {}), 0);
});

test('every line is OK, WARN or FAIL, one per check, and a fix comes with each WARN and FAIL', async () => {
  const rs = await doctor.runChecks(machine({ files: config({ CUFF_HOST: '0.0.0.0' }), ports: {}, noClaude: true }));
  const ids = rs.map((r) => r.id);
  assert.strictEqual(new Set(ids).size, ids.length);
  for (const r of rs) {
    assert.ok(['OK', 'WARN', 'FAIL'].includes(r.status));
    if (r.status !== 'OK') assert.ok(r.fix, r.id + ' has no fix');
  }
});

// ---- models.json against the rest of the repository ----

test('models.json: full commits, SHA-256 for every file, speaker checksum equals the one in server.py', () => {
  const server = fs.readFileSync(path.join(__dirname, 'stt', 'server.py'), 'utf8');
  assert.strictEqual(/SPK_SHA256 = "([0-9a-f]{64})"/.exec(server)[1], PINS.speaker.sha256);
  assert.ok(server.includes(PINS.speaker.file.split('/').pop()));
  // The speaker model comes from a Hugging Face commit too, never a branch or a release asset (which can be replaced).
  assert.match(PINS.speaker.revision, /^[0-9a-f]{40}$/);
  assert.match(PINS.speaker.repo, /^[^/]+\/[^/]+$/);
  assert.ok(!/releases\/download/.test(server), 'server.py downloads nothing from a release asset');
  for (const m of PINS.huggingface) {
    assert.match(m.revision, /^[0-9a-f]{40}$/, m.name);
    // A rename upstream is a note; 'repo' keeps the name the cache folder and faster-whisper use.
    if ('renamed_to' in m) { assert.match(m.renamed_to, /^[\w.-]+\/[\w.-]+$/, m.name); assert.notStrictEqual(m.renamed_to, m.repo); }
    for (const f of m.files) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.ok(f.size > 0); }
  }
  assert.ok(PINS.huggingface.some((m) => m.role === 'punctuation'));
});

test('private address ranges', () => {
  for (const a of ['10.0.0.5', '172.16.1.1', '172.31.255.1', '192.168.0.9', '169.254.1.1', '100.64.0.2', 'fd12::1']) assert.ok(doctor.isPrivateAddress(a), a);
  for (const a of ['172.32.0.1', '8.8.8.8', '100.128.0.1', '11.0.0.1']) assert.ok(!doctor.isPrivateAddress(a), a);
});

// ---- the real entry point ----

test('node bridge/start.js --doctor: runs, exits 1 for a bridge that is not running, and creates nothing', async () => {
  const free = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const state = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-doc-')), 'state-not-made');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const r = spawnSync(process.execPath, [path.join(__dirname, 'start.js'), '--doctor', '--fast'], { env: { ...env, CUFF_STATE_DIR: state, CUFF_PORT: String(free), CUFF_CLAUDE_BIN: process.execPath, HF_HOME: path.join(path.dirname(state), 'hf') }, encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /FAIL {2}port: nothing answers on 127\.0\.0\.1:/);
  assert.match(r.stdout, /OK {4}node: /);
  assert.ok(!fs.existsSync(state), 'the doctor made the state folder');
  fs.rmSync(path.dirname(state), { recursive: true, force: true });
});

test('Codex-only installs check Codex without requiring Claude', async () => {
  const r = await run({ files: config({ CUFF_CLAUDE: '0', CUFF_CODEX: '1' }), noClaude: true });
  assert.strictEqual(r.claude, undefined);
  assert.strictEqual(r.codex.status, 'OK');
  assert.strictEqual((await run({ files: config({ CUFF_CLAUDE: '0' }) })).providers.status, 'FAIL');
});

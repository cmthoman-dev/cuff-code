'use strict';
// For the tests: a bridge run for real, on another port, with state, Claude and desktop app folders of
// its own (made up, in a temporary folder), and a pretend `claude` command, which notes every call.
// Nothing of the person's own is read or reached.
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const https = require('./test-https.js');

const TOKEN = 'test-token-0123456789';
const encodeCwd = (cwd) => cwd.replace(/[^A-Za-z0-9]/g, '-');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve) => {
  const s = net.createServer();
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

// The pretend claude. FAKE_DIR/fake.json says who each login folder is ({ who: { <folder>: org } }), what
// a cloud send answers (`cloud`) and what a model turn prints (`turn`). Background sessions it "runs"
// are kept per login folder in FAKE_DIR.
const CLAUDE = `
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const D = process.env.FAKE_DIR, args = process.argv.slice(2), dir = path.resolve(process.env.CLAUDE_CONFIG_DIR);
const fake = JSON.parse(fs.readFileSync(path.join(D, 'fake.json'), 'utf8'));
const list = path.join(D, 'agents-' + crypto.createHash('sha256').update(dir).digest('hex').slice(0, 8) + '.json');
const agents = () => { try { return JSON.parse(fs.readFileSync(list, 'utf8')); } catch { return []; } };
const note = (o) => fs.appendFileSync(path.join(D, 'calls.jsonl'), JSON.stringify({ args, dir, ...o }) + '\\n');
if (args[0] === 'agents') console.log(JSON.stringify(agents()));
else if (args[0] === 'auth') { const org = (fake.who || {})[dir]; console.log(JSON.stringify(org ? { loggedIn: true, orgId: org, subscriptionType: fake.plan, email: org.slice(0, 4) + '@example.com' } : { loggedIn: false })); }
else if (args[0] === 'attach') {
  let text = '';
  process.stdin.on('data', (d) => { text += d; if (text.endsWith('\\r')) note({ text }); });
  console.log('ready');
} else {
  note({});
  if (args[0] === '--bg') {
    const id = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : crypto.randomUUID();
    fs.writeFileSync(list, JSON.stringify([...agents(), { pid: 4000, id: id.slice(0, 8), kind: 'background', sessionId: id, status: 'idle', startedAt: Date.now() }]));
    console.log('backgrounded ' + id.slice(0, 8));
  } else if (args[0] === 'stop') fs.writeFileSync(list, JSON.stringify(agents().filter((a) => a.id !== args[1])));
  else if (args.includes('--cloud')) console.log(JSON.stringify(fake.cloud || { ok: true }));
  else if (args[0] === '-p' && fake.replyFile) {
    require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
      const input = JSON.parse(line);
      note({ text: input.message.content });
      const reply = { type: 'assistant', timestamp: new Date().toISOString(),
        message: { role: 'assistant', content: [{ type: 'text', text: 'Received by Claude.' }], stop_reason: 'end_turn' } };
      fs.appendFileSync(fake.replyFile, JSON.stringify(reply) + '\\n');
      console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'Received by Claude.' }));
    });
  } else if (args[0] === '-p') console.log(fake.turn || '{}');
}
`;
// Loaded into the bridge before it starts: its \`claude\` is the pretend one, and nothing goes out to the network.
const PRELOAD = `
const cp = require('child_process'), fs = require('fs'), path = require('path');
const real = cp.spawn;
cp.spawn = (cmd, args, opts) => (cmd === 'fake-claude' ? real(process.execPath, [path.join(process.env.FAKE_DIR, 'claude.js'), ...args], { ...opts, env: { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR, ...(opts && opts.env) } }) : real(cmd, args, opts));
globalThis.fetch = async (url) => {
  const fake = JSON.parse(fs.readFileSync(path.join(process.env.FAKE_DIR, 'fake.json'), 'utf8'));
  const r = /\\/usage$/.test(String(url)) && fake.usage;
  return new Response(JSON.stringify(r ? r.body || {} : {}), { status: r ? r.status : 404 });
};
`;

/** Makes the folders; [start] runs the bridge on them. */
function make() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-bridge-')));
  const at = (...p) => path.join(root, ...p);
  for (const d of ['cfg/projects', 'state/accounts', 'desktop/claude-code-sessions', 'fake', 'work']) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at('fake', 'claude.js'), CLAUDE);
  fs.writeFileSync(at('fake', 'preload.js'), PRELOAD);
  fs.writeFileSync(at('fake', 'fake.json'), '{}');
  let proc;
  let port;
  const b = {
    root, at, sleep, encodeCwd, out: '', token: TOKEN,
    get port() { return port; },
    fake(o) { fs.writeFileSync(at('fake', 'fake.json'), JSON.stringify(o)); },
    calls() { try { return fs.readFileSync(at('fake', 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } },
    clearCalls() { try { fs.unlinkSync(at('fake', 'calls.jsonl')); } catch {} },
    /** A finished chat's transcript in [folder]'s project, its first entry written in [cwd], [minutes] ago. */
    transcript(folder, id, cwd = folder, minutes = 5) {
      const dir = at('cfg', 'projects', encodeCwd(folder));
      fs.mkdirSync(dir, { recursive: true });
      const t = Date.now() - minutes * 60_000;
      const e = (o, i) => JSON.stringify({ isSidechain: false, cwd, sessionId: id, timestamp: new Date(t + i).toISOString(), ...o });
      const file = path.join(dir, id + '.jsonl');
      fs.writeFileSync(file, [e({ type: 'user', message: { role: 'user', content: 'Hello there' } }, 0),
        e({ type: 'assistant', message: { role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Hi.' }], stop_reason: 'end_turn' } }, 1)].join('\n') + '\n');
      fs.utimesSync(file, t / 1000, t / 1000);
      return file;
    },
    /** The app's record of a session. */
    record(account, org, n, o) {
      const dir = at('desktop', 'claude-code-sessions', account, org);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `local_${n}.json`), JSON.stringify({ sessionId: 'local_' + n, createdAt: Date.now() - 3600_000, lastActivityAt: Date.now() - 300_000, title: 'Chat ' + n, ...o }));
    },
    /** The session is open in the app, or a terminal, as `claude agents` lists it: [status] idle or busy; null: no longer. */
    open(id, status, entrypoint = 'claude-desktop', rc = '', pid = process.pid) {
      const f = at('fake', 'agents-' + require('crypto').createHash('sha256').update(at('cfg')).digest('hex').slice(0, 8) + '.json');
      let list = [];
      try { list = JSON.parse(fs.readFileSync(f, 'utf8')).filter((a) => !(a.kind === 'interactive' && a.sessionId === id)); } catch {}
      if (status) list.push({ pid, kind: 'interactive', sessionId: id, status, startedAt: Date.now() });
      fs.writeFileSync(f, JSON.stringify(list));
      fs.mkdirSync(at('cfg', 'sessions'), { recursive: true });
      fs.writeFileSync(at('cfg', 'sessions', pid + '.json'), JSON.stringify({ pid, sessionId: id, kind: 'interactive', entrypoint, startedAt: Date.now(), ...(rc && { bridgeSessionId: rc }) }));
      if (!status) fs.unlinkSync(at('cfg', 'sessions', pid + '.json'));
    },
    /** The account the app is signed in to. */
    app(account) { fs.writeFileSync(at('desktop', 'config.json'), JSON.stringify({ lastKnownAccountUuid: account })); },
    async start(env = {}) {
      port = await freePort();
      // Only the fixture decides which providers and features are enabled.
      const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/i.test(k)));
      proc = spawn(process.execPath, [path.join(__dirname, 'bridge.js')], {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
        env: {
          ...inherited, NODE_OPTIONS: '--require ' + JSON.stringify(at('fake', 'preload.js').replace(/\\/g, '/')), FAKE_DIR: at('fake'),
          CUFF_CLAUDE_BIN: 'fake-claude', CLAUDE_CONFIG_DIR: at('cfg'), CUFF_STATE_DIR: at('state'), CUFF_DESKTOP_DIR: at('desktop'),
          CUFF_ACCOUNTS: '', CUFF_HOST: '127.0.0.1', CUFF_PORT: String(port), CUFF_TOKEN: TOKEN, CUFF_TRAY: '0', ...env,
        },
      });
      proc.stderr.on('data', (d) => { b.out += d; });
      await new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('the bridge did not start: ' + b.out)), 15000);
        proc.stdout.on('data', (d) => { b.out += d; if (String(d).includes('listening')) { clearTimeout(t); resolve(); } });
        proc.on('exit', () => { clearTimeout(t); reject(new Error('the bridge exited: ' + b.out)); });
      });
    },
    stop() {
      if (proc) proc.kill();
      try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
    },
    ask(method, p, body) {
      return new Promise((resolve, reject) => {
        const r = https.request(at('state'), { host: '127.0.0.1', port, path: p, method, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
          let text = '';
          res.on('data', (d) => { text += d; });
          res.on('end', () => { let json = {}; try { json = JSON.parse(text); } catch {} resolve({ status: res.statusCode, json }); });
        });
        r.on('error', reject);
        r.end(body ? JSON.stringify(body) : undefined);
      });
    },
    async until(what, check, ms = 15000) {
      const end = Date.now() + ms;
      for (;;) {
        const v = await check();
        if (v) return v;
        if (Date.now() > end) throw new Error('never: ' + what + '\n' + b.out.slice(-2000));
        await sleep(150);
      }
    },
  };
  return b;
}

module.exports = { make };

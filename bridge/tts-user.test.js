'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseDetect, startAs, wslArgs, createStartPicker, DETECT_SCRIPT, DETECT_MARK, SUGGESTION } = require('./tts-user.js');

test('the distro\'s answer is read; anything else is no answer', () => {
  assert.strictEqual(parseDetect(DETECT_MARK + ' yes\n'), true);
  assert.strictEqual(parseDetect('motd noise\n' + DETECT_MARK + ' no\r\n'), false);
  assert.strictEqual(parseDetect(''), null);
  assert.strictEqual(parseDetect(null), null);
  assert.strictEqual(parseDetect('cuff-code-tts-user: maybe'), null);
});

test('the user and the shared uv when the distro has them, root and the old uv path otherwise', () => {
  assert.deepStrictEqual(startAs(true), { user: 'tontaube', uv: '/usr/local/bin/uv', root: false });
  assert.deepStrictEqual(startAs(false), { user: 'root', uv: '/root/.local/bin/uv', root: true });
  assert.deepStrictEqual(startAs(null), { user: 'root', uv: '/root/.local/bin/uv', root: true });
});

test('the user has no login shell, so wsl enters as root and runuser steps down to it; root runs directly', () => {
  assert.deepStrictEqual(wslArgs('tontaube', startAs(true), 'cd /x && serve'),
    ['-d', 'tontaube', '-u', 'root', '--', 'runuser', '-u', 'tontaube', '--', 'env', 'HOME=/home/tontaube', 'bash', '-lc', 'cd /x && serve']);
  assert.deepStrictEqual(wslArgs('tontaube', startAs(false), 'cd /x && serve'),
    ['-d', 'tontaube', '-u', 'root', '--', 'bash', '-lc', 'cd /x && serve']);
  // `wsl -u tontaube` would go through the nologin shell setup.sh gives the user, and be refused.
  assert.match(fs.readFileSync(path.join(__dirname, 'tts', 'setup.sh'), 'utf8'), /--shell \/usr\/sbin\/nologin "\$APP_USER"/);
  assert.notStrictEqual(wslArgs('tontaube', startAs(true), 'x')[3], 'tontaube');
});

test('the distro is asked once; later starts use the answer; the suggestion is logged once', async () => {
  let asked = 0;
  const lines = [];
  const pick = createStartPicker({ detect: async () => { asked++; return DETECT_MARK + ' no'; }, log: (l) => lines.push(l) });
  assert.strictEqual((await pick()).user, 'root');
  assert.strictEqual((await pick()).user, 'root');
  assert.strictEqual(asked, 1);
  assert.deepStrictEqual(lines, [SUGGESTION]);
  assert.match(SUGGESTION, /setup\.sh/);
});

test('simultaneous starts share one question', async () => {
  let asked = 0;
  const pick = createStartPicker({ detect: () => new Promise((r) => setTimeout(() => { asked++; r(DETECT_MARK + ' yes'); }, 10)), log: () => {} });
  const [a, b] = await Promise.all([pick(), pick()]);
  assert.strictEqual(asked, 1);
  assert.strictEqual(a.user, 'tontaube');
  assert.strictEqual(b.user, 'tontaube');
});

test('a distro that has the user is started as it, with no suggestion', async () => {
  const lines = [];
  const pick = createStartPicker({ detect: async () => DETECT_MARK + ' yes', log: (l) => lines.push(l) });
  assert.deepStrictEqual(await pick(), startAs(true));
  assert.deepStrictEqual(lines, []);
});

test('no answer (wsl failed or timed out, or threw): root now, nothing cached, no suggestion, asked again next start', async () => {
  let asked = 0;
  const answers = [null, () => { throw new Error('boom'); }, DETECT_MARK + ' yes'];
  const lines = [];
  const pick = createStartPicker({
    detect: async () => { const a = answers[asked++]; if (typeof a === 'function') a(); return a; },
    log: (l) => lines.push(l),
  });
  assert.strictEqual((await pick()).user, 'root');
  assert.strictEqual((await pick()).user, 'root');
  assert.strictEqual((await pick()).user, 'tontaube');
  assert.strictEqual(asked, 3);
  assert.deepStrictEqual(lines, []);
});

test('the detection script checks exactly what setup.sh leaves', () => {
  for (const part of ['id -u tontaube', '/usr/local/bin/uv', 'stat -c %U /opt/tontaube', '/opt/tontaube/.venv/pyvenv.cfg', '^home = /root']) {
    assert.ok(DETECT_SCRIPT.includes(part), part);
  }
  const setup = fs.readFileSync(path.join(__dirname, 'tts', 'setup.sh'), 'utf8');
  assert.match(setup, /APP_USER=tontaube/);
  assert.match(setup, /UV_BIN=\/usr\/local\/bin\/uv/);
  assert.match(setup, /APP_DIR=\/opt\/tontaube/);
  assert.match(setup, /\^home = \/root/);
});

test('bridge.js asks before it starts the server and uses the answer for the user and the uv path', () => {
  const src = fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8');
  assert.match(src, /const as = await ttsStartAs\(\)/);
  assert.match(src, /spawn\('wsl\.exe', ttsUser\.wslArgs\(TTS_DISTRO, as, run\)/);
  assert.match(src, /as\.uv \+ ' run --frozen tontaube serve'/);
  assert.ok(!src.includes("'/root/.local/bin/uv run"), 'no hard-coded root uv in the start command');
});

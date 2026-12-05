'use strict';
// Run with: node --test bridge/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const net = require('net');
const http = require('http');
const pics = require('./pictures.js');

const SID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const HASH = '0123456789abcdef';
const base = process.platform === 'win32' ? 'C:\\Temp' : '/tmp';
const TMP = pics.claudeTemp(base, '');
const scratch = path.join(TMP, HASH, SID, 'scratchpad');
const WORK = path.join(base, 'work');

test('Claude Code\'s temp folder is "claude" inside the system temp, or inside CLAUDE_CODE_TMPDIR when set', () => {
  assert.strictEqual(pics.claudeTemp(base, ''), path.join(base, 'claude'));
  assert.strictEqual(pics.claudeTemp(base, path.join(base, 'mine')), path.join(base, 'mine', 'claude'));
});

test('an image in the session\'s own scratchpad is allowed, with the scratchpad as the folder to check against', () => {
  const r = pics.pictureRoots(path.join(scratch, 'shot.png'), WORK, SID, TMP);
  assert.deepStrictEqual(r.roots, [scratch]);
  assert.deepStrictEqual(r.scratch, [scratch]);
  const deep = pics.pictureRoots(path.join(scratch, 'a', 'b', 'Shot.JPG'), WORK, SID, TMP);
  assert.deepStrictEqual(deep.roots, [scratch]);
  // the session's id in the transcript may be in either case
  assert.deepStrictEqual(pics.pictureRoots(path.join(scratch, 'x.gif'), WORK, SID.toUpperCase(), TMP).roots, [scratch]);
});

test('anything else in the temp folder is not', () => {
  const no = (file, sid = SID, label = file) => assert.deepStrictEqual(pics.pictureRoots(file, WORK, sid, TMP), { roots: [], scratch: [] }, label);
  no(path.join(TMP, HASH, OTHER, 'scratchpad', 'x.png'), SID, 'another session\'s scratchpad');
  no(path.join(TMP, HASH, SID, 'tasks', 'x.png'), SID, 'the session\'s task output folder');
  no(path.join(TMP, HASH, SID, 'x.png'), SID, 'the session folder itself');
  no(path.join(TMP, HASH, 'x.png'), SID, 'the hash folder');
  no(path.join(TMP, 'x.png'), SID, 'the claude folder');
  no(path.join(base, 'x.png'), SID, 'the temp folder');
  no(path.join(base, 'other', HASH, SID, 'scratchpad', 'x.png'), SID, 'another folder shaped like it');
  no(path.join(TMP, 'abc', SID, 'scratchpad', 'x.png'), SID, 'a short hash');
  no(path.join(TMP, HASH + '0', SID, 'scratchpad', 'x.png'), SID, 'a long hash');
  no(path.join(TMP, HASH, SID, 'scratchpad', '..', 'tasks', 'x.png'), SID, 'a .. back out of it');
  no(path.join(TMP, HASH, SID, 'scratchpad', 'notes.txt'), SID, 'not an image');
  no(path.join(TMP, HASH, SID, 'scratchpad', 'x.svg'), SID, 'svg is not served');
  no('claude/' + HASH + '/' + SID + '/scratchpad/x.png', SID, 'a relative path');
  for (const sid of ['', undefined, null, 'not-a-uuid', SID + 'x', '../' + SID]) {
    assert.deepStrictEqual(pics.pictureRoots(path.join(scratch, 'x.png'), WORK, sid, TMP), { roots: [], scratch: [] }, 'a bad session id: ' + sid);
  }
  assert.deepStrictEqual(pics.pictureRoots(path.join(scratch, 'x.png'), WORK, SID, ''), { roots: [], scratch: [] }, 'no temp folder known');
});

test('the work folder still counts, with a worktree\'s repository, and never a whole drive', () => {
  const inWork = pics.pictureRoots(path.join(WORK, 'sub', 'a.png'), WORK, SID, TMP);
  assert.deepStrictEqual(inWork, { roots: [WORK], scratch: [] });
  const wt = path.join(base, 'repo', '.claude', 'worktrees', 'feature');
  assert.deepStrictEqual(pics.pictureRoots(path.join(base, 'repo', 'docs', 'a.png'), wt, SID, TMP).roots, [path.join(base, 'repo')]);
  assert.deepStrictEqual(pics.pictureRoots(path.join(base, 'elsewhere', 'a.png'), WORK, SID, TMP).roots, []);
  assert.deepStrictEqual(pics.workRoots(path.parse(base).root), []);
  assert.deepStrictEqual(pics.workRoots('relative/dir'), []);
  assert.deepStrictEqual(pics.workRoots(undefined), []);
});

// --- Through a real bridge -----------------------------------------------------------------------------

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789abcdef';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
// A 24-bit BMP of [w] x [h], red on the left half and blue on the right.
function bmp(w, h) {
  const row = Math.ceil((w * 3) / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM', 0); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const at = 54 + y * row + x * 3; if (x < w / 2) b[at + 2] = 220; else b[at] = 220; }
  return b;
}
// The width and height a JPEG's frame header gives, or null.
function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(at + 7), h: b.readUInt16BE(at + 5) };
    at += 2 + b.readUInt16BE(at + 2);
  }
  return null;
}
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const get = (port, url) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: url, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
    let t = ''; res.on('data', (d) => { t += d; });
    res.on('end', () => { let json = null; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json }); });
  }).on('error', reject);
});

test('a bridge serves a picture from the session\'s own scratchpad and from nowhere else in the temp folder', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const port = await freePort();
  const claudeTmp = path.join(root, 'tmp', 'claude');
  const mine = path.join(claudeTmp, HASH, SID, 'scratchpad');
  const others = path.join(claudeTmp, HASH, OTHER, 'scratchpad');
  const tasks = path.join(claudeTmp, HASH, SID, 'tasks');
  const outside = path.join(root, 'outside');
  const work = path.join(root, 'work');
  for (const d of [mine, others, tasks, outside, work, 'cfg/projects/p', 'state', 'desktop'].map((d) => (path.isAbsolute(d) ? d : path.join(root, d)))) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(mine, 'shot.png'), PNG);
  fs.writeFileSync(path.join(mine, 'big.bmp'), bmp(800, 600));
  fs.writeFileSync(path.join(others, 'shot.png'), PNG);
  fs.writeFileSync(path.join(tasks, 'shot.png'), PNG);
  fs.writeFileSync(path.join(outside, 'secret.png'), PNG);
  // A link inside the scratchpad that leads out of it (skipped where links can't be made).
  let linked = false;
  try { fs.symlinkSync(outside, path.join(mine, 'link'), 'junction'); linked = true; } catch {}
  const files = [path.join(mine, 'shot.png'), path.join(others, 'shot.png'), path.join(tasks, 'shot.png'), path.join(outside, 'secret.png'), path.join(mine, 'link', 'secret.png'), path.join(mine, 'big.bmp')];
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_|^CLAUDE_CODE_TMPDIR$/.test(k)));
  const proc = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: {
    ...own, CUFF_CLAUDE_BIN: process.execPath, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), CUFF_STATE_DIR: path.join(root, 'state'),
    CUFF_DESKTOP_DIR: path.join(root, 'desktop'), CUFF_HOST: '127.0.0.1', CUFF_PORT: String(port), CUFF_TOKEN: TOKEN,
    CUFF_TRAY: '0', CLAUDE_CODE_TMPDIR: path.join(root, 'tmp'),
  } });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  try {
    await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('no start: ' + out)), 15000); proc.stdout.on('data', () => { if (out.includes('listening')) { clearTimeout(t); resolve(); } }); });
    const base = { parentUuid: null, isSidechain: false, sessionId: SID, cwd: work, version: '2.1.332' };
    const lines = [
      { ...base, uuid: '00000000-0000-4000-8000-000000000001', type: 'user', timestamp: '2030-01-01T00:00:00Z', message: { role: 'user', content: 'Send the pictures.' } },
      { ...base, uuid: '00000000-0000-4000-8000-000000000002', type: 'assistant', timestamp: '2030-01-01T00:00:01Z', message: { role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'toolu_1', name: 'SendUserFile', input: { caption: 'Here', files } }] } },
    ];
    fs.writeFileSync(path.join(root, 'cfg', 'projects', 'p', SID + '.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    const got = (await get(port, `/api/messages?project=p&session=${SID}&n=10`)).json;
    const card = got.messages.flatMap((m) => m.cards || []).find((c) => c.kind === 'file');
    assert.ok(card, JSON.stringify(got).slice(0, 300));
    const ids = card.items.map((i) => i.image);
    assert.ok(ids[0], 'the session\'s own scratchpad');
    assert.strictEqual(ids[1], '', 'another session\'s scratchpad');
    assert.strictEqual(ids[2], '', 'the session\'s task output folder');
    assert.strictEqual(ids[3], '', 'outside the temp folder');
    if (process.platform === 'win32') {
      const ok = await get(port, '/api/picture?id=' + ids[0]);
      assert.strictEqual(ok.status, 200);
      assert.ok(ok.json.data.length > 100);
      // A bigger picture is made small for the watch, keeping its shape: 360 across, not a 1x1 dot
      // (which the watch stretched into a dark box).
      const st = fs.statSync(path.join(mine, 'big.bmp'));
      // A copy left by an older bridge, under the name it used then, is not served again.
      fs.mkdirSync(path.join(root, 'state', 'thumbs'), { recursive: true });
      fs.writeFileSync(path.join(root, 'state', 'thumbs', ids[5] + '-' + Math.round(st.mtimeMs) + '.jpg'), 'stale');
      const big = await get(port, '/api/picture?id=' + ids[5]);
      assert.strictEqual(big.status, 200, JSON.stringify(big.json));
      const jpg = Buffer.from(big.json.data, 'base64');
      assert.deepStrictEqual(jpegSize(jpg), { w: 360, h: 270 });
      // The link in the scratchpad is a name inside it, so it gets an id; reading it is refused, as it leads out.
      if (linked) {
        assert.ok(ids[4]);
        assert.strictEqual((await get(port, '/api/picture?id=' + ids[4])).status, 403, 'a link out of the scratchpad is not followed');
      }
    }
  } finally {
    proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

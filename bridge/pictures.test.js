'use strict';
// Run with: node --test bridge/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawn, spawnSync } = require('child_process');
const net = require('net');
const testHttps = require('./test-https.js'); // the app API is https only, held to the bridge's key
const pics = require('./pictures.js');

const SID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const HASH = '0123456789abcdef';
const base = process.platform === 'win32' ? 'C:\\Temp' : '/tmp';
const TMP = pics.claudeTemp(base, '');
const scratch = path.join(TMP, HASH, SID, 'scratchpad');
const WORK = path.join(base, 'work');
const PROJECTS = path.join(base, 'cfg', 'projects');
const results = path.join(PROJECTS, 'p', SID, 'tool-results');
const rootsOf = (file, cwd = WORK, sid = SID, tmp = TMP, projects = PROJECTS) => {
  const r = pics.pictureRoots(file, cwd, sid, tmp, projects);
  return { roots: r.roots, scratch: r.scratch, results: r.results };
};
const NONE = { roots: [], scratch: [], results: [] };

test('Claude Code\'s temp folder is "claude" inside the system temp, or inside CLAUDE_CODE_TMPDIR when set', () => {
  assert.strictEqual(pics.claudeTemp(base, ''), path.join(base, 'claude'));
  assert.strictEqual(pics.claudeTemp(base, path.join(base, 'mine')), path.join(base, 'mine', 'claude'));
});

test('an image in the session\'s own scratchpad is allowed, with the scratchpad as the folder to check against', () => {
  assert.deepStrictEqual(rootsOf(path.join(scratch, 'shot.png')), { roots: [scratch], scratch: [scratch], results: [] });
  assert.deepStrictEqual(rootsOf(path.join(scratch, 'a', 'b', 'Shot.JPG')).roots, [scratch]);
  // the session's id in the transcript may be in either case
  assert.deepStrictEqual(rootsOf(path.join(scratch, 'x.gif'), WORK, SID.toUpperCase()).roots, [scratch]);
  assert.deepStrictEqual(rootsOf(path.join(scratch, 'x.webp')).roots, [scratch], 'WebP is a picture too');
});

test('anything else in the temp folder is not', () => {
  const no = (file, sid = SID, label = file) => assert.deepStrictEqual(rootsOf(file, WORK, sid), NONE, label);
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
  for (const sid of ['', undefined, null, 'not-a-uuid', SID + 'x', '../' + SID]) {
    assert.deepStrictEqual(pics.pictureRoots(path.join(scratch, 'x.png'), WORK, sid, TMP, PROJECTS).roots, [], 'a bad session id: ' + sid);
  }
  assert.deepStrictEqual(rootsOf(path.join(scratch, 'x.png'), WORK, SID, ''), NONE, 'no temp folder known');
});

test('the session\'s own tool-results folder is allowed, and no other session\'s', () => {
  assert.deepStrictEqual(rootsOf(path.join(results, 'shot.png')), { roots: [results], scratch: [], results: [results] });
  assert.deepStrictEqual(rootsOf(path.join(results, 'deep', 'shot.png'), WORK, SID.toUpperCase()).roots, [results]);
  const no = (file, label) => assert.deepStrictEqual(rootsOf(file), NONE, label);
  no(path.join(PROJECTS, 'p', OTHER, 'tool-results', 'shot.png'), 'another session\'s');
  no(path.join(PROJECTS, 'p', SID, 'subagents', 'shot.png'), 'another folder of the session');
  no(path.join(PROJECTS, 'p', SID, 'shot.png'), 'the session\'s folder itself');
  no(path.join(PROJECTS, 'p', 'shot.png'), 'the project folder');
  no(path.join(PROJECTS, 'p', SID, 'tool-results', '..', 'x', 'shot.png'), 'a .. back out of it');
  no(path.join(base, 'elsewhere', 'p', SID, 'tool-results', 'shot.png'), 'another folder shaped like it');
  assert.deepStrictEqual(rootsOf(path.join(results, 'shot.png'), WORK, SID, TMP, ''), NONE, 'no projects folder known');
});

test('a relative path is taken from the session\'s work folder, then checked like any other', () => {
  assert.strictEqual(pics.pictureRoots(path.join('shots', 'a.png'), WORK, SID, TMP, PROJECTS).file, path.join(WORK, 'shots', 'a.png'));
  assert.deepStrictEqual(rootsOf(path.join('shots', 'a.png')).roots, [WORK]);
  assert.deepStrictEqual(rootsOf(path.join('..', 'elsewhere', 'a.png')), NONE, 'a .. out of the work folder');
  assert.deepStrictEqual(rootsOf('a.png', 'relative/dir'), NONE, 'no work folder to take it from');
});

test('the work folder still counts, with a worktree\'s repository, and never a whole drive', () => {
  assert.deepStrictEqual(rootsOf(path.join(WORK, 'sub', 'a.png')), { roots: [WORK], scratch: [], results: [] });
  const wt = path.join(base, 'repo', '.claude', 'worktrees', 'feature');
  assert.deepStrictEqual(rootsOf(path.join(base, 'repo', 'docs', 'a.png'), wt).roots, [path.join(base, 'repo')]);
  assert.deepStrictEqual(rootsOf(path.join(base, 'elsewhere', 'a.png')).roots, []);
  assert.deepStrictEqual(pics.workRoots(path.parse(base).root), []);
  assert.deepStrictEqual(pics.workRoots('relative/dir'), []);
  assert.deepStrictEqual(pics.workRoots(undefined), []);
});

// --- Made-up pictures -----------------------------------------------------------------------------------

// A PNG of [w] x [h] whose pixel at (x, y) is [rgba](x, y).
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) Buffer.from(rgba(x, y)).copy(raw, y * (w * 4 + 1) + 1 + x * 4);
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const c = Buffer.alloc(4); c.writeUInt32BE(crc(t)); return Buffer.concat([len, t, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// A dark square on a see-through background, as a diagram might be drawn.
const CLEAR_PNG = png(100, 100, (x, y) => (x >= 30 && x < 70 && y >= 30 && y < 70 ? [20, 20, 20, 255] : [0, 0, 0, 0]));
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
// An 80x40 JPEG, red on the left half and blue on the right, whose EXIF orientation (6) says to turn it
// a quarter clockwise to show it: upright it is 40x80, red at the top.
const TURNED_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAoAFADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDmaKKK8o+/CiiigArGrZrGr6rhn/l7/wBu/qfNcQ/8u/n+gUUUV9UfNhRRRQBs0UUV+Vn6SFFFFABWNWzWNX1XDP8Ay9/7d/U+a4h/5d/P9Aooor6o+bCiiigDZooor8rP0kKKKKACsaiivquGf+Xv/bv6nzXEP/Lv5/oFFFFfVHzYUUUUAf/Z', 'base64');
// A 64x48 lossless WebP, green on the left half and yellow on the right.
const WEBP = Buffer.from('UklGRigAAABXRUJQVlA4TBwAAAAvP8ALAA9wU/0b6Mf8xwGxYDJ/6RQ6I/ofVfAd', 'base64');

test('a picture file cut short is told apart from a whole one', () => {
  const whole = CLEAR_PNG;
  const cut = whole.subarray(0, whole.length - 30);
  assert.strictEqual(pics.cutShort(whole.subarray(0, 16), whole.subarray(-4096)), false);
  assert.strictEqual(pics.cutShort(cut.subarray(0, 16), cut.subarray(-4096)), true, 'a PNG without its end');
  assert.strictEqual(pics.cutShort(TURNED_JPEG.subarray(0, 16), TURNED_JPEG.subarray(-4096)), false);
  const cutJpeg = TURNED_JPEG.subarray(0, 600);
  assert.strictEqual(pics.cutShort(cutJpeg.subarray(0, 16), cutJpeg.subarray(-4096)), true, 'a JPEG without its end');
  assert.strictEqual(pics.cutShort(WEBP.subarray(0, 16), WEBP.subarray(-4096)), false, 'not judged');
});

test('small copies are named by picture, version, size and the way they are drawn; others are cleared away', () => {
  const id = '0123456789abcdef';
  const now = Date.now();
  const day = 86_400_000;
  assert.strictEqual(pics.thumbName(id, 1234, 360), `${id}-1234-360-r3.jpg`);
  assert.strictEqual(pics.staleThumb(pics.thumbName(id, 1234, 360), now - day, now, 30 * day), false);
  assert.strictEqual(pics.staleThumb(pics.thumbName(id, 'b', 360), now - day, now, 30 * day), false);
  assert.strictEqual(pics.staleThumb(pics.thumbName(id, 1234, 360), now - 31 * day, now, 30 * day), true, 'old');
  for (const old of [`${id}-1234.jpg`, `${id}-1234-360.jpg`, `${id}-1234-360-r2.jpg.part`, `${id}-src.png`, 'notes.txt']) {
    assert.strictEqual(pics.staleThumb(old, now, now, 30 * day), true, old);
  }
});

// --- Through a real bridge -----------------------------------------------------------------------------

const BRIDGE = path.join(__dirname, 'bridge.js');
const TOKEN = 'test-token-0123456789abcdef';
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
// The colours of a JPEG at the given [x, y] points, read by Windows itself (the tests that use it run on Windows).
function pixels(jpg, points) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-px-')), 'p.jpg');
  fs.writeFileSync(file, jpg);
  const ps = `Add-Type -AssemblyName System.Drawing; $b = New-Object System.Drawing.Bitmap '${file}'; ` +
    points.map(([x, y]) => `$c = $b.GetPixel(${x}, ${y}); "$($c.R),$($c.G),$($c.B)"`).join('; ') + '; $b.Dispose()';
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  try { fs.rmSync(path.dirname(file), { recursive: true, force: true }); } catch {}
  return r.stdout.trim().split(/\r?\n/).map((l) => l.split(',').map(Number));
}
// Whether this Windows has a WebP codec for WIC.
function wicReadsWebp() {
  const ps = 'Add-Type -AssemblyName PresentationCore, WindowsBase; ' +
    `$s = New-Object IO.MemoryStream(, [Convert]::FromBase64String('${WEBP.toString('base64')}')); ` +
    "try { [void][System.Windows.Media.Imaging.BitmapDecoder]::Create($s, 'None', 'OnLoad'); 'yes' } catch { 'no' }";
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  return (r.stdout || '').trim() === 'yes';
}
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
let STATE_ROOT; // the folder of the bridge the running test started
const get = (port, url) => new Promise((resolve, reject) => {
  testHttps.get(path.join(STATE_ROOT, 'state'), { host: '127.0.0.1', port, path: url, headers: { Authorization: 'Bearer ' + TOKEN } }, (res) => {
    let t = ''; res.on('data', (d) => { t += d; });
    res.on('end', () => { let json = null; try { json = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json }); });
  }).on('error', reject);
});

// A bridge of its own in a folder of its own: [root] holds its state, Claude's config (cfg) and temp folder (tmp).
async function startBridge(root, env = {}) {
  STATE_ROOT = root;
  const port = await freePort();
  for (const d of ['cfg/projects/p', 'state', 'desktop', 'tmp']) fs.mkdirSync(path.join(root, d), { recursive: true });
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_|^CLAUDE_CODE_TMPDIR$/.test(k)));
  const proc = spawn(process.execPath, [BRIDGE], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env: {
    ...own, CUFF_CLAUDE_BIN: process.execPath, CLAUDE_CONFIG_DIR: path.join(root, 'cfg'), CUFF_STATE_DIR: path.join(root, 'state'),
    CUFF_DESKTOP_DIR: path.join(root, 'desktop'), CUFF_HOST: '127.0.0.1', CUFF_PORT: String(port), CUFF_TOKEN: TOKEN,
    CUFF_TRAY: '0', CLAUDE_CODE_TMPDIR: path.join(root, 'tmp'), ...env,
  } });
  let out = '';
  proc.stdout.on('data', (d) => { out += d; });
  proc.stderr.on('data', (d) => { out += d; });
  await new Promise((resolve, reject) => { const t = setTimeout(() => reject(new Error('no start: ' + out)), 15000); proc.stdout.on('data', () => { if (out.includes('listening')) { clearTimeout(t); resolve(); } }); });
  return { port, proc, log: () => out };
}

const at = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// A transcript for session SID working in [work]: [entries] are { type, content } in order.
function transcript(root, work, entries) {
  const head = { parentUuid: null, isSidechain: false, sessionId: SID, cwd: work, version: '2.1.332' };
  const lines = entries.map((e, n) => ({
    ...head, uuid: at(n + 1), type: e.type, timestamp: `2030-01-01T00:00:${String(n).padStart(2, '0')}Z`,
    message: e.type === 'user' ? { role: 'user', content: e.content } : { role: 'assistant', model: 'claude-opus-5-5', stop_reason: 'tool_use', content: e.content },
  }));
  fs.writeFileSync(path.join(root, 'cfg', 'projects', 'p', SID + '.jsonl'), lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
}
const sendFiles = (files, caption = 'Here') => ({ type: 'assistant', content: [{ type: 'tool_use', id: 'toolu_' + Math.random().toString(36).slice(2), name: 'SendUserFile', input: { caption, files } }] });
const imageBlock = (buf, type) => ({ type: 'image', source: { type: 'base64', media_type: type, data: buf.toString('base64') } });
const messages = async (port) => (await get(port, `/api/messages?project=p&session=${SID}&n=30`)).json.messages;
const cardsOf = (msgs, kind) => msgs.flatMap((m) => m.cards || []).filter((c) => c.kind === kind);

test('a bridge gives pictures ids from the session\'s own folders only, and each its version', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const claudeTmp = path.join(root, 'tmp', 'claude');
  const mine = path.join(claudeTmp, HASH, SID, 'scratchpad');
  const others = path.join(claudeTmp, HASH, OTHER, 'scratchpad');
  const tasks = path.join(claudeTmp, HASH, SID, 'tasks');
  const outside = path.join(root, 'outside');
  const work = path.join(root, 'work');
  const own = path.join(root, 'cfg', 'projects', 'p', SID, 'tool-results');
  const theirs = path.join(root, 'cfg', 'projects', 'p', OTHER, 'tool-results');
  for (const d of [mine, others, tasks, outside, path.join(work, 'shots'), own, theirs]) fs.mkdirSync(d, { recursive: true });
  for (const f of [path.join(mine, 'shot.png'), path.join(others, 'shot.png'), path.join(tasks, 'shot.png'), path.join(outside, 'secret.png'), path.join(work, 'shots', 'rel.png'), path.join(own, 'r.png'), path.join(theirs, 'r.png')]) fs.writeFileSync(f, CLEAR_PNG);
  let linked = false;
  try { fs.symlinkSync(outside, path.join(mine, 'link'), 'junction'); linked = true; } catch {}
  const b = await startBridge(root);
  try {
    const files = [path.join(mine, 'shot.png'), path.join(others, 'shot.png'), path.join(tasks, 'shot.png'), path.join(outside, 'secret.png'), path.join(mine, 'link', 'secret.png'), path.join('shots', 'rel.png')];
    transcript(root, work, [
      { type: 'user', content: 'Send the pictures.' },
      sendFiles(files),
      sendFiles([path.join(own, 'r.png'), path.join(theirs, 'r.png')]),
    ]);
    const cards = cardsOf(await messages(b.port), 'file');
    assert.strictEqual(cards.length, 2, JSON.stringify(cards));
    const ids = cards[0].items.map((i) => i.image);
    assert.ok(ids[0], 'the session\'s own scratchpad');
    assert.strictEqual(ids[1], '', 'another session\'s scratchpad');
    assert.strictEqual(ids[2], '', 'the session\'s task output folder');
    assert.strictEqual(ids[3], '', 'outside the temp folder');
    if (linked) assert.ok(ids[4], 'a link in the scratchpad is a name inside it (reading it is refused below)');
    assert.ok(ids[5], 'a relative path, in the work folder');
    assert.ok(cards[1].items[0].image, 'the session\'s own tool-results folder');
    assert.strictEqual(cards[1].items[1].image, '', 'another session\'s tool-results folder');
    // Each picture carries its file's change time: a file made again under the same name is fetched again.
    const v0 = cards[0].items[0].v;
    assert.match(v0, /^\d+$/);
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(path.join(mine, 'shot.png'), later, later);
    const v1 = cardsOf(await messages(b.port), 'file')[0].items[0].v;
    assert.notStrictEqual(v1, v0);
    if (linked) assert.strictEqual((await get(b.port, '/api/picture?id=' + ids[4])).status, 403, 'a link out of the scratchpad is not followed');
    assert.strictEqual((await get(b.port, '/api/picture?id=0000000000000000')).status, 404);
  } finally {
    b.proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test('pictures you pasted show with your message, and those a tool handed Claude as one card', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  const b = await startBridge(root, { CUFF_PICTURE_TOOL: 'raw' });
  try {
    const result = (id) => ({ type: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: [{ type: 'text', text: 'shot' }, imageBlock(CLEAR_PNG, 'image/png')] }] });
    transcript(root, work, [
      { type: 'user', content: [imageBlock(CLEAR_PNG, 'image/png')] }, // only a picture
      { type: 'assistant', content: [{ type: 'text', text: 'A square.' }] },
      { type: 'user', content: [{ type: 'text', text: 'And these?' }, imageBlock(WEBP, 'image/webp'), imageBlock(TURNED_JPEG, 'image/jpeg')] },
      { type: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__browser__screenshot', input: {} }] },
      result('t1'),
      { type: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'x.png' } }] },
      result('t2'),
      { type: 'assistant', content: [{ type: 'text', text: 'Both are squares.' }] },
    ]);
    const msgs = await messages(b.port);
    const mine = msgs.filter((m) => m.role === 'user');
    assert.strictEqual(mine.length, 2, JSON.stringify(msgs));
    assert.strictEqual(mine[0].text, '');
    assert.deepStrictEqual(mine[0].cards.map((c) => c.kind), ['picture']);
    assert.strictEqual(mine[0].cards[0].items[0].v, 'b');
    assert.strictEqual(mine[1].text, 'And these?');
    assert.strictEqual(mine[1].cards[0].items.length, 2);
    const seen = cardsOf(msgs, 'seen');
    assert.strictEqual(seen.length, 1, 'screenshots one after another make one card');
    assert.strictEqual(seen[0].items.length, 2);
    assert.ok(msgs.some((m) => m.text === 'Both are squares.'));
    // Read back from the transcript when asked for: here as they are (no tool to make them small).
    const pasted = await get(b.port, '/api/picture?id=' + mine[0].cards[0].items[0].image);
    assert.strictEqual(pasted.status, 200, JSON.stringify(pasted.json));
    assert.deepStrictEqual(Buffer.from(pasted.json.data, 'base64'), CLEAR_PNG);
    assert.strictEqual(pasted.json.type, 'image/png');
    const webp = await get(b.port, '/api/picture?id=' + mine[1].cards[0].items[0].image);
    assert.strictEqual(webp.json.type, 'image/webp');
    assert.strictEqual((await get(b.port, '/api/picture?id=' + seen[0].items[1].image)).status, 200);
  } finally {
    b.proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test('with no tool to make pictures small, the bridge sends them as they are, up to a size, and says why not past it', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'small.png'), CLEAR_PNG);
  fs.writeFileSync(path.join(work, 'big.bmp'), bmp(700, 600)); // 1.2 MB
  fs.writeFileSync(path.join(work, 'cut.png'), CLEAR_PNG.subarray(0, CLEAR_PNG.length - 30));
  const b = await startBridge(root, { CUFF_PICTURE_TOOL: 'raw' });
  try {
    transcript(root, work, [{ type: 'user', content: 'Pictures?' }, sendFiles(['small.png', 'big.bmp', 'cut.png'])]);
    const ids = cardsOf(await messages(b.port), 'file')[0].items.map((i) => i.image);
    const small = await get(b.port, '/api/picture?id=' + ids[0]);
    assert.strictEqual(small.status, 200);
    assert.strictEqual(small.json.raw, true);
    assert.deepStrictEqual(Buffer.from(small.json.data, 'base64'), CLEAR_PNG);
    const big = await get(b.port, '/api/picture?id=' + ids[1]);
    assert.strictEqual(big.status, 413);
    assert.match(big.json.error, /Too big/);
    const cut = await get(b.port, '/api/picture?id=' + ids[2]);
    assert.strictEqual(cut.status, 422);
    assert.match(cut.json.error, /cut short/);
    assert.match(b.log(), /picture [0-9a-f]{16}: The picture file is cut short/, 'failures are in the bridge\'s log');
  } finally {
    b.proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test('copies drawn the old way, and old ones, are cleared away when the bridge starts', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const thumbs = path.join(root, 'state', 'thumbs');
  fs.mkdirSync(thumbs, { recursive: true });
  const id = '0123456789abcdef';
  const keep = pics.thumbName(id, 1234, 360);
  const old = pics.thumbName(id, 99, 360);
  for (const n of [`${id}-1234.jpg`, `${id}-1234-360.jpg`, keep, old, keep + '.part']) fs.writeFileSync(path.join(thumbs, n), 'x');
  const long = new Date(Date.now() - 40 * 86_400_000);
  fs.utimesSync(path.join(thumbs, old), long, long);
  const b = await startBridge(root);
  try {
    for (let n = 0; n < 50 && fs.readdirSync(thumbs).length > 1; n++) await new Promise((r) => setTimeout(r, 100));
    assert.deepStrictEqual(fs.readdirSync(thumbs), [keep]);
  } finally {
    b.proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test('a Windows bridge makes pictures small, upright, on white, and keeps long thin ones visible', { skip: process.platform !== 'win32' && 'the small copies are made by Windows' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  const put = { 'big.bmp': bmp(800, 600), 'clear.png': CLEAR_PNG, 'turned.jpg': TURNED_JPEG, 'pic.webp': WEBP, 'strip.bmp': bmp(2000, 10), 'cut.png': CLEAR_PNG.subarray(0, CLEAR_PNG.length - 30) };
  for (const [n, buf] of Object.entries(put)) fs.writeFileSync(path.join(work, n), buf);
  fs.mkdirSync(path.join(work, 'shots'));
  fs.writeFileSync(path.join(work, 'shots', 'rel.bmp'), bmp(400, 200));
  const b = await startBridge(root);
  try {
    const names = [...Object.keys(put), path.join('shots', 'rel.bmp')];
    transcript(root, work, [
      { type: 'user', content: [{ type: 'text', text: 'Look' }, imageBlock(CLEAR_PNG, 'image/png')] },
      sendFiles(names.slice(0, 6).map((n) => path.join(work, n))),
      sendFiles([names[6]]),
    ]);
    const msgs = await messages(b.port);
    const [one, two] = cardsOf(msgs, 'file');
    const id = (n) => (n < 6 ? one.items[n] : two.items[0]).image;
    const pic = async (pid) => { const r = await get(b.port, '/api/picture?id=' + pid); assert.strictEqual(r.status, 200, JSON.stringify(r.json)); assert.strictEqual(r.json.type, 'image/jpeg'); return Buffer.from(r.json.data, 'base64'); };

    // 360 across, keeping its shape: not a 1x1 dot (which the watch stretched into a dark box).
    assert.deepStrictEqual(jpegSize(await pic(id(0))), { w: 360, h: 270 });
    // See-through parts come out white, so a dark drawing on them still shows.
    const clear = await pic(id(1));
    assert.deepStrictEqual(jpegSize(clear), { w: 100, h: 100 });
    const [corner, middle] = pixels(clear, [[3, 3], [50, 50]]);
    assert.ok(corner.every((c) => c > 230), 'white around: ' + corner);
    assert.ok(middle.every((c) => c < 60), 'the dark square: ' + middle);
    // Turned the way its EXIF orientation says: 40x80, red at the top, blue at the bottom.
    const turned = await pic(id(2));
    assert.deepStrictEqual(jpegSize(turned), { w: 40, h: 80 });
    const [top, bottom] = pixels(turned, [[20, 10], [20, 70]]);
    assert.ok(top[0] > 150 && top[2] < 100, 'red at the top: ' + top);
    assert.ok(bottom[2] > 150 && bottom[0] < 100, 'blue at the bottom: ' + bottom);
    // WebP, through Windows' own codec (Windows 10 and 11 have it; a server edition may not, and then
    // the watch is told Windows couldn't read it).
    if (wicReadsWebp()) {
      const webp = await pic(id(3));
      assert.deepStrictEqual(jpegSize(webp), { w: 64, h: 48 });
      const [green, yellow] = pixels(webp, [[10, 24], [54, 24]]);
      assert.ok(green[1] > 120 && green[0] < 80, 'green on the left: ' + green);
      assert.ok(yellow[0] > 200 && yellow[1] > 200, 'yellow on the right: ' + yellow);
    } else {
      const webp = await get(b.port, '/api/picture?id=' + id(3));
      assert.strictEqual(webp.status, 500);
      assert.match(webp.json.error, /Windows couldn't read/);
    }
    // A long thin strip keeps a short side of 40 (its middle shown), not 2 pixels; and no dark edges.
    const strip = await pic(id(4));
    assert.deepStrictEqual(jpegSize(strip), { w: 360, h: 40 });
    const [edge, low] = pixels(strip, [[60, 0], [60, 39]]);
    assert.ok(edge[0] > 150 && low[0] > 150, 'no dark edge: ' + edge + ' ' + low);
    // A file cut short is an error the watch can show, not a black picture.
    const cut = await get(b.port, '/api/picture?id=' + id(5));
    assert.strictEqual(cut.status, 422);
    // A relative path, from the session's work folder.
    assert.deepStrictEqual(jpegSize(await pic(id(6))), { w: 360, h: 180 });
    // A pasted picture, read from the transcript.
    const pasted = cardsOf(msgs, 'picture')[0].items[0].image;
    assert.deepStrictEqual(jpegSize(await pic(pasted)), { w: 100, h: 100 });
  } finally {
    b.proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test('elsewhere, ImageMagick makes pictures small when it is installed', { skip: process.platform === 'win32' && 'a Windows bridge uses Windows' }, async (t) => {
  const im = ['magick', 'convert'].find((bin) => { const r = spawnSync(bin, ['-version'], { encoding: 'utf8' }); return !r.error && /ImageMagick/.test(r.stdout || ''); });
  if (!im) { t.skip('ImageMagick is not installed'); return; }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pic-'));
  const work = path.join(root, 'work');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'big.bmp'), bmp(800, 600));
  fs.writeFileSync(path.join(work, 'turned.jpg'), TURNED_JPEG);
  const b = await startBridge(root);
  try {
    transcript(root, work, [{ type: 'user', content: 'Pictures?' }, sendFiles(['big.bmp', 'turned.jpg'])]);
    const ids = cardsOf(await messages(b.port), 'file')[0].items.map((i) => i.image);
    const big = await get(b.port, '/api/picture?id=' + ids[0]);
    assert.strictEqual(big.status, 200, JSON.stringify(big.json));
    assert.deepStrictEqual(jpegSize(Buffer.from(big.json.data, 'base64')), { w: 360, h: 270 });
    const turned = await get(b.port, '/api/picture?id=' + ids[1]);
    assert.deepStrictEqual(jpegSize(Buffer.from(turned.json.data, 'base64')), { w: 40, h: 80 });
  } finally {
    b.proc.kill();
    try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

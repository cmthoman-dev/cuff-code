'use strict';
// The release's bridge bundle (what scripts/build-bridge-bundle.js makes and update.js installs) and the
// small tar reader that unpacks it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const tar = require('./tar.js');
const { build, collect } = require('../scripts/build-bridge-bundle.js');

const ROOT = path.resolve(__dirname, '..');
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();

// --- the bridge bundle ---

test('the bridge bundle holds what runs on the computer and nothing else, and is the same bytes every time', () => {
  const files = collect(ROOT);
  for (const need of ['VERSION', 'bridge/bridge.js', 'bridge/start.js', 'bridge/update.js', 'bridge/tar.js', 'bridge/releases.js', 'bridge/version.js', 'bridge/release-keys.js', 'bridge/release-key.pub', 'hooks/hooks.json', '.claude-plugin/plugin.json', 'install.ps1', 'scripts/common.ps1', 'LICENSE']) {
    assert.ok(files.includes(need), need + ' is in the bundle');
  }
  assert.ok(!files.some((f) => /\.test\.js$/.test(f) || /(^|\/)test_/.test(f)), 'no tests');
  assert.ok(!files.some((f) => /^(app|mobile|docs|gradle|\.github)\//.test(f) || f.startsWith('scripts/test-') || f === 'scripts/check-version.js'), 'no apps, docs or build files');
  assert.ok(!files.some((f) => /\.venv|__pycache__|\/models\//.test(f)));

  const a = build({ root: ROOT });
  const b = build({ root: ROOT });
  assert.strictEqual(a.name, 'bridge-bundle-v' + VERSION + '.tar.gz');
  assert.ok(a.bytes.equals(b.bytes), 'a rebuild is byte for byte the same');
  const entries = tar.unpackGz(a.bytes, { strip: 1 });
  assert.strictEqual(entries.find((e) => e.path === 'VERSION').data.toString().trim(), VERSION);
  assert.strictEqual(entries.filter((e) => !e.dir).length, files.length);
  // Inside one folder named for the version, as `tar xzf` would want it.
  const raw = tar.unpack(zlib.gunzipSync(a.bytes));
  assert.ok(raw.every((e) => e.path === 'cuff-code-bridge-' + VERSION || e.path.startsWith('cuff-code-bridge-' + VERSION + '/')));
  assert.throws(() => build({ root: ROOT, tag: 'v0.0.1' }), /not v/);
});

test('the bundle\'s gzip header is the same on every system: OS byte 3 (Unix), no time', () => {
  const { bytes } = build({ root: ROOT });
  assert.deepStrictEqual([...bytes.subarray(0, 4)], [0x1f, 0x8b, 8, 0], 'gzip, deflate, no flags (no name, no comment)');
  assert.deepStrictEqual([...bytes.subarray(4, 8)], [0, 0, 0, 0], 'no modification time');
  // zlib writes the OS byte of the system it runs on (10 on Windows, 3 on Linux and macOS): fixed, so they agree.
  assert.strictEqual(bytes[9], 3);
  assert.ok(zlib.gunzipSync(bytes).length > 0, 'still a gzip file that unpacks');
});

// --- the tar reader ---

test('tar: files with long names and any size come back as they went in', () => {
  const long = 'a'.repeat(60) + '/' + 'b'.repeat(60) + '/' + 'c'.repeat(60) + '.txt';
  const big = Buffer.alloc(1300, 7);
  const out = tar.unpack(tar.pack([{ path: 'x/small.txt', data: Buffer.from('hi') }, { path: 'x/' + long, data: big, mode: 0o755 }, { path: 'x/empty', data: Buffer.alloc(0) }]), { strip: 1 });
  const by = Object.fromEntries(out.filter((e) => !e.dir).map((e) => [e.path, e]));
  assert.strictEqual(by['small.txt'].data.toString(), 'hi');
  assert.ok(by[long].data.equals(big));
  assert.strictEqual(by[long].mode, 0o755);
  assert.strictEqual(by['empty'].data.length, 0);
  assert.throws(() => tar.pack([{ path: 'x'.repeat(300), data: Buffer.alloc(0) }]), /too long/);
});

test('tar: a damaged, cut-off, repeating or oversized archive is refused', () => {
  const good = tar.pack([{ path: 'x/a.txt', data: Buffer.from('hello') }]);
  const damaged = Buffer.from(good); damaged[10] ^= 0xff;
  assert.throws(() => tar.unpack(damaged), /checksum/);
  assert.throws(() => tar.unpack(tar.pack([{ path: 'x/a.txt', data: Buffer.alloc(1000) }]).subarray(0, 512 * 2 + 100)), /cut off/);
  assert.throws(() => tar.unpack(tar.pack([{ path: 'x/a', data: Buffer.alloc(0) }, { path: 'x/A', data: Buffer.alloc(0) }])), /twice/);
  assert.throws(() => tar.unpack(tar.pack([{ path: 'x/a', data: Buffer.alloc(100) }]), { maxBytes: 50 }), /more than/);
  assert.throws(() => tar.unpack(tar.pack([{ path: 'x/a', data: Buffer.alloc(0) }, { path: 'x/b', data: Buffer.alloc(0) }]), { maxFiles: 2 }), /more than 2 entries/);
  assert.throws(() => tar.unpackGz(zlib.gzipSync(Buffer.alloc(3 * 1024 * 1024)), { maxBytes: 100 }), /larger|exceed|Cannot/i);
});

test('tar: paths that leave the folder are unsafe', () => {
  for (const p of ['../a', 'a/../../b', '/abs', 'a//b', 'a/./b', 'C:/x', 'a\\b', 'a\0b', '']) assert.throws(() => tar.safePath(p), /unsafe path/, JSON.stringify(p));
  assert.strictEqual(tar.safePath('a/b/'), 'a/b');
});

test('tar: writeEntries stays inside its folder and does not overwrite', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-tar-'));
  try {
    tar.writeEntries(path.join(dir, 'out'), [{ path: 'a/b.txt', data: Buffer.from('1'), mode: 0o644 }]);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'out', 'a', 'b.txt'), 'utf8'), '1');
    assert.throws(() => tar.writeEntries(path.join(dir, 'out'), [{ path: 'a/b.txt', data: Buffer.from('2'), mode: 0o644 }]), /EEXIST/);
    assert.throws(() => tar.writeEntries(path.join(dir, 'out'), [{ path: '../x', data: Buffer.from('2'), mode: 0o644 }]), /outside/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a release candidate\'s bundle is the release\'s files and a CANDIDATE file, under the candidate\'s name', () => {
  const tar = require('./tar.js');
  const plain = build({ root: ROOT, tag: 'v' + VERSION });
  const rc = build({ root: ROOT, tag: 'v' + VERSION + '-rc.3' });
  assert.strictEqual(plain.name, 'bridge-bundle-v' + VERSION + '.tar.gz');
  assert.strictEqual(rc.name, 'bridge-bundle-v' + VERSION + '-rc.3.tar.gz');
  const files = (b) => new Map(tar.unpackGz(b.bytes, { strip: 1 }).filter((e) => !e.dir).map((e) => [e.path, e.data]));
  const a = files(plain), b = files(rc);
  assert.ok(!a.has('CANDIDATE'));
  assert.strictEqual(b.get('CANDIDATE').toString('utf8'), 'rc.3\n');
  assert.strictEqual(b.get('VERSION').toString('utf8').trim(), VERSION, 'VERSION is the version it is a candidate for');
  assert.deepStrictEqual([...b.keys()].filter((k) => k !== 'CANDIDATE').sort(), [...a.keys()].sort());
  for (const [k, v] of a) assert.ok(v.equals(b.get(k)), k);
  for (const tag of ['v9.9.9-rc.1', 'v' + VERSION + '-beta.1', 'v' + VERSION + '-rc']) assert.throws(() => build({ root: ROOT, tag }), /is not v/, tag);
});

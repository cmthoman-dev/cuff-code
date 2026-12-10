'use strict';
// The small copy of a picture, as the bridge's background shell draws it on Windows.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { SHELL_PS } = require('./shell-ps.js');

// A 24-bit BMP, w by h: red in its left half, blue in its right.
function leftRedRightBlue(w, h) {
  const row = Math.ceil(w * 3 / 4) * 4;
  const b = Buffer.alloc(54 + row * h);
  b.write('BM'); b.writeUInt32LE(b.length, 2); b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14); b.writeInt32LE(w, 18); b.writeInt32LE(h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28);
  b.writeUInt32LE(row * h, 34);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) b[54 + y * row + x * 3 + (x < w / 2 ? 2 : 0)] = 255;
  return b;
}

test('a small copy shows the whole picture, the way round it is', { skip: process.platform !== 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cuff-thumb-'));
  try {
    const src = path.join(dir, 'in.bmp');
    const out = path.join(dir, 'out.jpg');
    fs.writeFileSync(src, leftRedRightBlue(1600, 1000));
    const b64 = (s) => Buffer.from(s).toString('base64');
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SHELL_PS],
      { input: ['thumb', b64(src), b64(out), '360', '96'].join('\t') + '\n', encoding: 'utf8', windowsHide: true });
    assert.strictEqual(r.stdout.trim(), 'ok', r.stderr);
    // Read back with the same library: the size, and the colour a tenth in from each side.
    const look = `Add-Type -AssemblyName System.Drawing; $i = New-Object System.Drawing.Bitmap('${out}'); $y = [int]($i.Height / 2);`
      + ` $l = $i.GetPixel([int]($i.Width * 0.1), $y); $m = $i.GetPixel([int]($i.Width * 0.4), $y); $n = $i.GetPixel([int]($i.Width * 0.6), $y); $e = $i.GetPixel([int]($i.Width * 0.9), $y);`
      + ` "$($i.Width)x$($i.Height) " + (($l, $m, $n, $e | ForEach-Object { if ($_.R -gt 200 -and $_.B -lt 60) { 'red' } elseif ($_.B -gt 200 -and $_.R -lt 60) { 'blue' } else { 'other' } }) -join ' ')`;
    const seen = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', look], { encoding: 'utf8', windowsHide: true });
    assert.strictEqual(seen.stdout.trim(), '360x225 red red blue blue', seen.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

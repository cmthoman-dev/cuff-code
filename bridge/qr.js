'use strict';
// A small QR code encoder for the setup page's pairing code: byte mode, error correction L or M,
// versions 1 to 10 (up to 213 bytes at M). No dependencies. qrSvg(text) returns an <svg> string.
//   node bridge/qr.js "text"   prints the SVG, to look at it
//
// Provenance. This file was not written from the QR Code standard alone. Compared with Project
// Nayuki's QR Code generator library (https://www.nayuki.io/page/qr-code-generator-library, MIT
// licence), it follows that library's structure and shares many of its expressions and tables: the
// layout of the function patterns, the format and version bit calculations, the error correction
// block table values, the raw-module count and alignment-position formulas, the block interleaving
// and the zigzag placement of the data. The bit stream assembly, the Reed-Solomon arithmetic, the
// penalty scoring and the SVG output are written differently. Treat this file as derived from that
// library, which carries this notice:
//
//   Copyright (c) Project Nayuki. (MIT License)
//   https://www.nayuki.io/page/qr-code-generator-library
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
//   and associated documentation files (the "Software"), to deal in the Software without
//   restriction, including without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//   Software is furnished to do so, subject to the following conditions:
//   - The above copyright notice and this permission notice shall be included in all copies or
//     substantial portions of the Software.
//   - The Software is provided "as is", without warranty of any kind, express or implied,
//     including but not limited to the warranties of merchantability, fitness for a particular
//     purpose and noninfringement. In no event shall the authors or copyright holders be liable for
//     any claim, damages or other liability, whether in an action of contract, tort or otherwise,
//     arising from, out of or in connection with the Software or the use or other dealings in the
//     Software.

// Per version (index = version), for level L then M.
const ECC_PER_BLOCK = { L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18], M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26] };
const BLOCKS = { L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4], M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5] };
const FORMAT_BITS = { L: 1, M: 0 };
const MAX_VERSION = 10;

// Positions of the alignment patterns, and how many modules of a version carry data or error
// correction (all but the finder, timing and alignment patterns, and the format and version areas).
function alignmentPositions(version) {
  if (version === 1) return [];
  const n = Math.floor(version / 7) + 2;
  const size = version * 4 + 17;
  const step = version === 32 ? 26 : Math.ceil((size - 13) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = size - 7; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}
function rawModules(version) {
  let n = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const a = Math.floor(version / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (version >= 7) n -= 36;
  }
  return n;
}
const dataCodewords = (version, level) => Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[level][version] * BLOCKS[level][version];

// Reed-Solomon over GF(256), polynomial 0x11D.
const EXP = new Array(512);
const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const gmul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsRemainder(data, degree) {
  let gen = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) { next[j] ^= gen[j]; next[j + 1] ^= gmul(gen[j], EXP[i]); }
    gen = next;
  }
  const rem = new Array(degree).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < degree; i++) rem[i] ^= gmul(gen[i + 1], factor);
  }
  return rem;
}

function encode(text, level) {
  const bytes = Buffer.from(String(text), 'utf8');
  let version = 1;
  while (version <= MAX_VERSION && dataCodewords(version, level) < bytes.length + (version < 10 ? 2 : 3)) version++;
  if (version > MAX_VERSION) throw new Error('Too much text for the pairing code');

  // The bit stream: mode 0100 (bytes), the length, the bytes, a terminator, padding.
  const bits = [];
  const put = (value, count) => { for (let i = count - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(4, 4);
  put(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  const capacity = dataCodewords(version, level) * 8;
  put(0, Math.min(4, capacity - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let pad = 0xec; data.length < capacity / 8; pad ^= 0xec ^ 0x11) data.push(pad);

  // Split into blocks, add each block's error correction, interleave.
  const blocks = BLOCKS[level][version];
  const eccLen = ECC_PER_BLOCK[level][version];
  const total = Math.floor(rawModules(version) / 8);
  const shortBlocks = blocks - (total % blocks);
  const shortLen = Math.floor(total / blocks) - eccLen;
  const parts = [];
  for (let i = 0, k = 0; i < blocks; i++) {
    const len = shortLen + (i < shortBlocks ? 0 : 1);
    const chunk = data.slice(k, k + len);
    k += len;
    parts.push({ chunk, ecc: rsRemainder(chunk, eccLen) });
  }
  const words = [];
  for (let i = 0; i <= shortLen; i++) for (const p of parts) if (i < p.chunk.length) words.push(p.chunk[i]);
  for (let i = 0; i < eccLen; i++) for (const p of parts) words.push(p.ecc[i]);

  // Draw the fixed patterns.
  const size = version * 4 + 17;
  const mod = Array.from({ length: size }, () => new Array(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x, y, dark) => { mod[y][x] = dark; fixed[y][x] = true; };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const finder = (cx, cy) => {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const d = Math.max(Math.abs(dx), Math.abs(dy));
      set(x, y, d !== 2 && d !== 4);
    }
  };
  finder(3, 3); finder(size - 4, 3); finder(3, size - 4);
  const align = alignmentPositions(version);
  for (let i = 0; i < align.length; i++) for (let j = 0; j < align.length; j++) {
    if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(align[i] + dx, align[j] + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }
  const drawFormat = (maskNo) => {
    const d = (FORMAT_BITS[level] << 3) | maskNo;
    let rem = d;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fmt = ((d << 10) | rem) ^ 0x5412;
    const bit = (i) => ((fmt >>> i) & 1) !== 0;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const v = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const dark = ((v >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3), b = Math.floor(i / 3);
      set(a, b, dark); set(b, a, dark);
    }
  }

  // Place the data bits in the zigzag, then pick the mask with the lowest penalty.
  const base = mod.map((row) => row.slice());
  const stream = [];
  for (const w of words) for (let i = 7; i >= 0; i--) stream.push((w >>> i) & 1);
  let k = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let v = 0; v < size; v++) for (let j = 0; j < 2; j++) {
      const x = right - j;
      const y = ((right + 1) & 2) === 0 ? size - 1 - v : v;
      if (!fixed[y][x]) base[y][x] = k < stream.length ? stream[k++] === 1 : false;
    }
  }
  const masks = [
    (x, y) => (x + y) % 2 === 0, (x, y) => y % 2 === 0, (x, y) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
    (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  let best = null;
  for (let m = 0; m < 8; m++) {
    drawFormat(m);
    const grid = base.map((row, y) => row.map((v, x) => (fixed[y][x] ? mod[y][x] : v !== masks[m](x, y))));
    const score = penalty(grid);
    if (!best || score < best.score) best = { score, grid };
  }
  return best.grid;
}

function penalty(g) {
  const n = g.length;
  let score = 0;
  const lines = [];
  for (let i = 0; i < n; i++) { lines.push(g[i]); lines.push(g.map((row) => row[i])); }
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else { if (run >= 5) score += run - 2; run = 1; }
    }
    const s = line.map((v) => (v ? '1' : '0')).join('');
    for (const pat of ['10111010000', '00001011101']) for (let at = s.indexOf(pat); at >= 0; at = s.indexOf(pat, at + 1)) score += 40;
  }
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    if (g[y][x] === g[y][x + 1] && g[y][x] === g[y + 1][x] && g[y][x] === g[y + 1][x + 1]) score += 3;
  }
  const dark = g.reduce((a, row) => a + row.filter(Boolean).length, 0);
  score += Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
  return score;
}

// level 'M' (a little more robust) unless the text only fits at 'L'.
function qrSvg(text, { scale = 6, border = 4 } = {}) {
  let grid;
  try { grid = encode(text, 'M'); } catch { grid = encode(text, 'L'); }
  const n = grid.length;
  const side = (n + border * 2) * scale;
  let path = '';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (grid[y][x]) path += 'M' + ((x + border) * scale) + ' ' + ((y + border) * scale) + 'h' + scale + 'v' + scale + 'h-' + scale + 'z';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + side + ' ' + side + '" width="' + side + '" height="' + side + '" shape-rendering="crispEdges" role="img" aria-label="Pairing code">'
    + '<rect width="100%" height="100%" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>';
}

module.exports = { qrSvg, encode };
if (require.main === module) console.log(qrSvg(process.argv[2] || 'cuffcode'));

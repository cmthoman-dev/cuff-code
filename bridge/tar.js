'use strict';
// A small tar reader and writer for the release's bridge bundle (a .tar.gz): the updater has no
// dependencies, and Node has gzip (zlib) but no tar. Only what the bundle needs: regular files and
// folders, ustar names of up to 255 characters. The reader refuses what a bundle never holds (links,
// devices, a path that leaves the folder it unpacks into), because a download is not trusted.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BLOCK = 512;

function octal(buf, from, len) {
  const text = buf.toString('latin1', from, from + len).replace(/\0.*$/s, '').trim();
  if (text === '') return 0;
  if (!/^[0-7]+$/.test(text)) throw new Error('tar: a header field is not a number');
  return parseInt(text, 8);
}
function str(buf, from, len) {
  const end = buf.indexOf(0, from);
  return buf.toString('utf8', from, end === -1 || end > from + len ? from + len : end);
}
function put(buf, text, from, len) {
  const b = Buffer.from(text, 'utf8');
  if (b.length > len) throw new Error('tar: "' + text + '" is too long');
  b.copy(buf, from);
}
function putOctal(buf, n, from, len) {
  buf.write(n.toString(8).padStart(len - 1, '0') + '\0', from, 'latin1');
}

// A ustar header for one entry. Names over 100 bytes are split at a "/" into prefix and name.
function header(name, { size, mode, mtime, dir }) {
  const bytes = Buffer.byteLength(name, 'utf8');
  let prefix = '', base = name;
  if (bytes > 100) {
    const cut = [...name.matchAll(/\//g)].map((m) => m.index).reverse()
      .find((i) => Buffer.byteLength(name.slice(0, i)) <= 155 && Buffer.byteLength(name.slice(i + 1)) <= 100);
    if (cut === undefined) throw new Error('tar: "' + name + '" is too long');
    prefix = name.slice(0, cut); base = name.slice(cut + 1);
  }
  const h = Buffer.alloc(BLOCK);
  put(h, base, 0, 100);
  putOctal(h, mode, 100, 8);
  putOctal(h, 0, 108, 8); // uid
  putOctal(h, 0, 116, 8); // gid
  putOctal(h, size, 124, 12);
  putOctal(h, mtime, 136, 12);
  h.fill(0x20, 148, 156); // the checksum counts itself as spaces
  h.write(dir ? '5' : '0', 156, 'latin1');
  h.write('ustar\0', 257, 'latin1');
  h.write('00', 263, 'latin1');
  put(h, prefix, 345, 155);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
  return h;
}

// entries: [{ path: 'a/b.txt', data: Buffer, mode?: 0o644 | 0o755 }], in the order given (the caller
// sorts them, so the same files always give the same bytes). Folders are implied by the files' paths and
// written first. Returns the tar (not compressed).
function pack(entries, { mtime = 0 } = {}) {
  const parts = [];
  const dirs = new Set();
  for (const e of entries) {
    const segs = e.path.split('/');
    for (let i = 1; i < segs.length; i++) {
      const d = segs.slice(0, i).join('/') + '/';
      if (!dirs.has(d)) { dirs.add(d); parts.push(header(d, { size: 0, mode: 0o755, mtime, dir: true })); }
    }
    const data = Buffer.from(e.data);
    parts.push(header(e.path, { size: data.length, mode: e.mode || 0o644, mtime }), data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  return Buffer.concat(parts);
}

// A path that stays inside the folder it is unpacked into: relative, no "..", no drive letter or
// backslash, no empty part, no control characters. Returns it normalised, or throws.
function safePath(p) {
  const bad = (why) => new Error('tar: unsafe path "' + String(p).replace(/[^\x20-\x7e]/g, '?') + '" (' + why + ')');
  if (typeof p !== 'string' || p === '') throw bad('empty');
  if (/[\x00-\x1f\\:]/.test(p)) throw bad('control character, backslash or colon');
  if (p.startsWith('/')) throw bad('absolute');
  const segs = p.replace(/\/+$/, '').split('/');
  if (segs.some((s) => s === '' || s === '.' || s === '..')) throw bad('empty, "." or ".." part');
  return segs.join('/');
}

// Reads a tar. Returns [{ path, dir, mode, data }], paths checked by safePath. [strip]: drop that many
// leading folders (the bundle's own top folder); an entry with fewer parts is skipped. Throws on a link,
// a device or any other type, on a bad checksum, on a cut-off archive, or past the limits.
function unpack(tar, { strip = 0, maxFiles = 5000, maxBytes = 256 * 1024 * 1024 } = {}) {
  const out = [];
  const seen = new Set();
  let total = 0;
  let at = 0;
  let longName = null; // from a pax or GNU long-name header, for the entry after it
  while (at + BLOCK <= tar.length) {
    const h = tar.subarray(at, at + BLOCK);
    if (h.every((b) => b === 0)) break;
    const want = octal(h, 148, 8);
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i];
    if (sum !== want) throw new Error('tar: a header does not match its checksum');
    const size = octal(h, 124, 12);
    const type = String.fromCharCode(h[156] || 0x30);
    const body = tar.subarray(at + BLOCK, at + BLOCK + size);
    if (body.length < size) throw new Error('tar: the archive is cut off');
    at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
    if (type === 'x') { // pax: "<len> key=value\n" records; only the path matters
      for (const m of body.toString('utf8').matchAll(/^\d+ ([^=]+)=(.*)$/gm)) if (m[1] === 'path') longName = m[2];
      continue;
    }
    if (type === 'g') continue;
    if (type === 'L') { longName = body.toString('utf8').replace(/\0.*$/s, ''); continue; }
    const prefix = str(h, 345, 155);
    const name = longName !== null ? longName : (prefix ? prefix + '/' : '') + str(h, 0, 100);
    longName = null;
    if (type !== '0' && type !== '5') throw new Error('tar: "' + name.replace(/[^\x20-\x7e]/g, '?') + '" is not a plain file or folder (type ' + JSON.stringify(type) + '): links and devices are not accepted');
    let rel = safePath(name);
    const parts = rel.split('/');
    if (parts.length <= strip) continue;
    rel = parts.slice(strip).join('/');
    const key = rel.toLowerCase(); // a case-insensitive disk would merge two names that differ in case
    if (seen.has(key)) throw new Error('tar: "' + rel + '" appears twice');
    seen.add(key);
    if (out.length >= maxFiles) throw new Error('tar: more than ' + maxFiles + ' entries');
    total += size;
    if (total > maxBytes) throw new Error('tar: unpacks to more than ' + maxBytes + ' bytes');
    out.push({ path: rel, dir: type === '5', mode: octal(h, 100, 8) & 0o777, data: type === '5' ? Buffer.alloc(0) : Buffer.from(body) });
  }
  return out;
}

// Unpack a .tar.gz (as bytes) into entries. The unpacked size is capped too, against a gzip bomb.
function unpackGz(gz, opts = {}) {
  const maxBytes = opts.maxBytes || 256 * 1024 * 1024;
  return unpack(zlib.gunzipSync(gz, { maxOutputLength: maxBytes + 1024 * 1024 }), opts);
}

// Writes entries under `dir` (made if missing). Every target is checked to be inside `dir` again, and
// nothing is overwritten: `dir` is expected to be new and empty.
function writeEntries(dir, entries) {
  const root = path.resolve(dir);
  fs.mkdirSync(root, { recursive: true });
  for (const e of entries) {
    const target = path.resolve(root, ...e.path.split('/'));
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('tar: "' + e.path + '" would land outside ' + root);
    if (e.dir) { fs.mkdirSync(target, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, e.data, { flag: 'wx', mode: e.mode & 0o111 ? 0o755 : 0o644 });
  }
}

module.exports = { pack, unpack, unpackGz, writeEntries, safePath };

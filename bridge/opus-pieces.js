'use strict';
// The computer voice's sound on its way to the watch: Opus in pieces.

// One piece from the server (a little-endian uint16 frame count, then each 20 ms frame as a uint16
// length and its bytes) cut into pieces of at most ~24 KB, in the same layout: the server sends
// many seconds at once, and the phone's link to the watch carries small messages.
function opusPieces(b64) {
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 2) return [];
  const count = buf.readUInt16LE(0);
  const out = [];
  let frames = [];
  let size = 0;
  const flush = () => {
    if (!frames.length) return;
    const head = Buffer.alloc(2);
    head.writeUInt16LE(frames.length, 0);
    out.push(Buffer.concat([head, ...frames]).toString('base64'));
    frames = [];
    size = 0;
  };
  let at = 2;
  for (let i = 0; i < count && at + 2 <= buf.length; i++) {
    const len = buf.readUInt16LE(at);
    if (at + 2 + len > buf.length) break;
    frames.push(buf.subarray(at, at + 2 + len));
    size += 2 + len;
    at += 2 + len;
    if (size >= 24_000) flush();
  }
  flush();
  return out;
}

/** How many 20 ms frames a piece made by [opusPieces] holds (its first two bytes). */
function pieceFrames(piece) {
  const head = Buffer.from(String(piece).slice(0, 4), 'base64');
  return head.length >= 2 ? head.readUInt16LE(0) : 0;
}

module.exports = { opusPieces, pieceFrames };

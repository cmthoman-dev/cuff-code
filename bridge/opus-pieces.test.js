'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { opusPieces, pieceFrames } = require('./opus-pieces.js');

// What the voice server sends: a frame count, then each frame as its length and bytes.
function served(sizes) {
  const parts = [Buffer.alloc(2)];
  parts[0].writeUInt16LE(sizes.length, 0);
  for (const n of sizes) { const len = Buffer.alloc(2); len.writeUInt16LE(n, 0); parts.push(len, Buffer.alloc(n, 7)); }
  return Buffer.concat(parts).toString('base64');
}

test('the frames of every piece add up to what the server sent, however it is cut', () => {
  const small = opusPieces(served([120, 80, 100]));
  assert.strictEqual(small.length, 1);
  assert.strictEqual(pieceFrames(small[0]), 3);
  const many = opusPieces(served(Array(500).fill(160))); // 81 KB: several pieces
  assert.ok(many.length > 1);
  assert.strictEqual(many.reduce((n, p) => n + pieceFrames(p), 0), 500);
  assert.deepStrictEqual(opusPieces(''), []);
  assert.strictEqual(pieceFrames(''), 0);
});

test('a reading tells the watch its whole length once the voice has made all of it', () => {
  const src = fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8');
  assert.match(src, /job\.frames \+= pieceFrames\(piece\)/);
  assert.match(src, /frames: job\.done && !job\.error \? job\.frames : 0/);
});

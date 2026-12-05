// How loud each narration line is played, so that no voice is louder than another: the lines are made one at a time, by five voices,
// and come out up to 6 dB apart. Measures the loudness of each line's speech (the quiet between words left out) and writes
// src/levels.json: { id: volume }, at most 1: lines louder than TARGET are turned down to it, quieter ones are left as they are.
// render.js brings the finished sound up to the usual loudness afterwards.   node levels.js
const fs = require('fs');
const path = require('path');
const { LINES } = require('./lines');
const TARGET = -21.5; // dB: a little under the quietest voices, so nearly every line is brought to the same level
const out = {};
for (const id of Object.keys(LINES)) {
  const file = path.join(__dirname, 'public', 'voice', id + '.wav');
  if (!fs.existsSync(file)) continue;
  const wav = fs.readFileSync(file);
  const rate = wav.readUInt32LE(24), n = Math.floor((wav.length - 44) / 2), win = Math.round(rate * 0.05);
  const rms = [];
  for (let i = 0; i + win <= n; i += win) { let s = 0; for (let k = 0; k < win; k++) { const v = wav.readInt16LE(44 + (i + k) * 2) / 32768; s += v * v; } rms.push(Math.sqrt(s / win)); }
  const top = Math.max(...rms);
  const speech = rms.filter((v) => v > top * 0.1);
  const db = 20 * Math.log10(speech.reduce((a, b) => a + b, 0) / speech.length);
  out[id] = Math.round(Math.min(1, 10 ** ((TARGET - db) / 20)) * 1000) / 1000;
}
fs.writeFileSync(path.join(__dirname, 'src', 'levels.json'), JSON.stringify(out) + '\n');
console.log(JSON.stringify(out));

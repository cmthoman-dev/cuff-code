// When each word of a spoken line starts, for the words that appear on the watch as they are said (the dictated lines).
// The server gives no word times, so: find where the sound starts and ends in the (trimmed) wav, then spread the words over it
// by their length (letters, with a little extra for a pause after a comma or full stop), and move each start to the nearest rise in
// loudness within 90 ms. Writes src/words.json: { id: [start second of each word] }.
const fs = require('fs');
const path = require('path');
const { LINES } = require('./lines');
const IDS = ['u1', 'u2'];
const out = {};
for (const id of IDS) {
  const wav = fs.readFileSync(path.join(__dirname, 'public', 'voice', id + '.wav'));
  const rate = wav.readUInt32LE(24), n = Math.floor((wav.length - 44) / 2);
  const win = Math.round(rate * 0.01), env = [];
  for (let i = 0; i + win <= n; i += win) { let s = 0; for (let k = 0; k < win; k++) s += Math.abs(wav.readInt16LE(44 + (i + k) * 2)); env.push(s / win); }
  const words = LINES[id].text.split(" ");
  const weight = words.map((w) => w.replace(/[^a-z']/gi, '').length + (/[,.]$/.test(w) ? 2 : 0));
  const total = weight.reduce((a, b) => a + b, 0);
  const secs = env.length / 100;
  let acc = 0;
  out[id] = words.map((w, i) => {
    let t = (acc / total) * secs; acc += weight[i];
    // the nearest rise (quiet, then loud) within 90 ms
    let best = t, bestRise = 0;
    for (let c = Math.max(1, Math.round(t * 100) - 9); c <= Math.min(env.length - 4, Math.round(t * 100) + 9); c++) {
      const rise = (env[c + 2] + env[c + 3]) - (env[c - 1] + env[c]);
      if (rise > bestRise) { bestRise = rise; best = c / 100; }
    }
    return i === 0 ? 0 : Math.round(best * 1000) / 1000;
  });
}
fs.writeFileSync(path.join(__dirname, 'src', 'words.json'), JSON.stringify(out) + '\n');
console.log(JSON.stringify(out));

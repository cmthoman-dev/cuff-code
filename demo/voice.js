// Makes the narration with the app's read-aloud voice server (the bridge starts it; see ../docs/BRIDGE.md).
const fs = require('fs');
const path = require('path');
const { LINES } = require('./lines');
// Usage: node voice.js [--seeds 11,23] [--temperature 0.9] [ids...]
// Makes each line with every seed and keeps the shortest take (the brisker one).
const args = process.argv.slice(2);
const opt = {};
const ids = [];
while (args.length) { const a = args.shift(); if (a.startsWith('--')) opt[a.slice(2)] = args.shift(); else ids.push(a); }
const want = ids.length ? ids : Object.keys(LINES);
const seeds = String(opt.seeds || '11,23').split(',').map(Number);
const durFile = path.join(__dirname, 'src', 'durations.json');
const durations = JSON.parse(fs.readFileSync(durFile, 'utf8'));
// Cuts the silence off both ends of a 16-bit mono wav (the server pads each line), leaving a breath: 30 ms before, 80 ms after.
function trim(wav) {
  const at = wav.indexOf('data') + 8;
  const rate = wav.readUInt32LE(24);
  const n = Math.floor((wav.length - at) / 2);
  const loud = (i) => Math.abs(wav.readInt16LE(at + i * 2)) > 500;
  let a = 0, b = n - 1;
  while (a < n && !loud(a)) a++;
  while (b > a && !loud(b)) b--;
  a = Math.max(0, a - Math.round(rate * 0.03)); b = Math.min(n - 1, b + Math.round(rate * 0.08));
  const pcm = wav.subarray(at + a * 2, at + (b + 1) * 2);
  const head = Buffer.from(wav.subarray(0, 44));
  head.writeUInt32LE(36 + pcm.length, 4); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}
async function take(id, seed) {
  const body = {
    text: LINES[id].text, format: 'wav', language: 'english', voice_path: LINES[id].voice, tag: LINES[id].tag, seed,
    temperature: Number(opt.temperature || 0.9), controls: { pitch_range: 4, rate: LINES[id].rate ?? 3 },
  };
  const res = await fetch('http://127.0.0.1:8478/predict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(id + ': ' + res.status + ' ' + (await res.text()).slice(0, 300));
  const wav = trim(Buffer.from((await res.json()).audio_b64, 'base64'));
  return { wav, secs: (wav.length - 44) / wav.readUInt32LE(28), seed };
}
(async () => {
  for (const id of want) {
    const takes = [];
    for (const seed of seeds) takes.push(await take(id, seed));
    const best = takes.reduce((x, y) => (y.secs < x.secs ? y : x));
    fs.writeFileSync(path.join(__dirname, 'public', 'voice', id + '.wav'), best.wav);
    durations[id] = Math.round(best.secs * 1000) / 1000;
    console.log(id, takes.map((t) => t.seed + ':' + t.secs.toFixed(2)).join(' '), '-> seed', best.seed);
  }
  fs.writeFileSync(durFile, JSON.stringify(durations, null, 1) + '\n');
})().catch((e) => { console.error(e.message); process.exit(1); });

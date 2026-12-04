// Makes the narration with the app's read-aloud voice server (the bridge starts it; see ../docs/BRIDGE.md).
const fs = require('fs');
const path = require('path');
// The narration, all in Natural (the graphics card). g* is the first narrator (Keith), d* the second (Daniel) (after the voice tour), u1 the
// person dictating, t1 and t3 the voices introducing themselves as they are tapped (the second narrator is the last of them).
const G = { voice: 'samples/Keith.mp3', tag: 'conversational' };
const D = { voice: 'samples/Daniel.mp3', tag: 'agentic' };
const LINES = {
  g1: { text: "Away from your desk? Claude Code is right on your wrist.", ...G },
  g2: { text: "Start a chat, or a Claude Code session in any folder.", ...G },
  g3: { text: "Then just say what's next.", ...G },
  u1: { text: "Yes, go ahead and commit it, then push.", voice: 'samples/Hannah.mp3', tag: 'conversational' },
  g4: { text: "Claude takes it from there.", ...G },
  g5: { text: "It keeps working on your computer.", ...G },
  g6: { text: "Follow every step on the tasks page.", ...G },
  g7: { text: "Plans and files come back as cards, easy to read at a glance.", ...G },
  g8: { text: "Up top, rings track your usage: weekly, context and, where your plan has one, the five-hour window.", ...G },
  g9: { text: "Tap the badge for the numbers, and to choose the model and effort.", ...G },
  g10: { text: "Choose what the rings show, and the tile on your watch face follows.", ...G },
  g11: { text: "When another chat needs you, it's waiting on Updates.", ...G },
  g12: { text: "Answer with a tap, and it carries on.", ...G },
  g13: { text: "Then hear the reply, in any voice you like.", ...G },
  t1: { text: "Hi, I'm Nora, speaking in the conversational style.", voice: 'samples/Nora.mp3', tag: 'conversational' },
  t3: { text: "And I'm Daniel, in the agentic style. What would you like to build?", ...D },
  d1: { text: "Out and about? Your watch talks to your phone, and your phone reaches your own computer, over home Wi-Fi or a private network.", ...D },
  d2: { text: "It's private, too. The bridge, dictation and the voices all run on your computer. There's no Cuff Code server, no telemetry, and you bring your own Claude account. Or several.", ...D },
  d3: { text: "And make it yours, in six colours.", ...D },
  d4: { text: "Cuff Code. Build conversationally, on the go.", ...D },
};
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
async function take(id, seed) {
  const body = {
    text: LINES[id].text, format: 'wav', language: 'english', voice_path: LINES[id].voice, tag: LINES[id].tag, seed,
    temperature: Number(opt.temperature || 0.9), controls: { pitch_range: 4, rate: 3 },
  };
  const res = await fetch('http://127.0.0.1:8478/predict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(id + ': ' + res.status + ' ' + (await res.text()).slice(0, 300));
  const wav = Buffer.from((await res.json()).audio_b64, 'base64');
  return { wav, secs: (wav.length - wav.indexOf('data') - 8) / wav.readUInt32LE(28), seed };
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

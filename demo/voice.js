// Makes the narration with the app's read-aloud voice server (the bridge starts it; see ../docs/BRIDGE.md).
//   node voice.js flash          the a* lines, in the Flash voice (the server is running Flash)
//   node voice.js natural        the b* lines, in the Natural voice (the server is running Natural, on the GPU)
// Optional (for all the lines): --voice samples/Nora.mp3 --tag conversational --temperature 0.9 --seed 3, --controls '{"pitch_range":4}', and ids to make only some.
const fs = require('fs');
const path = require('path');
// Flash (a*) has the one voice. Natural lines each have the voice and speaking style the watch shows when they are heard.
const NARRATOR = { voice: 'samples/Daniel.mp3', tag: 'agentic' };
const LINES = {
  a1: { text: "Here's Claude Code, right on your wrist." },
  a2: { text: "Open any chat, and you're caught up." },
  a3: { text: "Just talk it through." },
  a4: { text: "Check it, and send." },
  a5: { text: "Then Claude gets on with it, so you can put your arm down." },
  a6: { text: "Replies can be read aloud, too. Want a different voice?" },
  u1: { text: "Yes, go ahead and commit it, then push.", voice: 'samples/Hannah.mp3', tag: 'conversational' },
  t1: { text: "Hi, I'm Nora, speaking in the conversational style.", voice: 'samples/Nora.mp3', tag: 'conversational' },
  t2: { text: "Agentic style: a little more direct.", voice: 'samples/Nora.mp3', tag: 'agentic' },
  t3: { text: "Or there's me: Daniel, in the agentic style. What would you like to build?", ...NARRATOR },
  b2: { text: "And when Claude has a question, you can just tap an answer.", ...NARRATOR },
  b3: { text: "Make it yours, with six colour themes.", ...NARRATOR },
  b4: { text: "Cuff Code. Build conversationally, on the go.", ...NARRATOR },
};
const args = process.argv.slice(2);
const kind = args.shift();
const opt = {};
const ids = [];
while (args.length) { const a = args.shift(); if (a.startsWith('--')) opt[a.slice(2)] = args.shift(); else ids.push(a); }
const want = (ids.length ? ids : Object.keys(LINES)).filter((id) => (id[0] === 'a') === (kind === 'flash'));
const durFile = path.join(__dirname, 'src', 'durations.json');
const durations = JSON.parse(fs.readFileSync(durFile, 'utf8'));
(async () => {
  for (const id of want) {
    const body = { text: LINES[id].text, format: 'wav', temperature: Number(opt.temperature || (kind === 'flash' ? 0.8 : 0.9)) };
    body.seed = Number(opt.seed || 11);
    if (kind !== 'flash') { body.voice_path = opt.voice || LINES[id].voice; body.tag = opt.tag || LINES[id].tag; body.language = 'english'; body.controls = JSON.parse(opt.controls || '{"pitch_range":4,"rate":3}'); }
    const res = await fetch('http://127.0.0.1:8478/predict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(id + ': ' + res.status + ' ' + (await res.text()).slice(0, 300));
    const wav = Buffer.from((await res.json()).audio_b64, 'base64');
    const rate = wav.readUInt32LE(24), bytesPerSec = wav.readUInt32LE(28);
    const at = wav.indexOf('data') + 8;
    const secs = (wav.length - at) / bytesPerSec;
    fs.writeFileSync(path.join(__dirname, 'public', 'voice', id + '.wav'), wav);
    durations[id] = Math.round(secs * 1000) / 1000;
    console.log(id, secs.toFixed(2) + 's', rate + ' Hz');
  }
  fs.writeFileSync(durFile, JSON.stringify(durations, null, 1) + '\n');
})().catch((e) => { console.error(e.message); process.exit(1); });

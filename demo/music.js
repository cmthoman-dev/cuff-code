// Makes the music as long as the video: public/music/bed-<track>.wav, from the track fetch-music.js downloads.
// The track is shorter than the video, so it is looped: it plays, and each time it reaches the end of the loop it goes back to the
// loop's start, a whole number of bars earlier, where it is playing the same phrase (the two are faded into each other over a tenth of
// a second, so there is no click and no gap). The last pass runs on to the track's own ending, and the start is chosen so that this
// ending lands just before the video's last frame: the music finishes, it is not faded out.
//   node music.js            (render.js runs it; again after the video's length changes)
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 'commonjs', esModuleInterop: true, target: 'es2020' } }).outputText, file);
const L = require('./src/layout.ts');

// Loopster is 108 beats a minute, in phrases of eight bars. From 61.1 s it plays what it plays again 48 bars later (found by comparing
// the track with itself, eight bars at a time: these two places are the most alike).
const TRACK = { name: 'loopster', bpm: 108, loopFrom: 61.1, loopBars: 48 };
const TAIL = 1.3; // seconds left for the track's last note to ring out, before the video ends
const FADE = 0.1; // seconds the end of the loop and its start are faded into each other

const dir = path.join(__dirname, 'public', 'music');
const src = fs.readFileSync(path.join(dir, `track-${TRACK.name}.wav`));
const data = src.indexOf('data') + 8;
const rate = src.readUInt32LE(24), chans = src.readUInt16LE(22), step = chans * 2;
if (src.readUInt16LE(34) !== 16) throw new Error('the track is not 16-bit');
const pcm = new Int16Array(src.buffer, src.byteOffset + data, Math.floor((src.length - data) / 2));
const frames = Math.floor(pcm.length / chans);

// Where the track ends: its last note (the last sample above -38 dB; a long, faint echo follows it).
let end = frames - 1;
while (end > 0 && Math.abs(pcm[end * chans]) < 400 && Math.abs(pcm[end * chans + chans - 1]) < 400) end--;
const loop = Math.round((TRACK.loopBars * 4 * 60 / TRACK.bpm) * rate);
const loopFrom = Math.round(TRACK.loopFrom * rate), loopTo = loopFrom + loop;
if (loopTo + FADE * rate > end) throw new Error('the loop runs past the end of the track');

const total = Math.ceil((L.totalFor(L.FULL) / L.FPS) * rate); // the video, in samples
const want = total - Math.round(TAIL * rate); // the music, from its first sample to its last note
const passes = Math.max(0, Math.ceil((want - end) / loop)); // times it goes back to the loop's start
let pos = end + passes * loop - want; // where in the track the video starts
if (pos < 0 || pos >= loopTo) throw new Error('no place to start the track for a video this long');

const out = Buffer.alloc(44 + total * step);
src.copy(out, 0, 0, 44);
out.write('data', 36); out.writeUInt32LE(36 + total * step, 4); out.writeUInt32LE(total * step, 40);
out.writeUInt16LE(1, 20); out.writeUInt16LE(chans, 22); out.writeUInt32LE(16, 16);
const fade = Math.round(FADE * rate);
let left = passes;
const joins = [];
for (let i = 0; i < total; i++, pos++) {
  if (left && pos >= loopTo + fade) { pos -= loop; left--; joins.push(i / rate); }
  for (let c = 0; c < chans; c++) {
    let v = pos < frames ? pcm[pos * chans + c] : 0; // past the last note, its echo
    // Over the last `fade` samples before going back, what comes after the loop's end gives way to the same bars from its start.
    if (left && pos >= loopTo) { const k = (pos - loopTo) / fade; v = v * (1 - k) + pcm[(pos - loop) * chans + c] * k; }
    out.writeInt16LE(Math.round(v), 44 + i * step + c * 2);
  }
}
fs.writeFileSync(path.join(dir, `bed-${TRACK.name}.wav`), out);
const s = (x) => x.toFixed(1) + ' s';
console.log(`music: ${s(total / rate)}, the track from ${s((end + passes * loop - want) / rate)}, back ${TRACK.loopBars} bars at ${joins.map(s).join(', ') || 'no point (no loop needed)'}, its ending at ${s(want / rate)}`);

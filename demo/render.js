// Renders the demo and its review aids.   node render.js [--review] [folder]
//   out/cuff-code-demo.mp4         the clean video
//   <folder>/cuff-code-demo-review.mp4   the same with a timecode, line id and scene id burned into a corner
//   <folder>/cuff-code-demo-cues.md, cuff-code-demo.srt   what is said when, and what is on screen
// <folder> defaults to out/. The clean video is copied there as cuff-code-demo.mp4 too.
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const args = process.argv.slice(2);
const only = args[0] === '--review' ? args.shift() : ''; // --review: only the review copy and the cues (the clean video is there already)
const dest = path.resolve(args[0] || 'out');
const node = (script, ...args) => execFileSync('node', [script, ...args], { stdio: 'inherit', cwd: __dirname });
const run = (args) => execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, { stdio: 'inherit', cwd: __dirname, shell: process.platform === 'win32' });
const own = path.join(__dirname, 'node_modules', '@remotion', 'compositor-win32-x64-msvc', 'ffmpeg.exe');
const ffmpeg = fs.existsSync(own) ? own : 'ffmpeg';

// Brings a video's sound up towards the usual loudness for the web (-16 LUFS) without touching the picture: measured first, then
// turned up by one amount for the whole video (so the music still drops under the voice exactly as it was mixed), and by no more
// than keeps its highest peak under -1.5 dB.
function level(from, to) {
  const seen = spawnSync(ffmpeg, ['-hide_banner', '-i', from, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-'], { encoding: 'utf8' }).stderr;
  const m = JSON.parse(seen.slice(seen.lastIndexOf('{'), seen.lastIndexOf('}') + 1));
  const up = Math.min(-16 - Number(m.input_i), -1.5 - Number(m.input_tp));
  execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', from, '-c:v', 'copy', '-af', `volume=${up.toFixed(2)}dB`, '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', to], { stdio: 'inherit' });
  fs.unlinkSync(from);
  console.log(`sound: ${m.input_i} LUFS as mixed, now ${(Number(m.input_i) + up).toFixed(1)}`);
}

node('check-sync.js'); // stops here when a line and its picture have come apart
if (!fs.existsSync(path.join(__dirname, 'public', 'music', 'track-loopster.wav'))) node('fetch-music.js'); // the music is fetched, not kept
node('music.js'); // the track, looped to this video's length
node('copy-screens.js');
fs.mkdirSync(dest, { recursive: true });
fs.mkdirSync(path.join(__dirname, 'out'), { recursive: true });
if (!only) {
  run(['remotion', 'render', 'src/index.ts', 'Demo', 'out/mixed.mp4']);
  level(path.join(__dirname, 'out', 'mixed.mp4'), path.join(__dirname, 'out', 'cuff-code-demo.mp4'));
}
run(['remotion', 'render', 'src/index.ts', 'DemoReview', 'out/mixed-review.mp4']);
level(path.join(__dirname, 'out', 'mixed-review.mp4'), path.join(dest, 'cuff-code-demo-review.mp4'));
node('cues.js', dest);
if (dest !== path.join(__dirname, 'out')) fs.copyFileSync(path.join(__dirname, 'out', 'cuff-code-demo.mp4'), path.join(dest, 'cuff-code-demo.mp4'));

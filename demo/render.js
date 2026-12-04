// Renders the demo and its review aids.   node render.js [folder]
//   out/cuff-code-demo.mp4         the clean video
//   <folder>/cuff-code-demo-review.mp4   the same with a timecode, line id and scene id burned into a corner
//   <folder>/cuff-code-demo-cues.md, cuff-code-demo.srt   what is said when, and what is on screen
// <folder> defaults to out/. The clean video is copied there as cuff-code-demo.mp4 too.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const dest = path.resolve(process.argv[2] || 'out');
const run = (args) => execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', args, { stdio: 'inherit', cwd: __dirname, shell: process.platform === 'win32' });
if (!fs.existsSync(path.join(__dirname, 'public', 'music', 'track-loopster.wav'))) execFileSync('node', ['fetch-music.js'], { stdio: 'inherit', cwd: __dirname }); // the music is fetched, not kept
execFileSync('node', ['copy-screens.js'], { stdio: 'inherit', cwd: __dirname });
fs.mkdirSync(dest, { recursive: true });
run(['remotion', 'render', 'src/index.ts', 'Demo', 'out/cuff-code-demo.mp4']);
run(['remotion', 'render', 'src/index.ts', 'DemoReview', path.join(dest, 'cuff-code-demo-review.mp4')]);
execFileSync('node', ['cues.js', dest], { stdio: 'inherit', cwd: __dirname });
if (dest !== path.join(__dirname, 'out')) fs.copyFileSync(path.join(__dirname, 'out', 'cuff-code-demo.mp4'), path.join(dest, 'cuff-code-demo.mp4'));

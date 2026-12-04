// Downloads the demo's candidate music tracks (Kevin MacLeod, incompetech.com, Creative Commons Attribution 4.0: see README.md)
// and levels each to -23 LUFS as public/music/track-<name>.wav, with the ffmpeg that comes with Remotion. The files are not kept in git.
//   node fetch-music.js
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const TRACKS = { loopster: 'Loopster', eternity: 'Eternity', groundwork: 'Groundwork', 'funky-chunk': 'Funky Chunk' };
const ffmpeg = path.join(__dirname, 'node_modules', '@remotion', 'compositor-win32-x64-msvc', 'ffmpeg.exe');
const dir = path.join(__dirname, 'public', 'music');
fs.mkdirSync(dir, { recursive: true });
(async () => {
  for (const [id, title] of Object.entries(TRACKS)) {
    const res = await fetch('https://incompetech.com/music/royalty-free/mp3-royaltyfree/' + encodeURIComponent(title) + '.mp3');
    if (!res.ok) throw new Error(title + ': ' + res.status);
    const mp3 = path.join(dir, 'dl-' + id + '.mp3');
    fs.writeFileSync(mp3, Buffer.from(await res.arrayBuffer()));
    execFileSync(fs.existsSync(ffmpeg) ? ffmpeg : 'ffmpeg', ['-y', '-loglevel', 'error', '-i', mp3, '-ar', '48000', '-ac', '2', '-af', 'loudnorm=I=-23', path.join(dir, 'track-' + id + '.wav')]);
    fs.unlinkSync(mp3);
    console.log(id);
  }
})().catch((e) => { console.error(e.message); process.exit(1); });

// Review aids for a cut: reads the layout (src/layout.ts, compiled on the fly) and the narration (lines.js), and writes a table of cues
// (cuff-code-demo-cues.md) and subtitles (cuff-code-demo.srt) into the folder given as the first argument.
//   node cues.js <folder> [full]
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (m, file) => {
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 'commonjs', esModuleInterop: true, target: 'es2020' } });
  m._compile(out.outputText, file);
};
const L = require('./src/layout.ts');
const { LINES } = require('./lines');
const dir = path.resolve(process.argv[2] || 'out');
fs.mkdirSync(dir, { recursive: true });
const lay = L.layout(L.FULL);
const t = (f, srt) => {
  const ms = Math.round((f / L.FPS) * 1000);
  const p = (n, w) => String(n).padStart(w, '0');
  const m = Math.floor(ms / 60000), s = Math.floor(ms / 1000) % 60, r = ms % 1000;
  return srt ? `${p(Math.floor(ms / 3600000), 2)}:${p(m % 60, 2)}:${p(s, 2)},${p(r, 3)}` : `${p(m, 2)}:${p(s, 2)}.${Math.floor(r / 100)}`;
};
const name = (id) => { const v = LINES[id].voice.replace(/^samples\/|\.mp3$/g, ''); return v === 'Keith' || id !== 'u1' ? (L.speaker(id) || v) : v; };
let md = '# Cuff Code demo: cues\n\nTimes are in the full video (mm:ss.f). `scene` and `line` match the ids in the review video.\n\n| start | end | scene | line | voice | narration | on screen |\n| --- | --- | --- | --- | --- | --- | --- |\n';
let srt = '';
lay.spans.forEach((sp, i) => {
  const text = LINES[sp.id].text;
  md += `| ${t(sp.from)} | ${t(sp.to)} | ${sp.scene} | ${sp.id} | ${name(sp.id)} | ${text.replace(/\|/g, '/')} | ${L.SCENE_DEFS[sp.scene].shows} |\n`;
  srt += `${i + 1}\n${t(sp.from, true)} --> ${t(sp.to, true)}\n${text}\n\n`;
});
md += `\nLength ${t(lay.total)}. Scenes: ` + L.FULL.map((id, i) => `${id} ${t(lay.starts[i])}`).join(', ') + '\n';
fs.writeFileSync(path.join(dir, 'cuff-code-demo-cues.md'), md);
fs.writeFileSync(path.join(dir, 'cuff-code-demo.srt'), srt);
console.log('cues:', lay.spans.length, 'lines, length', t(lay.total));

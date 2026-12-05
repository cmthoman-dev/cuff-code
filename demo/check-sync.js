// Sync check: the picture against the words.   node check-sync.js
// For every picture (a scene, with the line-less scenes that carry on under its last line): its start and end against its lines'.
// Flags a line that runs more than TOL frames past its picture (the picture changes topic while it is still said), a picture whose
// first line starts more than LATE frames after it appears, and a highlight over footage that is still moving. Then lists every tap
// with the word being said as it lands, to read through: a tap should land on the word that names it. Exits with 1 on a flag.
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 'commonjs', esModuleInterop: true, target: 'es2020' } }).outputText, file);
const L = require('./src/layout.ts');
const { LINES } = require('./lines');
const TOL = 6, LATE = 9, FPS = L.FPS;
const lay = L.layout(L.FULL);
const s2 = (f) => (f / FPS).toFixed(1).padStart(5);
const said = (f) => {
  const sp = lay.spans.find((x) => f >= x.from && f < x.to);
  if (!sp) return '(between lines)';
  const at = L.wordFrames(sp.id), ws = LINES[sp.id].text.split(' ');
  let n = 0; at.forEach((t, i) => { if (f - sp.from >= t) n = i; });
  return `${sp.id}: ${ws.slice(Math.max(0, n - 1), n).join(' ')} [${ws[n]}] ${ws.slice(n + 1, n + 3).join(' ')}`;
};
let flags = 0;
console.log('picture     start-end   first line late  last line over   dead tail  flags');
L.FULL.forEach((id, i) => {
  if (!lay.placed[i].length) return; // carries on under the line before it: counted with that scene
  let j = i; while (j + 1 < L.FULL.length && !lay.placed[j + 1].length) j++;
  const a = lay.starts[i], b = lay.starts[j] + lay.lens[j];
  const sp = lay.spans.filter((x) => x.scene === id);
  const first = sp[0], last = sp[sp.length - 1];
  const late = first.from - a, over = last.to - b, tail = b - last.to;
  const f = [];
  sp.forEach((x) => { if (x.to - b > TOL) f.push(`${x.id} ends ${((x.to - b) / FPS).toFixed(2)}s past picture`); if (x.from >= b) f.push(`${x.id} starts after picture`); });
  if (late > LATE) f.push(`${first.id} starts ${(late / FPS).toFixed(2)}s late`);
  flags += f.length;
  console.log(`${(j > i ? id + '+' + (j - i) : id).padEnd(10)} ${s2(a)}-${s2(b)}  ${(late / FPS).toFixed(2).padStart(8)}s ${(over / FPS).toFixed(2).padStart(10)}s ${(tail / FPS).toFixed(2).padStart(10)}s  ${f.join('; ')}`);
});
console.log('\nSilences over 1.0 s (picture with no narration):');
lay.spans.forEach((x, n) => { const gap = x.from - (n ? lay.spans[n - 1].to : 0); if (gap > 30) console.log(`  before ${x.id} (${x.scene}): ${(gap / FPS).toFixed(1)}s`); });
console.log('\nTaps, and the word said as each lands:');
L.FULL.forEach((id, i) => L.tapsOf(lay.scenes[i]).forEach((t) => { if (t.frame < lay.lens[i]) console.log(`  ${s2(lay.starts[i] + t.frame)}  ${id.padEnd(10)} ${said(lay.starts[i] + t.frame)}`); }));
console.log('\nHighlights:');
const same = (clip, a, b) => fs.readFileSync(path.join(__dirname, 'public', 'frames', clip, String(a).padStart(4, '0') + '.png')).equals(fs.readFileSync(path.join(__dirname, 'public', 'frames', clip, String(b).padStart(4, '0') + '.png')));
L.FULL.forEach((id, i) => (lay.scenes[i].spots || []).forEach((p) => {
  const s = lay.scenes[i], from = lay.when(i, p.on), to = p.off ? lay.when(i, p.off) : lay.lens[i] - L.CUT;
  let note = '';
  if (to <= from) note = '  FLAG: ends before it starts';
  else if ('clip' in s && fs.existsSync(path.join(__dirname, 'public', 'frames', s.clip)) && !same(s.clip, L.footageAt(s, from), L.footageAt(s, to))) note = '  FLAG: the picture moves under it';
  if (note) flags++;
  console.log(`  ${s2(lay.starts[i] + from)}-${s2(lay.starts[i] + to)}  ${id.padEnd(10)} from ${said(lay.starts[i] + from)}${note}`);
}));
console.log(`\n${flags} flags; total ${s2(lay.total)}`);
process.exit(flags ? 1 : 0);

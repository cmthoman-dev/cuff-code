// Sync check: for every scene, picture start/end against its lines' start/end.   node check-sync.js [--quiet]
// Flags a line that runs more than TOL frames past its scene's picture (the picture changes topic while it is still said), and a
// scene whose first line starts more than LATE frames after its picture appears. Also prints dead footage after the last line.
const fs = require('fs');
const ts = require('typescript');
require.extensions['.ts'] = (m, file) => m._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: 'commonjs', esModuleInterop: true, target: 'es2020' } }).outputText, file);
const L = require('./src/layout.ts');
const TOL = 6, LATE = 9, FPS = L.FPS;
const lay = L.layout(L.FULL);
const s2 = (f) => (f / FPS).toFixed(1).padStart(5);
let flags = 0;
console.log('scene       pic start-end        first line late  last line over   dead tail  flags');
L.FULL.forEach((id, i) => {
  const a = lay.starts[i], b = a + lay.lens[i];
  const sp = lay.spans.filter((x) => x.scene === id);
  const first = sp[0], last = sp[sp.length - 1];
  const late = first.from - a, over = last.to - b, tail = b - last.to;
  const f = [];
  sp.forEach((x) => { if (x.to - b > TOL) f.push(`${x.id} ends ${((x.to - b) / FPS).toFixed(2)}s past picture`); if (x.from >= b) f.push(`${x.id} starts after picture`); });
  if (late > LATE) f.push(`${first.id} starts ${(late / FPS).toFixed(2)}s late`);
  flags += f.length;
  console.log(`${id.padEnd(10)} ${s2(a)}-${s2(b)}  ${(late / FPS).toFixed(2).padStart(8)}s ${(over / FPS).toFixed(2).padStart(10)}s ${(tail / FPS).toFixed(2).padStart(10)}s  ${f.join('; ')}`);
});
console.log('Silences over 1.0 s inside a scene (picture with no narration):');
L.FULL.forEach((id, i) => { const sp = lay.spans.filter((x) => x.scene === id); let prev = lay.starts[i]; sp.forEach((x) => { if (x.from - prev > 30 && i) console.log('  ' + id + ' before ' + x.id + ': ' + ((x.from - prev) / FPS).toFixed(1) + 's'); prev = x.to; }); });
console.log(flags + ' flags; total ' + s2(lay.total));

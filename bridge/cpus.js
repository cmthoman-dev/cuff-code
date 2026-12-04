'use strict';
// CPU lists for CUFF_STT_CPUS and CUFF_TTS_CPUS. One parser, used by the setup page
// (strictly: a bad value is refused) and at start-up (leniently: a value that doesn't fit this
// computer never stops anything). stt/server.py's resolve_cpus follows the same rules.
//
// A value is empty (all CPUs) or a list such as "8-15", "8,10,12-15" or "2,5,9-11". The number of
// CPUs of the computer it runs on is always passed in, never read here.

const rangeText = (count) => (count > 1 ? '0-' + (count - 1) : '0');
const plural = (count) => count + ' logical CPU' + (count === 1 ? '' : 's') + ' (' + rangeText(count) + ')';

// [8, 9, 10, 12] -> "8-10,12": the distinct numbers, sorted, as compact text.
function formatCpus(list) {
  const a = [...new Set(list)].sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < a.length;) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(j === i ? String(a[i]) : a[i] + '-' + a[j]);
    i = j + 1;
  }
  return out.join(',');
}

// Syntax only: { ranges: [[lo, hi]], error }. Empty gives no ranges and no error.
function parseCpus(spec) {
  const text = String(spec == null ? '' : spec).replace(/\s+/g, '');
  const ranges = [];
  if (!text) return { ranges, error: '' };
  for (const part of text.split(',')) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(part);
    if (!m) {
      return { ranges: [], error: part
        ? '"' + part + '" is not a CPU number or range. Use numbers and ranges such as 8-15 or 8,10,12-15, or leave it empty for all CPUs.'
        : 'The list has an empty entry (a stray comma). Use e.g. 8-15 or 8,10,12-15.' };
    }
    const lo = Number(m[1]);
    const hi = m[2] === undefined ? lo : Number(m[2]);
    if (hi < lo) return { ranges: [], error: 'The range ' + part + ' runs backwards. Write it as ' + hi + '-' + lo + '.' };
    ranges.push([lo, hi]);
  }
  return { ranges, error: '' };
}

// What a value means on a computer with [count] logical CPUs:
//   cpus      the CPUs to use (every CPU when empty, or when nothing valid is left)
//   all       true when that is every CPU, so nothing needs pinning
//   text      the list as "8-15"; empty when [all]
//   dropped   text of the CPUs asked for that this computer doesn't have ('' if none)
//   error     the value is not a list at all
//   fellBack  true when the value gave nothing usable, so all CPUs are used
function resolveRaw(spec, count) {
  const n = Math.max(1, Math.floor(Number(count)) || 1);
  const p = parseCpus(spec);
  const res = { count: n, cpus: Array.from({ length: n }, (_, i) => i), all: true, text: '', dropped: '', error: p.error, fellBack: false };
  if (p.error) { res.fellBack = true; return res; }
  const want = new Set();
  const gone = [];
  for (const [lo, hi] of p.ranges) {
    for (let c = lo; c <= Math.min(hi, n - 1); c++) want.add(c);
    if (hi >= n) { const from = Math.max(lo, n); gone.push(from === hi ? String(hi) : from + '-' + hi); }
  }
  res.dropped = gone.join(',');
  if (p.ranges.length && !want.size) res.fellBack = true;
  if (want.size && want.size < n) {
    res.cpus = [...want].sort((a, b) => a - b);
    res.all = false;
    res.text = formatCpus(res.cpus);
  }
  return res;
}

// Lenient, for start-up: never throws; [warning] says in one sentence what was ignored ('' if nothing).
function resolveCpus(spec, count, where) {
  const r = resolveRaw(spec, count);
  const has = (where || 'this computer') + ' has ' + plural(r.count);
  const given = String(spec).trim();
  if (r.error) r.warning = 'ignoring "' + given + '": ' + r.error + ' Using all CPUs.';
  else if (r.dropped && r.fellBack) r.warning = given + ' names no CPU that exists (' + has + '). Using all CPUs.';
  else if (r.dropped) r.warning = given + ' names CPUs that do not exist (' + has + '): ignoring ' + r.dropped + ', using ' + (r.text || 'all CPUs') + '.';
  else r.warning = '';
  return r;
}

// Strict, for the setup page: { ok, error, info, ...what the value means }. A malformed or
// out-of-range value is an error, so it is never saved.
function checkCpus(spec, count, where) {
  const r = resolveRaw(spec, count);
  const has = (where || 'this computer') + ' has ' + plural(r.count);
  if (r.error) return { ok: false, ...r, info: has };
  if (r.dropped) {
    const one = !/[,-]/.test(r.dropped);
    return { ok: false, ...r, error: (one ? 'CPU ' : 'CPUs ') + r.dropped + (one ? ' does' : ' do') + ' not exist: ' + has + '.', info: has };
  }
  return { ok: true, ...r, info: has };
}

// The WSL VM's logical CPUs ("vCPUs"): the processors= line of the [wsl2] section of .wslconfig when
// there is one (its text passed in), else the host's count, which is what WSL uses by default. The VM
// can't be asked before it runs, so this is the best known number, and never more than the host's.
function wslVcpus(wslconfigText, hostCount) {
  let section = '';
  for (const raw of String(wslconfigText || '').split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim();
    const s = /^\[(.+)\]$/.exec(line);
    if (s) { section = s[1].toLowerCase(); continue; }
    const m = /^processors\s*=\s*(\d+)$/i.exec(line);
    if (m && section === 'wsl2' && Number(m[1]) > 0) return { count: Math.min(Number(m[1]), hostCount), source: '.wslconfig' };
  }
  return { count: hostCount, source: 'host' };
}

// The command run in the distro (through bash -lc). Without a pin: [cmd] with [env] in front, as
// before. With one: the thread-count variables of the usual math libraries are capped to the number
// of CPUs in the list, and the server runs under taskset; if taskset refuses the list (a CPU the VM
// turned out not to have), it runs unpinned, the thread caps still holding. No $ is used, so no
// shell between wsl.exe and bash can expand anything.
function wslCommand(env, cmd, cpusText, threads) {
  if (!cpusText) return 'cd /opt/tontaube && ' + env + ' exec ' + cmd;
  const caps = ['OMP_NUM_THREADS', 'MKL_NUM_THREADS', 'OPENBLAS_NUM_THREADS', 'NUMEXPR_NUM_THREADS'].map((k) => k + '=' + threads).join(' ');
  return 'cd /opt/tontaube && export ' + caps + '; if taskset -c ' + cpusText + ' true 2>/dev/null; then '
    + env + ' exec taskset -c ' + cpusText + ' ' + cmd + '; else ' + env + ' exec ' + cmd + '; fi';
}

module.exports = { parseCpus, resolveCpus, checkCpus, formatCpus, wslVcpus, wslCommand, rangeText };

const test = require('node:test');
const assert = require('node:assert');
const { parseCpus, resolveCpus, checkCpus, formatCpus, wslVcpus, wslCommand } = require('./cpus');
const { spawnSync } = require('node:child_process');

// The CPU count is always passed in: these tests don't depend on the machine they run on.

test('good lists: a range, a comma list, a mix, spaces', () => {
  assert.deepStrictEqual(checkCpus('8-15', 16).cpus, [8, 9, 10, 11, 12, 13, 14, 15]);
  assert.strictEqual(checkCpus('8-15', 16).text, '8-15');
  assert.strictEqual(checkCpus('8,10,12-15', 16).text, '8,10,12-15');
  assert.deepStrictEqual(checkCpus('2,5,9-11', 12).cpus, [2, 5, 9, 10, 11]);
  assert.strictEqual(checkCpus(' 8 , 10 , 12 - 15 ', 16).text, '8,10,12-15');
  assert.strictEqual(checkCpus('3', 4).text, '3');
  assert.strictEqual(checkCpus('15,14,9-10,10', 16).text, '9-10,14-15');
  assert.ok(checkCpus('8-15', 16).ok);
});

test('empty means all CPUs, whatever the count', () => {
  for (const count of [1, 4, 8, 16, 64]) {
    for (const v of ['', '   ', undefined, null]) {
      const r = checkCpus(v, count);
      assert.ok(r.ok);
      assert.ok(r.all);
      assert.strictEqual(r.text, '');
      assert.strictEqual(r.cpus.length, count);
    }
  }
});

test('a list that names every CPU needs no pin', () => {
  const r = checkCpus('0-7', 8);
  assert.ok(r.ok && r.all);
  assert.strictEqual(r.text, '');
});

test('the same list on different machines', () => {
  assert.strictEqual(resolveCpus('8-15', 16).text, '8-15');
  assert.strictEqual(resolveCpus('8-15', 16).warning, '');
  assert.ok(resolveCpus('8-15', 32).cpus.length === 8 && !resolveCpus('8-15', 32).all);
  // a smaller machine: a config copied from a bigger one
  const small = resolveCpus('8-15', 8);
  assert.ok(small.all);
  assert.match(small.warning, /no CPU that exists/);
  assert.match(small.warning, /8 logical CPUs \(0-7\)/);
  assert.match(small.warning, /Using all CPUs/);
  const part = resolveCpus('6-11', 8);
  assert.strictEqual(part.text, '6-7');
  assert.strictEqual(part.dropped, '8-11');
  assert.match(part.warning, /ignoring 8-11, using 6-7/);
  assert.deepStrictEqual(resolveCpus('8-15', 12).cpus, [8, 9, 10, 11]);
});

test('out of range is refused on the setup page, naming the count', () => {
  const r = checkCpus('8-15', 8);
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /CPUs 8-15 do not exist/);
  assert.match(r.error, /8 logical CPUs \(0-7\)/);
  assert.match(checkCpus('16', 16).error, /CPU 16 does not exist: this computer has 16 logical CPUs \(0-15\)/);
  assert.match(checkCpus('2,40', 16, 'This PC').error, /CPU 40 does not exist: This PC has 16/);
  assert.strictEqual(checkCpus('0,99999', 4).ok, false);
  assert.strictEqual(checkCpus('0-999999', 4).dropped, '4-999999');
  assert.strictEqual(checkCpus('1', 1).ok, false);
  assert.match(checkCpus('1', 1).error, /1 logical CPU \(0\)/);
});

test('malformed lists are refused, each with a message', () => {
  for (const bad of ['abc', '8-', '-8', '8--9', '1,,2', ',1', '1,', '8-15x', '1.5', '0x8', '1;2', '1234567', 'upper-half', 'all']) {
    const r = checkCpus(bad, 16);
    assert.strictEqual(r.ok, false, bad);
    assert.ok(r.error.length > 10, bad);
  }
  assert.match(checkCpus('abc', 16).error, /"abc" is not a CPU number or range/);
  assert.match(checkCpus('12-8', 16).error, /runs backwards.*8-12/);
  assert.match(checkCpus('1,,2', 16).error, /empty entry/);
  assert.strictEqual(parseCpus('8-').ranges.length, 0);
});

test('at start-up a malformed list never throws: all CPUs and one warning', () => {
  const r = resolveCpus('eight', 16);
  assert.ok(r.all);
  assert.strictEqual(r.text, '');
  assert.match(r.warning, /ignoring "eight"/);
  assert.match(r.warning, /Using all CPUs/);
  assert.strictEqual(resolveCpus('', 16).warning, '');
});

test('a count that is not usable is treated as one CPU', () => {
  assert.ok(resolveCpus('1-3', 0).all);
  assert.ok(resolveCpus('', NaN).all);
});

test('formatCpus', () => {
  assert.strictEqual(formatCpus([8, 9, 10, 11]), '8-11');
  assert.strictEqual(formatCpus([12, 8, 10, 9]), '8-10,12');
  assert.strictEqual(formatCpus([1, 2]), '1-2');
  assert.strictEqual(formatCpus([5]), '5');
  assert.strictEqual(formatCpus([]), '');
});

test('WSL vCPUs: .wslconfig processors, never above the host, else the host count', () => {
  assert.deepStrictEqual(wslVcpus('[wsl2]\nprocessors=6\nmemory=8GB\n', 16), { count: 6, source: '.wslconfig' });
  assert.deepStrictEqual(wslVcpus('[wsl2]\r\nprocessors = 24 # many\r\n', 16), { count: 16, source: '.wslconfig' });
  assert.deepStrictEqual(wslVcpus('[wsl2]\nmemory=8GB\n', 12), { count: 12, source: 'host' });
  assert.deepStrictEqual(wslVcpus('[experimental]\nprocessors=2\n', 12), { count: 12, source: 'host' });
  assert.deepStrictEqual(wslVcpus('', 8), { count: 8, source: 'host' });
  assert.deepStrictEqual(wslVcpus(undefined, 8), { count: 8, source: 'host' });
  assert.deepStrictEqual(wslVcpus('[wsl2]\nprocessors=0\n', 8), { count: 8, source: 'host' });
});

test('the WSL command: unchanged without a pin; taskset and thread caps with one', () => {
  const env = 'TTS_PORT=8478';
  const cmd = '/root/.local/bin/uv run --frozen tontaube serve';
  assert.strictEqual(wslCommand(env, cmd, '', 16), 'cd /opt/tontaube && TTS_PORT=8478 exec ' + cmd);
  const pinned = wslCommand(env, cmd, '8-15', 8);
  assert.match(pinned, /OMP_NUM_THREADS=8 MKL_NUM_THREADS=8 OPENBLAS_NUM_THREADS=8 NUMEXPR_NUM_THREADS=8/);
  assert.match(pinned, /taskset -c 8-15 true/);
  assert.match(pinned, /exec taskset -c 8-15 \/root/);
  assert.ok(!pinned.includes('$'));
  // falls back to an unpinned start when taskset refuses
  assert.match(pinned, /; else TTS_PORT=8478 exec \/root\/.*; fi$/);
  const sh = spawnSync('bash', ['-n', '-c', pinned], { encoding: 'utf8' });
  if (!sh.error) assert.strictEqual(sh.status, 0, sh.stderr);
});

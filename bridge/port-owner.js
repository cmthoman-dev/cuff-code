'use strict';
// Which process listens on a TCP port? start.js --stop / --restart ends only the process the bridge
// noted in bridge.pid, and only while that process is what holds the port: a number left behind by a
// bridge that crashed (and since given to another program), or another program on the port, is never
// ended. (start.ps1 does the same with Get-NetTCPConnection.)
//
// No dependencies, and quick: one short command (netstat on Windows, lsof or ss elsewhere), run only
// when a stop or restart finds the port held.
const { execFile } = require('child_process');

// Runs a command; its output, or null when it could not run (not installed, timed out, failed).
function run(cmd, args) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout: 5000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err && !stdout ? null : String(stdout || '')));
    } catch { resolve(null); }
  });
}

const unique = (list) => [...new Set(list.filter((n) => Number.isInteger(n) && n > 0))];

// `netstat -ano -p tcp` (Windows): "  TCP  127.0.0.1:8477  0.0.0.0:0  LISTENING  1234". The state's
// word is translated on other languages of Windows, so a listener is told by its foreign address
// (":0") instead.
function parseNetstat(text, port) {
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    const f = line.trim().split(/\s+/);
    if (f.length < 5 || !/^tcp/i.test(f[0])) continue;
    if (!f[1].endsWith(':' + port) || !/:0$/.test(f[2])) continue;
    out.push(Number(f[f.length - 1]));
  }
  return unique(out);
}

// `lsof -nP -iTCP:<port> -sTCP:LISTEN -t`: one process number per line.
function parseLsof(text) {
  return unique(String(text).split(/\r?\n/).map((l) => (/^\d+$/.test(l.trim()) ? Number(l.trim()) : 0)));
}

// `ss -H -ltnp "sport = :<port>"`: ... users:(("node",pid=1234,fd=19))
function parseSs(text) {
  return unique([...String(text).matchAll(/pid=(\d+)/g)].map((m) => Number(m[1])));
}

// The process numbers that listen on `port`: a list (empty when none is found), or null when this
// computer has no way to tell (the caller then leaves the listener alone).
async function portOwners(port, platform = process.platform) {
  if (platform === 'win32') {
    const text = await run('netstat.exe', ['-ano', '-p', 'tcp']);
    return text === null ? null : parseNetstat(text, port);
  }
  const lsof = await run('lsof', ['-nP', '-iTCP:' + port, '-sTCP:LISTEN', '-t']);
  if (lsof !== null) return parseLsof(lsof);
  const ss = await run('ss', ['-H', '-ltnp', 'sport = :' + port]);
  return ss === null ? null : parseSs(ss);
}

module.exports = { portOwners, parseNetstat, parseLsof, parseSs };

#!/usr/bin/env node
// The test bench: an emulated Wear OS watch (Google's Android Emulator) paired with a bridge of its own, so the
// watch app can be tried and driven by script without a real watch and without the real bridge.
//
//   node scripts/bench.js setup              make the virtual watch (once; says what to install first)
//   node scripts/bench.js up [--apk <file>] [--window]
//                                            start the watch and the bench's bridge, install the app, pair them
//   node scripts/bench.js tap "<text>"       tap what shows that text (scrolls down to find it)
//   node scripts/bench.js texts              the texts on screen, with where they are
//   node scripts/bench.js back               the Back gesture
//   node scripts/bench.js shot <file.png>    a screenshot
//   node scripts/bench.js down               stop the bridge and the watch
//
// The bench's bridge is this checkout's bridge/bridge.js on its own port, with its own state folder, its own
// (empty) Claude folders and no speech setup: nothing of ~/.cuffcode or of your Claude sessions is read or
// changed. Everything it keeps is in the bench folder (CUFF_BENCH_DIR, or cuff-bench in the temp folder).
// The watch reaches it at 10.0.2.2, the emulator's name for this computer's loopback, straight from the watch
// (Settings, Bridge setup, Connection: Watch Wi-Fi / LTE): there is no phone in the bench.
//
// Needs the Android SDK (ANDROID_HOME or ANDROID_SDK_ROOT) with platform-tools, the emulator and a Wear OS image.
'use strict';
const { spawn, execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WIN = process.platform === 'win32';
const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || '';
const BENCH = path.resolve(process.env.CUFF_BENCH_DIR || path.join(os.tmpdir(), 'cuff-bench'));
const AVD = 'cuff-watch';
const IMAGE = 'system-images;android-36;android-wear-signed;x86_64';
const CONSOLE = 5580;             // the emulator's console port; adb calls the watch emulator-5580
const SERIAL = 'emulator-' + CONSOLE;
const PORT = '18477';             // the bench's bridge
const APP = 'dev.cuffcode';

const fail = (text) => { console.error(text); process.exit(1); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tool = (...parts) => path.join(SDK, ...parts);
const adbFile = () => tool('platform-tools', WIN ? 'adb.exe' : 'adb');
const adb = (...args) => execFileSync(adbFile(), ['-s', SERIAL, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const shell = (...args) => adb('shell', ...args);
const up = () => { try { return shell('getprop', 'sys.boot_completed').trim() === '1'; } catch { return false; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const bridgePid = () => { try { return Number(fs.readFileSync(path.join(BENCH, 'bridge.pid'), 'utf8')) || 0; } catch { return 0; } };

function needSdk() {
  if (!SDK || !fs.existsSync(adbFile())) fail('Set ANDROID_HOME to the Android SDK (with platform-tools).');
  if (!fs.existsSync(tool('emulator'))) fail('The emulator is not installed: sdkmanager "emulator" "' + IMAGE + '"');
}

// ---- the screen

function nodes() {
  shell('uiautomator', 'dump', '/sdcard/cuff-bench-ui.xml');
  const xml = shell('cat', '/sdcard/cuff-bench-ui.xml');
  return [...xml.matchAll(/<node [^>]*text="([^"]*)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].filter((m) => m[1]).map((m) => ({
    text: m[1].replace(/&#10;/g, ' ').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'), // "&amp;" last, so "&amp;quot;" stays "&quot;"
    x: (Number(m[2]) + Number(m[4])) >> 1, y: (Number(m[3]) + Number(m[5])) >> 1,
  }));
}

function size() {
  const m = /(\d+)x(\d+)/.exec(shell('wm', 'size'));
  return m ? { w: Number(m[1]), h: Number(m[2]) } : { w: 454, h: 454 };
}

// Taps the element with exactly this text. A round screen clips what is near its top and bottom edge, so only the
// middle counts as showing; the list is scrolled down until the text is there.
function tap(text) {
  const { w, h } = size();
  for (let i = 0; i < 40; i++) {
    const hit = nodes().find((n) => n.text === text && n.y > h * 0.13 && n.y < h * 0.88);
    if (hit) { shell('input', 'tap', String(hit.x), String(hit.y)); return hit; }
    shell('input', 'swipe', String(w >> 1), String(Math.round(h * 0.8)), String(w >> 1), String(Math.round(h * 0.3)), '250');
  }
  return null;
}

async function tapOrFail(text, settle = 1500) {
  if (!tap(text)) fail('Not on screen: ' + text + '\n' + nodes().map((n) => '  ' + n.text).join('\n'));
  await wait(settle);
}

// ---- the watch and the bridge

function setup() {
  needSdk();
  const bat = WIN ? '.bat' : '';
  const avdmanager = tool('cmdline-tools', 'latest', 'bin', 'avdmanager' + bat);
  const image = tool(...IMAGE.split(';'));
  if (!fs.existsSync(image)) fail('The Wear OS image is not installed. Install it (this downloads about 2 GB from Google, under its licence):\n  sdkmanager "emulator" "' + IMAGE + '"');
  if (!fs.existsSync(avdmanager)) fail('avdmanager is not there (the SDK\'s cmdline-tools).');
  // A .bat splits its arguments at ";", so on Windows the line goes to cmd as written, quotes and all.
  const args = ['create', 'avd', '-n', AVD, '-k', IMAGE, '-d', 'wearos_large_round', '--force'];
  const r = WIN
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', '"echo no | "' + avdmanager + '" ' + args.map((a) => (a.includes(';') ? '"' + a + '"' : a)).join(' ') + '"'], { windowsVerbatimArguments: true, encoding: 'utf8' })
    : spawnSync(avdmanager, args, { input: 'no\n', encoding: 'utf8' });
  if (r.status !== 0) fail('avdmanager failed:\n' + r.stdout + r.stderr);
  console.log('Made the virtual watch "' + AVD + '" (' + IMAGE + ').');
}

async function startWatch(window) {
  if (up()) return;
  const emulator = tool('emulator', WIN ? 'emulator.exe' : 'emulator');
  const log = fs.openSync(path.join(BENCH, 'emulator.out'), 'a');
  const args = ['-avd', AVD, '-port', String(CONSOLE), '-no-audio', '-no-boot-anim', '-no-snapshot-save'];
  if (!window) args.push('-no-window');
  spawn(emulator, args, { detached: true, stdio: ['ignore', log, log], windowsHide: true }).unref();
  for (let i = 0; i < 120 && !up(); i++) await wait(2000);
  if (!up()) fail('The watch did not start. See ' + path.join(BENCH, 'emulator.out') + ' (first time: node scripts/bench.js setup).');
}

async function startBridge() {
  if (alive(bridgePid())) return;
  for (const d of ['state', 'cfg', 'desktop', 'stt']) fs.mkdirSync(path.join(BENCH, d), { recursive: true });
  // Nothing of the real setup: no CUFF_ setting of this shell, and folders of its own for everything it reads.
  const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CUFF_/.test(k)));
  const log = fs.openSync(path.join(BENCH, 'bridge.out'), 'a');
  const proc = spawn(process.execPath, [path.join(ROOT, 'bridge', 'bridge.js')], {
    detached: true, stdio: ['ignore', log, log], windowsHide: true,
    env: {
      ...own, CUFF_STATE_DIR: path.join(BENCH, 'state'), CLAUDE_CONFIG_DIR: path.join(BENCH, 'cfg'), CUFF_DESKTOP_DIR: path.join(BENCH, 'desktop'),
      CUFF_HOST: '127.0.0.1', CUFF_PORT: PORT, CUFF_TRAY: '0', CUFF_STT_HOME: path.join(BENCH, 'stt'), CUFF_STT_PORT: '18791', CUFF_TTS_PORT: '18792', CUFF_TTS_DISTRO: 'cuff-bench-none',
    },
  });
  proc.unref();
  fs.writeFileSync(path.join(BENCH, 'bridge.pid'), String(proc.pid));
  const token = path.join(BENCH, 'state', 'token');
  const cert = path.join(BENCH, 'state', 'tls-cert.pem');
  for (let i = 0; i < 100 && !(fs.existsSync(token) && fs.existsSync(cert)); i++) await wait(100);
  if (!fs.existsSync(token) || !fs.existsSync(cert)) fail('The bench\'s bridge did not start. See ' + path.join(BENCH, 'bridge.out'));
}

// The same link the bridge's setup page shows, sent as docs/SETUP.md "Pair with adb instead" says. The token is
// the bench bridge's own, made for it; it is not printed.
async function pair() {
  const token = fs.readFileSync(path.join(BENCH, 'state', 'token'), 'utf8').trim();
  const pin = execFileSync(process.execPath, [path.join(ROOT, 'bridge', 'tls-cert.js'), '--pin', path.join(BENCH, 'state')], { encoding: 'utf8' }).trim();
  const link = 'cuffcode://pair?url=' + encodeURIComponent('https://10.0.2.2:' + PORT) + '&token=' + encodeURIComponent(token) + '&pin=' + encodeURIComponent(pin);
  // A watch that has only just started is still showing its own first screens: the link is sent until the app's
  // question shows.
  let asked = false;
  for (let i = 0; i < 20 && !asked; i++) {
    shell('am', 'start', '-n', APP + '/.MainActivity', '--es', 'link', "'" + link + "'");
    await wait(3000);
    asked = nodes().map((n) => n.text).join(' ').includes(pin.slice(0, 12));
  }
  if (!asked) fail('The watch does not show the bench bridge\'s key (' + pin.slice(0, 12) + '): not pairing.');
  await tapOrFail('Pair', 2500);
  // No phone here: the watch asks the bridge itself.
  await tapOrFail('Settings');
  await tapOrFail('Bridge setup');
  await tapOrFail('Connection');
  await tapOrFail('Watch Wi-Fi / LTE');
  await tapOrFail('Done');
  shell('input', 'keyevent', 'BACK');
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flag = (name) => rest.includes(name);
  const value = (name) => { const i = rest.indexOf(name); return i === -1 ? '' : rest[i + 1] || ''; };
  if (cmd === 'setup') return setup();
  needSdk();
  fs.mkdirSync(BENCH, { recursive: true });
  if (cmd === 'up') {
    await startWatch(flag('--window'));
    await startBridge();
    const built = path.join(ROOT, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
    const apk = value('--apk') || (fs.existsSync(built) ? built : '');
    if (apk) adb('install', '-r', path.resolve(apk));
    else if (!shell('pm', 'list', 'packages', APP).includes(APP)) fail('No watch app to install: build it (gradlew assembleRelease) or pass --apk <file>.');
    shell('pm', 'clear', APP); // every run starts as a new install
    await pair();
    console.log('The bench is up: the watch is ' + SERIAL + ', its bridge is on port ' + PORT + ', its files are in ' + BENCH + '.');
    return;
  }
  if (cmd === 'down') {
    const pid = bridgePid();
    if (alive(pid)) process.kill(pid);
    try { adb('emu', 'kill'); } catch {}
    console.log('The bench is down.');
    return;
  }
  if (!up()) fail('The bench is not up: node scripts/bench.js up');
  if (cmd === 'tap') { const hit = tap(rest[0] || ''); if (!hit) fail('Not on screen: ' + rest[0]); console.log('Tapped "' + hit.text + '" at ' + hit.x + ',' + hit.y); return; }
  if (cmd === 'texts') { console.log(nodes().map((n) => n.text + '  @' + n.x + ',' + n.y).join('\n')); return; }
  if (cmd === 'back') { shell('input', 'keyevent', 'BACK'); return; }
  if (cmd === 'shot') {
    if (!rest[0]) fail('shot <file.png>');
    fs.writeFileSync(path.resolve(rest[0]), execFileSync(adbFile(), ['-s', SERIAL, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 }));
    return;
  }
  fail('Usage: node scripts/bench.js setup | up [--apk <file>] [--window] | tap "<text>" | texts | back | shot <file.png> | down');
}

main().catch((e) => fail(String(e && e.stack || e)));

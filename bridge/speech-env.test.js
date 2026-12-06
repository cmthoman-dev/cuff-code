'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { withTelemetryOff, TELEMETRY_OFF } = require('./speech-env.js');

test('the three telemetry switches are added to the speech server\'s environment', () => {
  const env = withTelemetryOff({ PATH: 'x' });
  assert.deepStrictEqual(Object.keys(TELEMETRY_OFF).sort(), ['DO_NOT_TRACK', 'HF_HUB_DISABLE_TELEMETRY', 'ORT_DISABLE_TELEMETRY']);
  for (const k of Object.keys(TELEMETRY_OFF)) assert.strictEqual(env[k], '1');
  assert.strictEqual(env.PATH, 'x');
});

test('a value the user set, even 0, is left as it is; an empty one counts as not set', () => {
  const env = withTelemetryOff({ DO_NOT_TRACK: '0', ORT_DISABLE_TELEMETRY: '', HF_HUB_DISABLE_TELEMETRY: 'true' });
  assert.strictEqual(env.DO_NOT_TRACK, '0');
  assert.strictEqual(env.ORT_DISABLE_TELEMETRY, '1');
  assert.strictEqual(env.HF_HUB_DISABLE_TELEMETRY, 'true');
});

test('the caller\'s environment is not changed', () => {
  const given = { A: '1' };
  withTelemetryOff(given);
  assert.deepStrictEqual(given, { A: '1' });
});

test('the bridge starts the speech server through it, and server.py sets the same names', () => {
  const bridge = fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8');
  assert.match(bridge, /const STT_SERVER = path\.join\(__dirname, 'stt', 'server\.py'\);/);
  assert.match(bridge, /spawn\(STT_PY, \[STT_SERVER\], \{[^\n]*env: withTelemetryOff\(/);
  const py = fs.readFileSync(path.join(__dirname, 'stt', 'server.py'), 'utf8');
  for (const [k, v] of Object.entries(TELEMETRY_OFF)) assert.ok(py.includes(`"${k}": "${v}"`), k);
});

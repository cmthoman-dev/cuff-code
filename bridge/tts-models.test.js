'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ttsModels = require('./tts-models.js');
const { wslCommand } = require('./cpus.js');

const PINS = ttsModels.load();
const vars = (env) => Object.fromEntries(env.split(' ').map((kv) => kv.split('=')));

test('tts/models.json is well formed: full commits, repository ids, one speech model per backend', () => {
  assert.deepStrictEqual(ttsModels.problems(PINS), []);
  for (const m of PINS.huggingface) {
    assert.match(m.revision, /^[0-9a-f]{40}$/, m.name);
    assert.ok(m.tag && m.tag !== m.revision, m.name + ': the tag the commit was taken from is noted');
  }
  const speech = (b) => PINS.huggingface.filter((m) => m.role === 'speech' && m.backend === b);
  assert.strictEqual(speech('lite').length, 1);
  assert.strictEqual(speech('lite')[0].repo, 'TontaubeAI/TontaubeV1.1-int4');
  assert.strictEqual(speech('vllm').length, 1);
  assert.strictEqual(speech('vllm')[0].repo, 'TontaubeAI/TontaubeV1.1');
  assert.ok(PINS.huggingface.some((m) => m.role === 'verbalizer'));
  assert.match(PINS._about, /move to a newer/);
});

test('tts/models.json is for the server commit setup.sh installs', () => {
  const sh = fs.readFileSync(path.join(__dirname, 'tts', 'setup.sh'), 'utf8');
  assert.strictEqual(/^COMMIT=([0-9a-f]{40})$/m.exec(sh)[1], PINS.server.commit);
});

test('the voice server is started with every model at a 40-hex commit, never a tag or branch', () => {
  for (const engine of ['v1', 'cpu', 'flash']) {
    const env = vars(ttsModels.startEnv({ port: 8478, engine, pins: PINS }));
    assert.strictEqual(env.TTS_PORT, '8478');
    assert.strictEqual(env.LITE_DEVICE, engine === 'cpu' ? 'cpu' : undefined);
    assert.strictEqual(env.TTS_BACKEND, 'lite');
    const revs = Object.keys(env).filter((k) => /_REVISION$/.test(k));
    assert.deepStrictEqual(revs.sort(), ['TTS_MODEL_REVISION', 'VERBALIZATION_MODEL_REVISION']);
    for (const k of revs) {
      assert.match(env[k], /^[0-9a-f]{40}$/, k);
      assert.ok(!/^v\d|^main$/.test(env[k]), k);
    }
  }
});

test('the speech model commit goes with its own repository: the int4 commit for lite, never for the full model', () => {
  const lite = Object.fromEntries(ttsModels.pinVars(PINS, 'lite'));
  const int4 = PINS.huggingface.find((m) => m.repo === 'TontaubeAI/TontaubeV1.1-int4');
  const full = PINS.huggingface.find((m) => m.repo === 'TontaubeAI/TontaubeV1.1');
  assert.strictEqual(lite.TTS_MODEL_REPO_ID, int4.repo);
  assert.strictEqual(lite.TTS_MODEL_REVISION, int4.revision);
  const vllm = Object.fromEntries(ttsModels.pinVars(PINS, 'vllm'));
  assert.strictEqual(vllm.TTS_MODEL_REPO_ID, full.repo);
  assert.strictEqual(vllm.TTS_MODEL_REVISION, full.revision);
  assert.notStrictEqual(int4.revision, full.revision);
  // The start command names the repository right beside the commit.
  const env = vars(ttsModels.startEnv({ port: 8478, engine: 'v1', pins: PINS }));
  assert.strictEqual(env.TTS_MODEL_REPO_ID, int4.repo);
  assert.strictEqual(env.TTS_MODEL_REVISION, int4.revision);
});

test('the start command (as bash gets it) carries the pins, with and without CPU pinning', () => {
  const env = ttsModels.startEnv({ port: 8478, engine: 'cpu', pins: PINS });
  for (const run of [wslCommand(env, '/usr/local/bin/uv run --frozen tontaube serve', '', 16), wslCommand(env, '/usr/local/bin/uv run --frozen tontaube serve', '8-15', 8)]) {
    for (const m of PINS.huggingface.filter((x) => x.backend !== 'vllm')) assert.ok(run.includes(m.env.revision + '=' + m.revision), m.name);
  }
});

test('a broken pins file is caught: a tag, a short commit, a repository id with shell characters', () => {
  const bad = (edit) => { const p = JSON.parse(JSON.stringify(PINS)); edit(p); return ttsModels.problems(p); };
  assert.match(bad((p) => { p.huggingface[0].revision = 'v1.1.1'; }).join(), /not a full commit/);
  assert.match(bad((p) => { p.huggingface[0].revision = '615e0be'; }).join(), /not a full commit/);
  assert.match(bad((p) => { p.huggingface[0].repo = 'a/b; rm -rf /'; }).join(), /not a Hugging Face repository/);
  assert.match(bad((p) => { p.huggingface[1].backend = 'lite'; }).join(), /two models set TTS_MODEL_REVISION/);
  assert.match(bad((p) => { delete p.server; }).join(), /server\.commit/);
  assert.deepStrictEqual(ttsModels.problems(null), ['not a JSON object']);
});

test('without the pins file the server starts as before (its default versions)', () => {
  assert.strictEqual(ttsModels.startEnv({ port: 8478, engine: 'v1', pins: null }), 'TTS_PORT=8478');
  assert.strictEqual(ttsModels.startEnv({ port: 8478, engine: 'cpu', pins: null }), 'TTS_PORT=8478 LITE_DEVICE=cpu');
  assert.throws(() => ttsModels.load(path.join(__dirname, 'tts', 'no-such-file.json')));
});

test('bridge.js starts the voice server with the pinned env', () => {
  const src = fs.readFileSync(path.join(__dirname, 'bridge.js'), 'utf8');
  assert.match(src, /wslCommand\(ttsModels\.startEnv\(\{ port: TTS_PORT, engine, pins: TTS_MODELS \}\)/);
  assert.match(src, /TTS_MODELS = ttsModels\.load\(\)/);
});

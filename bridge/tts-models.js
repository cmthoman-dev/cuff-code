'use strict';
// The computer voice's models at pinned commits. The voice server (bridge/tts/setup.sh) downloads its models from
// Hugging Face itself, by default at tags (app/model_sources.py in the server), and a tag can be moved. It reads the
// repository and the revision from variables (TTS_MODEL_REPO_ID / TTS_MODEL_REVISION for the speech model,
// VERBALIZATION_MODEL_REPO_ID / VERBALIZATION_MODEL_REVISION for the verbalizer), so the bridge starts it with the
// commits in bridge/tts/models.json. Which repository the speech model comes from depends on the server's backend
// (the int4 release for "lite", the full model for "vllm"), so the bridge names the backend too (lite: the only one
// setup.sh installs) and passes the repository with its commit, never a commit for another repository.
// The file is read once, when the bridge starts: nothing is asked of the network or of WSL.

const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, 'tts', 'models.json');
const BACKEND = 'lite';
const COMMIT = /^[0-9a-f]{40}$/;
// What may go into the start command (a bash script): a Hugging Face repository id, a variable name.
const REPO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}\/[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const VAR = /^[A-Z][A-Z0-9_]{0,63}$/;

/** What is wrong with a parsed models.json (an empty list when nothing is). */
function problems(pins) {
  const out = [];
  if (!pins || typeof pins !== 'object') return ['not a JSON object'];
  if (typeof pins._about !== 'string' || !pins._about) out.push('_about is missing');
  if (!pins.server || !COMMIT.test(pins.server.commit || '')) out.push('server.commit is not a full commit');
  if (!Array.isArray(pins.huggingface) || !pins.huggingface.length) return out.concat('huggingface is not a list of models');
  for (const m of pins.huggingface) {
    const name = (m && m.name) || '?';
    if (!m || typeof m.name !== 'string') out.push('a model without a name');
    if (!m || !REPO.test(m.repo || '')) out.push(name + ': repo is not a Hugging Face repository id');
    if (!m || !COMMIT.test(m.revision || '')) out.push(name + ': revision is not a full commit (40 hex digits)');
    if (!m || !m.env || !VAR.test(m.env.repo || '') || !VAR.test(m.env.revision || '')) out.push(name + ': env names no variables');
    if (!m || !['lite', 'vllm', 'any'].includes(m.backend)) out.push(name + ': backend is not lite, vllm or any');
  }
  // One entry per variable and backend, so the pair passed is never ambiguous.
  for (const backend of ['lite', 'vllm']) {
    const seen = new Set();
    for (const m of pins.huggingface.filter((x) => x && (x.backend === backend || x.backend === 'any'))) {
      const k = m.env && m.env.revision;
      if (seen.has(k)) out.push(backend + ': two models set ' + k);
      seen.add(k);
    }
  }
  return out;
}

/** The parsed file; throws when it cannot be read or is not well formed. */
function load(file = FILE) {
  const pins = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bad = problems(pins);
  if (bad.length) throw new Error(path.basename(file) + ': ' + bad.join('; '));
  return pins;
}

/** [[name, value]] for the models of [backend]: each repository with its commit. */
function pinVars(pins, backend = BACKEND) {
  const out = [];
  for (const m of pins.huggingface) {
    if (m.backend !== backend && m.backend !== 'any') continue;
    out.push([m.env.repo, m.repo], [m.env.revision, m.revision]);
  }
  return out;
}

/**
 * The variables the voice server is started with, as "NAME=value ..." for the start command (cpus.wslCommand):
 * its port, LITE_DEVICE=cpu for the natural voice on the CPU, the backend, and the pinned models. [pins]: the
 * parsed models.json, or null when it could not be read (then the models are not pinned: the server's defaults).
 */
function startEnv({ port, engine, pins }) {
  const vars = [['TTS_PORT', String(Number(port))]];
  if (engine === 'cpu') vars.push(['LITE_DEVICE', 'cpu']);
  if (pins) vars.push(['TTS_BACKEND', BACKEND], ...pinVars(pins, BACKEND));
  return vars.map(([k, v]) => k + '=' + v).join(' ');
}

module.exports = { FILE, BACKEND, problems, load, pinVars, startEnv };

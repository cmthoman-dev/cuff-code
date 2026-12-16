'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { PROJECT, create } = require('./codex.js');
const isCodex = id => id === PROJECT || (typeof id === 'string' && id.startsWith(PROJECT + '.'));
const fail = (status, message) => Object.assign(new Error(message), { status });

// A project id chooses an already registered profile. No path comes from a device or MCP.
function profiles(state, hooks = {}) {
  const root = path.join(state, 'codex-accounts');
  const clients = new Map();
  const valid = name => /^[a-zA-Z0-9_-]{1,32}$/.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name);
  function register(label) {
    const project = label ? PROJECT + '.' + label : PROJECT;
    const home = label ? path.join(root, label) : undefined;
    const name = label ? 'ChatGPT - ' + label : 'ChatGPT';
    const profile = create({ project, name, home, state, ...hooks });
    clients.set(project, profile);
    return profile;
  }
  register('');
  if (fs.existsSync(root)) {
    for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
      if (dir.isDirectory() && !dir.isSymbolicLink() && valid(dir.name)) register(dir.name);
    }
  }
  function get(project) {
    if (!clients.has(project)) throw fail(404, 'Unknown Codex profile');
    return clients.get(project);
  }
  async function rows(setup = false) {
    const rows = await Promise.all([...clients.values()].map(async client => {
      try {
        const account = await client.account(setup);
        if (account) return { ...account, signedIn: true };
      } catch {
        if (setup) return { id: client.project, name: client.name, unavailable: true };
      }
      return setup ? { id: client.project, name: client.name, signedIn: false } : null;
    }));
    return rows.filter(Boolean);
  }
  async function sessions(includeClaudeRuns = true) {
    const lists = await Promise.all([...clients.values()].map(c => c.sessions(includeClaudeRuns).catch(() => [])));
    return lists.flat().sort((a, b) => b.updated - a.updated);
  }
  async function manage(action, body) {
    if (action === 'add') {
      const label = String(body.name || '').trim();
      if (!valid(label)) throw fail(400, 'Choose a short profile name using letters, digits, - or _');
      if ([...clients.keys()].some(k => k.toLowerCase() === (PROJECT + '.' + label).toLowerCase())) {
        throw fail(409, 'This profile already exists');
      }
      fs.mkdirSync(root, { recursive: true, mode: 0o700 });
      fs.mkdirSync(path.join(root, label), { mode: 0o700 });
      return register(label).login();
    }
    const client = get(body.id);
    if (action === 'login') return client.login();
    if (action !== 'remove' || body.id === PROJECT) throw fail(400, 'Only added profiles can be removed');
    await client.disconnect();
    const away = path.join(state, 'removed-codex-accounts');
    fs.mkdirSync(away, { recursive: true, mode: 0o700 });
    const label = body.id.slice(PROJECT.length + 1);
    try {
      fs.renameSync(path.join(root, label), path.join(away, label + '-' + Date.now()));
    } catch (error) {
      register(label);
      throw error;
    }
    clients.delete(body.id);
    return { ok: true };
  }
  return { get, rows, sessions, manage, clients };
}
module.exports = { profiles, isCodex };

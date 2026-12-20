'use strict';

// Builds and installs the native Google Antigravity plugin for Cuff Code:
//   - plugin.json
//   - hooks.json (SessionStart, PreInvocation, Stop — placed at the plugin root per Antigravity plugin spec)
//   - mcp_config.json (optional remote Streamable HTTP MCP endpoint from CUFF_MCP_URL)
// Never copies bridge credentials, tokens, or state into the plugin directory.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makePrivateDir } = require('./private-dir.js');

const PLUGIN_NAME = 'cuff-code';

function defaultPluginDir() {
  return path.join(os.homedir(), '.gemini', 'config', 'plugins', PLUGIN_NAME);
}

function quotePath(value) {
  if (!path.isAbsolute(value) || /[\r\n"%$!`]/.test(value)) {
    throw new Error('Choose a simple absolute path for the Antigravity hook: ' + value);
  }
  return '"' + value + '"';
}

function build({
  state,
  start,
  dest = defaultPluginDir(),
  node = process.execPath,
  mcpUrl = '',
} = {}) {
  if (!state) throw new Error('State directory is required');
  if (!start || !fs.existsSync(start)) throw new Error('Bridge launcher (bridge/start.js) is required');

  const stateRoot = path.resolve(state);
  const startAbs = path.resolve(start);
  const pluginDir = path.resolve(dest);
  const runtimeDir = path.join(stateRoot, 'antigravity-plugin');
  const hookScript = path.join(runtimeDir, 'hook.js');

  makePrivateDir(stateRoot);
  makePrivateDir(runtimeDir);
  fs.copyFileSync(path.join(__dirname, 'antigravity-hook.js'), hookScript);
  try { fs.chmodSync(hookScript, 0o600); } catch {}

  const writeJson = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o644 });
  };

  // Read CUFF_MCP_URL from explicit override, environment, or config.json.
  const configFile = path.join(stateRoot, 'config.json');
  let config = {};
  try { config = JSON.parse(fs.readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '')); } catch {}
  const base = mcpUrl || process.env.CUFF_MCP_URL || config.CUFF_MCP_URL || '';

  const mcpFile = path.join(pluginDir, 'mcp_config.json');
  if (base) {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Use a public HTTPS CUFF_MCP_URL without credentials, query or fragment');
    }
    url.pathname = url.pathname.replace(/\/+$/, '') + '/mcp';
    writeJson(mcpFile, {
      mcpServers: {
        'cuff-code': { url: url.href },
      },
    });
  } else if (fs.existsSync(mcpFile)) {
    fs.unlinkSync(mcpFile);
  }

  const baseCmd = [node, hookScript].map(quotePath).join(' ');
  const hooks = {
    'cuff-code': {
      SessionStart: [
        { type: 'command', command: `${baseCmd} session-start ${quotePath(startAbs)}`, timeout: 20 },
      ],
      PreInvocation: [
        { type: 'command', command: `${baseCmd} pre-invocation`, timeout: 5 },
      ],
      Stop: [
        { type: 'command', command: `${baseCmd} stop`, timeout: 5 },
      ],
    },
  };

  writeJson(path.join(pluginDir, 'plugin.json'), {
    name: PLUGIN_NAME,
    description: 'Start the Cuff Code bridge, register Antigravity sessions, and connect the Cuff Code MCP server.',
  });
  writeJson(path.join(pluginDir, 'hooks.json'), hooks);

  return { pluginDir, runtimeDir, hookScript, mcpConfigured: !!base };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const state = args[0] || process.env.CUFF_STATE_DIR || path.join(os.homedir(), '.cuffcode');
  const start = args[1] || path.join(__dirname, 'start.js');
  const destIdx = args.indexOf('--dest');
  const dest = destIdx >= 0 && args[destIdx + 1] ? args[destIdx + 1] : defaultPluginDir();
  const res = build({ state, start, dest });
  console.log('Installed Antigravity plugin in ' + res.pluginDir + (res.mcpConfigured ? ' (with remote Cuff Code MCP server)' : ' (hooks only; set CUFF_MCP_URL in config.json to add the remote MCP server)') + '.');
  console.log('Restart Antigravity (or refresh Plugins > Installed) to pick up the new plugin, then sign in to Cuff Code MCP and approve with: node bridge/mcp-server.js --approve <REF> --write --antigravity');
}

module.exports = { build, defaultPluginDir };

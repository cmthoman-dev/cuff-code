'use strict';
// Make a local marketplace containing the startup hook, optional public MCP URL and local inbox. Never copy a user's
// state, bridge credentials or source tree to the Codex plugin cache.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const name = 'cuff-code';
const market = 'cuff-code-local';

function build(state, start, node = process.execPath, inbox = false) {
  const root = path.resolve(state, 'codex-marketplace');
  const plugin = path.join(root, 'plugins', name);
  const write = (file, data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
  };
  // Quote absolute paths. A hook runs in the chat's folder, which may be untrusted.
  const quote = value => {
    if (!path.isAbsolute(value) || /[\r\n"%$!`]/.test(value)) throw Error('Choose a simple absolute path for the startup hook: ' + value);
    return '"' + value + '"';
  };
  const command = [node, path.join(root, 'launch.js')].map(quote).join(' ');
  write(path.join(root, '.agents/plugins/marketplace.json'), {
    name: market, interface: { displayName: 'Cuff Code' },
    plugins: [{ name, source: { source: 'local', path: './plugins/' + name },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Developer Tools' }]
  });
  // Bundle the public endpoint only. Codex handles OAuth for each installation.
  const configFile = path.join(state, 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8').replace(/^\uFEFF/, '')) : {};
  const base = process.env.CUFF_MCP_URL || config.CUFF_MCP_URL;
  const file = path.join(plugin, '.mcp.json');
  const mcpServers = {};
  const hook = (command, timeout) => ({ type: 'command', command, timeout,
    // PowerShell needs the call operator before a quoted executable.
    ...(process.platform === 'win32' ? { commandWindows: '& ' + command } : {}) });
  const hooks = { SessionStart: [{ matcher: 'startup|resume', hooks: [hook(command, 20)] }] };
  if (inbox) {
    const script = path.join(root, 'codex-watch-tool.js');
    fs.copyFileSync(path.join(__dirname, 'codex-watch-tool.js'), script);
    hooks.PostToolUse = [{ matcher: '.*', hooks: [hook([node, script].map(quote).join(' ') + ' hook', 4)] }];
    mcpServers['cuff-inbox'] = { command: node, args: [script, 'mcp'] };
  }
  if (base) {
    const url = new URL(base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw Error('Use a public HTTPS CUFF_MCP_URL without credentials, query or fragment');
    url.pathname = url.pathname.replace(/\/+$/, '') + '/mcp';
    mcpServers['cuff-code'] = { url: url.href };
  }
  if (base || inbox) write(file, { mcpServers });
  else if (fs.existsSync(file)) fs.unlinkSync(file);
  write(path.join(plugin, '.codex-plugin/plugin.json'), {
    name, version: inbox ? '1.2.0-preview.1' : '1.1.0',
    ...((base || inbox) && { mcpServers: './.mcp.json' }),
    description: inbox ? 'Start Cuff Code and check for watch replies after tool calls.'
      : 'Start your installed Cuff Code bridge when a local Codex chat starts or resumes.'
  });
  write(path.join(plugin, 'hooks/hooks.json'), { hooks });
  fs.writeFileSync(path.join(root, 'launch.js'), [
    "'use strict';",
    "if (process.env.CUFF_FROM_BRIDGE === '1') process.exit(0);",
    "const state = " + JSON.stringify(path.resolve(state)) + ";",
    "const start = " + JSON.stringify(path.resolve(start)) + ";",
    "const env = { ...process.env, CUFF_STATE_DIR: state };",
    "require('node:child_process').execFileSync(process.execPath, [start], { cwd: state, env, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true, timeout: 18000 });",
    "require('node:fs').writeFileSync(require('node:path').join(state, 'codex-check'), '', { mode: 0o600 });",
    ''
  ].join('\n'), { mode: 0o600 });
  return root;
}

if (require.main === module) {
  const [bin, state, start] = process.argv.slice(2);
  if (!bin || !state || !start || !fs.existsSync(start)) throw Error('Expected Codex executable, state folder and bridge launcher');
  const root = build(state, start, process.execPath, process.argv[5] === '--inbox');
  const run = (...args) => execFileSync(bin, ['plugin', ...args], { stdio: 'inherit', windowsHide: true, timeout: 60000 });
  run('marketplace', 'add', root);
  run('add', name + '@' + market);
  console.log('Open /hooks in Codex and review the Cuff Code hooks. Each runs only after you trust it.');
}
module.exports = { build };

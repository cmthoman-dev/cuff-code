'use strict';
// The choices a permission prompt offers besides Allow and Deny, as the watch shows them.
//
// Claude Code gives the PermissionRequest hook the "don't ask again" choices the prompt offers as
// `permission_suggestions` (permission updates: rules to add, a mode to switch to, folders to allow),
// and takes one back in the hook's allow decision as `updatedPermissions`. The watch is shown a short
// label for each it can say plainly; its answer names the choice by its place in that list, and the
// hook (hooks/permission-request.js) hands Claude Code the suggestion from the hook's input, never one
// the bridge or the watch made up.
const path = require('path');

// Where a suggestion would be kept, as the watch says it.
const SCOPES = { session: 'this session', cliArg: 'this session', localSettings: 'this project', projectSettings: 'this project', userSettings: 'everywhere' };

// At most this many choices besides Allow and Deny (a watch screen is small; Claude Code offers one or two).
const MAX_OPTIONS = 3;

const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// One suggestion as {label, detail}, or null for one the watch does not offer (a rule that denies or
// asks, a mode other than accepting edits, anything not plainly shaped).
function optionOf(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null;
  const scope = SCOPES[s.destination];
  if (!scope) return null;
  const session = scope === 'this session';
  const label = session ? 'Allow this session' : 'Always allow';
  if (s.type === 'addRules' && s.behavior === 'allow' && Array.isArray(s.rules)) {
    const rules = s.rules
      .filter((r) => r && typeof r.toolName === 'string' && r.toolName && (r.ruleContent === undefined || typeof r.ruleContent === 'string'))
      .map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName));
    if (!rules.length || rules.length !== s.rules.length) return null;
    return { label, detail: cut(rules.join(', '), 120) + (session ? '' : ' · ' + scope) };
  }
  if (s.type === 'setMode' && s.mode === 'acceptEdits') return { label: 'Allow all edits', detail: scope };
  if (s.type === 'addDirectories' && Array.isArray(s.directories) && s.directories.length && s.directories.every((d) => typeof d === 'string' && d)) {
    // The folder's name, not its whole path: the watch's line is short.
    const names = s.directories.map((d) => path.basename(d.replace(/[\\/]+$/, '')) || d);
    return { label, detail: cut('files in ' + names.join(', '), 120) + (session ? '' : ' · ' + scope) };
  }
  return null;
}

// The choices for a prompt: [{label, detail, n}], n being the suggestion's place in the hook's list.
function permissionOptions(suggestions) {
  if (!Array.isArray(suggestions)) return [];
  const out = [];
  for (let n = 0; n < suggestions.length && out.length < MAX_OPTIONS; n++) {
    const o = optionOf(suggestions[n]);
    if (o) out.push({ ...o, n });
  }
  return out;
}

module.exports = { permissionOptions, optionOf, MAX_OPTIONS };

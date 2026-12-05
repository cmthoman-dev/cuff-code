#!/usr/bin/env node
// One version for the whole product. The VERSION file at the root is where it is written; this checks
// that everything that carries a version agrees with it, and that it is one a release can have.
//
//   node scripts/check-version.js                 VERSION is x.y.z and .claude-plugin/plugin.json says the same
//   node scripts/check-version.js --tag v2.1.0    ...and the release tag is that version (the Release workflow)
//   node scripts/check-version.js --print         print the versionName and versionCode the apps get
//
// The apps read VERSION themselves (build.gradle.kts: versionName is VERSION, versionCode is
// major*10000 + minor*100 + patch), and the bridge reads it at run time (bridge/version.js), so only the
// plugin's own file and the tag can drift. Exit code 1 and a message when something does.
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const problems = [];
const bad = (m) => problems.push(m);

let version = '';
try { version = fs.readFileSync(path.join(root, 'VERSION'), 'utf8').trim(); } catch { bad('VERSION is missing.'); }
const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
if (version && !m) bad('VERSION holds "' + version + '": it must look like 2.1.0 (numbers only).');
let code = 0;
if (m) {
  const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3])];
  // versionCode has to fit Android's range and only ever go up.
  if (major > 99999 || minor > 99 || patch > 99) bad('VERSION ' + version + ' is out of range: major up to 99999, minor and patch 0 to 99.');
  code = major * 10000 + minor * 100 + patch;
}

let plugin = '';
try { plugin = String(JSON.parse(fs.readFileSync(path.join(root, '.claude-plugin', 'plugin.json'), 'utf8')).version || ''); } catch (e) { bad('.claude-plugin/plugin.json cannot be read: ' + e.message); }
if (m && plugin !== version) bad('.claude-plugin/plugin.json says version "' + plugin + '" but VERSION says "' + version + '". Change both together (installed plugins only update when the version changes).');

const args = process.argv.slice(2);
const at = args.indexOf('--tag');
if (at !== -1) {
  const tag = args[at + 1] || '';
  if (m && tag !== 'v' + version) bad('The tag is "' + tag + '" but VERSION says ' + version + ' (the tag should be v' + version + '). Fix VERSION and .claude-plugin/plugin.json on main before tagging, or tag v' + version + '.');
}

if (problems.length) {
  for (const p of problems) console.error('::error::' + p);
  process.exit(1);
}
if (args.includes('--print')) console.log('versionName=' + version + '\nversionCode=' + code);
else console.log('Version ' + version + ' (versionCode ' + code + '): VERSION and the plugin agree' + (at !== -1 ? ', and the tag matches.' : '.'));

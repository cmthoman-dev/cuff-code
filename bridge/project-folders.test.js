'use strict';
// Run with: node --test bridge/
//
// A project's folder, in the list a new chat is started from, when a chat of it began elsewhere: the
// app's scratch folder, which it deletes, before the chat moved to the project.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const { make } = require('./test-bridge.js');

let b;
let folders;
const ACC = crypto.randomUUID();
const ORG = crypto.randomUUID();

test.before(async () => {
  b = make();
  for (const n of ['gone-repo', 'there-repo', 'only-repo', 'scratch-there']) fs.mkdirSync(b.at(n));
  for (const [repo, scratch] of [['gone-repo', 'scratch-gone'], ['there-repo', 'scratch-there']]) {
    b.transcript(b.at(repo), crypto.randomUUID(), b.at(repo), 60);
    b.transcript(b.at(repo), crypto.randomUUID(), b.at(scratch), 5);
  }
  const id = crypto.randomUUID();
  b.transcript(b.at('only-repo'), id, b.at('scratch-gone'));
  b.record(ACC, ORG, 'only', { cliSessionId: id, cwd: b.at('only-repo') });
  await b.start();
  folders = (await b.ask('GET', '/api/projects')).json.projects;
});
test.after(() => b.stop());
const nameOf = (repo) => (folders.find((p) => p.id === b.encodeCwd(b.at(repo))) || {}).name;

test('the newest chat began in a folder that is gone: the project is still listed', () => {
  assert.strictEqual(nameOf('gone-repo'), 'gone-repo');
});
test('it began in a folder that is still there: the project keeps its own', () => {
  assert.strictEqual(nameOf('there-repo'), 'there-repo');
});
test('its only chat began elsewhere: the app\'s record of the chat names the folder', () => {
  assert.strictEqual(nameOf('only-repo'), 'only-repo');
});

'use strict';
// Run with: node --test bridge/
//
// Chats in the archive, the watch's or the Claude app's, are in no list and no folder's count; only in the archive.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const { make } = require('./test-bridge.js');

const [ACC, ORG, ACC2, ORG2] = Array.from({ length: 4 }, () => crypto.randomUUID());
const ids = Object.fromEntries(['open', 'desk', 'watch', 'half', 'helper', 'cli'].map((n) => [n, crypto.randomUUID()]));
const AT = Date.now() - 60_000;
let b, work, project;
const rec = (n, o, [a, o2] = [ACC, ORG]) => b.record(a, o2, n, { cliSessionId: ids[n], cwd: work, ...o });
const get = async (p) => (await b.ask('GET', p)).json;
const listed = async () => (await get('/api/sessions?project=' + project)).sessions.map((s) => s.id).sort();
const home = async () => (await get('/api/home')).sessions.map((s) => s.id).sort();
const archive = async () => (await get('/api/archived')).sessions.map((s) => s.id).sort();
const count = async () => (await get('/api/projects')).projects.find((p) => p.id === project).sessions;
const some = (...n) => n.map((x) => ids[x]).sort();
const put = (n, on) => b.ask('POST', '/api/archive', { project, session: ids[n], on });

test.before(async () => {
  b = make();
  work = b.at('work');
  project = b.encodeCwd(work);
  for (const n of Object.keys(ids)) b.transcript(work, ids[n]);
  rec('open', {});
  rec('desk', { isArchived: true, archiveSetAtMs: AT });
  rec('watch', {});
  rec('half', { isArchived: true, archiveSetAtMs: AT });
  rec('half', {}, [ACC2, ORG2]);
  rec('helper', { isArchived: true, archiveSetAtMs: AT, spawnedFrom: { sessionId: 'local_open' } });
  await b.start();
});
test.after(() => b.stop());

test('a chat archived in the Claude app is only in the archive, and its folder does not count it', async () => {
  assert.deepStrictEqual(await listed(), some('open', 'watch', 'half', 'cli'));
  assert.deepStrictEqual(await home(), some('open', 'watch', 'half', 'cli'));
  assert.strictEqual(await count(), 4);
  // Not the session another chat started: it was in no list of the watch's.
  assert.deepStrictEqual(await archive(), some('desk'));
});

test('one archived from the watch is not counted either, until it is brought back', async () => {
  await put('watch', true);
  assert.strictEqual(await count(), 3);
  assert.deepStrictEqual(await archive(), some('desk', 'watch'));
  await put('watch', false);
  assert.strictEqual(await count(), 4);
  assert.deepStrictEqual(await home(), some('open', 'watch', 'half', 'cli'));
});

test('one archived in the app can be brought back on the watch; archived in the app again, it is put away again', async () => {
  await put('desk', false);
  assert.deepStrictEqual(await archive(), []);
  assert.deepStrictEqual(await home(), some('open', 'desk', 'watch', 'half', 'cli'));
  assert.strictEqual(await count(), 5);
  assert.ok(JSON.parse(fs.readFileSync(b.at('state', 'restored.json'), 'utf8'))[ids.desk]);
  rec('desk', { isArchived: true, archiveSetAtMs: Date.now() + 1000 });
  await b.until('it is archived again', async () => (await archive()).includes(ids.desk));
  assert.strictEqual(await count(), 4);
});

test('archived, or brought back, in the app while the bridge runs', async () => {
  rec('open', { isArchived: true, archiveSetAtMs: Date.now() });
  await b.until('it is put away', async () => !(await home()).includes(ids.open));
  rec('open', {});
  await b.until('it is back', async () => (await home()).includes(ids.open));
});

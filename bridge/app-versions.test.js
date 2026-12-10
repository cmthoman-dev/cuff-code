'use strict';
const test = require('node:test');
const assert = require('node:assert');
const apps = require('./app-versions');

test('the apps\' versions are taken from their headers, and only a new version counts as a change', () => {
  const seen = {};
  assert.strictEqual(apps.note(seen, { 'x-cuff-watch': '2.2.0', 'x-cuff-phone': '2.2.0-rc.4' }, 10), true);
  assert.deepStrictEqual(seen, { watch: { version: '2.2.0', at: 10 }, phone: { version: '2.2.0-rc.4', at: 10 } });
  assert.strictEqual(apps.note(seen, { 'x-cuff-watch': '2.2.0' }, 20), false);
  assert.strictEqual(seen.watch.at, 20);
  assert.strictEqual(seen.phone.at, 10, 'the phone was not heard from');
  assert.strictEqual(apps.note(seen, { 'x-cuff-watch': '2.3.0' }, 30), true);
  assert.deepStrictEqual(apps.versions(seen), { watch: '2.3.0', phone: '2.2.0-rc.4' });
});

test('what is not a version is not kept', () => {
  const seen = {};
  for (const bad of ['', 'latest', '2.2', '2.2.0 <b>', '2.2.0-beta', 'a'.repeat(200)]) assert.strictEqual(apps.note(seen, { 'x-cuff-watch': bad }), false, bad);
  assert.deepStrictEqual(seen, {});
  assert.deepStrictEqual(apps.versions(seen), { watch: '', phone: '' });
  assert.strictEqual(apps.note(seen, undefined), false);
});

test('a saved file is read back, without what is malformed in it', () => {
  assert.deepStrictEqual(apps.load('{"watch":{"version":"2.2.0","at":5},"phone":{"version":"nope","at":6},"other":1}'), { watch: { version: '2.2.0', at: 5 } });
  assert.deepStrictEqual(apps.load('not json'), {});
});

'use strict';
// Run with: node --test bridge/
// Which chats the watch's Updates page lists, and in what order.
const test = require('node:test');
const assert = require('node:assert');
const { pickRecent, needsOf, permissionRows, WINDOW_MS } = require('./recent.js');

const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const min = (m) => NOW - m * 60_000;
const c = (id, minutes, extra = {}) => ({ project: 'p', id, title: id, where: '', updated: min(minutes), busy: false, needs: '', ...extra });

test('newest first, a chat that needs you before newer ones', () => {
  const got = pickRecent([c('a', 30), c('b', 5), c('q', 90, { needs: 'question' }), c('r', 10)], NOW);
  assert.deepStrictEqual(got.map((x) => x.id), ['q', 'b', 'r', 'a']);
});

test('a chat at work is left out, unless it waits on you (a permission prompt comes mid-turn)', () => {
  const got = pickRecent([c('busy', 1, { busy: true }), c('perm', 2, { busy: true, needs: 'permission' }), c('done', 3)], NOW);
  assert.deepStrictEqual(got.map((x) => x.id), ['perm', 'done']);
});

test('nothing older than a day, and no more than the cap', () => {
  assert.deepStrictEqual(pickRecent([c('old', WINDOW_MS / 60_000 + 1), c('ok', 600)], NOW).map((x) => x.id), ['ok']);
  const many = Array.from({ length: 30 }, (_, i) => c('s' + i, i + 1));
  assert.strictEqual(pickRecent(many, NOW).length, 10);
  assert.strictEqual(pickRecent(many, NOW, 3).length, 3);
});

test('a chat found twice is listed once, as its most urgent', () => {
  const got = pickRecent([c('x', 20), c('x', 40, { needs: 'plan' })], NOW);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(got[0].needs, 'plan');
});

test('what a session waits on you for', () => {
  assert.strictEqual(needsOf('Which style?', true), 'permission');
  assert.strictEqual(needsOf('Which style?', false), 'question');
  assert.strictEqual(needsOf('A plan is waiting for your approval.', false), 'plan');
  assert.strictEqual(needsOf('', false), '');
});

test('a permission prompt from a chat not listed (a background worker) is listed as needing you', () => {
  const waiting = [
    { session: 'w1', project: 'D--work', where: 'agent-a1', tool: 'PowerShell', summary: 'Stop-Process 42', time: min(1) },
    { session: 'x', project: 'p', where: 'repo', tool: 'Bash', summary: 'rm -r build', time: min(2) },
  ];
  const rows = permissionRows(waiting, new Set(['x']));
  assert.deepStrictEqual(rows.map((r) => [r.id, r.project, r.title, r.needs]), [['w1', 'D--work', 'agent-a1', 'permission']]);
  assert.strictEqual(rows[0].text, 'Allow PowerShell? Stop-Process 42');
  const got = pickRecent([c('done', 1), ...rows], NOW);
  assert.deepStrictEqual(got.map((x) => x.id), ['w1', 'done']);
});

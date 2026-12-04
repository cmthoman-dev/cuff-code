'use strict';
// Run with: node --test bridge/
// The notifications for questions put to you: their text, and which cards are new. Every time is made up.
const test = require('node:test');
const assert = require('node:assert');
const { askNote, coordinatorNote, foundAt } = require('./questions.js');
const { DecisionBook } = require('./decisions.js');

const T = 1_000_000_000;
const card = (question, found) => ({ question, found });

test('a question is one clean line of at most 240 characters; a plan says so itself', () => {
  assert.strictEqual(askNote('Which\n<style>?\u001b\n• A'), 'Question: Which style ? • A');
  assert.strictEqual(askNote('A plan is waiting for your approval.'), 'A plan is waiting for your approval.');
  assert.ok(askNote('x'.repeat(1500)).length <= 240);
});

test('coordinator: new cards before the reply, with how many more wait; else the reply; else nothing', () => {
  assert.strictEqual(coordinatorNote(undefined, [], 3), null);
  assert.deepStrictEqual(coordinatorNote({ text: 'Done\nnow', time: T }, [], 3), { text: 'Done now', time: T });
  assert.deepStrictEqual(coordinatorNote({ text: 'Done', time: T }, [card('Ship <it>?', T + 5), card('When?', T + 7)], 3), { text: 'Question: Ship it ? (+2 more)', time: T + 7 });
  assert.deepStrictEqual(coordinatorNote(undefined, [card('Ship?', T)], 1), { text: 'Question: Ship?', time: T });
  const long = coordinatorNote(undefined, [card('x'.repeat(300), T)], 12).text;
  assert.ok(long.length <= 240 && long.endsWith('(+11 more)'));
});

test('found: now for what came since the last look; its own time on the first look', () => {
  assert.strictEqual(foundAt(false, T - 5000, 0, T), 0, 'the bridge has just started');
  assert.strictEqual(foundAt(true, T - 600_000, T - 900_000, T), T, 'read late, still new');
  assert.strictEqual(foundAt(false, T - 5000, T - 30_000, T), T, 'a restarted coordinator: newer than the last look');
  assert.strictEqual(foundAt(false, T - 600_000, T - 30_000, T), 0, 'a restarted coordinator: an old card');
});

test('a card keeps when it was found, else when it was asked', () => {
  const book = new DecisionBook();
  const ev = (type, content) => ({ event_type: type, created_at: new Date(T).toISOString(), payload: { message: { content: [content] } } });
  for (const [n, found] of [[1, 0], [2, T + 9000]]) {
    book.apply(ev('assistant', { type: 'tool_use', id: 'tu' + n, name: 'mcp__x__ask_decision', input: { question: 'Q' + n, options: [{ label: 'A' }] } }), found);
    book.apply(ev('user', { type: 'tool_result', tool_use_id: 'tu' + n, content: JSON.stringify({ message_id: 'cmsg_' + n }) }), found);
  }
  assert.deepStrictEqual(book.pending(T + 10_000).map((c) => c.found), [T, T + 9000]);
});

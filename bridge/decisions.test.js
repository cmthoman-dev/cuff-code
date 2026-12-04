'use strict';
// Run with: node --test bridge/
// A coordinator's question cards (ask_decision): which wait on you, in what shape, and the answer sent back.
const test = require('node:test');
const assert = require('node:assert');
const { DecisionBook, answerText } = require('./decisions.js');
const { chatLine, directLines, CARD_NOTE } = require('./chat-lines.js');

const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
let seq = 0;
const at = (sec) => new Date(T0 + sec * 1000).toISOString();
const ask = (n, question, labels, extra = {}) => ({
  event_type: 'assistant', created_at: at(n), sequence_num: String(++seq),
  payload: { message: { content: [{ type: 'tool_use', id: 'tu_' + n, name: 'mcp__hearthbot__ask_decision', input: { question, options: labels.map((l) => ({ label: l, consequence: 'Then ' + l.toLowerCase() + '.' })), recommended: 0, ...extra } }] } },
});
const posted = (n, card) => ({
  event_type: 'user', created_at: at(n), sequence_num: String(++seq),
  payload: { message: { content: [{ type: 'tool_result', tool_use_id: 'tu_' + (n - 1), content: [{ type: 'text', text: JSON.stringify({ note: 'Card posted.', message_id: card }) }] }] } },
});
const close = (n, card) => ({
  event_type: 'assistant', created_at: at(n), sequence_num: String(++seq),
  payload: { message: { content: [{ type: 'tool_use', id: 'tc_' + n, name: 'mcp__hearthbot__close_decision', input: { message_id: card } }] } },
});
const words = (n, text) => ({
  event_type: 'user', created_at: at(n), sequence_num: String(++seq),
  payload: { message: { content: text } },
});
// Seven questions posted at once, as a coordinator does: one card each.
function sevenCards() {
  const book = new DecisionBook();
  for (let i = 1; i <= 7; i++) {
    book.apply(ask(i * 2, `${i}. Question number ${i}?`, ['Yes', 'No', 'Later']));
    book.apply(posted(i * 2 + 1, 'cmsg_card' + i));
  }
  return book;
}

test('every posted card waits, with its options and the recommended one, oldest first', () => {
  const book = sevenCards();
  const got = book.pending(T0 + 60_000);
  assert.strictEqual(got.length, 7);
  assert.deepStrictEqual(got.map((c) => c.id), [1, 2, 3, 4, 5, 6, 7].map((i) => 'cmsg_card' + i));
  assert.strictEqual(got[0].question, '1. Question number 1?');
  assert.deepStrictEqual(got[0].options.map((o) => o.label), ['Yes', 'No', 'Later']);
  assert.strictEqual(got[0].options[1].consequence, 'Then no.');
  assert.strictEqual(got[0].recommended, 0);
});

test('a card the coordinator closed no longer waits (six of seven left)', () => {
  const book = sevenCards();
  book.apply(close(40, 'cmsg_card1'));
  const got = book.pending(T0 + 60_000);
  assert.strictEqual(got.length, 6);
  assert.ok(got.every((c) => c.id !== 'cmsg_card1'));
});

test('words that name a card answer it; a tool result that names it does not', () => {
  const book = sevenCards();
  book.apply(words(50, '<wake reason="mention">The person chose option B on cmsg_card3.</wake>'));
  assert.deepStrictEqual(book.pending(T0 + 60_000).map((c) => c.id).includes('cmsg_card3'), false);
  const other = new DecisionBook();
  other.apply(ask(2, 'Q?', ['A', 'B']));
  other.apply(posted(3, 'cmsg_x'));
  other.apply({ event_type: 'user', created_at: at(9), payload: { message: { content: [{ type: 'tool_result', tool_use_id: 'tu_other', content: [{ type: 'text', text: 'read cmsg_x' }] }] } } });
  assert.strictEqual(other.pending(T0 + 60_000).length, 1);
});

test('a card with no options, a failed post or a call without a result is not a card', () => {
  const book = new DecisionBook();
  book.apply(ask(2, 'No options?', []));
  book.apply(posted(3, 'cmsg_none'));
  book.apply(ask(4, 'Never posted?', ['A', 'B']));
  const failed = posted(6, 'cmsg_failed');
  failed.payload.message.content[0].is_error = true;
  book.apply(ask(5, 'Failed?', ['A', 'B']));
  book.apply(failed);
  assert.strictEqual(book.pending(T0 + 60_000).length, 0);
});

test('a recommendation out of range is none; long text is cut; at most six options', () => {
  const book = new DecisionBook();
  book.apply(ask(2, 'x'.repeat(500), ['1', '2', '3', '4', '5', '6', '7', '8'], { recommended: 9 }));
  book.apply(posted(3, 'cmsg_long'));
  const [c] = book.pending(T0 + 60_000);
  assert.strictEqual(c.recommended, -1);
  assert.ok(c.question.length <= 300);
  assert.strictEqual(c.options.length, 6);
});

test('a card left for a day is taken as dead', () => {
  const book = sevenCards();
  assert.strictEqual(book.pending(T0 + 25 * 3600 * 1000).length, 0);
});

test('answering from the watch takes the card off at once, once; a failed send puts it back', () => {
  const book = sevenCards();
  assert.strictEqual(book.answer('cmsg_card2', T0 + 60_000), true);
  assert.strictEqual(book.answer('cmsg_card2', T0 + 60_000), false);
  assert.strictEqual(book.pending(T0 + 60_000).length, 6);
  book.restore('cmsg_card2');
  assert.strictEqual(book.pending(T0 + 60_000).length, 7);
  assert.strictEqual(book.answer('cmsg_nope', T0 + 60_000), false);
});

test('the answer names the question, the option and the card; the chat shows it without the card id', () => {
  const book = sevenCards();
  const card = book.pending(T0 + 60_000)[1];
  const text = answerText(card, 2);
  assert.strictEqual(text, 'Answer to your card "2. Question number 2?": Later [card cmsg_card2]');
  assert.ok(CARD_NOTE.test(text));
  // The coordinator's session records it with the bridge's header; read back, it is what the bridge logged.
  const echo = directLines({ event_type: 'user', created_at: at(70), payload: { message: { content: '[Typed by the user on their watch, relayed by the Cuff Code bridge]\n' + text } } });
  assert.strictEqual(echo.length, 1);
  assert.strictEqual(echo[0].kind, 'sent');
  assert.strictEqual(echo[0].text, 'Answer to your card "2. Question number 2?": Later');
  assert.strictEqual(chatLine({ author: 'user', body: text, created_at: at(70) }).text, echo[0].text);
});

test('the same echo names the card, so a second look at the chat does not offer it again', () => {
  const book = sevenCards();
  const text = answerText(book.pending(T0 + 60_000)[0], 0);
  book.apply(words(80, '[Typed by the user on their watch, relayed by the Cuff Code bridge]\n' + text));
  assert.strictEqual(book.pending(T0 + 90_000).length, 6);
});

test('a card post is not a chat line', () => {
  assert.deepStrictEqual(directLines(ask(2, 'Q?', ['A', 'B'])), []);
});

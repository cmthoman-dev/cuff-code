'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { usageOfLine, usageWith } = require('./rate-limit');

test('a rate limit event gives the weekly and five-hour figures', () => {
  const line = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.416, resetsAt: 2000 }, five_hour: { utilization: 0.07, resetsAt: 1000 } } } });
  assert.deepStrictEqual(usageOfLine(line, 5), { weekly: 42, resets: 2000000, at: 5, fiveHour: 7, fiveResets: 1000000 });
});

test('an event of the weekly window alone has no five-hour figure', () => {
  const line = JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'seven_day', utilization: 1.2, resetsAt: 3 } });
  assert.deepStrictEqual(usageOfLine(line, 9), { weekly: 100, resets: 3000, at: 9, fiveHour: -1, fiveResets: 0 });
});

test('other lines, and events with no weekly figure, give nothing', () => {
  assert.strictEqual(usageOfLine('{"type":"assistant"}'), null);
  assert.strictEqual(usageOfLine('rate_limit_event {not json'), null);
  assert.strictEqual(usageOfLine(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { rateLimitType: 'five_hour', utilization: 0.5 } })), null);
});

test('an event keeps the Fable figure the account\'s own reading gave', () => {
  assert.deepStrictEqual(usageWith({ weekly: 5, fable: 8, fableResets: 77 }, { weekly: 7, at: 9 }), { weekly: 7, at: 9, fable: 8, fableResets: 77 });
  assert.deepStrictEqual(usageWith(null, { weekly: 7, at: 9 }), { weekly: 7, at: 9, fable: -1, fableResets: 0 });
});

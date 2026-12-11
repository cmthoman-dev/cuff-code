'use strict';
// Run with: node --test bridge/
//
// The Fable figure is in the account's own usage reading only. When that can't be read, the weekly
// figure comes from a small model turn: the Fable figure from before stays.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const { make } = require('./test-bridge.js');

const ORG = crypto.randomUUID();
let b;

test.before(async () => {
  b = make();
  const soon = Date.now() + 3 * 24 * 3600_000;
  fs.writeFileSync(b.at('cfg', '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'made-up', refreshToken: 'made-up', expiresAt: soon } }));
  fs.writeFileSync(b.at('state', 'usage.json'), JSON.stringify({ byOrg: { [ORG]: { weekly: 5, resets: soon, at: Date.now() - 3 * 3600_000, fiveHour: -1, fiveResets: 0, fable: 8, fableResets: soon } } }));
  b.fake({
    who: { [b.at('cfg')]: ORG }, usage: { status: 429 },
    turn: JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { unifiedWindows: { seven_day: { utilization: 0.07, resetsAt: Math.round(soon / 1000) } } } }),
  });
  await b.start();
  await b.until('the account is known', async () => (await b.ask('GET', '/api/home')).json.accounts.length === 1);
});
test.after(() => b.stop());

test('a usage reading that fails keeps the Fable figure, and the log says why', async () => {
  const usage = await b.until('the new weekly figure', async () => {
    const { json } = await b.ask('GET', '/api/usage?max=60');
    return json.weekly === 7 && json;
  });
  assert.strictEqual(usage.fable, 8);
  assert.match(b.out, /not read: HTTP 429/);
});

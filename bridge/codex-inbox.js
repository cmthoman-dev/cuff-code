'use strict';

// A queued watch reply stays in Codex until the agent actually asks for it.
// Only a confirmed delete of the exact item transfers delivery to the tool.
const { randomUUID } = require('node:crypto');

function createInbox({ call, handedOff, sending, queueFailed, blocked }) {
  const pending = new Map(), receipts = new Map();
  const delivered = [];
  const recent = async threadId => (await call('thread/turns/list', {
    threadId, limit: 1, sortDirection: 'desc', itemsView: 'summary'
  })).data[0];
  async function latest(id) {
    const turn = await recent(id);
    // Another process can report an active Desktop turn as interrupted.
    if (['interrupted', 'inProgress'].includes(turn?.status)) return turn.id;
  }
  function track(threadId, turnId, entry, text) {
    if (!turnId || !text) return;
    current();
    if (pending.size >= 100) pending.delete(pending.keys().next().value);
    pending.set(entry.id, { threadId, turnId, client: entry.clientUserMessageId,
      text, offer: randomUUID(), expires: Date.now() + 15 * 60_000 });
  }
  function current() {
    for (const [id, p] of pending) {
      if (p.expires < Date.now() || !handedOff.get(p.threadId)?.has(id)) pending.delete(id);
    }
    return pending;
  }
  function notice(threadId, turnId) {
    for (const p of current().values()) {
      if (p.threadId === threadId && p.turnId === turnId && !blocked(threadId)) return { offer: p.offer };
    }
    return {};
  }
  async function take(offer) {
    const match = [...current()].find(([, p]) => p.offer === offer);
    if (!match) return {};
    const [id, p] = match;
    const { threadId } = p;
    if (sending.has(threadId) || blocked(threadId)) return {};
    sending.add(threadId);
    try {
      const row = (await call('thread/queue/list', { threadId, limit: 100 })).data.find(q => q.id === id);
      if (!row || row.clientUserMessageId !== p.client || row.input?.length !== 1 ||
          row.input[0].type !== 'text' || row.input[0].text !== p.text) return {};
      const turn = await recent(threadId);
      if (turn?.id !== p.turnId || !['interrupted', 'inProgress'].includes(turn.status) ||
          blocked(threadId) || current().get(id) !== p) return {};
      pending.delete(id);
      let result;
      try { result = await call('thread/queue/delete', { threadId, queuedSubmissionId: id }); }
      catch {
        queueFailed(threadId, 'Watch reply delivery is uncertain. Check the chat before sending again.');
        return {};
      }
      const ids = handedOff.get(threadId);
      ids?.delete(id);
      if (!ids?.size) handedOff.delete(threadId);
      if (result?.deleted !== true) {
        if (result?.deleted !== false) queueFailed(threadId, 'Watch reply delivery is uncertain. Check the chat.');
        return {};
      }
      const receipt = randomUUID();
      const timeout = setTimeout(() => {
        receipts.delete(receipt);
        queueFailed(threadId, 'Codex picked up your reply but did not confirm it. Check the chat.');
      }, 90_000);
      timeout.unref();
      receipts.set(receipt, { timeout, threadId, turnId: p.turnId, text: p.text,
        offset: turn.items.length, time: Date.now() });
      return { text: row.input[0].text, receipt };
    } finally { sending.delete(threadId); }
  }
  function acknowledge(receipt) {
    const record = receipts.get(receipt);
    if (!record) return { acknowledged: false };
    clearTimeout(record.timeout);
    const { threadId, turnId, text, offset, time } = record;
    if (delivered.length >= 64) delivered.shift();
    delivered.push({ threadId, turnId, text, offset, time });
    receipts.delete(receipt);
    return { acknowledged: true };
  }
  // A tool result has no user row in Codex. Restore the voice prompt boundary
  // for the watch only, after acknowledgement, without copying any tool output.
  function forWatch(threadId, turn) {
    let added = 0;
    for (const row of delivered) {
      if (row.threadId !== threadId || row.turnId !== turn.id || row.offset > turn.items.length - added) continue;
      turn.items.splice(row.offset + added++, 0, {
        type: 'userMessage', startedAtMs: row.time, content: [{ type: 'text', text: row.text }]
      });
    }
  }
  return { latest, track, notice, take, acknowledge, forWatch };
}

module.exports = { createInbox };

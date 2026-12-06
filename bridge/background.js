'use strict';
// Whether a background session that Claude Code reports as "busy" is not working on anything.
//
// Claude Code reports a session as busy while a turn is running, and also while one of its helper
// agents (a background Agent call) is still open as a task: from the moment it is started until it
// has ended, which can be long after the turn that started it has answered. The chat's own turn is
// what the watch waits on: its reply is read aloud when the chat stops working, and a message you
// send is typed in as a new turn, not queued behind one. So a helper at work does not keep the chat
// working: the helper has its own entry under Helpers, and its hand-back starts a turn of its own.
//
// What is at work is told by the transcript: a turn is open, or something was said a moment ago, or a
// message was just typed in. "Busy" with none of these is stale.
//
//   open:     the transcript's last turn has not ended (including one Claude Code started by itself
//             that has not ended yet: see turnMarks)
//   ended:    Claude Code has closed that turn itself (the turn_duration entry it writes as a turn
//             ends, a stop or an API error, comes after the last message, and nothing taken from
//             the queue is still to be written): over at once
//   said:     when the transcript last had a real message (ms), 0 if unknown
//   sentAt:   when the bridge last typed a message into the session (ms), 0 if never
//   now:      the time (ms)
//   settleMs: how long after the last message a turn closed only by its answer counts as over (the
//             turn_duration entry, the next entry of a turn that has just begun, or a compaction, can
//             still be on its way)
//   graceMs:  how long a message just sent has to show up in the transcript
function staleBusy({ open, ended, said, sentAt, now, settleMs, graceMs }) {
  if (open) return false;
  // A message just sent is not in the transcript yet: the turn it starts is still to come.
  if (sentAt > said && now - sentAt < graceMs) return false;
  if (!ended && now - said < settleMs) return false;
  return true;
}

// A user entry that starts no turn: a notice Claude Code only records (queueTranscriptOnly, as it
// does for one that arrives while the session has nothing to do with it), or a helper's interim notice
// that it "is waiting on its own background work" (resultEndsInWaitingNote) that was not given a turn
// of its own (no turnOrigin). Nothing follows either: they say nothing about whether a turn is on.
function noTurn(e) {
  return !!(e && e.type === 'user' && (e.queueTranscriptOnly || (e.resultEndsInWaitingNote && !e.turnOrigin)));
}

const isToolResult = (e) => Array.isArray(e.message && e.message.content) && e.message.content.some((b) => b && b.type === 'tool_result');
function textOf(e) {
  const c = e.message && e.message.content;
  if (typeof c === 'string') return c.trim();
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b && b.type === 'text' && b.text).map((b) => b.text).join('\n').trim();
}
// A turn Claude Code starts by itself: a finished task's notice, a relayed note, or a helper's
// hand-back. Claude Code marks the entry with turnOrigin; older ones are told by their origin.
function startsOwnTurn(e) {
  if (e.turnOrigin) return e.turnOrigin === 'task_notification' || e.turnOrigin === 'peer';
  const kind = e.origin && e.origin.kind;
  return kind === 'task-notification' || kind === 'peer';
}
// An entry that ends a turn without the turn_duration entry: Claude Code writes that one only after a
// reply that ends the turn, not after a stop ([Request interrupted …]) or an error from the API (an
// assistant entry marked isApiErrorMessage, or one of the model "<synthetic>").
function endsWithoutDuration(e) {
  if (e.type === 'assistant') return !!(e.isApiErrorMessage || (e.message && e.message.model === '<synthetic>'));
  if (e.type === 'user') return !isToolResult(e) && textOf(e).startsWith('[Request interrupted');
  return false;
}

// What the transcript's tail says of its last turn. [lines]: the last lines, in order (a cut first
// line is skipped as unreadable).
//   closed: the last turn has ended (the turn_duration entry Claude Code writes as a turn ends, or a
//           stop or an API error, comes after the last message), and nothing taken from the queue is
//           still to be written. Entries are written as they finish, not in time order: a queued
//           notice is taken (the dequeue entry) while the turn's reply is still being written, so
//           its user entry, the start of the next turn, comes after turn_duration. A dequeue that no
//           user entry or queued command has used up yet is a turn on its way.
//   opened: the last turn was started by Claude Code itself (a notice, a relayed note, a hand-back)
//           and has not ended. Nothing else says so while its first reply is being written (the
//           notice's text is markup, and the call before it closed the turn), so a transcript that
//           has turn_duration entries counts it as open until its own.
//   seen:   the tail has a turn_duration entry (Claude Code writes them: the command line's sessions).
function turnMarks(lines) {
  const es = [];
  for (const l of lines) {
    if (!l || !(l.includes('"turn_duration"') || l.includes('"type":"user"') || l.includes('"type":"assistant"')
      || l.includes('"queue-operation"') || l.includes('queued_command'))) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (!e || e.isSidechain || e.isCompactSummary) continue;
    es.push(e);
  }
  let pending = 0; // dequeued, and not yet written as an entry
  let seen = false;
  for (const e of es) {
    if (e.type === 'queue-operation' && e.operation === 'dequeue') pending++;
    else if ((e.type === 'user' && !isToolResult(e)) || (e.type === 'attachment' && e.attachment && e.attachment.type === 'queued_command')) pending = Math.max(0, pending - 1);
    else if (e.type === 'system' && e.subtype === 'turn_duration') seen = true;
  }
  let closed = false;
  let opened = false;
  // The newest entry that says something, then (for a turn still on) the entry that started it.
  let decided = false;
  for (let i = es.length - 1; i >= 0; i--) {
    const e = es[i];
    const ends = (e.type === 'system' && e.subtype === 'turn_duration') || endsWithoutDuration(e);
    if (ends) { if (!decided) closed = true; break; }
    if (e.type === 'user') {
      if (isToolResult(e)) { decided = true; continue; }
      if (noTurn(e)) continue;
      if (e.isMeta && !(e.origin && e.origin.kind === 'peer')) continue; // a companion note
      if (startsOwnTurn(e)) { opened = true; break; }
      if (textOf(e).startsWith('<')) continue; // a local command's record, and the like: no turn
      break; // your message: the transcript's own reading (turnOpen) says the rest
    }
    if (e.type === 'assistant' || e.type === 'attachment') decided = true;
  }
  return { closed: closed && pending === 0, opened, seen };
}

module.exports = { staleBusy, turnMarks, noTurn };

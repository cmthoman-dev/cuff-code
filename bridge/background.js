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
//   open:     the transcript's last turn has not ended
//   ended:    Claude Code has closed that turn itself (the turn_duration entry it writes as a turn
//             ends comes after the last message, and nothing has been queued since): over at once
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

// Whether the transcript's last turn was closed by Claude Code: going back from the end, the
// turn_duration entry comes before any message, and no queued message waits to start a new turn.
// [lines]: the transcript's last lines, in order (a cut first line is skipped as unreadable).
function turnClosed(lines) {
  let queued = 0; // enqueued after the turn ended, less those taken or removed since
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l || !(l.includes('"turn_duration"') || l.includes('"type":"user"') || l.includes('"type":"assistant"')
      || l.includes('"queue-operation"') || l.includes('queued_command'))) continue;
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    if (e.isSidechain) continue;
    if (e.type === 'queue-operation') {
      if (e.operation === 'enqueue') queued++;
      else if (e.operation === 'dequeue' || e.operation === 'remove') queued--;
      continue;
    }
    if (e.type === 'system' && e.subtype === 'turn_duration') return queued <= 0;
    if (e.type === 'user' || e.type === 'assistant') return false;
    if (e.type === 'attachment' && e.attachment && e.attachment.type === 'queued_command') return false;
  }
  return false;
}

module.exports = { staleBusy, turnClosed };

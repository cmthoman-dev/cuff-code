'use strict';
// Whether a background session that Claude Code reports as "busy" is not working on anything.
//
// Claude Code reports a session as busy while a turn is running, and also while one of its helper
// agents is still open as a task: from the moment it is started until it has ended. A helper that
// hands in its report but stops with background work of its own still going (a Monitor it started)
// stays open, so the session read as busy for as long as that work lasted, and for good if it never
// ends, though the helper had reported and nothing was happening.
//
// What is at work is told by the transcript: a turn is open, or something was said a moment ago, or a
// message was just typed in; and by the helpers the session started: one that has not reported (or
// was sent a message again), or one whose own transcript is still being written. "Busy" with none of
// these is stale.
//
//   open:          the transcript's last turn has not ended
//   said:          when the transcript last had a real message (ms), 0 if unknown
//   sentAt:        when the bridge last typed a message into the session (ms), 0 if never
//   now:           the time (ms)
//   settleMs:      how long after the last message a closed turn counts as over (the next entry of
//                  a turn that has just begun, or a compaction, can still be on its way)
//   graceMs:       how long a message just sent has to show up in the transcript
//   helpers:       how many helper agents have been started and have not reported
//   helperWrote:   how long ago (ms) a helper's own transcript last changed; Infinity if none
//   helperActiveMs: a helper that wrote within this long is at work (it may be resuming on its own)
function staleBusy({ open, said, sentAt, now, settleMs, graceMs, helpers, helperWrote, helperActiveMs }) {
  if (open) return false;
  if (now - said < settleMs) return false;
  // A message just sent is not in the transcript yet: the turn it starts is still to come.
  if (sentAt > said && now - sentAt < graceMs) return false;
  if (helpers > 0) return false;
  if (helperWrote < helperActiveMs) return false;
  return true;
}

module.exports = { staleBusy };

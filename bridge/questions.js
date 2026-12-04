'use strict';
// The notification for a question put to you: a session stopped on one (or on a plan to approve), or a
// project's coordinator with new question cards (decisions.js). It goes to the watch the way a reply
// does. The text comes from a transcript or the cloud, so it is cleaned (safe.js) and cut; it is never
// logged. No state of its own.
const { noteText } = require('./safe.js');

const MAX = 240; // as a reply's text in a notification

// What a session stopped on ([ask], as turnState reads it), as one line.
const askNote = (ask) => noteText(/^A plan is waiting/.test(ask) ? ask : 'Question: ' + ask, MAX);

// What is new in a coordinator's chat: { text, time }, or null when nothing is. [reply] is its newest
// new reply (or undefined), [fresh] the cards that are new, [waiting] how many wait in all. New cards
// come first: they need you, and the reply is in the same chat.
function coordinatorNote(reply, fresh, waiting) {
  if (!fresh.length) return reply ? { text: String(reply.text).replace(/\s+/g, ' ').trim().slice(0, MAX), time: reply.time } : null;
  const more = waiting > 1 ? ` (+${waiting - 1} more)` : '';
  return {
    text: noteText('Question: ' + fresh[0].question, MAX - more.length) + more,
    time: Math.max(reply ? reply.time : 0, ...fresh.map((c) => c.found)),
  };
}

// When a card read now counts as found (this clock), which is what makes it news: now, so that one read
// late is not missed; or 0 (its own time) when it was there before the bridge first looked at this chat.
// [incremental]: only what came after the last look was asked for. [lastLook]: when that was, 0 if never.
// A coordinator restarted under a new session is read whole again: only what is newer than the last look
// (with a minute's slack between the clocks) is new then.
const foundAt = (incremental, time, lastLook, now) => (incremental || (lastLook && time > lastLook - 60_000) ? now : 0);

module.exports = { askNote, coordinatorNote, foundAt };

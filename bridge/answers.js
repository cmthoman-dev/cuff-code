'use strict';
// Answering a session's AskUserQuestion dialog from the watch. The pieces that need no server:
// reading the questions out of the tool call (as the transcript and the permission hook both hold
// them), the answers the watch may give, and the list of hooks waiting to carry one back.
//
// How an answer travels: Claude Code's PermissionRequest hook (hooks/permission-request.js) is asked
// when the dialog opens and waits. It sends the bridge the questions' signature; the watch's answer
// comes back to that waiting hook, which returns it to Claude Code as the input's `answers`
// ({question text: answer text}), which counts as the answer. The dialog shows at the computer meanwhile,
// and whichever answers first wins. Nothing here logs or keeps what the questions or answers say.
const crypto = require('crypto');
const { noteText } = require('./safe.js');

// Claude Code asks 1 to 4 questions with 2 to 4 options each. A call outside these limits is left to
// the computer (the watch is told so), not cut to fit.
const MAX_QUESTIONS = 4;
const MAX_OPTIONS = 6;
const MAX_QUESTION_CHARS = 1000;
const MAX_LABEL_CHARS = 120;
const MAX_DESCRIPTION_CHARS = 400;
const MAX_ANSWER_CHARS = 500; // what is typed or said for "Other"

// The questions of an AskUserQuestion input as they are, or null when they can't be answered from the
// watch (not in the usual shape, too much of something, or two questions worded alike, which would
// share one answer).
function questionsOf(input) {
  const list = input && Array.isArray(input.questions) ? input.questions : null;
  if (!list || !list.length || list.length > MAX_QUESTIONS) return null;
  const seen = new Set();
  const out = [];
  for (const q of list) {
    if (!q || typeof q.question !== 'string' || !q.question.trim() || q.question.length > MAX_QUESTION_CHARS || seen.has(q.question)) return null;
    seen.add(q.question);
    const options = Array.isArray(q.options) ? q.options : null;
    if (!options || !options.length || options.length > MAX_OPTIONS) return null;
    const opts = [];
    for (const o of options) {
      if (!o || typeof o.label !== 'string' || !o.label.trim() || o.label.length > MAX_LABEL_CHARS) return null;
      const description = typeof o.description === 'string' ? o.description : '';
      if (description.length > MAX_DESCRIPTION_CHARS) return null;
      opts.push({ label: o.label, description });
    }
    out.push({ question: q.question, header: typeof q.header === 'string' ? q.header.slice(0, 40) : '', multiSelect: q.multiSelect === true, options: opts });
  }
  return out;
}

// What identifies the dialog: the same for the hook's copy of the call and the transcript's.
function signature(questions) {
  const h = crypto.createHash('sha256');
  h.update(JSON.stringify(questions.map((q) => [q.question, q.multiSelect, q.options.map((o) => o.label)])));
  return h.digest('hex').slice(0, 24);
}

// What the watch is shown: cleaned of control characters and cut. (It chooses by number, so the text
// that goes back to Claude is never the watch's.)
function viewOf(questions) {
  return questions.map((q) => ({
    question: noteText(q.question, 300),
    header: noteText(q.header, 40),
    multiSelect: q.multiSelect,
    options: q.options.map((o) => ({ label: noteText(o.label, 60), description: noteText(o.description, 160) })),
  }));
}

class AnswerError extends Error {
  constructor(message) { super(message); this.status = 400; }
}

// The answers the watch gave ([given]: one {picks: [option numbers], other: text} per question, in
// order) as {question text: answer text}, which is what the dialog's `answers` holds. A question that
// takes one choice takes one pick or some text, not both; one that takes several takes any picks and
// text as well; and each needs something. Throws an AnswerError saying what is wrong.
function buildAnswers(questions, given) {
  if (!Array.isArray(given) || given.length !== questions.length) throw new AnswerError('One answer for each question, please');
  const answers = Object.create(null); // (a question worded "__proto__" is only a key)
  questions.forEach((q, n) => {
    const g = given[n];
    if (!g || typeof g !== 'object') throw new AnswerError('Bad answer');
    const picks = g.picks === undefined ? [] : g.picks;
    if (!Array.isArray(picks) || picks.length > MAX_OPTIONS) throw new AnswerError('Bad choice');
    for (const p of picks) if (!Number.isInteger(p) || p < 0 || p >= q.options.length) throw new AnswerError('Unknown option');
    if (new Set(picks).size !== picks.length) throw new AnswerError('The same option twice');
    if (g.other !== undefined && typeof g.other !== 'string') throw new AnswerError('Bad text');
    const other = noteText(g.other || '', MAX_ANSWER_CHARS);
    if (!picks.length && !other) throw new AnswerError('Nothing chosen for a question');
    if (!q.multiSelect && picks.length + (other ? 1 : 0) > 1) throw new AnswerError('That question takes one answer');
    const parts = [...picks].sort((a, b) => a - b).map((p) => q.options[p].label);
    if (other) parts.push(other);
    answers[q.question] = parts.join(', ');
  });
  return answers;
}

// The hooks waiting for an answer, newest last. Bounded: past [max] the oldest is let go (its dialog
// stays at the computer, as when nothing answers). Single use: a waiter that has been answered is gone.
class QuestionWaits {
  constructor(max = 20) {
    this.max = max;
    this.map = new Map(); // id -> { id, session, sig, canAnswer, time, resolve }
  }

  add(waiter) {
    while (this.map.size >= this.max) {
      const oldest = this.map.values().next().value;
      this.map.delete(oldest.id);
      oldest.resolve({ answer: 'none' });
    }
    this.map.set(waiter.id, waiter);
  }

  remove(id) { return this.map.delete(id); }

  // The ones that can carry an answer for this dialog of this session.
  matching(session, sig) {
    return [...this.map.values()].filter((w) => w.canAnswer && w.session === session && w.sig === sig);
  }

  // Whether a dialog (a session's, by signature) has a hook that can carry its answer.
  answerable(session, sig) { return this.matching(session, sig).length > 0; }

  // Hands [answers] to every hook waiting for this dialog; false when there is none (nothing is sent).
  deliver(session, sig, answers) {
    const hooks = this.matching(session, sig);
    for (const w of hooks) {
      this.map.delete(w.id);
      w.resolve({ answer: 'answers', answers });
    }
    return hooks.length > 0;
  }

  get size() { return this.map.size; }
}

// The calls already answered (by tool_use id), so a second tap on the same question is refused even
// before the transcript shows the first. Bounded.
class Answered {
  constructor(max = 200) { this.max = max; this.set = new Set(); }
  has(id) { return this.set.has(id); }
  add(id) {
    this.set.add(id);
    while (this.set.size > this.max) this.set.delete(this.set.values().next().value);
  }
}

module.exports = { questionsOf, signature, viewOf, buildAnswers, AnswerError, QuestionWaits, Answered, MAX_ANSWER_CHARS };

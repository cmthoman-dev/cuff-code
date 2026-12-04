'use strict';
// The question cards a project's coordinator has put to you. The coordinator asks with its
// ask_decision tool: one card per question, each with a few options (a label and what choosing it
// leads to) and the one it recommends. Several cards can wait at once (a coordinator asking seven
// questions posts seven cards). A card stays until the coordinator closes it with close_decision,
// which it does once you have answered, in the Claude app or in words, or until the card is
// answered from the watch. No dependencies.
//
// The coordinator's session events carry it all, in order:
//   assistant: a tool_use of ask_decision { question, options: [{label, consequence}], recommended }
//   user:      the tool_result of that call, naming the card ({"message_id": "cmsg_…"})
//   assistant: a tool_use of close_decision { message_id } when the card no longer asks for a choice
//   user:      what you wrote in reply (a wake) may name the card's id: that answers it too
// (The card tap itself reaches the coordinator as a wake; a wake that names the card counts as its answer.)

const DAY = 24 * 3600 * 1000;
const clip = (s, n) => { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const CARD_ID = /cmsg_[A-Za-z0-9]+/g;

const isTool = (b, name) => b && b.type === 'tool_use' && new RegExp(name + '$').test(b.name || '');

class DecisionBook {
  constructor() {
    this.calls = new Map(); // tool_use id -> card, until its result names the card
    this.cards = new Map(); // card id (cmsg_…) -> { id, question, options, recommended, time, found }
    this.gone = new Set(); // card ids closed by the coordinator, or answered
  }

  // Takes one session event (in order). [found]: when the bridge came to know of it, if that is what
  // makes a card in it new (see foundAt in questions.js); 0 for the event's own time.
  apply(e, found = 0) {
    const m = e && e.payload && e.payload.message;
    if (!m || (!Array.isArray(m.content) && typeof m.content !== 'string')) return;
    const time = Date.parse(e.created_at || '') || 0;
    if (e.event_type === 'assistant' && Array.isArray(m.content)) {
      for (const b of m.content) {
        if (isTool(b, 'ask_decision') && b.input && b.input.question) {
          const opts = Array.isArray(b.input.options) ? b.input.options : [];
          const options = opts.map((o) => ({ label: clip(o && (o.label || o.text), 60), consequence: clip(o && o.consequence, 160) })).filter((o) => o.label).slice(0, 6);
          if (!options.length) continue;
          const r = Number(b.input.recommended);
          this.calls.set(b.id, { id: '', question: clip(b.input.question, 300), options, recommended: Number.isInteger(r) && r >= 0 && r < options.length ? r : -1, time });
        } else if (isTool(b, 'close_decision') && b.input && b.input.message_id) {
          this.gone.add(String(b.input.message_id));
        }
      }
      return;
    }
    if (e.event_type !== 'user') return;
    if (Array.isArray(m.content)) {
      for (const b of m.content) {
        if (b.type !== 'tool_result' || !this.calls.has(b.tool_use_id)) continue;
        const card = this.calls.get(b.tool_use_id);
        this.calls.delete(b.tool_use_id);
        const text = Array.isArray(b.content) ? b.content.map((x) => (x && x.text) || '').join('') : String(b.content || '');
        let id = '';
        try { id = String(JSON.parse(text).message_id || ''); } catch { const f = /cmsg_[A-Za-z0-9]+/.exec(text); id = f ? f[0] : ''; }
        if (id && !b.is_error) { card.id = id; card.found = found || card.time; this.cards.set(id, card); }
      }
      // A tool result is not you: only words (a wake, a message) can name a card in answer.
      const words = m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
      this.named(words);
    } else {
      this.named(m.content);
    }
    if (this.calls.size > 50) this.calls.delete(this.calls.keys().next().value);
    if (this.cards.size > 100) this.cards.delete(this.cards.keys().next().value);
  }

  // A message that names a waiting card (by its id) answers it.
  named(text) {
    for (const id of String(text || '').match(CARD_ID) || []) if (this.cards.has(id)) this.gone.add(id);
  }

  // The cards still waiting on you, oldest first. One left for a day is taken as dead.
  pending(now = Date.now()) {
    return [...this.cards.values()]
      .filter((c) => !this.gone.has(c.id) && (!c.time || c.time > now - DAY))
      .sort((a, b) => a.time - b.time);
  }

  // Marks a card answered from the watch. False when it is not waiting.
  answer(id, now = Date.now()) {
    if (!this.pending(now).some((c) => c.id === id)) return false;
    this.gone.add(id);
    return true;
  }

  // Puts an answered card back (the coordinator could not be reached).
  restore(id) { this.gone.delete(id); }
}

// The words the watch sends the coordinator for the option [index] of a card. The bridge puts the
// "typed on the watch" header before them (cloudSend), so the coordinator takes them as your own.
// The card's id ends them (in brackets, which chat-lines.js leaves out of what the watch shows), so
// the coordinator closes that card; the id also marks the card answered when the chat is read back.
function answerText(card, index) {
  const o = card.options[index];
  return `Answer to your card "${card.question}": ${o.label} [card ${card.id}]`;
}

module.exports = { DecisionBook, answerText };

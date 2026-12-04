// What the watch shows of a project's chat with its coordinator, from the two ways the bridge reads
// it: the coordinator session's own events (directLines) and the messages the "Watch relay" thread
// read (chatLine). No dependencies.
//
// What you type on the watch for a session reaches it as a note from "another Claude session". The
// bridge starts that note with a line that says it is yours, typed on your watch (the rule in your
// CLAUDE.md that names it lets the session act on it as your own words, docs/SETUP.md). The
// coordinator's session records the note with that header, so the chat read back from it holds the
// message once more than the bridge's own log of what it sent: one delivery, written down twice. The
// watch shows what you said, without the header, so the two copies read as one.
const WATCH_MARK = "[Typed by the user on their watch, relayed by the Cuff Code bridge]";
// What the bridge wrote before it was renamed (Claude Watch). Chats already holding it must still show
// what you said, without the header, so it is still recognised on the way back in.
const OLD_WATCH_MARK = "[Typed by the user on their watch, relayed by the Claude Watch bridge]";
// The second line: a short acknowledgement first, so the watch shows the message arrived.
const WATCH_ACK = '(Start your reply with one short line acknowledging this, before any tool call.)';
const unmark = (text) => {
  const mark = [WATCH_MARK, OLD_WATCH_MARK].find((m) => text.startsWith(m));
  if (!mark) return text;
  const rest = text.slice(mark.length).trim();
  return rest.startsWith(WATCH_ACK) ? rest.slice(WATCH_ACK.length).trim() : rest;
};

// What ends your answer to a question card sent from the watch (decisions.js answerText): the card's
// id, for the coordinator. Not part of what you said.
const CARD_NOTE = /\s*\[card cmsg_[A-Za-z0-9]+\]\s*$/;

// A request to the "Watch relay" thread (model, effort, stop, a look at the chat). It is plumbing
// between the bridge and that thread, not something said in the chat.
const RELAY_ASK = /^\s*The watch is asking\b/;

// A chat message as the watch shows it, or null for the app's own cards and routing notes.
function chatLine(m) {
  let body = String(m.body || '');
  if (body.startsWith('{')) {
    // "Created a thread", "Routed to a thread", setup cards: the app draws these, nobody wrote them.
    try { const j = JSON.parse(body); if (j && typeof j === 'object') return null; } catch {}
  }
  const sent = m.author === 'user';
  if (sent) {
    // Your message as you typed it: the header the bridge put on it is not part of it.
    body = unmark(body.trim()).replace(CARD_NOTE, '');
    if (RELAY_ASK.test(body)) return null;
  }
  body = body
    .replace(/\[([^\]]+)\]\(#cmsg_[A-Za-z0-9]+\)/g, '$1') // links to threads
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim();
  if (!body) return null;
  return {
    kind: sent ? 'sent' : 'reply',
    time: Date.parse(m.created_at || '') || 0,
    text: body.length > 3000 ? body.slice(0, 3000) + '…' : body,
    thread: '', project: '', id: '', cloud: '',
  };
}

// The chat lines in one session event: the coordinator's posts, and what a person wrote to it
// (not the notes, wake-ups and tool results that also arrive as user events).
function directLines(e) {
  const p = e.payload || {};
  const m = p.message;
  const time = Date.parse(e.created_at || '') || 0;
  if (!m || !time) return [];
  const line = (author, body) => chatLine({ author, body, created_at: e.created_at });
  if (e.event_type === 'assistant' && Array.isArray(m.content)) {
    return m.content.filter((b) => b.type === 'tool_use' && /post_message$/.test(b.name || '') && b.input && typeof b.input.text === 'string')
      .map((b) => line('agent', b.input.text)).filter(Boolean);
  }
  if (e.event_type !== 'user' || p.isSynthetic || p.inbound_origin || p.parent_tool_use_id) return [];
  const text = (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : '').trim();
  if (!text || text.startsWith('<')) return [];
  const l = line('user', text);
  return l ? [l] : [];
}

module.exports = { WATCH_MARK, OLD_WATCH_MARK, WATCH_ACK, CARD_NOTE, unmark, chatLine, directLines };

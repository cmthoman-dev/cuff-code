'use strict';
// What the watch's Updates page lists (the "recent" field of GET /api/home): the chats that lately
// replied, finished a turn, or need you. The bridge gathers the candidates; this picks from them.
//
// A candidate: { project, id, title, where, updated, busy, needs, cloud, helpers, coordinator }.
// [needs] says what it is waiting on you for: 'question', 'plan' or 'permission', else ''.

const WINDOW_MS = 24 * 3600 * 1000; // older than this is not an update
const MAX = 10; // the watch shows eight, after leaving out the chat it is on

// What a session waits on you for: a permission prompt first, else the question or plan it stopped on.
function needsOf(ask, permission) {
  if (permission) return 'permission';
  if (!ask) return '';
  return /^A plan is waiting/.test(ask) ? 'plan' : 'question';
}

// The candidates that count, in the order they are sent: those that need you first, then the newest.
// A chat at work is left out (its turn has not ended) unless it has stopped to ask you something
// (a permission prompt is asked mid-turn, so it counts). A chat appears once.
function pickRecent(cands, now = Date.now(), max = MAX) {
  const seen = new Set();
  return cands
    .filter((c) => c && c.id && c.updated >= now - WINDOW_MS && (c.needs || !c.busy))
    .sort((a, b) => (!!b.needs - !!a.needs) || b.updated - a.updated)
    .filter((c) => !seen.has(c.id) && seen.add(c.id))
    .slice(0, max);
}

// Permission prompts from chats the candidates don't have, as rows that need you: [waiting] the prompts,
// [listed] the ids already there; [cut] shortens the text. Titled by where it runs and the tool.
function permissionRows(waiting, listed, cut = (s) => s) {
  return waiting.filter((p) => p && p.session && !listed.has(p.session)).map((p) => ({
    project: p.project || '', id: p.session, title: p.where || 'A session', where: '', updated: p.time, busy: true,
    needs: 'permission', text: cut(`Allow ${p.tool}? ${p.summary || ''}`.trim()), cloud: '', helpers: 0,
  }));
}

module.exports = { pickRecent, needsOf, permissionRows, WINDOW_MS, MAX };

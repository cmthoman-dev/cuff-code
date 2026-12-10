'use strict';
// The versions of the watch and phone apps, as they say them with their requests (the X-Cuff-Watch and
// X-Cuff-Phone headers: a request the phone relays for the watch carries both). The bridge keeps the last
// one each said, so the watch, the phone and the setup page can list every part's version in one place.

// A version as the apps are named: 2.2.0, or 2.2.0-rc.3 for a release candidate's.
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(-rc\.\d{1,4})?$/;
const HEADERS = { watch: 'x-cuff-watch', phone: 'x-cuff-phone' };

// Notes what a request's headers say in `seen` ({ watch: { version, at }, phone: { version, at } }).
// True when a version is new or has changed (worth saving); the time alone is not.
function note(seen, headers, now = Date.now()) {
  let changed = false;
  for (const [app, header] of Object.entries(HEADERS)) {
    const said = String((headers && headers[header]) || '').trim();
    if (!VERSION.test(said)) continue;
    if (!seen[app] || seen[app].version !== said) changed = true;
    seen[app] = { version: said, at: now };
  }
  return changed;
}

// What a saved file held, keeping only what is well-formed.
function load(text) {
  const seen = {};
  let saved;
  try { saved = JSON.parse(text); } catch { return seen; }
  for (const app of Object.keys(HEADERS)) {
    const s = saved && saved[app];
    if (s && VERSION.test(String(s.version || ''))) seen[app] = { version: s.version, at: Number(s.at) || 0 };
  }
  return seen;
}

// The versions alone: for an answer that should not read as changed each time an app is heard from.
const versions = (seen) => ({ watch: seen.watch ? seen.watch.version : '', phone: seen.phone ? seen.phone.version : '' });

module.exports = { note, load, versions };

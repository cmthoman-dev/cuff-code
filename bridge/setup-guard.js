'use strict';
// Who may use the setup page. The page can show the pairing code (the token) and change the settings
// the bridge starts programs from, so "the request came from this computer" is not enough: any program
// on it can send one. Each start of the bridge makes a random key and keeps it in a file in the
// bridge's own folder (~/.cuffcode/setup-key), which only you can read. The tray icon, and
// `node bridge/start.js --setup`, read that file and open the setup page with the key in its address.
// The first request with the right key makes the key useless (a new one replaces it in the file) and
// gets a cookie that only the browser sends back (HttpOnly, SameSite=Strict, this path only); every
// setup request, the page itself too, needs that cookie.
const crypto = require('crypto');
const fs = require('fs');

const COOKIE = 'cuff_code_setup';
const SESSION_MS = 12 * 60 * 60 * 1000;
const MAX_SESSIONS = 8; // browsers signed in at once; the oldest goes first

function same(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function cookieValue(header, name) {
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}

/** [file]: where the current key is kept. [now]: the clock (a test passes its own). */
function createSetupGuard(file, now = Date.now) {
  let key = '';
  const sessions = new Map(); // cookie value -> when it ends

  function rotate() {
    key = crypto.randomBytes(24).toString('hex');
    try {
      fs.writeFileSync(file, key + '\n', { mode: 0o600 });
      try { fs.chmodSync(file, 0o600); } catch {}
    } catch (e) {
      console.log('Could not write the setup key (' + file + '): ' + e.message + '. The setup page cannot be opened until it can.');
    }
  }
  rotate();

  return {
    file,
    /** Trades the key from a setup link for a cookie value; null when the key is wrong or already used. */
    redeem(given) {
      if (!key || !same(given, key)) return null;
      rotate();
      const id = crypto.randomBytes(24).toString('hex');
      for (const [k, end] of sessions) if (end <= now()) sessions.delete(k);
      while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
      sessions.set(id, now() + SESSION_MS);
      return id;
    },
    /** Whether the request carries a cookie this bridge handed out. */
    allowed(req) {
      const id = cookieValue(req.headers && req.headers.cookie, COOKIE);
      const end = id ? sessions.get(id) : 0;
      if (!end) return false;
      if (end <= now()) { sessions.delete(id); return false; }
      return true;
    },
    setCookie(id) {
      return COOKIE + '=' + id + '; Path=/setup; HttpOnly; SameSite=Strict; Max-Age=' + SESSION_MS / 1000;
    },
    /** Removes the key file when the bridge ends (not another bridge's, if one has taken the file over). */
    remove() { try { if (fs.readFileSync(file, 'utf8').trim() === key) fs.unlinkSync(file); } catch {} },
  };
}

module.exports = { createSetupGuard, cookieValue, COOKIE };

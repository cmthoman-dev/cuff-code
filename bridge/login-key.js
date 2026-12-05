// The key logins.json files an account under: a one-way hash of a login token, never the token. It is
// made with scrypt, a hash built to be slow to reverse, so the file can't be used to check guesses of
// a token. scrypt takes some milliseconds, so each token's key is worked out once and remembered.
const crypto = require('crypto');

const SALT = 'cuff-code logins.json';
const made = new Map();

function loginKey(token) {
  const t = String(token);
  let k = made.get(t);
  if (!k) {
    k = crypto.scryptSync(t, SALT, 16).toString('hex');
    if (made.size > 64) made.clear();
    made.set(t, k);
  }
  return k;
}

module.exports = { loginKey };

'use strict';
// The bridge's folder holds the access token, so it is private from the moment it is made, not from the
// moment the installer gets to it. On Windows a file mode protects nothing: access is an ACL, set with
// icacls (the same grant the installer makes: this account and the system, inherited by what is made inside,
// with the tie to the parent folder cut). On macOS and Linux it is mode 700.
//
// Only a folder this call made is touched: one that already exists is the user's, with whatever access they
// (or the installer) gave it.
const fs = require('fs');
const os = require('os');
const { spawnSync } = require('child_process');

// The account icacls is told to grant: DOMAIN\name where Windows gives a domain (for a local account that is
// the computer's name), which is exact where a bare name could be someone else's.
function account(env = process.env) {
  const name = env.USERNAME || os.userInfo().username;
  return env.USERDOMAIN ? env.USERDOMAIN + '\\' + name : name;
}

function aclArguments(dir, env = process.env) {
  return [dir, '/inheritance:r', '/grant:r', account(env) + ':(OI)(CI)F', '/grant:r', '*S-1-5-18:(OI)(CI)F'];
}

// Makes [dir] if it is not there, private to this account. Returns { made, private }: whether this call made
// it, and whether it was then limited (false when it already existed, or when limiting it failed: the bridge
// still starts, and the doctor says who can open the folder).
function makePrivateDir(dir, { platform = process.platform, env = process.env, run = spawnSync, log = () => {} } = {}) {
  if (fs.existsSync(dir)) return { made: false, private: false };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (platform !== 'win32') return { made: true, private: true };
  try {
    const r = run('icacls.exe', aclArguments(dir, env), { windowsHide: true, timeout: 15000, stdio: 'ignore' });
    if (r && r.status === 0) {
      fs.readdirSync(dir); // this account can still use it
      return { made: true, private: true };
    }
    log('Could not limit ' + dir + ' to your account (icacls ended with ' + (r && r.status) + '): run the doctor to see who can open it.');
  } catch (e) {
    // Never leave a folder this account cannot use: back to what the parent gives.
    try { run('icacls.exe', [dir, '/reset'], { windowsHide: true, timeout: 15000, stdio: 'ignore' }); } catch {}
    log('Could not limit ' + dir + ' to your account (' + (e && e.message) + '): run the doctor to see who can open it.');
  }
  return { made: true, private: false };
}

module.exports = { makePrivateDir, aclArguments, account };

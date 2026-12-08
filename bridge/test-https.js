'use strict';
// For the tests: reach a test bridge as the phone and watch do, over https held to the key in its
// state folder (the pin, as BridgeTls.kt checks it), with no certificate authority and no name check.
// The bridge serves its app API over https only (listen.js), so the tests use this for it.
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const { pinOf, CERT_FILE } = require('./tls-cert.js');

/** The options that hold a request to the bridge whose state folder is [stateDir] to its pinned key. */
function pinned(stateDir) {
  const cert = fs.readFileSync(path.join(stateDir, CERT_FILE), 'utf8');
  const pin = pinOf(new crypto.X509Certificate(cert));
  return {
    // Node checks the name only of a certificate it trusts: the bridge's own is the one authority, and
    // the check that follows compares the key's pin, not a name.
    ca: cert,
    checkServerIdentity: (host, c) => (pinOf(new crypto.X509Certificate(c.raw)) === pin ? undefined : new Error('not the pinned key')),
  };
}

/** https.request to the bridge of [stateDir], held to its pinned key. */
const request = (stateDir, options, callback) => https.request({ ...options, ...pinned(stateDir) }, callback);

/** https.get to the bridge of [stateDir], held to its pinned key. */
const get = (stateDir, options, callback) => https.get({ ...options, ...pinned(stateDir) }, callback);

module.exports = { pinned, request, get };

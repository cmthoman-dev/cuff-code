'use strict';
// Where the bridge listens. CUFF_HOST is one address: 127.0.0.1 (the default, this computer
// only), 0.0.0.0 or :: (every network interface), or one specific address of this computer. The setup
// page, the permission hook, the tray icon and start.js all reach the bridge through the loopback
// address, so with one specific network address (a LAN address) as the host the bridge listens on
// 127.0.0.1 as well: two listeners, one request handler.
//
// Each listener takes https and plain http on the same port (sniffing() below): a TLS connection
// starts with a handshake record (first byte 0x16), an http request with a letter. Plain http is
// taken only from this computer, and there only for its own tools (the setup page, the hook, the tray
// icon, doctor.js: localTool in bridge.js); the phone and watch get https, with the bridge's own
// pinned certificate (tls-cert.js), however they reach it. Plain http from anywhere else gets a
// refusal that says to pair again.

const net = require('net');

const LOOPBACK = /^(127\.\d+\.\d+\.\d+|::1|\[::1\]|localhost)$/i;
const ALL_INTERFACES = /^(0\.0\.0\.0|::|\[::\]|0|)$/;

const isLoopbackHost = (h) => LOOPBACK.test(String(h == null ? '' : h).trim());
const isAllInterfaces = (h) => ALL_INTERFACES.test(String(h == null ? '' : h).trim());

/** The address 127.0.0.1 is not covered by [host]: a specific address that is neither loopback nor "all". */
function needsLoopbackListener(host) {
  const h = String(host == null ? '' : host).trim();
  return !isLoopbackHost(h) && !isAllInterfaces(h);
}

/** The addresses to listen on, in order: the configured one first, then 127.0.0.1 when it is not covered. */
function listenHosts(host) {
  return needsLoopbackListener(host) ? [host, '127.0.0.1'] : [host];
}

/** Whether [address] (a socket's local or remote address) is the loopback address of this computer. */
const isLoopbackAddress = (address) => /^(127\.|::1$|::ffff:127\.)/.test(String(address || ''));

/** The inner servers already told they are listening (two listeners may share them). */
const started = new WeakSet();

/** A TLS record carrying a handshake: how every TLS connection opens. */
const TLS_HANDSHAKE = 0x16;
/**
 * How long a new connection may take to send its first byte before it is dropped. The apps send
 * theirs (the TLS hello, or the request) as soon as they connect: this only ends connections that
 * stay silent.
 */
const FIRST_BYTE_MS = 10_000;
/** How long a TLS handshake may take (Node's default is 120 s); for the https server's handshakeTimeout. */
const HANDSHAKE_MS = 10_000;
/** How long a refused plain-http connection is kept, whatever it sends, before it is closed. */
const REFUSE_MS = 5_000;
/**
 * Connections each listener holds at once, beyond which new ones are closed. The watch and phone hold
 * a few (a kept connection, the held sync and push requests) and each session's hook one for a moment.
 */
const MAX_CONNECTIONS = 256;

/**
 * A net.Server that hands each connection to [secure] (an https.Server, or null for none) when it opens
 * with a TLS handshake, and to [plain] (an http.Server) otherwise, when [plainAllowed](socket) says so.
 * A plain connection that is not allowed goes to [refusePlain](socket), which answers and closes it;
 * nothing of the request (its token) is read. A TLS connection with no [secure] server is closed.
 * Only the first byte is looked at, and it is put back for whichever server takes the connection, so
 * this adds no round trip.
 */
function sniffing({ plain, secure, plainAllowed, refusePlain }) {
  const server = net.createServer((socket) => {
    socket.on('error', () => socket.destroy());
    socket.setTimeout(FIRST_BYTE_MS, () => socket.destroy());
    const first = () => {
      const b = socket.read(1);
      if (b === null) { socket.once('readable', first); return; }
      socket.setTimeout(0);
      socket.unshift(b);
      if (b[0] === TLS_HANDSHAKE) {
        if (secure) secure.emit('connection', socket);
        else socket.destroy();
      } else if (plainAllowed(socket)) plain.emit('connection', socket);
      else refusePlain(socket);
    };
    socket.once('readable', first);
  });
  server.maxConnections = MAX_CONNECTIONS;
  // The http and https servers never listen themselves, but their timeouts for a slow or stalled
  // request (headersTimeout, requestTimeout) are only checked once they are "listening": tell them
  // when this one is, and close them with it.
  server.on('listening', () => { for (const s of [plain, secure]) if (s && !started.has(s)) { started.add(s); s.emit('listening'); } });
  server.on('close', () => { for (const s of [plain, secure]) if (s) s.close(() => {}); });
  return server;
}

/**
 * The key-exchange groups the bridge offers, most preferred first: the hybrid post-quantum
 * X25519MLKEM768 where this Node's OpenSSL has it (3.5 and later), then X25519 and P-256, which every
 * client has. [canUse](list) says whether a list is accepted (tls.createSecureContext throws if not).
 */
function tlsGroups(canUse) {
  const hybrid = 'X25519MLKEM768:X25519:P-256:P-384';
  return canUse(hybrid) ? hybrid : 'X25519:P-256:P-384';
}

/**
 * Answers a refused plain-http connection with [response] (the whole http response, as text) and
 * closes it. What the client sends is read and dropped (unread, the close could reset the connection
 * before the answer arrives), never parsed. The connection is destroyed [deadline] ms after this
 * whatever it sends meanwhile: a fixed deadline, not an idle one that each byte would push back.
 */
function refuse(socket, response, deadline = REFUSE_MS) {
  const timer = setTimeout(() => socket.destroy(), deadline);
  timer.unref();
  socket.once('close', () => clearTimeout(timer));
  socket.resume();
  socket.end(response);
}

/**
 * When each address was last logged as refused, to log it at most once per [every] ms. Entries older
 * than that are dropped as new ones come in, and at most [max] are kept (the oldest go first), so
 * many addresses can't make it grow without end. [shouldLog](from, now) says whether to log now.
 */
function refusalLog({ every = 10 * 60_000, max = 1024 } = {}) {
  const logged = new Map(); // address -> when it was last logged, oldest first
  return {
    shouldLog(from, now = Date.now()) {
      for (const [k, t] of logged) { if (now - t > every) logged.delete(k); else break; }
      if (logged.has(from)) return false;
      logged.set(from, now);
      while (logged.size > max) logged.delete(logged.keys().next().value);
      return true;
    },
    get size() { return logged.size; },
  };
}

module.exports = { isLoopbackHost, isAllInterfaces, needsLoopbackListener, listenHosts, isLoopbackAddress, sniffing, tlsGroups, refuse, refusalLog, TLS_HANDSHAKE, FIRST_BYTE_MS, HANDSHAKE_MS, REFUSE_MS, MAX_CONNECTIONS };

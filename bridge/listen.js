'use strict';
// Where the bridge listens. CUFF_HOST is one address: 127.0.0.1 (the default, this computer
// only), 0.0.0.0 or :: (every network interface), or one specific address of this computer. The setup
// page, the permission hook, the tray icon and start.js all reach the bridge through the loopback
// address, so with one specific network address (a LAN address) as the host the bridge listens on
// 127.0.0.1 as well: two listeners, one request handler.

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

module.exports = { isLoopbackHost, isAllInterfaces, needsLoopbackListener, listenHosts, isLoopbackAddress };

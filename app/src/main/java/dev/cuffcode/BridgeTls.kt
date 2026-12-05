package dev.cuffcode

import java.net.HttpURLConnection
import java.net.Socket
import java.net.URL
import java.security.MessageDigest
import java.security.cert.Certificate
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSession
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import javax.net.ssl.X509TrustManager

/**
 * https to the bridge, with its own certificate, whatever way the phone or watch reaches it (the home
 * network, a tunnel: the route is the user's). The bridge makes its key and a self-signed certificate
 * itself; the pairing link carries the "pin", the SHA-256 of the key (of its SubjectPublicKeyInfo,
 * base64url without padding), and every connection accepts a server that shows that key and nothing
 * else: no certificate authority, not even for a certificate a public one signed, no other key,
 * whatever its name. The host name is not checked (the bridge's address may be an IP that no
 * certificate names); the key stands in for it. The bridge keeps its key when it renews the
 * certificate, so the pin holds. A route that answers https itself (with its own certificate) rather
 * than passing it through to the bridge fails the check, as it should.
 *
 * There is no other way: a plain http address, or no pin, is refused ([NotPaired]) before anything is
 * sent, and nothing falls back.
 *
 * Plain Kotlin, no Android classes, so it can be tested on the PC. The watch app and the phone app
 * each carry a copy of this file (they share no code); the two must stay identical, and a test fails
 * when they are not. Change both.
 */
object BridgeTls {

    /** Why a connection was not even tried: the address is not https, or there is no pin to hold it to. Pairing again fixes it. */
    class NotPaired(message: String) : java.io.IOException(message)

    /** Whether [url] is one the apps would connect to: https, nothing else. */
    fun isHttps(url: String?): Boolean = url != null && url.trim().startsWith("https://", ignoreCase = true)

    /** Whether [text] has the shape of a pin: 43 characters of base64url (32 bytes, no padding). */
    fun isPin(text: String?): Boolean = text != null && text.length == 43 && text.all { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' }

    /** The pin of [cert]'s public key. */
    fun pinOf(cert: X509Certificate): String =
        Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(cert.publicKey.encoded))

    /** Whether the first certificate of [chain] (the server's own) has the key [pin] names. */
    fun matches(chain: Array<out Certificate>?, pin: String): Boolean {
        val leaf = chain?.firstOrNull() as? X509Certificate ?: return false
        if (!isPin(pin)) return false
        return MessageDigest.isEqual(pinOf(leaf).toByteArray(), pin.toByteArray())
    }

    /** Trusts a server whose certificate has the pinned key, and no other. Never trusts a client. */
    @Suppress("CustomX509TrustManager") // on purpose: it trusts the pinned key, where Android's would trust no self-signed certificate
    class PinnedTrust(private val pin: String) : X509TrustManager {
        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) =
            throw CertificateException("Not for clients")

        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            if (!matches(chain, pin)) throw CertificateException("This is not the bridge you paired with: its key is not the one in the pairing code")
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
    }

    /**
     * In place of the name check: the session's server has the pinned key (which [PinnedTrust] has
     * already made sure of; checked again, so this never says yes on its own).
     */
    class PinnedHost(private val pin: String) : HostnameVerifier {
        override fun verify(hostname: String?, session: SSLSession?): Boolean =
            runCatching { matches(session?.peerCertificates, pin) }.getOrDefault(false)
    }

    /**
     * One socket factory and name check per pin, kept: connections are only reused (kept open
     * between requests) with the same factory, and TLS sessions are only resumed from the same
     * context, which saves a handshake on each new connection.
     */
    private class Pinned(pin: String) {
        val factory: SSLSocketFactory = SSLContext.getInstance("TLS").apply { init(null, arrayOf(PinnedTrust(pin)), null) }.socketFactory
        val host = PinnedHost(pin)
    }
    private val pinned = ConcurrentHashMap<String, Pinned>()

    /** The pinned factory and name check for [pin]; [NotPaired] when there is none, or it is not a pin's shape. */
    private fun pinnedFor(pin: String?): Pinned {
        if (pin.isNullOrEmpty()) throw NotPaired("No pin for the bridge's key: pair the watch again (scan the code on the bridge's setup page with the phone app)")
        if (!isPin(pin)) throw NotPaired("The bridge's certificate pin is damaged: pair the watch again")
        return pinned.getOrPut(pin) { Pinned(pin) }
    }

    /**
     * A connection to [url], an https address, that trusts only the key [pin] names. A plain http
     * address, or no pin, is refused ([NotPaired]) without connecting.
     */
    fun open(url: String, pin: String?): HttpURLConnection {
        if (!isHttps(url)) throw NotPaired("The bridge is reached over https only: pair the watch again (scan the code on the bridge's setup page with the phone app)")
        val p = pinnedFor(pin)
        val conn = URL(url).openConnection() as HttpsURLConnection
        conn.sslSocketFactory = p.factory
        conn.hostnameVerifier = p.host
        return conn
    }

    /**
     * TLS over [raw], a socket already connected to [host]:[port], for the dictation stream (which
     * HttpURLConnection can't carry), held to the key [pin] names; no pin is refused ([NotPaired]).
     * The handshake is done here, so nothing is sent before the server has been checked.
     */
    fun secureSocket(raw: Socket, host: String, port: Int, pin: String?): Socket {
        val p = pinnedFor(pin)
        val tls = p.factory.createSocket(raw, host, port, true) as SSLSocket
        tls.startHandshake()
        if (!matches(tls.session.peerCertificates, pin!!)) {
            tls.close()
            throw javax.net.ssl.SSLPeerUnverifiedException("This is not the bridge you paired with")
        }
        return tls
    }
}

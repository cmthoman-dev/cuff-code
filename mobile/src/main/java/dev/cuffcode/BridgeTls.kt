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
 * https to the bridge on the home network, with its own certificate. The bridge makes its key and a
 * self-signed certificate itself; the pairing link carries the "pin", the SHA-256 of the key (of its
 * SubjectPublicKeyInfo, base64url without padding), and a connection with a pin accepts a server
 * that shows that key and nothing else: no certificate authority, no other key, whatever its name.
 * The host name is not checked (the bridge's address is an IP that no certificate names); the key
 * stands in for it. The bridge keeps its key when it renews the certificate, so the pin holds.
 *
 * Without a pin (an address with a certificate of its own, such as a tunnel's), https is checked the
 * usual way. Plain http stays plain: nothing here turns one into the other, and nothing falls back.
 *
 * Plain Kotlin, no Android classes, so it can be tested on the PC. The watch app and the phone app
 * each carry a copy of this file (they share no code); the two must stay identical, and a test fails
 * when they are not. Change both.
 */
object BridgeTls {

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

    /**
     * A connection to [url]. With a [pin] and an https address it trusts only the pinned key; an
     * https address without a pin is checked the usual way; an http address is plain. A pin that is
     * not a pin's shape is refused rather than ignored.
     */
    fun open(url: String, pin: String?): HttpURLConnection {
        val conn = URL(url).openConnection() as HttpURLConnection
        if (conn is HttpsURLConnection && !pin.isNullOrEmpty()) {
            require(isPin(pin)) { "The bridge's certificate pin is damaged: pair the watch again" }
            val p = pinned.getOrPut(pin) { Pinned(pin) }
            conn.sslSocketFactory = p.factory
            conn.hostnameVerifier = p.host
        }
        return conn
    }

    /**
     * TLS over [raw], a socket already connected to [host]:[port], for the dictation stream (which
     * HttpURLConnection can't carry): held to [pin] when there is one, else checked the usual way,
     * the name included (a bare TLS socket checks the certificate but not whose it is). The handshake
     * is done here, so nothing is sent before the server has been checked.
     */
    fun secureSocket(raw: Socket, host: String, port: Int, pin: String?): Socket {
        val pinnedTo = pin?.takeIf { it.isNotEmpty() }
        if (pinnedTo != null) require(isPin(pinnedTo)) { "The bridge's certificate pin is damaged: pair the watch again" }
        val factory = if (pinnedTo != null) pinned.getOrPut(pinnedTo) { Pinned(pinnedTo) }.factory else SSLSocketFactory.getDefault() as SSLSocketFactory
        val tls = factory.createSocket(raw, host, port, true) as SSLSocket
        if (pinnedTo == null) tls.sslParameters = tls.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
        tls.startHandshake()
        if (pinnedTo != null && !matches(tls.session.peerCertificates, pinnedTo)) {
            tls.close()
            throw javax.net.ssl.SSLPeerUnverifiedException("This is not the bridge you paired with")
        }
        return tls
    }
}

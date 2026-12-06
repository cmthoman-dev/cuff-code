package dev.cuffcode

import java.security.KeyFactory
import java.security.KeyStore
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLServerSocket

/**
 * Two made-up keys and certificates, for tests only, made by the bridge's own code (bridge/tls-cert.js),
 * with their pins as the bridge works them out. A test bridge serves certificate A over https
 * ([serverSocket]); the watch, paired with [PIN_A], accepts it and nothing else.
 */
object TestBridgeKey {
    const val PIN_A = "qovJFSn8htpqu_HYfKiVwGvIrAkrCGQ4CbwyGakr7JE"
    const val KEY_A = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgPXwWXpvPGao/BBXyuiv8bg6KUcq75nc7f2NEtG+rVsyhRANCAAQX46QsqKbS8ITHPEGEYvL2JAXyEGFc7UE4sqJAuBtIjOhNipM1DmZ9NZLGlrO65JEw8Az2vS7q3ujIx1FLeL09"
    const val CERT_A = "MIIBsDCCAVagAwIBAgIQQ5s0XbCOO/65a8J2fep/dTAKBggqhkjOPQQDAjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwHhcNMjYwMTAxMDAwMDAwWhcNMzUxMjMwMDAwMDAwWjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQX46QsqKbS8ITHPEGEYvL2JAXyEGFc7UE4sqJAuBtIjOhNipM1DmZ9NZLGlrO65JEw8Az2vS7q3ujIx1FLeL09o1QwUjAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIHgDATBgNVHSUEDDAKBggrBgEFBQcDATAdBgNVHQ4EFgQU+dF2nC5GIC5i1NeT2fwIsEBAxDIwCgYIKoZIzj0EAwIDSAAwRQIgSQ6NlTYt5qXKcOP+jcBH6ZmEwYhfKPkgfy+rjNZ62y0CIQDI2c9pcqTOORJQB9NQh9rQAC5+gHSX47ZXBDa9WEE/iQ=="
    const val PIN_B = "9qQDPJG4tIUgkfXkTlrxvirnVt0X8ZglRbVZCgtTEV8"
    const val CERT_B = "MIIBsTCCAVagAwIBAgIQRYk9v0J0fhSItlfV7m9KzTAKBggqhkjOPQQDAjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwHhcNMjYwMTAxMDAwMDAwWhcNMzUxMjMwMDAwMDAwWjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARiqJxK0poSAx9t5D2H/PvKghcmGvw6Jo+SIZOyPNlMgDzNnbP3poJQD8hRF60XBBPJtdJ43i8N7tE1xl+Z3fdvo1QwUjAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIHgDATBgNVHSUEDDAKBggrBgEFBQcDATAdBgNVHQ4EFgQU/sDo2yWq7GrAvSyf2+sTISnn/L4wCgYIKoZIzj0EAwIDSQAwRgIhALTKHUludffnB95cZBHOJisy+BwciPniywAfNWJwGhhiAiEAziZpf1JNgLjiKyYozx6l1/esoNCr8PES9hHGbmmCbKw="

    /** A pairing link to [url] with [token] and [pin], as the bridge's setup page writes it, parsed as the apps parse it. */
    fun link(url: String, token: String, pin: String = PIN_A): BridgeUrl.Link =
        BridgeUrl.Link.parse("cuffcode://pair?url=" + java.net.URLEncoder.encode(url, "UTF-8") + "&token=" + token + "&pin=" + pin)
            ?: throw IllegalArgumentException("not a pairing link: $url")

    fun cert(b64: String): X509Certificate =
        CertificateFactory.getInstance("X.509").generateCertificate(Base64.getDecoder().decode(b64).inputStream()) as X509Certificate

    /** The key store of a server that shows certificate A. */
    fun storeA(): KeyStore {
        val key = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(KEY_A)))
        return KeyStore.getInstance("PKCS12").apply { load(null, null); setKeyEntry("bridge", key, CharArray(0), arrayOf(cert(CERT_A))) }
    }

    /** An https server socket on 127.0.0.1 (a free port) that shows certificate A, as the bridge shows its own. */
    fun serverSocket(): SSLServerSocket {
        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(storeA(), CharArray(0)) }
        val ctx = SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }
        return ctx.serverSocketFactory.createServerSocket(0, 50, java.net.InetAddress.getByName("127.0.0.1")) as SSLServerSocket
    }
}

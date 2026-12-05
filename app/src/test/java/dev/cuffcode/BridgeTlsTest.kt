package dev.cuffcode

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.File
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyFactory
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.util.Base64
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLServerSocket
import kotlin.concurrent.thread

/**
 * The pinning ([BridgeTls]): against certificates made by the bridge's own code (bridge/tls-cert.js),
 * and against a small https server on this computer that shows one of them.
 */
class BridgeTlsTest {

    /** Two made-up keys and certificates, for these tests only, as the bridge makes them, with their pins as the bridge works them out. */
    private object Fixture {
        const val PIN_A = "qovJFSn8htpqu_HYfKiVwGvIrAkrCGQ4CbwyGakr7JE"
        const val KEY_A = "MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgPXwWXpvPGao/BBXyuiv8bg6KUcq75nc7f2NEtG+rVsyhRANCAAQX46QsqKbS8ITHPEGEYvL2JAXyEGFc7UE4sqJAuBtIjOhNipM1DmZ9NZLGlrO65JEw8Az2vS7q3ujIx1FLeL09"
        const val CERT_A = "MIIBsDCCAVagAwIBAgIQQ5s0XbCOO/65a8J2fep/dTAKBggqhkjOPQQDAjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwHhcNMjYwMTAxMDAwMDAwWhcNMzUxMjMwMDAwMDAwWjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQX46QsqKbS8ITHPEGEYvL2JAXyEGFc7UE4sqJAuBtIjOhNipM1DmZ9NZLGlrO65JEw8Az2vS7q3ujIx1FLeL09o1QwUjAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIHgDATBgNVHSUEDDAKBggrBgEFBQcDATAdBgNVHQ4EFgQU+dF2nC5GIC5i1NeT2fwIsEBAxDIwCgYIKoZIzj0EAwIDSAAwRQIgSQ6NlTYt5qXKcOP+jcBH6ZmEwYhfKPkgfy+rjNZ62y0CIQDI2c9pcqTOORJQB9NQh9rQAC5+gHSX47ZXBDa9WEE/iQ=="
        const val PIN_B = "9qQDPJG4tIUgkfXkTlrxvirnVt0X8ZglRbVZCgtTEV8"
        const val CERT_B = "MIIBsTCCAVagAwIBAgIQRYk9v0J0fhSItlfV7m9KzTAKBggqhkjOPQQDAjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwHhcNMjYwMTAxMDAwMDAwWhcNMzUxMjMwMDAwMDAwWjAvMRIwEAYDVQQKDAlDdWZmIENvZGUxGTAXBgNVBAMMEEN1ZmYgQ29kZSBicmlkZ2UwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAARiqJxK0poSAx9t5D2H/PvKghcmGvw6Jo+SIZOyPNlMgDzNnbP3poJQD8hRF60XBBPJtdJ43i8N7tE1xl+Z3fdvo1QwUjAMBgNVHRMBAf8EAjAAMA4GA1UdDwEB/wQEAwIHgDATBgNVHSUEDDAKBggrBgEFBQcDATAdBgNVHQ4EFgQU/sDo2yWq7GrAvSyf2+sTISnn/L4wCgYIKoZIzj0EAwIDSQAwRgIhALTKHUludffnB95cZBHOJisy+BwciPniywAfNWJwGhhiAiEAziZpf1JNgLjiKyYozx6l1/esoNCr8PES9hHGbmmCbKw="
    }

    private fun cert(b64: String): X509Certificate =
        CertificateFactory.getInstance("X.509").generateCertificate(Base64.getDecoder().decode(b64).inputStream()) as X509Certificate

    // ---- A bridge stand-in: https with certificate A, answering every request with 200 "ok" ----

    private var server: SSLServerSocket? = null
    private var handshakes = 0

    private fun serve(): Int {
        val key = KeyFactory.getInstance("EC").generatePrivate(PKCS8EncodedKeySpec(Base64.getDecoder().decode(Fixture.KEY_A)))
        val store = KeyStore.getInstance("PKCS12").apply { load(null, null); setKeyEntry("bridge", key, CharArray(0), arrayOf(cert(Fixture.CERT_A))) }
        val kmf = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, CharArray(0)) }
        val ctx = SSLContext.getInstance("TLS").apply { init(kmf.keyManagers, null, null) }
        val s = ctx.serverSocketFactory.createServerSocket(0, 50, java.net.InetAddress.getLoopbackAddress()) as SSLServerSocket
        server = s
        thread(isDaemon = true) {
            while (!s.isClosed) {
                val c = runCatching { s.accept() }.getOrNull() ?: break
                thread(isDaemon = true) {
                    runCatching {
                        c.use {
                            (c as javax.net.ssl.SSLSocket).addHandshakeCompletedListener { synchronized(this) { handshakes++ } }
                            val input = c.getInputStream().bufferedReader()
                            while (true) {
                                // One request after another on the same connection, as long as the client keeps it.
                                while (true) { val line = input.readLine() ?: return@thread; if (line.isEmpty()) break }
                                c.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\r\nok".toByteArray())
                                c.getOutputStream().flush()
                            }
                        }
                    }
                }
            }
        }
        return s.localPort
    }

    @After fun stop() { runCatching { server?.close() } }

    /** One request; [drop]: disconnect after it (the JVM then closes the connection, where Android keeps it). */
    private fun get(conn: HttpURLConnection, drop: Boolean = true): String = try {
        conn.connectTimeout = 5_000
        conn.readTimeout = 5_000
        assertEquals(200, conn.responseCode)
        conn.inputStream.bufferedReader().use { it.readText() }
    } finally { if (drop) conn.disconnect() }

    // ---- The pin ----

    @Test fun thePinIsTheOneTheBridgeWorksOut() {
        assertEquals(Fixture.PIN_A, BridgeTls.pinOf(cert(Fixture.CERT_A)))
        assertEquals(Fixture.PIN_B, BridgeTls.pinOf(cert(Fixture.CERT_B)))
    }

    @Test fun whatCountsAsAPin() {
        assertTrue(BridgeTls.isPin(Fixture.PIN_A))
        assertFalse(BridgeTls.isPin(null))
        assertFalse(BridgeTls.isPin(""))
        assertFalse(BridgeTls.isPin(Fixture.PIN_A.dropLast(1)))
        assertFalse(BridgeTls.isPin(Fixture.PIN_A + "A"))
        assertFalse(BridgeTls.isPin(Fixture.PIN_A.replaceFirst('q', '+')))
        assertFalse(BridgeTls.isPin(Fixture.PIN_A.dropLast(1) + "="))
    }

    @Test fun theTrustAcceptsThePinnedKeyAndNoOther() {
        val trust = BridgeTls.PinnedTrust(Fixture.PIN_A)
        trust.checkServerTrusted(arrayOf(cert(Fixture.CERT_A)), "ECDHE_ECDSA")
        for (chain in listOf(arrayOf(cert(Fixture.CERT_B)), arrayOf(cert(Fixture.CERT_B), cert(Fixture.CERT_A)), emptyArray<X509Certificate>(), null)) {
            try {
                trust.checkServerTrusted(chain, "ECDHE_ECDSA")
                fail("accepted " + chain?.size)
            } catch (_: CertificateException) {}
        }
        try { trust.checkClientTrusted(arrayOf(cert(Fixture.CERT_A)), "ECDHE_ECDSA"); fail("trusted a client") } catch (_: CertificateException) {}
        assertEquals(0, trust.acceptedIssuers.size)
        // A pin that is not one matches nothing, not even an empty comparison.
        assertFalse(BridgeTls.matches(arrayOf(cert(Fixture.CERT_A)), ""))
    }

    // ---- Over the network ----

    @Test fun thePinnedBridgeAnswersAtAnAddressNoCertificateNames() {
        val port = serve()
        // 127.0.0.1 is in no certificate: under the pin, the name does not matter, the key does.
        val conn = BridgeTls.open("https://127.0.0.1:$port/api/home", Fixture.PIN_A)
        assertTrue(conn is HttpsURLConnection)
        assertEquals("ok", get(conn))
    }

    @Test fun anotherKeyIsRefusedBeforeAnythingIsSent() {
        val port = serve()
        try {
            get(BridgeTls.open("https://127.0.0.1:$port/api/home", Fixture.PIN_B))
            fail("a server with another key was accepted")
        } catch (_: SSLException) {}
    }

    @Test fun withoutAPinTheUsualChecksApplyAndASelfSignedCertificateIsRefused() {
        val port = serve()
        try {
            get(BridgeTls.open("https://127.0.0.1:$port/api/home", null))
            fail("a self-signed certificate was accepted without a pin")
        } catch (_: SSLException) {}
    }

    @Test fun plainHttpStaysPlainAndADamagedPinIsRefused() {
        assertFalse(BridgeTls.open("http://127.0.0.1:1/api/home", Fixture.PIN_A) is HttpsURLConnection)
        try { BridgeTls.open("https://127.0.0.1:1/api/home", "not-a-pin"); fail("damaged pin used") } catch (_: IllegalArgumentException) {}
    }

    @Test fun oneFactoryPerPinSoConnectionsAndSessionsAreReused() {
        val a = BridgeTls.open("https://127.0.0.1:1/a", Fixture.PIN_A) as HttpsURLConnection
        val b = BridgeTls.open("https://127.0.0.1:1/b", Fixture.PIN_A) as HttpsURLConnection
        assertSame(a.sslSocketFactory, b.sslSocketFactory)
        assertSame(a.hostnameVerifier, b.hostnameVerifier)
        val port = serve()
        repeat(3) { assertEquals("ok", get(BridgeTls.open("https://127.0.0.1:$port/api/home", Fixture.PIN_A), drop = false)) }
        // Three requests kept on one connection: one handshake.
        assertEquals(1, synchronized(this) { handshakes })
    }

    @Test fun theDictationSocketIsHeldToThePinToo() {
        val port = serve()
        val good = BridgeTls.secureSocket(Socket().apply { connect(InetSocketAddress("127.0.0.1", port), 5_000) }, "127.0.0.1", port, Fixture.PIN_A)
        good.use {
            it.getOutputStream().write("GET / HTTP/1.1\r\nHost: x\r\n\r\n".toByteArray())
            assertTrue(it.getInputStream().bufferedReader().readLine().startsWith("HTTP/1.1 200"))
        }
        try {
            BridgeTls.secureSocket(Socket().apply { connect(InetSocketAddress("127.0.0.1", port), 5_000) }, "127.0.0.1", port, Fixture.PIN_B)
            fail("a server with another key was accepted")
        } catch (_: SSLException) {}
    }

    @Test fun bothAppsCarryTheSameCopy() {
        val here = File("src/main/java/dev/cuffcode/BridgeTls.kt")
        val phone = File("../mobile/src/main/java/dev/cuffcode/BridgeTls.kt")
        assertTrue(here.absolutePath, here.exists())
        assertTrue(phone.absolutePath, phone.exists())
        assertEquals(here.readText().replace("\r\n", "\n"), phone.readText().replace("\r\n", "\n"))
        assertNotNull(BridgeTls.pinOf(cert(Fixture.CERT_A)))
    }
}

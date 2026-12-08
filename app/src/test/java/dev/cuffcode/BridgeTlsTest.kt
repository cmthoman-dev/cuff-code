package dev.cuffcode

import dev.cuffcode.TestBridgeKey as Fixture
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
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLException
import javax.net.ssl.SSLServerSocket
import kotlin.concurrent.thread

/**
 * The pinning ([BridgeTls]): against certificates made by the bridge's own code (bridge/tls-cert.js),
 * and against a small https server on this computer that shows one of them.
 */
class BridgeTlsTest {

    private fun cert(b64: String): X509Certificate = Fixture.cert(b64)

    // ---- A bridge stand-in: https with certificate A, answering every request with 200 "ok" ----

    private var server: SSLServerSocket? = null
    private var handshakes = 0

    private fun serve(): Int {
        val s = Fixture.serverSocket()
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

    /**
     * A certificate the system trusts (a public certificate authority's, as a tunnel or proxy would
     * show) is no way in: without a pin nothing is opened, and with a pin only the pinned key counts.
     * Here the server's certificate is made one the system trusts, for the length of the test.
     */
    @Test fun aCertificateTheSystemTrustsStillNeedsThePin() {
        val port = serve()
        val trustA = javax.net.ssl.TrustManagerFactory.getInstance(javax.net.ssl.TrustManagerFactory.getDefaultAlgorithm()).apply {
            init(KeyStore.getInstance("PKCS12").apply { load(null, null); setCertificateEntry("ca", cert(Fixture.CERT_A)) })
        }
        val systemTrusting = SSLContext.getInstance("TLS").apply { init(null, trustA.trustManagers, null) }
        val oldFactory = HttpsURLConnection.getDefaultSSLSocketFactory()
        val oldNames = HttpsURLConnection.getDefaultHostnameVerifier()
        val oldContext = SSLContext.getDefault()
        try {
            HttpsURLConnection.setDefaultSSLSocketFactory(systemTrusting.socketFactory)
            HttpsURLConnection.setDefaultHostnameVerifier { _, _ -> true }
            SSLContext.setDefault(systemTrusting)
            // The system would take it: an ordinary connection gets through.
            assertEquals("ok", get(java.net.URL("https://127.0.0.1:$port/api/home").openConnection() as HttpURLConnection))
            // The apps do not, without the pin: refused before connecting, for no pin or an empty one.
            for (none in listOf(null, "")) {
                try { BridgeTls.open("https://127.0.0.1:$port/api/home", none); fail("opened without a pin") } catch (_: BridgeTls.NotPaired) {}
                try { BridgeTls.secureSocket(Socket(), "127.0.0.1", port, none); fail("a socket without a pin") } catch (_: BridgeTls.NotPaired) {}
            }
            // And a pin for another key is refused, though the system trusts the certificate.
            try { get(BridgeTls.open("https://127.0.0.1:$port/api/home", Fixture.PIN_B)); fail("the system's trust stood in for the pin") } catch (_: SSLException) {}
        } finally {
            HttpsURLConnection.setDefaultSSLSocketFactory(oldFactory)
            HttpsURLConnection.setDefaultHostnameVerifier(oldNames)
            SSLContext.setDefault(oldContext)
        }
    }

    @Test fun plainHttpIsRefusedWithOrWithoutAPinAndADamagedPinToo() {
        for (url in listOf("http://127.0.0.1:1/api/home", "HTTP://192.168.1.5:8477/api/home", "127.0.0.1:1/api/home", "ftp://127.0.0.1/x", "")) {
            for (pin in listOf(Fixture.PIN_A, null)) {
                try { BridgeTls.open(url, pin); fail("opened $url") } catch (_: BridgeTls.NotPaired) {}
            }
        }
        assertFalse(BridgeTls.isHttps("http://127.0.0.1:1"))
        assertTrue(BridgeTls.isHttps("https://127.0.0.1:1"))
        try { BridgeTls.open("https://127.0.0.1:1/api/home", "not-a-pin"); fail("damaged pin used") } catch (_: BridgeTls.NotPaired) {}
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

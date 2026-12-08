package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the apps accept as a bridge address, and as a pairing. */
class BridgeUrlTest {
    private fun origin(text: String) = BridgeUrl.parse(text)?.origin

    @Test fun anAddressIsSchemeHostAndAnOptionalPort() {
        assertEquals("http://192.168.1.5:8477", origin("http://192.168.1.5:8477"))
        assertEquals("https://bridge.example.com", origin("https://bridge.example.com"))
        // One trailing slash is let go, spaces around the text too, and the case of scheme and host is folded.
        assertEquals("http://pc.local:8477", origin("  HTTP://PC.local:8477/ "))
        assertEquals("http://[fd00::5]:8477", origin("http://[FD00::5]:8477"))
        val a = BridgeUrl.parse("http://192.168.1.5:8477")!!
        assertEquals("192.168.1.5:8477", a.hostPort)
        assertEquals(8477, a.port)
        assertEquals("192.168.1.5", a.host)
        assertEquals("[fd00::5]:1", BridgeUrl.parse("http://[fd00::5]:1")!!.hostPort)
    }

    @Test fun aUserNameOrPasswordIsRefused() {
        // This one is a request to evil.com, whatever it looks like.
        assertNull(BridgeUrl.parse("http://192.168.1.5@evil.com"))
        assertNull(BridgeUrl.parse("http://192.168.1.5:8477@evil.com"))
        assertNull(BridgeUrl.parse("http://user:pass@192.168.1.5:8477"))
        assertNull(BridgeUrl.parse("https://@host"))
        assertNull(BridgeUrl.parseRequest("http://192.168.1.5@evil.com/api/home"))
        assertNull(BridgeUrl.parseRequest("http://192.168.1.5:80@evil.com:8477/x"))
    }

    @Test fun onlyHttpAndHttpsWithAHostAreAccepted() {
        for (bad in listOf(
            null, "", "   ", "192.168.1.5:8477", "ftp://host", "file:///etc/passwd", "javascript://host", "cuffcode://pair",
            "http://", "http:///", "https://:8477", "http://:80", "http:/host", "//host",
        )) assertNull("[$bad]", BridgeUrl.parse(bad))
    }

    @Test fun nothingButTheOriginIsAcceptedForAPairing() {
        for (bad in listOf("http://host/path", "http://host?x=1", "http://host#f", "http://host//", "http://host/api/home")) {
            assertNull(bad, BridgeUrl.parse(bad))
        }
        // A request's address may carry them; only its origin counts.
        assertEquals("http://host:8477", BridgeUrl.parseRequest("http://host:8477/api/home?v=1#x")?.origin)
        assertEquals("http://host", BridgeUrl.parseRequest("http://host?x=1")?.origin)
    }

    @Test fun portsMustBeNumbersInRange() {
        assertNull(BridgeUrl.parse("http://host:"))
        assertNull(BridgeUrl.parse("http://host:0"))
        assertNull(BridgeUrl.parse("http://host:65536"))
        assertNull(BridgeUrl.parse("http://host:80a"))
        assertNull(BridgeUrl.parse("http://host:-1"))
        assertNull(BridgeUrl.parse("http://host:+80"))
        assertNull(BridgeUrl.parse("http://host:123456"))
        assertNull(BridgeUrl.parse("http://host:80:90"))
        assertEquals(65535, BridgeUrl.parse("http://host:65535")!!.port)
        assertEquals(80, BridgeUrl.parse("http://host:80")!!.effectivePort)
        assertEquals(-1, BridgeUrl.parse("http://host")!!.port)
        assertEquals(443, BridgeUrl.parse("https://host")!!.effectivePort)
    }

    @Test fun oddCharactersAreRefusedSoNoParserReadsItAnotherWay() {
        for (bad in listOf(
            "http://host name", "http://host\tname", "http://host\nname", "http://host\\@evil.com", "http://ho%73t", "http://host:80\r\nX: y",
            "http://[::1", "http://[::1]x", "http://[zz::1]", "http://::1", "http://1:2:3:4:5:6:7:8:80", "http://host..name", "http://.host", "http://ho\$t",
            "http://hôst",
        )) assertNull("[$bad]", BridgeUrl.parse(bad))
    }

    @Test fun addressesOfTheSamePlaceAreTheSameOrigin() {
        assertTrue(BridgeUrl.sameOrigin("http://192.168.1.5:8477", "http://192.168.1.5:8477/api/home?x=1"))
        assertTrue(BridgeUrl.sameOrigin("HTTP://PC.Local:8477", "http://pc.local:8477/api/x"))
        assertTrue(BridgeUrl.sameOrigin("http://host", "http://host:80/api"))
        assertTrue(BridgeUrl.sameOrigin("https://host/", "https://host:443"))
        assertFalse(BridgeUrl.sameOrigin("http://host", "https://host"))
        assertFalse(BridgeUrl.sameOrigin("http://host:8477", "http://host:8478/api"))
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5:8477", "http://192.168.1.6:8477/api"))
        // The look-alikes: a host that merely starts with the bridge's address, or hides behind a user name.
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5:8477", "http://192.168.1.5:8477.evil.com/api"))
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5", "http://192.168.1.5.evil.com/api"))
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5:8477", "http://192.168.1.5:8477@evil.com/api"))
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5:8477", "http://evil.com/?http://192.168.1.5:8477"))
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5:8477", null))
        assertFalse(BridgeUrl.sameOrigin(null, null))
        assertFalse(BridgeUrl.sameOrigin("http://192.168.1.5:8477", "not a url"))
    }

    @Test fun aPairingIsAnHttpsAddressATokenAndAPin() {
        val pin = TestBridgeKey.PIN_A
        assertEquals("https://192.168.1.5:8477", BridgeUrl.pairing("https://192.168.1.5:8477/", "abcdef123456", pin)?.origin)
        // Whatever the route: a public name, a tunnel, a public certificate authority's certificate in front.
        assertEquals("https://bridge.example.com", BridgeUrl.pairing("https://bridge.example.com", "abcdef123456", pin)?.origin)
        // Plain http is no pairing, wherever it points, pin or not.
        for (plain in listOf("http://192.168.1.5:8477", "http://127.0.0.1:8477", "http://bridge.example.com")) {
            assertNull(plain, BridgeUrl.pairing(plain, "abcdef123456", pin))
        }
        // Nor is one without a pin, with a damaged one, or without a token.
        for (bad in listOf(null, "", "not-a-pin", pin.dropLast(1))) assertNull(bad, BridgeUrl.pairing("https://192.168.1.5:8477", "abcdef123456", bad))
        for (bad in listOf(null, "", "short")) assertNull(bad, BridgeUrl.pairing("https://192.168.1.5:8477", bad, pin))
        // Nor an address that is not just a place.
        assertNull(BridgeUrl.pairing("https://192.168.1.5:8477@evil.com", "abcdef123456", pin))
        assertNull(BridgeUrl.pairing("https://192.168.1.5:8477/path", "abcdef123456", pin))
        assertNull(BridgeUrl.pairing("192.168.1.5:8477", "abcdef123456", pin))
    }

    @Test fun bothAppsCarryTheSameCopy() {
        // The apps share no code, so each has the file; they must not drift apart.
        val here = File("src/main/java/dev/cuffcode/BridgeUrl.kt")
        val phone = File("../mobile/src/main/java/dev/cuffcode/BridgeUrl.kt")
        assertTrue(here.absolutePath, here.exists())
        assertTrue(phone.absolutePath, phone.exists())
        assertEquals(here.readText().replace("\r\n", "\n"), phone.readText().replace("\r\n", "\n"))
        assertNotNull(BridgeUrl.parse("http://host"))
    }
}

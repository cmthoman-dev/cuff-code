package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** What the apps accept as a bridge address, and when they say a plain-http one is not safe. */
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

    @Test fun privateAndLocalAddressesNeedNoWarning() {
        for (host in listOf(
            "10.0.0.5", "10.255.255.255", "172.16.0.1", "172.31.255.254", "192.168.1.5", "192.168.0.0", "127.0.0.1", "127.1.2.3",
            "169.254.10.20", "100.64.0.1", "100.127.255.1",
            "::1", "[::1]", "fc00::1", "fd12:3456:789a::1", "fe80::1", "febf::1", "::ffff:192.168.1.5", "::ffff:127.0.0.1",
            "localhost", "LOCALHOST", "pc.local", "My-PC.local.", "foo.localhost", "desktop-ab12", "mypc",
        )) assertTrue(host, BridgeUrl.isPrivateHost(host))
    }

    @Test fun otherAddressesAreWarnedAbout() {
        for (host in listOf(
            "8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "192.167.1.1", "192.169.1.1", "11.0.0.1", "9.255.255.255", "169.253.1.1", "100.63.0.1", "100.128.0.1",
            "2001:db8::1", "2606:4700::1", "fe00::1", "fec0::1", "::ffff:8.8.8.8", "::", "fb00::1",
            "example.com", "bridge.example.com", "evil.com", "192.168.1.5.evil.com", "localhost.evil.com", "pc.local.evil.com",
            // Numbers some systems read as an address (134744072 is 8.8.8.8), and look-alikes of a private one.
            "134744072", "0x08080808", "192.168.001.001", "192.168.1", "300.1.1.1", "",
        )) assertFalse(host, BridgeUrl.isPrivateHost(host))
    }

    @Test fun onlyPlainHttpToAPublicHostIsWarnedAbout() {
        assertEquals(BridgeUrl.WARNING, BridgeUrl.warningFor("http://203.0.113.9:8477"))
        assertEquals(BridgeUrl.WARNING, BridgeUrl.warningFor("http://bridge.example.com"))
        assertEquals(BridgeUrl.WARNING, BridgeUrl.warningFor("http://[2001:db8::1]:8477/"))
        assertNull(BridgeUrl.warningFor("https://bridge.example.com"))
        assertNull(BridgeUrl.warningFor("https://203.0.113.9:8477"))
        assertNull(BridgeUrl.warningFor("http://192.168.1.5:8477"))
        assertNull(BridgeUrl.warningFor("http://pc.local:8477"))
        assertNull(BridgeUrl.warningFor("http://localhost:8477"))
        // Not an address at all: nothing to say about it.
        assertNull(BridgeUrl.warningFor(""))
        assertNull(BridgeUrl.warningFor(null))
        assertNull(BridgeUrl.warningFor("not a url"))
        assertNull(BridgeUrl.warningFor("ftp://example.com"))
    }

    @Test fun anAddressTypedWithoutASchemeIsReadAsTheWatchReadsIt() {
        assertEquals(BridgeUrl.WARNING, BridgeUrl.warningFor("bridge.example.com:8477"))
        assertNull(BridgeUrl.warningFor("192.168.1.5:8477"))
        // Straight from the watch's own Wi-Fi it goes by https unless it says otherwise.
        assertNull(BridgeUrl.warningFor("bridge.example.com", "https"))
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

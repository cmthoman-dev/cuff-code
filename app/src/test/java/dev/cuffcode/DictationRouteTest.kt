package dev.cuffcode

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

/**
 * Which way a dictation goes (see [DictationRoute]): the audio is streamed straight to the bridge over the
 * watch's own Wi-Fi whenever it can be, not round through a phone that may only be reached through Google's
 * cloud (the bug: the audio stalled for seconds in bursts), plus the wire format of that direct stream.
 */
class DictationRouteTest {
    private val now = 10_000_000L

    private fun direct(onWifi: Boolean = true, viaPhone: Boolean = true, hasBridge: Boolean = true, known: Boolean = false, blockedUntil: Long = 0) =
        DictationRoute.tryDirect(onWifi, viaPhone, hasBridge, known, now, blockedUntil)

    @Test fun onWifiGoesStraightToTheBridge() = assertTrue(direct())

    @Test fun offWifiWithThePhoneUsesThePhone() = assertFalse(direct(onWifi = false))

    @Test fun withoutThePhoneItIsDirectWhateverTheNetwork() {
        assertTrue(direct(onWifi = false, viaPhone = false))
        assertTrue(direct(onWifi = true, viaPhone = false))
    }

    @Test fun noBridgeAddressOrTokenNeverGoesDirect() {
        assertFalse(direct(hasBridge = false))
        assertFalse(direct(viaPhone = false, hasBridge = false))
    }

    @Test fun aBridgeThatDidNotAnswerIsNotAskedAgainForAWhile() {
        assertFalse(direct(blockedUntil = now + 1))
        assertTrue(direct(blockedUntil = now)) // the wait is over
    }

    @Test fun aBridgeReachedLatelyIsTriedWhateverHappenedSince() = assertTrue(direct(known = true, blockedUntil = now + 100_000))

    @Test fun theBlockLastsTwoMinutesAndAnAnswerEndsIt() {
        DictationRoute.failed(now)
        assertEquals(now + DictationRoute.BLOCK_MS, DictationRoute.blockedUntil)
        assertFalse(DictationRoute.tryDirect(true, true, true, false, now + 1_000))
        DictationRoute.worked()
        assertTrue(DictationRoute.tryDirect(true, true, true, false, now + 1_000))
    }

    @Test fun aPhoneOnlyReachedThroughTheCloudIsNamedAsSuch() {
        assertEquals("phone-bt", DictationRoute.phone(nearby = true))
        assertEquals("phone-cloud", DictationRoute.phone(nearby = false))
        assertEquals("direct-wifi", DictationRoute.DIRECT)
    }

    @Test fun aBridgeNotKnownToBeReachableGetsAShortFirstAsk() {
        assertTrue(DictationRoute.probeMs(false) < DictationRoute.probeMs(true))
    }

    // ---- The direct stream's wire format (the same as the phone app's) ----

    @Test fun theRequestIsAChunkedPostWithTheBearerToken() {
        val r = DirectSpeech.request("pc.lan", 8787, "/api/transcribe?pause=2.0", "secret")
        assertTrue(r.startsWith("POST /api/transcribe?pause=2.0 HTTP/1.1\r\n"))
        assertTrue("Authorization: Bearer secret\r\n" in r)
        assertTrue("Transfer-Encoding: chunked\r\n" in r)
        assertTrue(r.endsWith("\r\n\r\n"))
    }

    /** The upload says what it is: a voice sample is only ever saved as a voiceprint, a message never taken for one. */
    @Test fun theUploadSaysWhetherItIsAVoiceSample() {
        assertEquals("https://pc.lan:8787/api/transcribe?pause=2.0&sample=1", DirectSpeech.path("https://pc.lan:8787", 2.0, sample = true))
        assertEquals("https://pc.lan:8787/api/transcribe?pause=2.0&sample=0", DirectSpeech.path("https://pc.lan:8787", 2.0, sample = false))
    }

    @Test fun audioGoesUpOneChunkPerWriteAndEndsWithTheTerminator() {
        val wire = ByteArrayOutputStream()
        val out = DirectSpeech.ChunkedOut(wire) {}
        out.write(ByteArray(255) { 1 })
        out.write(ByteArray(0)) // would end the body: must send nothing
        out.write(ByteArray(3) { 2 }, 1, 2)
        out.close()
        out.close()
        val expected = ByteArrayOutputStream().apply {
            write("ff\r\n".toByteArray()); write(ByteArray(255) { 1 }); write("\r\n".toByteArray())
            write("2\r\n".toByteArray()); write(byteArrayOf(2, 2)); write("\r\n".toByteArray())
            write("0\r\n\r\n".toByteArray())
        }.toByteArray()
        assertArrayEquals(expected, wire.toByteArray())
    }

    @Test fun nothingIsWrittenAfterTheUploadEnded() {
        val out = DirectSpeech.ChunkedOut(ByteArrayOutputStream()) {}
        out.close()
        try { out.write(byteArrayOf(1)); throw AssertionError("wrote after the end") } catch (_: java.io.IOException) {}
    }

    @Test fun theAnswerLinesComeBackWhole() {
        val body = "{\"partial\":\"hello\",\"at\":600}\n{\"text\":\"Hello there\"}\n"
        val a = body.substring(0, 10); val b = body.substring(10)
        val wire = "${a.length.toString(16)}\r\n$a\r\n${b.length.toString(16)}\r\n$b\r\n0\r\n\r\n"
        val lines = DirectSpeech.Dechunk(ByteArrayInputStream(wire.toByteArray())).bufferedReader().readLines()
        assertEquals(listOf("{\"partial\":\"hello\",\"at\":600}", "{\"text\":\"Hello there\"}"), lines)
    }
}

package dev.cuffcode

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The phone passes on what the watch says an upload is: a voice sample for Voice match, or a message. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BridgeSpeechTest {
    private val home = "https://192.168.1.5:8477"

    @Test fun aVoiceSampleIsMarkedOnTheUpload() {
        val where = JSONObject().put("url", home).put("pause", 2).put("sample", true)
        assertEquals(true, BridgeSpeech.sampleOf(where))
        assertEquals("$home/api/transcribe?pause=2.0&sample=1", BridgeSpeech.path(home, 2.0, BridgeSpeech.sampleOf(where)))
    }

    @Test fun aMessageIsMarkedAsOne() {
        val where = JSONObject().put("url", home).put("sample", false)
        assertEquals("$home/api/transcribe?pause=2.0&sample=0", BridgeSpeech.path(home, 2.0, BridgeSpeech.sampleOf(where)))
    }

    @Test fun anOlderWatchThatDoesNotSayIsPassedOnAsBefore() {
        val where = JSONObject().put("url", home)
        assertNull(BridgeSpeech.sampleOf(where))
        assertEquals("$home/api/transcribe?pause=2.0", BridgeSpeech.path(home, 2.0, null))
    }
}

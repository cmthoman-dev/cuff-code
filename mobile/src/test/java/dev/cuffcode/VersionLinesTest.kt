package dev.cuffcode

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The phone app's Versions section, and what the bridge's settings say of each part. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VersionLinesTest {
    private val settings = JSONObject("""{"version":"2.2.0","candidate":"rc.4","channel":"release","apps":{"watch":"2.2.0","phone":"2.2.0"}}""")

    @Test fun everyPartIsListedOnceTheBridgeHasAnswered() {
        assertEquals("Phone app: 2.2.0\nWatch app: 2.2.0\nBridge: 2.2.0-rc.4 · release candidate", VersionLines.of("2.2.0", Versions.of(settings)))
    }

    @Test fun whileAskingAndWhenNotReachableItSaysSo() {
        assertEquals("Phone app: 2.2.0\nWatch app: looking…\nBridge: looking…", VersionLines.of("2.2.0", null))
        assertEquals("Phone app: 2.2.0\nWatch app: Not known yet\nBridge: not reachable, or not paired yet", VersionLines.of("2.2.0", Versions()))
    }

    @Test fun aBridgeThatHasNotHeardFromTheWatchSaysThat() {
        val got = Versions.of(JSONObject("""{"version":"2.2.0","channel":"git","apps":{"watch":"","phone":"2.2.0"}}"""))
        assertEquals("Phone app: 2.2.0\nWatch app: the bridge has not heard from it yet\nBridge: 2.2.0 · git checkout", VersionLines.of("2.2.0", got))
        // A bridge from before it kept the apps' versions says only its own.
        assertEquals(Versions(bridge = "2.1.0", channel = "release"), Versions.of(JSONObject("""{"version":"2.1.0","channel":"release"}""")))
    }

    @Test fun onlyAVersionGoesInAHeader() {
        for (ok in listOf("2.2.0", "2.2.0-rc.4", "10.0.12")) assertTrue(ok, AppVersion.wellFormed(ok))
        for (bad in listOf(null, "", "2.2", "2.2.0\r\nX: y", "2.2.0-beta", "v2.2.0")) assertFalse("$bad", AppVersion.wellFormed(bad))
    }
}

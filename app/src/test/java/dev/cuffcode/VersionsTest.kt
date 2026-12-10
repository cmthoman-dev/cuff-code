package dev.cuffcode

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** What About lists: the version of every part, from the bridge's settings. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VersionsTest {
    @Test fun theBridgeSaysEveryPartsVersion() {
        val v = Versions.of(JSONObject("""{"version":"2.2.0","candidate":"rc.4","channel":"release","apps":{"watch":"2.2.0","phone":"2.1.0"}}"""))
        assertEquals(Versions("2.2.0", "rc.4", "release", "2.2.0", "2.1.0"), v)
        assertEquals("2.2.0-rc.4 · release candidate", v.bridgeLine())
        assertEquals("2.2.0 · git checkout", Versions(bridge = "2.2.0", channel = "git").bridgeLine())
        assertEquals("2.2.0", Versions(bridge = "2.2.0", channel = "release").bridgeLine())
    }

    @Test fun anOlderBridgeOrNoneLeavesThemNotKnown() {
        assertEquals(Versions(bridge = "2.1.0"), Versions.of(JSONObject("""{"version":"2.1.0"}""")))
        assertEquals("Not reachable", Versions().bridgeLine("Not reachable"))
    }

    @Test fun onlyAVersionGoesInAHeader() {
        for (ok in listOf("2.2.0", "2.2.0-rc.4")) assertTrue(ok, AppVersion.wellFormed(ok))
        for (bad in listOf(null, "", "2.2", "2.2.0\r\nX: y", "v2.2.0")) assertFalse("$bad", AppVersion.wellFormed(bad))
    }
}

package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The notice the phone gives when the bridge is not the version of the app. */
class VersionNoticeTest {
    @Test fun parsesPlainAndTaggedVersionsAndNothingElse() {
        assertEquals(listOf(2, 1, 0), VersionNotice.parse("2.1.0"))
        assertEquals(listOf(2, 1, 0), VersionNotice.parse(" v2.1.0\n"))
        assertNull(VersionNotice.parse("2.1"))
        assertNull(VersionNotice.parse("2.1.0-debug"))
        assertEquals(listOf(2, 1, 0), VersionNotice.parse("2.1.0-rc.3"))
        assertNull(VersionNotice.parse("2.1.0-rc"))
        assertNull(VersionNotice.parse(""))
        assertNull(VersionNotice.parse(null))
    }

    @Test fun sayingNothingWhenTheVersionsMatch() {
        assertNull(VersionNotice.mismatch("2.1.0", "2.1.0"))
        assertNull(VersionNotice.mismatch("2.1.0-rc.3", "2.1.0"))
    }

    @Test fun sayingNothingForALocalBuildWhoseVersionIsNotOne() {
        assertNull(VersionNotice.mismatch("dev", "2.1.0"))
        assertNull(VersionNotice.mismatch(null, ""))
    }

    @Test fun anOlderBridgeIsToldToUpdateTheBridge() {
        val text = VersionNotice.mismatch("2.1.0", "2.0.2")
        assertNotNull(text)
        assertTrue(text!!.contains("2.1.0") && text.contains("2.0.2"))
        assertTrue(text.contains("node bridge/bridge.js --update"))
    }

    @Test fun aNewerBridgeIsToldToUpdateTheApps() {
        val text = VersionNotice.mismatch("2.1.0", "2.2.0")
        assertNotNull(text)
        assertTrue(text!!.contains("Update the apps"))
    }

    @Test fun aBridgeThatReportsNoVersionIsOlder() {
        val text = VersionNotice.mismatch("2.1.0", "")
        assertNotNull(text)
        assertTrue(text!!.contains("did not report a version"))
    }

    @Test fun aReleaseInstallIsToldToRunTheUpdater() {
        val text = VersionNotice.mismatch("2.1.0", "2.0.2", "release")!!
        assertTrue(text.contains("node bridge/bridge.js --update"))
        assertTrue(!text.contains("git pull"))
    }

    @Test fun aGitCheckoutIsToldToUseGitNotTheUpdater() {
        val text = VersionNotice.mismatch("2.1.0", "2.0.2", "git")!!
        assertTrue(text.contains("git pull"))
        assertTrue(!text.contains("--update"))
    }

    @Test fun aGitCheckoutAheadOfTheAppIsNotToldToUpdateTheApps() {
        // main's VERSION is the next release in the making: no apps of it exist yet.
        assertNull(VersionNotice.mismatch("2.1.0", "2.2.0", "git"))
        assertTrue(VersionNotice.mismatch("2.1.0", "2.2.0", "release")!!.contains("Update the apps"))
    }

    @Test fun aBridgeThatDoesNotSayItsChannelGetsBothWays() {
        val text = VersionNotice.mismatch("2.1.0", "2.0.2", "")!!
        assertTrue(text.contains("--update") && text.contains("git pull"))
    }

    @Test fun patchNumbersCountAsTenNotAsText() {
        // 2.1.10 is newer than 2.1.9 (a text comparison would say the opposite).
        assertTrue(VersionNotice.mismatch("2.1.10", "2.1.9")!!.contains("bridge.js --update"))
        assertTrue(VersionNotice.mismatch("2.1.9", "2.1.10")!!.contains("Update the apps"))
    }
}

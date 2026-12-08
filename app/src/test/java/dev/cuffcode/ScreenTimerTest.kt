package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Conversation mode's Screen timeout, as counted by the app: restarted by interaction and activity, ended by the gesture. */
class ScreenTimerTest {
    @Test fun eachSettingHoldsForThatLong() {
        for (seconds in SCREEN_TIMEOUTS.filter { it > 0 }) {
            val t = ScreenTimer(seconds * 1000L)
            t.restart(1_000)
            assertTrue("$seconds s: lit just before", t.keepOn(1_000 + seconds * 1000L - 1))
            assertFalse("$seconds s: let go at the end", t.keepOn(1_000 + seconds * 1000L))
            assertEquals(seconds * 1000L, t.leftMs(1_000))
        }
        assertEquals(listOf(0, 15, 30, 60, 120), SCREEN_TIMEOUTS)
    }

    @Test fun theWatchsOwnTimeoutHoldsNothing() {
        val t = ScreenTimer(0)
        t.restart(1_000)
        assertFalse(t.keepOn(1_000))
        assertEquals(-1L, t.leftMs(1_000))
    }

    @Test fun nothingIsHeldBeforeAnyActivity() {
        val t = ScreenTimer(30_000)
        assertFalse(t.keepOn(0))
        assertFalse(t.keepOn(5_000))
    }

    @Test fun aTouchOrNewActivityStartsTheCountAgain() {
        val t = ScreenTimer(15_000)
        t.restart(0)
        t.restart(10_000) // a touch, the crown, a reply starting to be read, the microphone opening
        assertTrue("still lit past the first count", t.keepOn(20_000))
        assertEquals(5_000L, t.leftMs(20_000))
        assertFalse(t.keepOn(25_000))
    }

    @Test fun expiryLetsGo() {
        val t = ScreenTimer(30_000)
        t.restart(0)
        assertTrue(t.keepOn(29_999))
        assertFalse(t.keepOn(30_000))
        assertEquals(-1L, t.leftMs(30_000))
    }

    @Test fun theGestureEndsTheCount() {
        val t = ScreenTimer(120_000)
        t.restart(0)
        t.end()
        assertFalse(t.keepOn(1))
        assertEquals(-1L, t.leftMs(1))
    }

    @Test fun pausedSendingHoldsWhateverTheCount() {
        // The exception: sending by itself paused keeps the screen lit, even with the watch's own timeout, past
        // the count and after the gesture.
        for (ms in listOf(0L, 15_000L)) {
            val t = ScreenTimer(ms)
            t.pinned = true
            t.restart(0)
            t.end()
            assertTrue(t.keepOn(10 * 60_000))
            assertEquals(-1L, t.leftMs(0))
            t.pinned = false
            assertFalse(t.keepOn(10 * 60_000))
        }
    }

    @Test fun labels() {
        assertEquals(listOf("Watch's own", "15 seconds", "30 seconds", "1 minute", "2 minutes"), SCREEN_TIMEOUTS.map { screenTimeoutLabel(it) })
    }
}

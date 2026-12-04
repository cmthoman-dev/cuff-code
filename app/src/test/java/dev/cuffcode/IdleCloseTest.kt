package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The dictation the watch opens by itself closes when nothing was said, but never before the PC has
 * had its say on what the microphone heard. The bugs these pin (mic log, a dimmed watch): with the
 * upload stalled the PC's first answer came about 6 s after the speech, the close at exactly 10 s
 * came first, and a message that was really spoken went nowhere.
 */
class IdleCloseTest {
    private var now = 5_000_000L

    /** One look at the state [totalMs] into the recording. */
    private fun due(
        c: IdleClose, totalMs: Int, heard: Boolean = false, sawSound: Boolean = false, linked: Boolean = true,
        unsentMs: Int = 0, lastSoundMs: Int = -1, coveredMs: Int = totalMs,
    ): Boolean {
        now += 100
        return c.due(now, totalMs, heard, sawSound, linked, unsentMs, totalMs, lastSoundMs, coveredMs)
    }

    /** Looks every 100 ms from [from] to [to]; the first ms it would close, or -1. */
    private fun firstClose(c: IdleClose, from: Int, to: Int, state: (Int) -> Boolean): Int {
        var t = from
        while (t <= to) { if (state(t)) return t; t += 100 }
        return -1
    }

    @Test fun aQuietRoomClosesAtTenSeconds() {
        val c = IdleClose()
        val at = firstClose(c, 0, 20_000) { due(c, it) }
        assertTrue("closed about 10 s in, was $at", at in 10_000..11_000)
    }

    @Test fun neverClosesOnWhatWasHeard() {
        val c = IdleClose()
        assertEquals(-1, firstClose(c, 0, 60_000) { due(c, it, heard = true, sawSound = true) })
    }

    @Test fun soundTheMicHeardHoldsTheCloseUntilThePcHasReadPastIt() {
        // "Yes, go ahead" at 1 to 3 s; the PC has read only 1.5 s of it by 10 s (the upload stalled).
        val c = IdleClose()
        var covered = 1_500
        val early = firstClose(c, 0, 12_000) { due(c, it, sawSound = true, lastSoundMs = 3_000, coveredMs = covered.coerceAtMost(it)) }
        assertEquals("still waiting for the PC", -1, early)
        // The PC reads on and says it was you: heard, so no close at all.
        assertFalse(due(c, 12_500, heard = true, sawSound = true, lastSoundMs = 3_000, coveredMs = 12_000))
    }

    @Test fun soundThePcSaysWasNotYouClosesOnceItHasRead() {
        val c = IdleClose()
        val at = firstClose(c, 0, 20_000) { due(c, it, sawSound = true, lastSoundMs = 3_000, coveredMs = if (it < 13_000) 2_000 else it) }
        assertTrue("closed just after the PC caught up, was $at", at in 13_000..14_000)
    }

    @Test fun audioNotYetSentHoldsIt() {
        val c = IdleClose()
        assertEquals(-1, firstClose(c, 0, 14_000) { due(c, it, unsentMs = 4_000) })
        val at = firstClose(c, 14_100, 20_000) { due(c, it, unsentMs = 0) }
        assertTrue("then closes", at in 14_100..15_200)
    }

    @Test fun aChannelThatNeverOpenedHoldsItToTheCapOnly() {
        val c = IdleClose()
        assertEquals(-1, firstClose(c, 0, IdleClose.CAP_MS - 100) { due(c, it, linked = false, coveredMs = -1) })
        assertTrue(due(c, IdleClose.CAP_MS, linked = false, coveredMs = -1))
    }

    @Test fun aPcThatHasReadLessThanTheAudioHoldsItEvenInQuiet() {
        val c = IdleClose()
        assertEquals(-1, firstClose(c, 0, 16_000) { due(c, it, coveredMs = 4_000) })
    }

    @Test fun aPcThatReadsToWithinItsHeldBackBlockCountsAsUpToDate() {
        val c = IdleClose()
        val at = firstClose(c, 0, 20_000) { due(c, it, coveredMs = it - 1_000) }
        assertTrue("closed about 10 s in, was $at", at in 10_000..11_000)
    }

    @Test fun anOlderServerIsGivenAFixedWaitAfterTheLastSound() {
        val c = IdleClose()
        val at = firstClose(c, 0, 20_000) { due(c, it, sawSound = true, lastSoundMs = 9_000, coveredMs = -1) }
        assertTrue("closed 4 s after the last sound, was $at", at in 13_000..14_000)
    }

    @Test fun neverPastTheCapWhateverThePcSays() {
        val c = IdleClose()
        assertTrue(due(c, IdleClose.CAP_MS, sawSound = true, lastSoundMs = 24_000, coveredMs = 1_000, unsentMs = 90_000))
    }

    @Test fun theVerdictOnTheLastBlockGetsAMomentBeforeTheClose() {
        val c = IdleClose()
        assertFalse("the moment it caught up", due(c, 10_500, sawSound = true, lastSoundMs = 9_000, coveredMs = 9_500))
        assertTrue("a moment later", firstClose(c, 10_600, 12_000) { due(c, it, sawSound = true, lastSoundMs = 9_000, coveredMs = it) } >= 0)
    }
}

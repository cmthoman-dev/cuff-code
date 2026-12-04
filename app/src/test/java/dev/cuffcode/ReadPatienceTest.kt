package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/** How long a reading keeps asking for its next piece when requests fail (see [ReadPatience]). */
class ReadPatienceTest {
    @Test
    fun aShortBreakIsWaitedOutWithGrowingPauses() {
        val p = ReadPatience(giveUpMs = 12_000)
        assertEquals(300L, p.failed(1_000))
        assertEquals(600L, p.failed(1_400))
        assertEquals(900L, p.failed(2_100))
        assertEquals(1_200L, p.failed(3_100))
        // The pause stops growing at two seconds.
        repeat(3) { p.failed(4_000) }
        assertEquals(2_000L, p.failed(5_000))
    }

    @Test
    fun aBreakThatLastsHandsOver() {
        val p = ReadPatience(giveUpMs = 12_000)
        assertNotNull(p.failed(1_000))
        assertNotNull(p.failed(12_900)) // 11.9 s after the first failure: still asking
        assertNull(p.failed(13_000)) // 12 s: the watch's own voice takes over
    }

    @Test
    fun aReadThatWorksStartsTheCountAgain() {
        val p = ReadPatience(giveUpMs = 12_000)
        p.failed(1_000)
        p.failed(11_000)
        p.worked()
        assertEquals(0, p.tries)
        // A new break, long after the first: counted from its own first failure.
        assertEquals(300L, p.failed(30_000))
        assertNotNull(p.failed(41_000))
        assertNull(p.failed(42_000))
    }

    @Test
    fun theOldRuleGaveUpAfterAboutASecondAndAHalf() {
        // Three failures in a row within two seconds used to end the computer's voice mid-sentence:
        // now they are waited out.
        val p = ReadPatience()
        assertNotNull(p.failed(0))
        assertNotNull(p.failed(500))
        assertNotNull(p.failed(1_500))
        assertNotNull(p.failed(2_500))
    }
}

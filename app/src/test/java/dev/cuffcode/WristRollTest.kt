package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import kotlin.math.cos
import kotlin.math.sin

/** The wrist-roll dim gesture, from gravity on the watch's axes: face down past the threshold, held briefly. */
class WristRollTest {
    private val g = 9.81f

    /** Gravity with the screen [deg] degrees from facing straight up (0 up, 90 on its edge, 180 straight down). */
    private fun WristRoll.at(deg: Double, now: Long): WristRoll.Turn? {
        val a = Math.toRadians(deg)
        return feed(0f, (g * sin(a)).toFloat(), (g * cos(a)).toFloat(), now)
    }

    /** Fed every 60 ms (the sensor's UI rate) at [deg] from [from] for [ms]; the turns it said. */
    private fun WristRoll.hold(deg: Double, from: Long, ms: Long): List<WristRoll.Turn> =
        (from..from + ms step 60).mapNotNull { at(deg, it) }

    @Test fun rolledFaceDownAndHeldDims() {
        val r = WristRoll()
        assertNull(r.at(10.0, 0)) // looking at it
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(170.0, 100, WristRoll.HOLD_MS - 60))
        assertEquals(WristRoll.Turn.ROLLED, r.at(170.0, 100 + WristRoll.HOLD_MS))
    }

    @Test fun onlyOncePerRoll() {
        val r = WristRoll()
        r.at(0.0, 0)
        assertEquals(listOf(WristRoll.Turn.ROLLED), r.hold(180.0, 100, 3_000))
    }

    @Test fun aBriefPassThroughDoesNotDim() {
        val r = WristRoll()
        r.at(0.0, 0)
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(175.0, 100, WristRoll.HOLD_MS - 100))
        assertNull(r.at(90.0, 100 + WristRoll.HOLD_MS - 40)) // back on its edge: the hold starts over
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(175.0, 100 + WristRoll.HOLD_MS, WristRoll.HOLD_MS - 100))
    }

    @Test fun theThreshold() {
        // -0.75 of gravity along the screen's axis: about 139 degrees from facing up.
        val past = Math.toDegrees(kotlin.math.acos(WristRoll.FACE_DOWN.toDouble())) + 2
        val short = past - 4
        val r = WristRoll()
        r.at(0.0, 0)
        assertEquals("short of it: on its edge or tilted while typing", emptyList<WristRoll.Turn>(), r.hold(short, 100, 2_000))
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(120.0, 2_200, 2_000))
        assertEquals(listOf(WristRoll.Turn.ROLLED), r.hold(past, 4_400, 2_000))
        assertEquals(-0.75f, WristRoll.FACE_DOWN)
        assertEquals(400L, WristRoll.HOLD_MS)
    }

    @Test fun alreadyFaceDownWhenItStartsDoesNotDim() {
        // Lying back with the watch held overhead: never seen facing up, so it isn't a roll.
        val r = WristRoll()
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(180.0, 0, 3_000))
    }

    @Test fun raisingAgainAfterARollSaysSoAndRearms() {
        val r = WristRoll()
        r.at(0.0, 0)
        assertEquals(listOf(WristRoll.Turn.ROLLED), r.hold(180.0, 100, 1_000))
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(100.0, 1_200, 500)) // on the way up
        assertEquals(WristRoll.Turn.RAISED, r.at(20.0, 1_800))
        assertNull("raised only once", r.at(20.0, 1_900))
        assertEquals(listOf(WristRoll.Turn.ROLLED), r.hold(180.0, 2_000, 1_000))
    }

    @Test fun raisingWithoutARollSaysNothing() {
        val r = WristRoll()
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(0.0, 0, 1_000))
    }

    @Test fun noReadingOfGravitySaysNothing() {
        val r = WristRoll()
        r.at(0.0, 0)
        assertEquals(emptyList<WristRoll.Turn>(), (100L..2_000L step 60).mapNotNull { r.feed(0f, 0f, -1f, it) })
    }

    @Test fun resetNeedsFaceUpAgain() {
        val r = WristRoll()
        r.at(0.0, 0)
        r.reset()
        assertEquals(emptyList<WristRoll.Turn>(), r.hold(180.0, 100, 1_000))
    }
}

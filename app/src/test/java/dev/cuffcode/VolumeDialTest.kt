package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The dial as a volume knob while a reply is read aloud (see VolumeDial). */
class VolumeDialTest {
    private val step = 64f

    @Test fun oneDetentIsOneStepClockwiseLouder() {
        val dial = VolumeDial(step)
        assertEquals(6, dial.turn(step, 5, 0, 15))
        assertEquals(5, dial.turn(-step, 6, 0, 15))
    }

    @Test fun aSlowTurnAddsUp() {
        val dial = VolumeDial(step)
        var level = 5
        repeat(3) { level = dial.turn(step / 4, level, 0, 15) }
        assertEquals("three quarters of a detent: not yet", 5, level)
        level = dial.turn(step / 4, level, 0, 15)
        assertEquals(6, level)
    }

    @Test fun aFastTurnMovesAsFarAsItTurnedNoFurther() {
        val dial = VolumeDial(step)
        assertEquals(8, dial.turn(step * 3.5f, 5, 0, 15))
        // The half step left over counts toward the next.
        assertEquals(9, dial.turn(step / 2, 8, 0, 15))
    }

    @Test fun itStopsAtTheLoudestAndTheQuietest() {
        val dial = VolumeDial(step)
        assertEquals(15, dial.turn(step * 40, 13, 0, 15))
        // Turned past the end: turning back answers at once, not after undoing the extra.
        assertEquals(14, dial.turn(-step, 15, 0, 15))
        assertEquals(1, dial.turn(-step * 40, 14, 1, 15))
        assertEquals(2, dial.turn(step, 1, 1, 15))
    }

    @Test fun aLeftoverAtTheEndIsDropped() {
        val dial = VolumeDial(step)
        assertEquals(15, dial.turn(step * 1.9f, 14, 0, 15))
        assertEquals(14, dial.turn(-step, 15, 0, 15))
    }

    @Test fun resetForgetsAPartTurn() {
        val dial = VolumeDial(step)
        dial.turn(step * 0.9f, 5, 0, 15)
        dial.reset()
        assertEquals(5, dial.turn(step * 0.2f, 5, 0, 15))
    }

    @Test fun nothingToChangeOnAStreamWithOneLevel() {
        assertEquals(3, VolumeDial(step).turn(step * 5, 3, 3, 3))
        assertEquals(0, VolumeDial(0f).turn(step, 0, 0, 15))
    }

    @Test fun onlyWhileReadingAndNotDimmed() {
        assertTrue(VolumeDial.applies(reading = true, ambient = false))
        assertFalse(VolumeDial.applies(reading = false, ambient = false))
        assertFalse(VolumeDial.applies(reading = true, ambient = true))
    }
}

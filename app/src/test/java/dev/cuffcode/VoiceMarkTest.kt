package dev.cuffcode

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Test

/** The sign of conversation mode beside the Reply label: the same bars, full strength when on and dimmed when off. */
class VoiceMarkTest {
    private val base = Color(0xFF112233)

    @Test fun onIsTheLabelsColourAndOffIsTheSameColourDimmed() {
        assertEquals(base, VoiceMarks.color(base, true))
        val off = VoiceMarks.color(base, false)
        assertNotEquals(base, off)
        assertEquals(0.55f, off.alpha, 0.001f)
        assertEquals(base.red, off.red, 0.001f)
    }

    @Test fun fourBarsOfVaryingHeightFitInTheIcon() {
        assertEquals(4, VoiceMarks.BARS.size)
        assertEquals(1f, VoiceMarks.BARS.max(), 0f)
        assertEquals(true, VoiceMarks.BARS.distinct().size == 4)
        assertEquals(true, VoiceMarks.BARS.all { it in 0.3f..1f })
    }
}

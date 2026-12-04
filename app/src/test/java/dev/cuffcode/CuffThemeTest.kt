package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The colour schemes: which one is chosen and kept, and that each reads well on the watch. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class CuffThemeTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    private fun luminance(argb: Long): Double {
        fun lin(v: Int): Double = (v / 255.0).let { if (it <= 0.03928) it / 12.92 else Math.pow((it + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin(((argb shr 16) and 0xFF).toInt()) + 0.7152 * lin(((argb shr 8) and 0xFF).toInt()) + 0.0722 * lin((argb and 0xFF).toInt())
    }

    /** WCAG contrast ratio of two colours. */
    private fun contrast(a: Long, b: Long): Double {
        val (hi, lo) = luminance(a).let { x -> luminance(b).let { y -> if (x > y) x to y else y to x } }
        return (hi + 0.05) / (lo + 0.05)
    }

    @Test fun clayIsTheDefaultAndNothingIsSavedYet() {
        assertSame(CuffThemes.CLAY, CuffThemes.default)
        assertEquals(listOf("Clay", "Indigo", "Amber", "Mint", "Rose", "Mono"), CuffThemes.all.map { it.name })
        assertEquals("clay", Settings(context).theme)
    }

    @Test fun theChosenSchemeIsKeptAndSelectsItsColours() {
        Settings(context).theme = "amber"
        // Another Settings (as after the app is closed and opened again) reads it back.
        val kept = Settings(context).theme
        assertEquals("amber", kept)
        assertSame(CuffThemes.AMBER, CuffThemes.byId(kept))
        assertEquals(androidx.compose.ui.graphics.Color(CuffThemes.AMBER.accent), CuffThemes.byId(kept).colors.primary)
        Settings(context).theme = "mint"
        assertSame(CuffThemes.MINT, CuffThemes.byId(Settings(context).theme))
        Settings(context).theme = "rose"
        assertSame(CuffThemes.ROSE, CuffThemes.byId(Settings(context).theme))
        Settings(context).theme = "mono"
        assertSame(CuffThemes.MONO, CuffThemes.byId(Settings(context).theme))
        Settings(context).theme = "clay"
        assertSame(CuffThemes.CLAY, CuffThemes.byId(Settings(context).theme))
        assertEquals(listOf("clay", "indigo", "amber", "mint", "rose", "mono"), CuffThemes.all.map { it.id })
    }

    @Test fun anUnknownSchemeIsTheDefault() {
        Settings(context).theme = "teal"
        assertEquals("clay", Settings(context).theme)
        assertSame(CuffThemes.default, CuffThemes.byId("no such scheme"))
        assertSame(CuffThemes.default, CuffThemes.byId(null))
    }

    @Test fun theTileFollowsTheScheme() {
        for (s in CuffThemes.all) {
            assertEquals(s.accent.toInt(), s.tileColors.primary)
            assertEquals(s.onAccent.toInt(), s.tileColors.onPrimary)
            assertEquals(s.surface.toInt(), s.tileColors.surface)
        }
        assertTrue(CuffThemes.all.map { it.tileColors.primary }.toSet().size == CuffThemes.all.size)
    }

    @Test fun everyPairOfTextAndColourIsReadable() {
        for (s in CuffThemes.all) {
            val label = s.name
            assertTrue("$label: dark text on the accent", contrast(s.onAccent, s.accent) >= 4.5)
            assertTrue("$label: dark text on the deep accent", contrast(s.onAccent, s.accentDeep) >= 4.5)
            assertTrue("$label: accent text on black", contrast(s.accent, 0xFF000000) >= 4.5)
            assertTrue("$label: accent text on the surface", contrast(s.accent, s.surface) >= 4.5)
            assertTrue("$label: light accent text on the surface", contrast(s.accentLight, s.surface) >= 4.5)
            assertTrue("$label: white text on the surface", contrast(0xFFFFFFFF, s.surface) >= 4.5)
            assertTrue("$label: the rings' warning is not read as the accent", s.warn != s.accent && contrast(s.warn, s.accent) > 1.2)
            assertTrue("$label: the rings' alert shows on black", contrast(s.alert, 0xFF000000) >= 3.0)
        }
    }

    private fun hue(argb: Long): Double {
        val hsv = FloatArray(3)
        android.graphics.Color.colorToHSV(argb.toInt(), hsv)
        return hsv[0].toDouble()
    }

    private fun saturation(argb: Long): Double {
        val hsv = FloatArray(3)
        android.graphics.Color.colorToHSV(argb.toInt(), hsv)
        return hsv[1].toDouble()
    }

    /** The rings' warning and alert colours must tell apart from a coloured accent (a greyscale one has no hue to confuse). */
    @Test fun theRingsWarningsAreNotTheAccentsHue() {
        fun apart(a: Long, b: Long): Double = Math.abs(hue(a) - hue(b)).let { minOf(it, 360 - it) }
        for (s in CuffThemes.all) {
            if (saturation(s.accent) < 0.1) continue
            assertTrue("${s.name}: the warning's hue is near the accent's", apart(s.warn, s.accent) >= 25)
            assertTrue("${s.name}: the alert's hue is near the accent's", apart(s.alert, s.accent) >= 25)
        }
        // The greyscale scheme keeps the usual amber and red.
        assertEquals(0xFFF5A524, CuffThemes.MONO.warn)
        assertEquals(0xFFE5484D, CuffThemes.MONO.alert)
        // Clay: gold and crimson, both clear of the orange (and of each other).
        assertEquals(0xFFFFD23F, CuffThemes.CLAY.warn)
        assertTrue(contrast(CuffThemes.CLAY.warn, CuffThemes.CLAY.accent) > 1.3)
        assertTrue(apart(CuffThemes.CLAY.warn, CuffThemes.CLAY.alert) >= 25)
        // Rose: gold and orange-red, not amber and red beside the pink, and told apart from each other.
        assertTrue(contrast(CuffThemes.ROSE.warn, CuffThemes.ROSE.accent) > 1.3)
        assertTrue(apart(CuffThemes.ROSE.warn, CuffThemes.ROSE.alert) >= 25)
    }

    @Test fun noSchemeUsesTheOldTealOrSlateColours() {
        // The teal and slate the app used before.
        val banned = setOf(rgb(43, 179, 163), rgb(27, 36, 48), rgb(38, 50, 68), rgb(13, 122, 111))
        for (s in CuffThemes.all) {
            for (c in listOf(s.accent, s.accentDeep, s.accentLight, s.onAccent, s.surface, s.warn, s.alert)) {
                assertTrue("${s.name} uses a colour it should not", c !in banned)
            }
        }
    }

    private fun rgb(r: Int, g: Int, b: Int) = 0xFF000000L or (r.toLong() shl 16) or (g.toLong() shl 8) or b.toLong()
}

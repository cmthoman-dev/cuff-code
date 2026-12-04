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

    @Test fun indigoIsTheDefaultAndNothingIsSavedYet() {
        assertSame(CuffThemes.INDIGO, CuffThemes.default)
        assertEquals(listOf("Indigo", "Amber", "Mint"), CuffThemes.all.map { it.name })
        assertEquals("indigo", Settings(context).theme)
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
    }

    @Test fun anUnknownSchemeIsTheDefault() {
        Settings(context).theme = "teal"
        assertEquals("indigo", Settings(context).theme)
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

    @Test fun noSchemeUsesTheOldTealOrSlateOrAnthropicColours() {
        fun rgb(r: Int, g: Int, b: Int) = 0xFF000000L or (r.toLong() shl 16) or (g.toLong() shl 8) or b.toLong()
        // The teal and slate the app used before, and Anthropic's orange and near-black.
        val banned = setOf(rgb(43, 179, 163), rgb(27, 36, 48), rgb(38, 50, 68), rgb(13, 122, 111), rgb(217, 119, 87), rgb(20, 20, 19))
        for (s in CuffThemes.all) {
            for (c in listOf(s.accent, s.accentDeep, s.accentLight, s.onAccent, s.surface, s.warn, s.alert)) {
                assertTrue("${s.name} uses a colour it should not", c !in banned)
            }
        }
    }
}

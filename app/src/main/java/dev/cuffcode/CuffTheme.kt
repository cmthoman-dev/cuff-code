package dev.cuffcode

import androidx.compose.ui.graphics.Color
import androidx.wear.compose.material.Colors

/**
 * Cuff Code's colours: a teal accent on dark slate. The background stays black (it saves power on an OLED
 * watch); slate is for raised surfaces. Text on the teal is dark, since white on it is hard to read.
 */
object CuffPalette {
    const val TEAL = 0xFF2BB3A3
    const val TEAL_DEEP = 0xFF1F8A7E
    const val TEAL_LIGHT = 0xFF7ADBCF
    const val SLATE = 0xFF1B2430
    const val SLATE_RAISED = 0xFF263244
    const val ON_TEAL = 0xFF0F1720
}

val CuffColors = Colors(
    primary = Color(CuffPalette.TEAL),
    primaryVariant = Color(CuffPalette.TEAL_DEEP),
    secondary = Color(CuffPalette.TEAL_LIGHT),
    secondaryVariant = Color(CuffPalette.TEAL),
    surface = Color(CuffPalette.SLATE_RAISED),
    onPrimary = Color(CuffPalette.ON_TEAL),
    onSecondary = Color(CuffPalette.ON_TEAL),
)

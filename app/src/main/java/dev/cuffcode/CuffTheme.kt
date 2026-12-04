package dev.cuffcode

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.wear.compose.material.Colors

/**
 * One of Cuff Code's colour schemes: an accent for buttons and highlights, a lighter and a deeper shade
 * of it, the dark text that goes on it, a raised surface for bubbles and cards, and the two colours the
 * usage rings turn at 75% and 90%. The background stays black in every scheme (it saves power on an OLED
 * watch). Text on the accent is dark, since the accents are light; every pair of text and colour is at
 * least 4.5:1 (see CuffThemeTest).
 */
class CuffScheme(
    val id: String,
    val name: String,
    val accent: Long,
    val accentDeep: Long,
    val accentLight: Long,
    val onAccent: Long,
    val surface: Long,
    /** The rings at 75% and over: not the accent's own colour, or the warning would not show. */
    val warn: Long = 0xFFF5A524,
    /** The rings at 90% and over. */
    val alert: Long = 0xFFE5484D,
) {
    val colors = Colors(
        primary = Color(accent),
        primaryVariant = Color(accentDeep),
        secondary = Color(accentLight),
        secondaryVariant = Color(accent),
        surface = Color(surface),
        onPrimary = Color(onAccent),
        onSecondary = Color(onAccent),
    )

    /** The tile's colours (the tile is drawn by ProtoLayout, not Compose): chip, its text, chip surface, text. */
    val tileColors = androidx.wear.protolayout.material.Colors(accent.toInt(), onAccent.toInt(), surface.toInt(), 0xFFE6ECF2.toInt())
}

/** The colour schemes to choose from in Settings, and the one in use. */
object CuffThemes {
    /** Soft indigo on deep navy. The default. */
    val INDIGO = CuffScheme(
        id = "indigo", name = "Indigo",
        accent = 0xFF8C9EFF, accentDeep = 0xFF6B7BE8, accentLight = 0xFFC0C8FF,
        onAccent = 0xFF0D1235, surface = 0xFF1C2342,
    )

    /** Warm golden amber on charcoal. The rings warn in rose, since amber is the accent here. */
    val AMBER = CuffScheme(
        id = "amber", name = "Amber",
        accent = 0xFFF2B33D, accentDeep = 0xFFB7821A, accentLight = 0xFFFFD98A,
        onAccent = 0xFF1E1500, surface = 0xFF2A2723,
        warn = 0xFFFF8585,
    )

    /** Fresh mint green on graphite. */
    val MINT = CuffScheme(
        id = "mint", name = "Mint",
        accent = 0xFF5BE08F, accentDeep = 0xFF2FA866, accentLight = 0xFFA8F2C6,
        onAccent = 0xFF04210F, surface = 0xFF232927,
    )

    val all = listOf(INDIGO, AMBER, MINT)
    val default = INDIGO

    /** The scheme with this [id], or the default for one that is not (or no longer) known. */
    fun byId(id: String?): CuffScheme = all.firstOrNull { it.id == id } ?: default

    /** The scheme in use. A state, so changing it redraws every screen that is showing. */
    var current by mutableStateOf(default)
}

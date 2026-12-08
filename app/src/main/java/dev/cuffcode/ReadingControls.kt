package dev.cuffcode

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material.MaterialTheme

/** The three reading controls, left to right, and what each says to a screen reader. */
enum class ReadingButton(val label: String) { PREVIOUS("Previous message"), TOGGLE("Pause reading"), NEXT("Next message") }

/** What a reading control's description is, given whether the reading is paused. */
fun readingLabel(button: ReadingButton, paused: Boolean) =
    if (button == ReadingButton.TOGGLE && paused) "Resume reading" else button.label

/**
 * The reading controls on a chat while a reply is read aloud (or paused): previous, pause or resume, and next,
 * small round buttons in a row just above Reply, like the dictation screen's bottom row. Reply stays where it is.
 * They go when the reading ends. They act on the reader as a headset's media keys do (the same player state).
 */
@Composable
fun BoxScope.ReadingControls(reader: Reader) {
    if (!reader.reading) return
    val paused = reader.paused
    val inset = LocalEdgeInset.current
    // Shaded behind, as a pinned button is, so the chat scrolling under the row doesn't show through it.
    val solid = MaterialTheme.colors.background
    Box(
        Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(READING_ROW_BOTTOM + 58.dp + inset)
            .background(Brush.verticalGradient(0f to Color.Transparent, 0.35f to solid)),
    )
    Row(
        Modifier.align(Alignment.BottomCenter).padding(bottom = READING_ROW_BOTTOM + inset),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        for (button in ReadingButton.entries) {
            val primary = button == ReadingButton.TOGGLE
            Box(
                Modifier.size(if (primary) 38.dp else 34.dp).clip(CircleShape)
                    .background(if (primary) MaterialTheme.colors.primary else MaterialTheme.colors.surface)
                    .clickable(onClickLabel = readingLabel(button, paused), role = Role.Button) { press(reader, button) }
                    .semantics { contentDescription = readingLabel(button, paused) },
                contentAlignment = Alignment.Center,
            ) {
                ReadingIcon(button, paused, if (primary) MaterialTheme.colors.onPrimary else MaterialTheme.colors.onSurface, 14.dp)
            }
        }
    }
}

/**
 * The same controls on the dimmed chat (see [DimmedChat]): thin grey outlines on black, no fill, inside the edge
 * for the burn-in shift. Each touch target is 48 dp tall.
 */
@Composable
fun DimmedReadingControls(reader: Reader, modifier: Modifier) {
    val paused = reader.paused
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
        for (button in ReadingButton.entries) {
            Box(
                Modifier.size(48.dp).pointerInput(button) {
                    detectTapGestures {
                        android.util.Log.d(Dimmed.TAG, "tap target=${button.name.lowercase()} ambient=${Showing.ambient}")
                        press(reader, button)
                    }
                }.semantics { contentDescription = readingLabel(button, paused); role = Role.Button },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(30.dp).border(1.dp, Color(0xFF5A5A5A), CircleShape), contentAlignment = Alignment.Center) {
                    ReadingIcon(button, paused, Color(0xFFB4B4B4), 11.dp)
                }
            }
        }
    }
}

private fun press(reader: Reader, button: ReadingButton) = when (button) {
    ReadingButton.PREVIOUS -> reader.previous()
    ReadingButton.TOGGLE -> reader.togglePause()
    ReadingButton.NEXT -> reader.next()
}

/** The control's sign, drawn (a font's media symbols can come out as colour emoji): bars and triangles. */
@Composable
private fun ReadingIcon(button: ReadingButton, paused: Boolean, color: Color, size: Dp) {
    Canvas(Modifier.size(size)) {
        when (button) {
            ReadingButton.TOGGLE -> if (paused) play(color, 0f, this.size.width) else {
                val bar = this.size.width * 0.32f
                drawRect(color, Offset(this.size.width * 0.1f, 0f), Size(bar, this.size.height))
                drawRect(color, Offset(this.size.width * 0.9f - bar, 0f), Size(bar, this.size.height))
            }
            ReadingButton.NEXT -> {
                val bar = this.size.width * 0.16f
                play(color, 0f, this.size.width - bar)
                drawRect(color, Offset(this.size.width - bar, 0f), Size(bar, this.size.height))
            }
            ReadingButton.PREVIOUS -> {
                val bar = this.size.width * 0.16f
                drawRect(color, Offset.Zero, Size(bar, this.size.height))
                play(color, bar, this.size.width, left = true)
            }
        }
    }
}

/** A triangle from [from] to [to] across, pointing right (or [left]). */
private fun DrawScope.play(color: Color, from: Float, to: Float, left: Boolean = false) {
    val h = size.height
    val path = Path().apply {
        if (left) { moveTo(to, 0f); lineTo(to, h); lineTo(from, h / 2) }
        else { moveTo(from, 0f); lineTo(from, h); lineTo(to, h / 2) }
        close()
    }
    drawPath(path, color)
}

/** How far above the bezel the row of controls sits: clear of Reply and the page dots above it. */
private val READING_ROW_BOTTOM = 36.dp

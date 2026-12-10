package dev.cuffcode

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.wear.compose.material.Text
import kotlinx.coroutines.delay
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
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
 * The playback overlay of a chat in conversation mode: while a reply is read aloud or paused, a long press on the
 * conversation opens it over the chat (see [longPress]), with previous, pause or resume, and next. Nothing shows
 * until then, so the chat's layout never changes for it. It closes by itself [CLOSE_AFTER_MS] after it opened or
 * a button was last pressed, on a tap outside its buttons (that tap does nothing else), and when the reading ends.
 * The buttons act on the reader as a headset's media keys do (the same player state).
 */
object ReadingOverlay {
    const val CLOSE_AFTER_MS = 4_000L

    var open by mutableStateOf(false)
        private set

    /** Counts opening and button presses: each starts the time to close again. */
    var touched by mutableIntStateOf(0)
        private set

    /** Offered only in conversation mode, while a reply is read or paused. */
    fun offered(): Boolean = Voice.on && Voice.current?.reading == true

    /** A long press on the conversation: opens the overlay when it is offered. True when it took the press. */
    fun longPress(): Boolean {
        if (!offered()) return false
        open = true
        touched++
        return true
    }

    fun touch() { touched++ }

    /**
     * A control on the dimmed chat was pressed: the overlay opens under the dimmed screen, so that if the watch
     * lights its screen at the touch (most do), the lit chat comes back with the controls already up, to press
     * again (back another message, say) with no long press first. It closes by itself as ever.
     */
    fun pressedDimmed() { if (offered()) { open = true; touched++ } }

    fun close() { open = false }
}

/** A chat's long press: the playback overlay's while it is offered, else [otherwise] (hearing the chat from there). */
fun readingFirst(otherwise: () -> Unit): () -> Unit = { if (!ReadingOverlay.longPress()) otherwise() }

/**
 * Draws the playback overlay over the chat when open (see [ReadingOverlay]): the chat darkened, the status, and the
 * three buttons in the middle. Drawn under Reply, which stays reachable.
 */
@Composable
fun BoxScope.ReadingOverlayHost() {
    val reader = Voice.current
    val shown = ReadingOverlay.open && ReadingOverlay.offered() && reader != null
    // (Closed with the screen it was opened on, and when it is no longer offered.)
    DisposableEffect(Unit) { onDispose { ReadingOverlay.close() } }
    LaunchedEffect(shown) { if (!shown && ReadingOverlay.open) ReadingOverlay.close() }
    if (!shown || reader == null) return
    LaunchedEffect(ReadingOverlay.touched) {
        delay(ReadingOverlay.CLOSE_AFTER_MS)
        ReadingOverlay.close()
    }
    val paused = reader.paused
    // A tap outside the buttons closes it, and goes no further (the chat under it doesn't get it).
    Box(
        Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.78f))
            .pointerInput(Unit) { detectTapGestures { ReadingOverlay.close() } }
            .semantics { contentDescription = "Close the playback controls" },
    )
    Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
        Text(if (paused) "Paused" else "Reading", style = MaterialTheme.typography.caption1, color = MaterialTheme.colors.onSurface)
        Row(
            Modifier.padding(top = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            for (button in ReadingButton.entries) {
                val primary = button == ReadingButton.TOGGLE
                Box(
                    Modifier.size(if (primary) 48.dp else 42.dp).clip(CircleShape)
                        .background(if (primary) MaterialTheme.colors.primary else MaterialTheme.colors.surface)
                        .clickable(onClickLabel = readingLabel(button, paused), role = Role.Button) { ReadingOverlay.touch(); press(reader, button) }
                        .semantics { contentDescription = readingLabel(button, paused) },
                    contentAlignment = Alignment.Center,
                ) {
                    ReadingIcon(button, paused, if (primary) MaterialTheme.colors.onPrimary else MaterialTheme.colors.onSurface, if (primary) 17.dp else 15.dp)
                }
            }
        }
    }
}

/**
 * The same controls on the dimmed chat (see [DimmedChat]): thin grey outlines on black, no fill, inside the edge
 * for the burn-in shift. Each touch target is 48 dp tall.
 *
 * A control acts as the finger goes down, not when it lifts: a watch that lights its screen at a touch on the
 * dimmed screen takes the rest of that touch away (the app sees it cancelled, never lifted), and a control
 * that waited for a whole tap did nothing but light the screen. The lit chat then shows the playback controls
 * ([ReadingOverlay.pressedDimmed]).
 */
@Composable
fun DimmedReadingControls(reader: Reader, modifier: Modifier) {
    val paused = reader.paused
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(2.dp), verticalAlignment = Alignment.CenterVertically) {
        for (button in ReadingButton.entries) {
            Box(
                Modifier.size(48.dp).pointerInput(button) {
                    awaitEachGesture {
                        awaitFirstDown().consume()
                        android.util.Log.d(Dimmed.TAG, "down target=${button.name.lowercase()} ambient=${Showing.ambient}")
                        press(reader, button)
                        ReadingOverlay.pressedDimmed()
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

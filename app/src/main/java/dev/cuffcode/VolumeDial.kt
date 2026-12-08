package dev.cuffcode

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioManager
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material.MaterialTheme
import kotlinx.coroutines.delay

/** How replies read aloud are played: the computer's voice (its audio track) and the watch's speech engine alike. */
val READ_ALOUD_AUDIO: AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

/**
 * The dial (crown or bezel) as a volume knob while a reply is read aloud. Turns come as scroll pixels; [stepPixels]
 * of them (about one detent) make one volume step, clockwise louder. What is left over is kept for the next turn,
 * so a slow turn adds up and a fast one moves as many steps as it turned, no more. At the quietest or loudest the
 * leftover is dropped, so turning back answers at once. No Android in here: [turn] is given the level and gives
 * one back.
 */
class VolumeDial(private val stepPixels: Float) {
    private var left = 0f

    /** The new level after a turn of [pixels] (positive: clockwise) from [level], kept within [min]..[max]. */
    fun turn(pixels: Float, level: Int, min: Int, max: Int): Int {
        if (stepPixels <= 0f || max <= min) return level.coerceIn(min, maxOf(min, max))
        left += pixels
        val steps = (left / stepPixels).toInt() // toward zero: a part step waits for more
        left -= steps * stepPixels
        val wanted = level + steps
        val now = wanted.coerceIn(min, max)
        if (now != wanted || (now == max && left > 0) || (now == min && left < 0)) left = 0f
        return now
    }

    /** Starts afresh: a new turn after a while, or the reading ended. */
    fun reset() { left = 0f }

    companion object {
        /**
         * The dial changes the volume only while a reply is read aloud or paused, and not dimmed: the dimmed screen
         * is a drawing over the chat, and the watch may not hand it the dial at all (the emulated one doesn't).
         */
        fun applies(reading: Boolean, ambient: Boolean): Boolean = reading && !ambient
    }
}

/**
 * The reading's volume, as the dial changes it: the media stream [READ_ALOUD_AUDIO] plays on, on whatever the watch
 * plays it through (its speaker, or Bluetooth earbuds paired to it). The level shown at the screen's edge
 * ([VolumeArc]) follows each change.
 */
object ReadingVolume {
    /** The stream the reading plays on: asked of its audio attributes, not assumed. */
    val stream: Int get() = READ_ALOUD_AUDIO.volumeControlStream

    var level by mutableIntStateOf(0)
        private set
    var max by mutableIntStateOf(1)
        private set
    var min by mutableIntStateOf(0)
        private set

    /** Counts changes: each shows the arc again for [SHOWN_MS]. */
    var changed by mutableIntStateOf(0)
        private set
    var shown by mutableStateOf(false)
        private set

    const val SHOWN_MS = 1_000L

    private var dial: VolumeDial? = null

    /**
     * A turn of the dial of [pixels] scroll pixels while reading: changes the volume and shows it. Returns whether it
     * took the turn (false: not reading, so the dial scrolls as ever).
     */
    fun turn(context: Context, pixels: Float): Boolean {
        if (!VolumeDial.applies(Voice.current?.reading == true, Showing.ambient)) { dial?.reset(); return false }
        val audio = context.getSystemService(AudioManager::class.java) ?: return false
        val knob = dial ?: VolumeDial(android.view.ViewConfiguration.get(context).scaledVerticalScrollFactor).also { dial = it }
        val lo = if (android.os.Build.VERSION.SDK_INT >= 28) audio.getStreamMinVolume(stream) else 0
        val hi = audio.getStreamMaxVolume(stream)
        val was = audio.getStreamVolume(stream)
        val now = knob.turn(pixels, was, lo, hi)
        if (now != was) runCatching { audio.setStreamVolume(stream, now, 0) }
        show(audio.getStreamVolume(stream), lo, hi)
        return true
    }

    /** Shows [now] of [lo]..[hi] at the edge for a moment (also what the screen tests draw). */
    fun show(now: Int, lo: Int, hi: Int) {
        level = now; min = lo; max = hi
        shown = true
        changed++
    }

    fun hide() { shown = false }
}

/**
 * The reading's volume while the dial changes it: a thin arc along the right edge of the round screen, beside the
 * crown, filled from the bottom as far as the level goes. It fades a second after the last change and covers no text.
 */
@Composable
fun VolumeArc() {
    LaunchedEffect(ReadingVolume.changed) {
        if (!ReadingVolume.shown) return@LaunchedEffect
        delay(ReadingVolume.SHOWN_MS)
        ReadingVolume.hide()
    }
    val alpha by animateFloatAsState(if (ReadingVolume.shown) 1f else 0f, tween(if (ReadingVolume.shown) 120 else 400), label = "volume")
    if (alpha <= 0f) return
    val accent = MaterialTheme.colors.primary
    val track = MaterialTheme.colors.onSurface.copy(alpha = 0.3f)
    val backing = MaterialTheme.colors.background
    val span = ReadingVolume.max - ReadingVolume.min
    val share = if (span <= 0) 0f else ((ReadingVolume.level - ReadingVolume.min).toFloat() / span).coerceIn(0f, 1f)
    Canvas(Modifier.fillMaxSize()) {
        // Over the usage rings at the edge: a dark band first, so the level doesn't read as part of a ring.
        val band = 12.dp.toPx()
        val stroke = 5.dp.toPx()
        val r = size.minDimension / 2 - band / 2
        val topLeft = Offset(center.x - r, center.y - r)
        val box = Size(2 * r, 2 * r)
        // 70° of the right edge, centred on three o'clock; drawn from the bottom (35°) up (-35°).
        val sweep = 70f
        drawArc(backing.copy(alpha = alpha), sweep / 2 + 3f, -sweep - 6f, false, topLeft, box, style = Stroke(band, cap = StrokeCap.Round))
        drawArc(track.copy(alpha = track.alpha * alpha), sweep / 2, -sweep, false, topLeft, box, style = Stroke(stroke, cap = StrokeCap.Round))
        if (share > 0f) drawArc(accent.copy(alpha = alpha), sweep / 2, -sweep * share, false, topLeft, box, style = Stroke(stroke, cap = StrokeCap.Round))
    }
}

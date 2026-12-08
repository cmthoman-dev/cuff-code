package dev.cuffcode

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material.Text

/**
 * What a chat shows while the watch is dimmed in conversation mode: a status line and, when a question waits,
 * the question with its options, plain grey on black (see [DimmedChat]). The chat that is on screen keeps it current from its own
 * state (a flow on the state, not a redraw: a dimmed screen is hardly redrawn); it is null when
 * conversation mode is off or no chat is in front, and then the dimmed screen is the usual one. (Kept ready while the
 * screen is lit, so the first dimmed frame has it; it is only drawn, and read, when dimmed.)
 */
object Dimmed {
    /**
     * [said]: the question that waits, with its options (see [question]), or empty: a reply's words are not
     * shown dimmed. [onReply]: what the chat's own Reply button does in conversation mode (opens dictation, dimmed), for the dimmed
     * screen's Reply to call. Not part of [equals]: a new one never redraws the dimmed screen, it is only
     * swapped in (see [show]).
     */
    class Plain(val owner: Any, val title: String, val status: String, val said: String, var onReply: (() -> Unit)? = null) {
        override fun equals(other: Any?) = other is Plain && other.owner === owner && other.title == title && other.status == status && other.said == said
        override fun hashCode() = (title.hashCode() * 31 + status.hashCode()) * 31 + said.hashCode()
    }

    /**
     * The minute the dimmed screen's clock shows: bumped when the watch updates its ambient screen (about once
     * a minute, by itself: see MainActivity's ambient observer) and on entering ambient. No timer of its own.
     */
    var minute by mutableLongStateOf(System.currentTimeMillis() / 60_000)
        private set

    fun tick() { val now = System.currentTimeMillis() / 60_000; if (minute != now) minute = now }

    var plain by mutableStateOf<Plain?>(null)
        private set

    /**
     * [owner] (a chat) shows its status and, when it has stopped on a question, the question ([words]'s
     * second part, from [question]), or nothing ([words] null: it leaves the screen to the usual dimming).
     * The reply's words are not shown dimmed: only the status and a waiting question change what is
     * drawn, so the dimmed screen redraws as seldom as it can. Brighten the screen to read.
     */
    fun show(owner: Any, title: String, words: Pair<String, String>?, onReply: (() -> Unit)? = null) {
        if (words == null) release(owner)
        else Plain(owner, title, words.first, words.second, onReply).let { if (plain != it) plain = it else plain?.onReply = onReply }
    }

    const val TAG = "cuffcode:dim"

    /**
     * Brightens the screen, which takes the app out of ambient mode: nothing else happens (no reading, no
     * dictation). Where the watch delivers a touch to the app while it is dimmed instead of waking itself, this
     * is the wake. The lock is held a moment.
     */
    @Suppress("DEPRECATION") // ACQUIRE_CAUSES_WAKEUP: still the way for an app to turn the screen on
    fun brighten(context: android.content.Context) {
        runCatching {
            context.getSystemService(android.os.PowerManager::class.java)
                .newWakeLock(android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK or android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP, "cuffcode:dim")
                .acquire(3_000)
        }.onFailure { android.util.Log.e(TAG, "brighten", it) }
    }

    /** A chat that goes away takes only its own words with it: the next chat may already have set its own. */
    fun release(owner: Any) {
        if (plain?.owner === owner) plain = null
    }

    /**
     * A waiting question as the dimmed screen draws it, kept short: the first question and its options, a line
     * each (each cut at [LINE] characters (it wraps on the screen), at most [LINES] lines), and, where more questions wait, "+N more".
     * [text] is the question's lines as the chat has them (see [QuestionCards.dimmed]); questions apart are
     * separated by a blank line.
     */
    fun question(text: String): String {
        val blocks = text.split(Regex("\\n\\s*\\n")).map { b -> b.lines().map { it.trim() }.filter { it.isNotEmpty() } }.filter { it.isNotEmpty() }
        val first = blocks.firstOrNull() ?: return ""
        val lines = first.take(LINES).map { if (it.length > LINE) it.take(LINE - 1).trimEnd() + "…" else it }.toMutableList()
        if (first.size > LINES) lines[LINES - 1] = lines[LINES - 1].trimEnd('…') + "…"
        if (blocks.size > 1) lines += "+${blocks.size - 1} more"
        return lines.joinToString("\n")
    }

    const val LINE = 90
    const val LINES = 5
}

/**
 * The dimmed chat: black, a grey status line and, below it, a Reply button drawn as a thin grey
 * outline, well inside the edge for the burn-in shift; while a reply is read aloud, its reading controls
 * just above Reply (see [DimmedReadingControls]). No reply text, lists or motion: brighten the
 * screen (a touch or the crown) to read, and the full chat with its buttons is there. The same look as
 * the dictation screen's dimmed version.
 */
@Composable
fun DimmedChat(plain: Dimmed.Plain) {
    val context = androidx.compose.ui.platform.LocalContext.current
    // A touch anywhere but Reply brightens the screen to the normal chat and does nothing else. (This sits over
    // the chat, which is not drawn but still there: the touch must not reach it.)
    Box(
        Modifier.fillMaxSize().background(Color.Black).pointerInput(Unit) {
            detectTapGestures {
                android.util.Log.d(Dimmed.TAG, "tap target=screen ambient=${Showing.ambient}")
                Dimmed.brighten(context)
            }
        },
        contentAlignment = Alignment.Center,
    ) {
        // The time at the top and the chat's title under it, inside the margin the dimmed screen keeps for burn-in.
        // (The time follows the watch's own ambient update, once a minute: see Dimmed.minute.)
        val time = remember(Dimmed.minute) { android.text.format.DateFormat.getTimeFormat(context).format(java.util.Date()) }
        // Four rows evenly down the face (centres about 54 dp apart): the time near the top, the title just
        // above the middle, the status about two thirds down and Reply at the bottom, each well inside the
        // round edge at its height.
        fun row(bias: Float) = BiasAlignment(0f, bias)
        // A reply being read aloud (or paused): its controls go just above Reply, and the title and status move up for them.
        val reader = Voice.current?.takeIf { it.reading && plain.said.isEmpty() }
        Text(time, fontSize = 15.sp, color = Color(0xFF8C8C8C), textAlign = TextAlign.Center, maxLines = 1, modifier = Modifier.align(row(-0.65f)))
        if (plain.title.isNotEmpty() && plain.said.isEmpty()) Text(plain.title, fontSize = 12.sp, color = Color(0xFF6E6E6E), textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.align(row(if (reader != null) -0.4f else -0.2f)).padding(horizontal = 36.dp))
        // (Placed from Reply up, a touch target's height above it, so the two never overlap whatever the screen's size.)
        if (reader != null) DimmedReadingControls(reader, Modifier.align(row(0.83f)).offset(y = (-48).dp))
        if (plain.said.isEmpty()) Text(plain.status, fontSize = 12.sp, color = Color(0xFF8C8C8C), textAlign = TextAlign.Center, maxLines = if (reader != null) 1 else 2,
            modifier = Modifier.align(row(if (reader != null) -0.15f else 0.27f)).padding(horizontal = 36.dp))
        else Column(Modifier.align(row(0.1f)).padding(horizontal = 30.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            // A waiting question: the status (which says so), then the question and its options, in the same dim greys.
            Text(plain.status, fontSize = 12.sp, color = Color(0xFF8C8C8C), textAlign = TextAlign.Center, maxLines = 1)
            Text(plain.said, fontSize = 11.sp, color = Color(0xFF8C8C8C), textAlign = TextAlign.Center, maxLines = 7, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
        }
        run {
            // The touch target is 48 dp tall (the outline, drawn inside it, is slimmer), at least 96 dp wide.
            Box(
                Modifier.align(row(0.83f)).defaultMinSize(minWidth = 96.dp).height(48.dp).pointerInput(Unit) {
                    detectTapGestures {
                        val reply = plain.onReply
                        android.util.Log.d(Dimmed.TAG, "tap target=reply ambient=${Showing.ambient} action=${if (reply != null) "reply" else "brighten"}")
                        // Opens dictation as the chat's Reply does, dimmed. Where there is no reply to make now, it brightens.
                        if (reply != null) reply() else Dimmed.brighten(context)
                    }
                },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    Modifier.border(1.dp, Color(0xFF5A5A5A), RoundedCornerShape(50)).padding(horizontal = 16.dp, vertical = 6.dp),
                ) { Text("Reply", fontSize = 13.sp, color = Color(0xFFB4B4B4)) }
            }
        }
    }
}

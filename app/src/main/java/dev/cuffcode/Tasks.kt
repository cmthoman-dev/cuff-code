package dev.cuffcode

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.unit.Dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.ScalingLazyListState
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerState
import androidx.wear.compose.foundation.HierarchicalFocusCoordinator
import androidx.compose.ui.input.pointer.changedToUpIgnoreConsumed
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.util.VelocityTracker
import kotlin.math.abs
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/** One entry of a chat's task list. [state]: 0 waiting, 1 in progress, 2 done. */
data class TaskItem(val text: String, val state: Int, val owner: String = "", val blocked: Boolean = false)

/**
 * A background job a chat started (a command or a helper agent). [state] is running, done, failed,
 * stopped or lost (no report for half a day); [secs] is how long it has run, or ran. A helper
 * agent's job also has its [agent] id (what opens its own chat, read-only) and the [model] and
 * [effort] it ran on, each empty when not known.
 */
data class JobItem(
    val kind: String, val text: String, val state: String, val secs: Int,
    val agent: String = "", val model: String = "", val effort: String = "",
)

/** What the chat's second page shows (see [ChatPages]): its task list and its background jobs. */
data class TaskInfo(val tasks: List<TaskItem>, val jobs: List<JobItem>, val busy: Boolean)

object TaskParse {
    fun info(o: JSONObject): TaskInfo = readReply {
        val t = o.optJSONArray("tasks")
        val j = o.optJSONArray("jobs")
        TaskInfo(
            List(t?.length() ?: 0) { t!!.getJSONObject(it) }.map { TaskItem(it.optString("text"), it.optInt("state"), it.optString("owner"), it.optBoolean("blocked")) },
            List(j?.length() ?: 0) { j!!.getJSONObject(it) }.map { JobItem(
                    it.optString("kind"), it.optString("text"), it.optString("state"), it.optInt("secs"),
                    it.optString("agent"), it.optString("model"), it.optString("effort"),
                ) },
            o.optBoolean("busy"),
        )
    }
}

/** "45 s", "12 min", "2 h 5 min". */
fun lasted(secs: Int): String = when {
    secs < 60 -> "$secs s"
    secs < 3600 -> "${secs / 60} min"
    else -> "${secs / 3600} h ${secs % 3600 / 60} min"
}

/** What a helper agent ran on, as a chat's model line has it: "Opus 5.5 · high" ("" when neither is known). */
fun jobModel(j: JobItem): String = if (j.kind == "agent") listOf(j.model, j.effort).filter { it.isNotEmpty() }.joinToString(" · ") else ""

/** The words under a job: what it is, and how it stands. */
fun jobLine(j: JobItem): String {
    val what = if (j.kind == "agent") "Helper agent" else "Command"
    val how = when (j.state) {
        "running" -> "running ${lasted(j.secs)}"
        "done" -> "done · ${lasted(j.secs)}"
        "failed" -> "failed · ${lasted(j.secs)}"
        "stopped" -> "stopped · ${lasted(j.secs)}"
        else -> "no report"
    }
    return "$what · $how"
}

/**
 * The page to the right of a chat: what the chat is working through. It is built from sections
 * ([PageSection]), tasks first; more can follow. Fetches when it comes into view ([active]) and
 * keeps looking while the chat works.
 */
@Composable
fun ChatTasksPage(
    api: Api, project: String, session: String, busy: Boolean, active: Boolean,
    info: TaskInfo?, onInfo: (TaskInfo) -> Unit, error: String?, onError: (String?) -> Unit,
    listState: ScalingLazyListState, onHelper: (JobItem) -> Unit = {},
) {
    val owner = androidx.compose.ui.platform.LocalContext.current as? androidx.lifecycle.LifecycleOwner
    LaunchedEffect(session, active, busy) {
        if (!active) return@LaunchedEffect
        while (true) {
            var working = busy
            owner.awaitFront() // nothing is asked for while the app is away; back here, at once
            try {
                val result = api.tasks(project, session)
                working = working || result.busy
                onInfo(result)
                onError(null)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                onError(e.message ?: "Can't reach the bridge")
            }
            // The bridge says when the list changed (see Live); where it can't, asked for every
            // three seconds while Claude works, as before.
            api.tasksChanged(project, session, if (working) 3000L else null)
        }
    }
    val side = Rings.textPadding.calculateLeftPadding(androidx.compose.ui.unit.LayoutDirection.Ltr)
    ScalingLazyColumn(
        modifier = Modifier.fillMaxSize(), state = listState,
        contentPadding = androidx.compose.foundation.layout.PaddingValues(start = side, end = side, top = 28.dp, bottom = 40.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        PageSection("Tasks") {
            when {
                info == null && error != null -> item { Note(error) }
                info == null -> item { Note("Looking…") }
                info.tasks.isEmpty() -> item {
                    Note(
                        when {
                            Paths.isCodex(project) -> "You’ll see the steps here when Codex shares a plan."
                            Paths.isAntigravity(project) -> "You’ll see steps here when Antigravity shares a checklist."
                            else -> "You’ll see tasks here when Claude creates them."
                        },
                    )
                }
                else -> items(info.tasks.size) { TaskRow(info.tasks[it]) }
            }
        }
        if (info != null && info.jobs.isNotEmpty()) {
            PageSection("Background jobs") { items(info.jobs.size) { JobRow(info.jobs[it], onHelper) } }
        }
        if (info != null && error != null) item { Note("Offline: showing the last list") }
    }
}

/** A titled group on the page; the next section goes below it. */
fun ScalingLazyListScope.PageSection(title: String, content: ScalingLazyListScope.() -> Unit) {
    item { Header(title) }
    content()
}

/** What a row's state looks like: waiting, working, done, failed, stopped, or lost (no report). */
@Composable
private fun StateIcon(kind: String, color: Color) {
    val bg = MaterialTheme.colors.surface
    Canvas(Modifier.padding(top = 3.dp, end = 7.dp).size(13.dp)) {
        val line = 1.7.dp.toPx()
        val r = size.minDimension / 2
        val ring = Stroke(line)
        when (kind) {
            "wait" -> drawCircle(color, r - line / 2, style = ring)
            "work" -> { drawCircle(color, r - line / 2, style = ring); drawCircle(color, r * 0.5f) }
            "done" -> {
                drawCircle(color, r)
                val check = Path().apply { moveTo(size.width * 0.28f, size.height * 0.52f); lineTo(size.width * 0.44f, size.height * 0.68f); lineTo(size.width * 0.74f, size.height * 0.34f) }
                drawPath(check, bg, style = Stroke(line, cap = StrokeCap.Round, join = StrokeJoin.Round))
            }
            "failed" -> {
                drawCircle(color, r)
                drawLine(bg, Offset(size.width * 0.33f, size.height * 0.33f), Offset(size.width * 0.67f, size.height * 0.67f), line, StrokeCap.Round)
                drawLine(bg, Offset(size.width * 0.67f, size.height * 0.33f), Offset(size.width * 0.33f, size.height * 0.67f), line, StrokeCap.Round)
            }
            "stopped" -> { drawCircle(color, r); drawRect(bg, Offset(size.width * 0.34f, size.height * 0.34f), Size(size.width * 0.32f, size.height * 0.32f)) }
            else -> drawCircle(color, r - line / 2, style = Stroke(line, pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 2.dp.toPx()))))
        }
    }
}

@Composable
fun TaskRow(t: TaskItem) {
    val body = MaterialTheme.typography.body2
    val dim = MaterialTheme.colors.onSurface.copy(alpha = 0.6f)
    Row(Modifier.fillMaxWidth().background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp)) {
        StateIcon(
            when (t.state) { 2 -> "done"; 1 -> "work"; else -> "wait" },
            if (t.state == 1) MaterialTheme.colors.primary else MaterialTheme.colors.secondary,
        )
        Column {
            Text(
                t.text, style = body, maxLines = 4, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                fontWeight = if (t.state == 1) FontWeight.Bold else null,
                color = if (t.state == 2) dim else MaterialTheme.colors.onSurface,
            )
            val note = listOf(if (t.blocked) "Blocked" else "", t.owner).filter { it.isNotEmpty() }.joinToString(" · ")
            if (note.isNotEmpty()) Text(note, style = MaterialTheme.typography.caption2, color = dim)
        }
    }
}

/** A job. A helper agent's opens its own chat (read-only) with a tap, as it does from Helpers. */
@Composable
fun JobRow(j: JobItem, onHelper: (JobItem) -> Unit = {}) {
    val dim = MaterialTheme.colors.onSurface.copy(alpha = 0.6f)
    val running = j.state == "running"
    val open = if (j.kind == "agent" && j.agent.isNotEmpty()) Modifier.clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "Open helper") { onHelper(j) } else Modifier
    Row(Modifier.fillMaxWidth().then(open).background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp)) {
        StateIcon(
            when (j.state) { "running" -> "work"; "done" -> "done"; "failed" -> "failed"; "stopped" -> "stopped"; else -> "lost" },
            when {
                running -> MaterialTheme.colors.primary
                j.state == "failed" -> MaterialTheme.colors.error
                else -> MaterialTheme.colors.secondary
            },
        )
        Column {
            Text(
                j.text, style = MaterialTheme.typography.body2, maxLines = 3, overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                fontWeight = if (running) FontWeight.Bold else null,
                color = if (running) MaterialTheme.colors.onSurface else dim,
            )
            Text(jobLine(j), style = MaterialTheme.typography.caption2, color = dim)
            val model = jobModel(j)
            if (model.isNotEmpty()) Text(model, style = MaterialTheme.typography.caption2, color = dim)
        }
    }
}

/**
 * Which page of the chat is showing: a dot for each, the current one bright, drawn over the rings
 * just above the Reply button. [position] runs from 0 (the chat) to [pages] - 1, in between while
 * swiping.
 */
@Composable
fun PageDots(pages: Int, position: Float, modifier: Modifier = Modifier) {
    if (pages < 2) return
    val on = MaterialTheme.colors.primary
    val off = MaterialTheme.colors.onSurface.copy(alpha = 0.35f)
    val size: Dp = 5.dp
    val gap: Dp = 6.dp
    Canvas(modifier.size(width = size * pages + gap * (pages - 1), height = size)) {
        for (i in 0 until pages) {
            val near = (1f - kotlin.math.abs(position - i)).coerceIn(0f, 1f)
            val c = Color(
                off.red + (on.red - off.red) * near, off.green + (on.green - off.green) * near,
                off.blue + (on.blue - off.blue) * near, off.alpha + (on.alpha - off.alpha) * near,
            )
            drawCircle(c, (size.toPx() / 2) * (0.8f + 0.2f * near), Offset(size.toPx() / 2 + i * (size + gap).toPx(), size.toPx() / 2))
        }
    }
}

/**
 * Brings in the second page of a chat when a finger swipes across the first from right to left.
 *
 * The pager's own drag is off while the first page shows ([pageDragOn]): it would take a swipe to
 * the right as well, and that one has to go back a screen, which the swipe-to-dismiss box around
 * the whole app does, but not for a swipe a pager has already taken. So this follows only drags to
 * the left (and the pager drags the page back from the second page, to either side). A swipe to
 * the right, or up and down (the chat scrolls), is left alone.
 */
fun Modifier.pageFromRight(state: PagerState, scope: CoroutineScope): Modifier = pointerInput(state) {
    val slop = viewConfiguration.touchSlop
    val quick = 400.dp.toPx()
    awaitEachGesture {
        val down = awaitFirstDown(requireUnconsumed = false)
        if (state.settledPage != 0 || state.pageCount < 2) return@awaitEachGesture
        val tracker = VelocityTracker()
        tracker.addPosition(down.uptimeMillis, down.position)
        var dx = 0f
        var dy = 0f
        var engaged = false
        while (true) {
            val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: return@awaitEachGesture
            // Something else took it: a list scrolling, a press that moved on.
            if (change.isConsumed && !engaged) return@awaitEachGesture
            if (change.changedToUpIgnoreConsumed()) break
            val moved = change.position - change.previousPosition
            dx += moved.x
            dy += moved.y
            tracker.addPosition(change.uptimeMillis, change.position)
            if (!engaged) {
                if (dx > slop || (abs(dy) > slop && abs(dy) >= abs(dx))) return@awaitEachGesture
                if (-dx <= slop || -dx <= abs(dy)) continue
                engaged = true
                state.dispatchRawDelta(-dx - slop)
            } else {
                state.dispatchRawDelta(-moved.x)
            }
            change.consume()
        }
        if (engaged) {
            val far = state.currentPage + state.currentPageOffsetFraction > 0.35f
            val fast = tracker.calculateVelocity().x < -quick
            scope.launch { state.animateScrollToPage(if (far || fast) 1 else 0) }
        }
    }
}

/**
 * The chat and the pages beside it, as a pager: the chat, then [beside] (its tasks and background
 * jobs; left out where a chat has none) and [updates] (the other chats, to switch to one). The crown
 * (rotary input) goes to whichever page is showing: each page is a [HierarchicalFocusCoordinator]
 * that asks for focus only while it is the current page. Without that the pages (the pager keeps the
 * next one composed too) ask for focus when composed, the last one wins, and the crown scrolls only
 * the page beside the chat. The pager's own drag is off on the chat, which [pageFromRight] explains.
 */
@OptIn(androidx.wear.compose.foundation.ExperimentalWearFoundationApi::class)
@Composable
fun ChatPages(
    state: PagerState, scope: CoroutineScope, modifier: Modifier = Modifier,
    chat: @Composable () -> Unit, beside: (@Composable () -> Unit)? = null, updates: (@Composable () -> Unit)? = null,
) {
    val pages = listOfNotNull(chat, beside, updates)
    HorizontalPager(
        state = state, modifier = modifier.fillMaxSize().pageFromRight(state, scope), beyondViewportPageCount = 1,
        userScrollEnabled = state.pageCount > 1 && state.settledPage >= 1,
    ) { page ->
        HierarchicalFocusCoordinator(requiresFocus = { state.currentPage == page }) {
            pages.getOrNull(page)?.invoke()
        }
    }
}

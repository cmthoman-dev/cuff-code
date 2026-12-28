package dev.cuffcode

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListState
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import org.json.JSONObject

/**
 * A chat on a chat's Updates page: one that lately replied or finished a turn, or needs you.
 * [needs] says what it waits on you for (`question`, `plan` or `permission`), empty if nothing.
 * [where] is the project a thread belongs to; [coordinator] marks a project's own chat (then [id] is
 * the project's). [text] is a snippet of what it last said, or what it asks.
 */
data class Update(
    val project: String, val id: String, val title: String, val where: String, val updated: Long,
    val needs: String, val text: String, val cloud: String = "", val helpers: Int = 0, val coordinator: Boolean = false,
)

/** An update as listed: [unread] when it changed since you last had that chat open on this watch. */
data class UpdateRow(val update: Update, val unread: Boolean)

/** The chat to open for an update, as the home list and notifications open it. */
fun Update.screen(): Screen =
    if (coordinator) Screen.Project(id, title) else Screen.Chat(project, id, title, cloud = cloud, helpers = helpers)

object Updates {
    /** How many rows the page shows. */
    const val MAX_ROWS = 8
    private const val WINDOW_MS = 24 * 3600 * 1000L

    /**
     * What the page lists, from the home list the bridge keeps current on the watch (see [Live]): its
     * `recent` field. An older bridge has none: then the home list's own chats and projects stand in,
     * without snippets (and without a project's threads, which it doesn't list).
     */
    fun parse(o: JSONObject): List<Update> = readReply { updatesOf(o) }

    private fun updatesOf(o: JSONObject): List<Update> {
        val recent = o.optJSONArray("recent")
        if (recent != null) {
            return List(recent.length()) { recent.getJSONObject(it) }.map {
                Update(
                    it.optString("project"), it.getString("id"), it.optString("title"), it.optString("where"), it.optLong("updated"),
                    it.optString("needs"), it.optString("text"), it.optString("cloud"), it.optInt("helpers"), it.optBoolean("coordinator"),
                )
            }
        }
        val home = Parse.home(o)
        val since = System.currentTimeMillis() - WINDOW_MS
        return home.sessions.filter { it.updated >= since && (!it.busy || it.asking) }.map {
            Update(it.project, it.id, it.title, "", it.updated, if (it.asking) "question" else "", "", it.cloud, it.helpers + it.threads)
        } + home.projects.filter { it.id != Paths.OTHER_PROJECT && it.updated >= since && (!it.busy || it.asking) }.map {
            Update(it.id, it.id, it.name, "", it.updated, if (it.asking) "question" else "", "", coordinator = true)
        }
    }

    /**
     * The rows, at most [max]: what needs you first, then what is unread (changed since [seenAt] of that
     * chat), then the rest, each group newest first. The chats in [current] (the one the page is in)
     * are left out.
     */
    fun rows(all: List<Update>, current: Set<String>, seenAt: (String) -> Long, max: Int = MAX_ROWS): List<UpdateRow> =
        all.filter { it.id !in current }
            .map { UpdateRow(it, it.needs.isEmpty() && it.updated > seenAt(it.id)) }
            .sortedWith(compareBy<UpdateRow> { it.update.needs.isEmpty() }.thenBy { !it.unread }.thenByDescending { it.update.updated })
            .take(max)

    /** What a row says it waits on you for. */
    fun needsLine(needs: String) = when (needs) {
        "permission" -> "Asks permission"
        "plan" -> "Plan to approve"
        "question" -> "Needs your answer"
        else -> ""
    }
}

/**
 * When you last had each chat open on this watch, to tell an update you have seen from one you
 * haven't. A chat never opened here counts as seen up to the time this was first asked about
 * ([base]): the list doesn't start with everything unread.
 */
object Seen {
    private const val BASE = "_base"
    /** Counts marks, so a page that is showing lists again. */
    var version by mutableIntStateOf(0)
        private set

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences("seen", Context.MODE_PRIVATE)

    fun at(context: Context, id: String): Long {
        val p = prefs(context)
        return p.getLong(id, p.getLong(BASE, 0L).takeIf { it > 0 } ?: System.currentTimeMillis().also { p.edit().putLong(BASE, it).apply() })
    }

    fun mark(context: Context, id: String) {
        if (id.isEmpty()) return
        val p = prefs(context)
        val edit = p.edit()
        if (!p.contains(BASE)) edit.putLong(BASE, System.currentTimeMillis())
        edit.putLong(id, System.currentTimeMillis())
        // Only the chats of the last weeks matter: the oldest go once there are many.
        val all = p.all.filter { it.key != BASE && it.value is Long }
        if (all.size > 300) all.entries.sortedBy { it.value as Long }.take(all.size - 300).forEach { edit.remove(it.key) }
        edit.apply()
        version++
    }

    /** Mark all as read: everything said until now counts as seen, in every chat (listed or not). */
    fun markAll(context: Context) {
        val p = prefs(context)
        val now = System.currentTimeMillis()
        val edit = p.edit()
        p.all.forEach { (k, v) -> if (v is Long) edit.putLong(k, now) }
        edit.putLong(BASE, now)
        edit.apply()
        version++
    }
}

/** Notes that [id]'s chat is open: what it has said so far counts as seen, now and as it closes. */
@Composable
fun MarkSeen(id: String?) {
    val context = LocalContext.current
    DisposableEffect(id) {
        if (id != null) Seen.mark(context, id)
        onDispose { if (id != null) Seen.mark(context, id) }
    }
}

/** Switches to another chat in place of the one showing, so Back doesn't pile up chats. Set by [WatchApp]. */
val LocalSwitch = compositionLocalOf<(Screen) -> Unit> { {} }

/**
 * The last page of a chat: the other chats that lately replied, finished a turn or need you, to
 * switch to one without going back to Home. [current] is this chat's own id (left out). The list is
 * the home list the bridge keeps current by push (see [Live]), so nothing is asked for here.
 */
@Composable
fun ChatUpdatesPage(api: Api, current: String?, listState: ScalingLazyListState) =
    ChatUpdatesPage(rememberLoad(api, Paths.HOME, Updates::parse), current, listState)

/** The same page from a list already loaded: Home's second page, where no chat is [current]. */
@Composable
fun ChatUpdatesPage(load: Load<List<Update>>, current: String?, listState: ScalingLazyListState) {
    val context = LocalContext.current
    val switch = LocalSwitch.current
    val seen = Seen.version
    val limit = remember(context) { Settings(context).updatesLimit }
    val rows = remember(load.data, current, seen, limit) {
        load.data?.let { Updates.rows(it, setOfNotNull(current), { id -> Seen.at(context, id) }, limit) }
    }
    val side = Rings.textPadding.calculateLeftPadding(LayoutDirection.Ltr)
    ScalingLazyColumn(
        modifier = Modifier.fillMaxSize(), state = listState,
        contentPadding = PaddingValues(start = side, end = side, top = 28.dp, bottom = 40.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        item { Header("Updates") }
        when {
            rows == null && load.error != null -> item { Note(load.error) }
            rows == null -> item { Note("Looking…") }
            rows.isEmpty() -> item { Note(if (current == null) "Nothing new from your chats." else "Nothing new from your other chats.") }
            else -> items(rows.size, key = { "u:" + rows[it].update.id }) {
                UpdateCard(rows[it]) {
                    // This chat is left as read, so it isn't listed as unread in the next one.
                    current?.let { id -> Seen.mark(context, id) }
                    switch(rows[it].update.screen())
                }
            }
        }
        // Clears the blue dots. What needs you (red) stays until it is answered.
        if (rows != null && rows.any { it.unread }) item {
            RowChip("Mark all as read") { Seen.markAll(context) }
        }
        if (rows != null && load.error != null) item { Note("Offline: showing the last list") }
    }
}

/** One chat: its title (and project), a snippet, and what it needs or how long ago. */
@Composable
fun UpdateCard(row: UpdateRow, onClick: () -> Unit) {
    val u = row.update
    val dim = MaterialTheme.colors.onSurface.copy(alpha = 0.6f)
    val urgent = u.needs.isNotEmpty()
    val accent = if (urgent) MaterialTheme.colors.error else MaterialTheme.colors.primary
    val meta = listOf(Updates.needsLine(u.needs), u.where, ago(u.updated)).filter { it.isNotEmpty() }.joinToString(" · ")
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).clickable(onClickLabel = "Open chat", onClick = onClick)
            .background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp),
    ) {
        // A dot for what is unread or needs you; read ones leave the space.
        Box(
            Modifier.padding(top = 4.dp, end = 6.dp).size(8.dp)
                .background(if (urgent || row.unread) accent else androidx.compose.ui.graphics.Color.Transparent, CircleShape),
        )
        Column {
            Text(
                u.title, style = MaterialTheme.typography.body2, maxLines = 1, overflow = TextOverflow.Ellipsis,
                fontWeight = if (urgent || row.unread) FontWeight.Bold else null,
            )
            if (u.text.isNotEmpty()) Text(u.text, style = MaterialTheme.typography.caption1, maxLines = 2, overflow = TextOverflow.Ellipsis, color = dim)
            Text(meta, style = MaterialTheme.typography.caption2, maxLines = 1, overflow = TextOverflow.Ellipsis, color = if (urgent) accent else dim)
        }
    }
}

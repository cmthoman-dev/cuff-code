package dev.cuffcode

import android.content.Context
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream

/**
 * What the screens show, kept current by the bridge instead of asked for again and again.
 *
 * The watch says what is on its screen ([changed] holds a path for as long as a screen waits on
 * it), and what it showed lately, with the version it has of each. The bridge does the looking and
 * sends only what changed: through the phone as messages, or, on the watch's own Wi-Fi, as the
 * answer to one request held open. A screen waits in [changed] and reads again when that returns.
 *
 * Only while the app is in front. Away, nothing is asked for and nothing is listened to; the phone
 * leaves the home list as a data item when it changed ([snapshot]), found when the app opens.
 * Where the pushes can't be had (an older bridge, the phone app not answering), [up] is false and
 * screens ask for themselves, as before.
 */
object Live {
    /** The last answer per GET path, each with its version ("v"). */
    val memory = ConcurrentHashMap<String, JSONObject>()
    /** Paths the bridge says fail, with why. */
    val failed = ConcurrentHashMap<String, String>()
    private val failedV = ConcurrentHashMap<String, String>()
    /** When each path's answer was taken, by this watch's clock. */
    private val stamps = ConcurrentHashMap<String, Long>()

    /** Keeps an answer the watch asked for itself. */
    fun put(path: String, json: JSONObject) {
        memory[path] = json
        stamps[path] = System.currentTimeMillis()
        failed.remove(path)
        failedV.remove(path)
        trim()
    }

    private fun trim() {
        while (memory.size > 40) memory.keys.firstOrNull { it != Paths.HOME && it !in covered }?.let { memory.remove(it); stamps.remove(it) } ?: break
    }

    /** The pushes work: what [covered] names is current in [memory] without asking. */
    @Volatile var up = false
        private set
    @Volatile private var covered: Set<String> = emptySet()
    @Volatile var front = false
        private set
    /** Just back in front: the bridge is being told what shows, and its first answer is on its way. */
    @Volatile private var starting = false

    private val lock = Any()
    private val held = HashMap<String, Int>() // paths screens wait on now
    private val recent = LinkedHashSet<String>() // paths shown lately, newest last
    private val lost = ConcurrentHashMap.newKeySet<String>() // a change came that didn't fit what is held
    private var declared: Set<String> = emptySet()

    private val tick = MutableStateFlow(0L)
    private val dirty = Channel<Unit>(Channel.CONFLATED)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var pump: Job? = null
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    private val incoming = Dispatchers.IO.limitedParallelism(1)
    private var listener: MessageClient.OnMessageReceivedListener? = null

    private fun bump() { tick.value++ }

    /** Whether [path] in [memory] is current without asking the bridge. */
    fun covers(path: String) = up && front && path in covered && path !in lost

    /** The app came to the front, or left it. */
    fun front(api: Api, context: Context, on: Boolean) {
        synchronized(lock) {
            if (on == front) return
            front = on
            val app = context.applicationContext
            if (on) {
                val l = MessageClient.OnMessageReceivedListener { event ->
                    if (event.path != "/cuff-code/changed") return@OnMessageReceivedListener
                    // Unpacked off the main thread, one after another: a chat's changes build on each other.
                    val data = event.data
                    scope.launch(incoming) {
                        runCatching {
                            val reply = JSONObject(GZIPInputStream(data.inputStream()).bufferedReader().use { it.readText() })
                            if (reply.has("error")) down() else if (front) took(reply)
                        }
                    }
                }
                listener = l
                runCatching { Wearable.getMessageClient(app).addListener(l) }
                starting = true
                pump = scope.launch { snapshot(app, api.homeSavedAt()); run(api) }
            } else {
                listener?.let { runCatching { Wearable.getMessageClient(app).removeListener(it) } }
                listener = null
                pump?.cancel()
                pump = null
                starting = false
                up = false
                covered = emptySet()
                declared = emptySet()
                scope.launch { runCatching { api.syncAway() } }
            }
        }
        bump()
    }

    private fun down() {
        up = false
        covered = emptySet()
        bump()
        dirty.trySend(Unit)
    }

    /**
     * Returns when a screen showing [path] should read it again: it changed. While the pushes are
     * down that is after [fallbackMs], or, with none given, once they are back. Away from the front
     * it waits to be back.
     */
    suspend fun changed(path: String, fallbackMs: Long? = null) {
        if (!watchable(path)) { if (fallbackMs != null) delay(fallbackMs) else kotlinx.coroutines.awaitCancellation() }
        val had = memory[path]
        val hadError = failed[path]
        hold(path)
        try {
            while (true) {
                val seen = tick.value
                if (memory[path] !== had || failed[path] != hadError) return
                // Away: wait to be back. Covered: what is held is current; wait for a change.
                if (!front || covers(path)) { tick.first { it != seen }; continue }
                // In front and not covered (the bridge hasn't been told yet, or the pushes are down):
                // a moment for that to come, then the screen asks for itself.
                val came = withTimeoutOrNull(fallbackMs ?: 15_000L) { tick.first { covers(path) || memory[path] !== had || failed[path] != hadError || !front } }
                if (came == null && fallbackMs != null) return
            }
        } finally {
            release(path)
        }
    }

    /** What the bridge watches for the watch (as its own list of them), but not a look that asks it to do something. */
    private val WATCHABLE = Regex("^/api/(home|usage|project|projects|sessions|messages|tasks|helpers|archived|permissions|settings|voicematch)(\\?.*)?$")
    fun watchable(path: String) = WATCHABLE.matches(path) && "refresh=" !in path

    private fun hold(path: String) {
        synchronized(lock) {
            val n = held[path] ?: 0
            held[path] = n + 1
            recent.remove(path)
            recent.add(path)
            while (recent.size > 4) recent.remove(recent.first())
            if (n == 0 && path !in declared) dirty.trySend(Unit)
        }
    }

    private fun release(path: String) {
        synchronized(lock) {
            val n = (held[path] ?: 1) - 1
            if (n <= 0) held.remove(path) else held[path] = n
        }
        // The screen usually waits on it again at once; if not, the bridge is told it is no longer shown.
        // Not in a hurry: telling it is an exchange of its own, and the next screen's usually says it anyway.
        scope.launch { delay(4000); if (synchronized(lock) { path !in held && path in declared }) dirty.trySend(Unit) }
    }

    /**
     * A screen's first look at [path], had from the bridge together with the rest of what the
     * screen shows (one exchange for all of it, and what is already held is not sent again). Null
     * when that can't be had now: the screen then asks for it by itself.
     */
    suspend fun fetch(path: String): JSONObject? {
        if (!front || !(up || starting) || !watchable(path)) return null
        hold(path)
        try {
            withTimeoutOrNull(5_000) { tick.first { covers(path) || !(up || starting) || !front } }
            if (!covers(path)) return null
            failed[path]?.let { throw Exception(it) }
            return memory[path]
        } finally {
            release(path)
        }
    }

    private fun entry(path: String) = JSONObject().put("path", path).put("v", if (path in lost) "" else failedV[path] ?: memory[path]?.optString("v").orEmpty())

    private suspend fun run(api: Api) {
        var fails = 0
        while (true) {
            while (dirty.tryReceive().isSuccess) { /* what follows says all of it */ }
            val focus: List<String>
            val rest: List<String>
            synchronized(lock) {
                focus = held.keys.toList()
                rest = (listOf(Paths.HOME) + recent.toList().asReversed()).distinct().filter { it !in held }.take(4)
                declared = focus.toSet()
            }
            try {
                val direct = api.syncDirect()
                val all = (focus + rest).toSet()
                val reply = if (direct) {
                    // The watch's own Wi-Fi: one request held open, dropped when the screen changes.
                    // Asked about for the first time, it is answered at once (what differs, or nothing),
                    // so what is held is known to be current; after that the request is held.
                    val cut = Api.Cut()
                    val hold = if (up && covered == all) 25 else 0
                    coroutineScope {
                        val call = async { try { api.syncHeld(JSONArray(focus.map(::entry)), JSONArray(rest.map(::entry)), cut, hold) } catch (e: Exception) { if (cut.on) null else throw e } }
                        select<JSONObject?> {
                            call.onAwait { it }
                            dirty.onReceive { cut.now(); null }
                        }
                    }
                } else try {
                    api.syncPhone(JSONArray(focus.map(::entry)), JSONArray(rest.map(::entry)))
                } catch (e: Exception) {
                    if (e !is CancellationException && api.syncDirect()) continue // the phone can't reach the bridge; this watch's Wi-Fi may
                    throw e
                }
                fails = 0
                if (reply != null) {
                    took(reply)
                    covered = all
                    up = true
                    starting = false
                    bump()
                } else delay(80) // the screen changed: say what it shows now, all of it at once
                if (!direct) {
                    // Via the phone: changes come as messages. Said again every few minutes, so a watch
                    // that vanished isn't sent to for long.
                    withTimeoutOrNull(240_000) { dirty.receive() }
                    delay(80) // a screen asks for its parts together: one exchange for them all
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                up = false
                starting = false
                covered = emptySet()
                bump()
                fails++
                withTimeoutOrNull(minOf(300_000L, 2_000L shl minOf(fails, 7))) { dirty.receive() }
            }
        }
    }

    /** Takes in what the bridge says changed: {changed: [{path, v, data} | {path, v, base, data, messages} | {path, v, error}]}. */
    @Synchronized
    private fun took(reply: JSONObject) {
        val changed = reply.optJSONArray("changed") ?: return
        var redo = false
        for (i in 0 until changed.length()) {
            val c = changed.getJSONObject(i)
            val path = c.getString("path")
            val v = c.optString("v")
            if (c.has("error")) {
                failed[path] = c.optString("error")
                failedV[path] = v
                continue
            }
            val data = c.optJSONObject("data") ?: continue
            if (path !in lost && memory[path]?.optString("v") == v) continue // held already (sent twice)
            val patch = c.optJSONObject("messages")
            if (patch != null) {
                // Only what is new of a chat: put onto the version it was made against, if that is the one held.
                val old = memory[path]
                val was = old?.optJSONArray("messages")
                val drop = patch.optInt("drop")
                val keep = patch.optInt("keep")
                if (old == null || was == null || path in lost || old.optString("v") != c.optString("base") || drop + keep > was.length()) {
                    lost.add(path)
                    redo = true
                    continue
                }
                val now = JSONArray()
                for (k in drop until drop + keep) now.put(was.get(k))
                val tail = patch.optJSONArray("tail")
                for (k in 0 until (tail?.length() ?: 0)) now.put(tail!!.get(k))
                data.put("messages", now)
            }
            data.put("v", v)
            lost.remove(path)
            put(path, data)
        }
        bump()
        if (redo) dirty.trySend(Unit)
    }

    /**
     * The home list the phone left while the app was away, taken into [memory] when it is newer than
     * what is held ([homeAt]: when the saved home list was taken). Not on the main thread.
     */
    fun snapshot(context: Context, homeAt: Long) {
        runCatching {
            val items = Tasks.await(Wearable.getDataClient(context).getDataItems(Uri.parse("wear://*/cuff-code/kept")), 1, TimeUnit.SECONDS)
            try {
                for (item in items) {
                    val bytes = item.data ?: continue
                    val o = JSONObject(GZIPInputStream(bytes.inputStream()).bufferedReader().use { it.readText() })
                    val path = o.getString("path")
                    val v = o.optString("v")
                    val mine = maxOf(stamps[path] ?: 0L, if (path == Paths.HOME) homeAt else 0L)
                    if (covers(path) || memory[path]?.optString("v") == v || o.optLong("time") <= mine) continue
                    memory[path] = o.getJSONObject("data").put("v", v)
                    stamps[path] = o.optLong("time")
                }
            } finally {
                items.release()
            }
            bump()
        }
    }
}

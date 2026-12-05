package dev.cuffcode

import android.content.Context
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.PutDataRequest
import com.google.android.gms.wearable.Wearable
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPOutputStream
import kotlin.concurrent.thread

/**
 * What the watch shows, kept current without the watch asking. The watch says once what is on its
 * screen (/cuff-code/sync); the phone keeps one request open to the bridge (POST /api/sync),
 * which does the looking and answers only when something changed, and hands each change on to the
 * watch. The watch's radio works when there is something new, and not otherwise.
 *
 * In use (the watch app in front): changes go to the watch as messages, as they happen. The watch
 * says again what it shows every few minutes; a watch not heard from for five is taken as away.
 * Away: the home list alone, looked at every five minutes, is left for the watch as a data item
 * when it changed. Nothing on the watch wakes for it; the app and the tile find it there when
 * they open. That stops half a day after the watch app was last used.
 *
 * The phone adds nothing of its own: it is the way to the bridge, and what wakes the watch.
 *
 * Like [PushLink] this is a thread of the app's process, which Android keeps while notification
 * access is granted; without it, a small foreground notice keeps it for as long as the watch app
 * is in front.
 */
object SyncLink {
    private const val FRONT_MS = 5 * 60_000L
    private const val AWAY_MS = 12 * 3_600_000L
    private const val AWAY_PATH = "/api/home"
    /** Where the home list is left for the watch: gzip of {path, v, time, data}. */
    const val KEPT = "/cuff-code/kept"

    private class Sub(val url: String, val token: String, val node: String, val focus: List<String>, val rest: List<String>, val every: Int)

    private val lock = Any()
    private var sub: Sub? = null
    private val versions = HashMap<String, String>()
    private var gen = 0
    private var frontUntil = 0L // elapsedRealtime
    @Volatile private var worker: Thread? = null
    @Volatile private var open: HttpURLConnection? = null
    private var keptAlive = false
    /** Declarations being answered now: the held request starts once they are, from the versions they leave. */
    private val declaring = java.util.concurrent.atomic.AtomicInteger()

    private fun prefs(context: Context) = context.getSharedPreferences("sync", Context.MODE_PRIVATE)

    /**
     * The watch says what it shows: {url, token, front, focus: [{path, v}], rest: [{path, v}], every}.
     * Answered with what already differs from what it holds ({code, body: the bridge's answer}); what
     * changes later follows as /cuff-code/changed messages. {front: false}: the watch app left the front.
     */
    fun declare(context: Context, node: String, request: JSONObject): JSONObject {
        val app = context.applicationContext
        if (!request.optBoolean("front", true)) {
            synchronized(lock) { gen++; frontUntil = 0; sub = null }
            cut()
            ensure(app)
            return JSONObject().put("code", 200).put("body", "{}")
        }
        fun paths(key: String): List<String> {
            val a = request.optJSONArray(key) ?: return emptyList()
            return List(a.length()) { a.getJSONObject(it) }.map { o -> o.getString("path").also { versions[it] = o.optString("v") } }
        }
        // Not a bridge address (or one with a user name in it): nothing is kept, nothing is asked of it.
        require(Bridge.learn(app, request.optString("url"), Bridge.pinIn(request))) { "That is not a bridge address" }
        val mine: Int
        val now: Sub
        declaring.incrementAndGet()
        try {
        synchronized(lock) {
            versions.clear()
            now = Sub(request.getString("url"), request.getString("token"), node, paths("focus"), paths("rest"), request.optInt("every", 45))
            mine = ++gen
            sub = now
            frontUntil = SystemClock.elapsedRealtime() + FRONT_MS
        }
        SecretPrefs.of(app, "sync").put("token", now.token)
        prefs(app).edit().putString("url", now.url).putString("node", node)
            .putLong("at", System.currentTimeMillis()).apply()
        cut() // the held request asks about what the watch showed before
        val reply = try {
            post(app, now.url, now.token, body(now, 0), 15_000, false)
        } catch (e: Exception) {
            // The bridge can't be reached from here: the watch is told, and tries its own Wi-Fi.
            synchronized(lock) { if (gen == mine) { frontUntil = 0; sub = null } }
            return JSONObject().put("code", 0).put("error", e.message ?: e.javaClass.simpleName)
        }
        synchronized(lock) { if (gen == mine) took(reply) }
        return JSONObject().put("code", 200).put("body", reply.toString())
        } finally {
            declaring.decrementAndGet()
            ensure(app)
        }
    }

    /** Starts the thread when there is something to keep current and it isn't running. */
    fun ensure(context: Context) {
        val app = context.applicationContext
        synchronized(lock) {
            if (worker?.isAlive == true) return
            if (sub == null && !awayOn(app)) return
            worker = thread(name = "sync-link", isDaemon = true) { run(app) }
        }
    }

    private fun awayOn(context: Context): Boolean {
        val p = prefs(context)
        return !p.getString("url", "").isNullOrEmpty() && System.currentTimeMillis() - p.getLong("at", 0) < AWAY_MS
    }

    private fun cut() {
        val conn = open
        if (conn != null) thread { runCatching { conn.disconnect() } }
        worker?.interrupt()
    }

    private fun took(reply: JSONObject) {
        val changed = reply.optJSONArray("changed") ?: return
        for (i in 0 until changed.length()) changed.getJSONObject(i).let { versions[it.getString("path")] = it.optString("v") }
    }

    private fun body(s: Sub, hold: Int): JSONObject {
        fun list(paths: List<String>) = JSONArray().also { a -> for (p in paths) a.put(JSONObject().put("path", p).put("v", versions[p].orEmpty())) }
        return JSONObject().put("focus", list(s.focus)).put("rest", list(s.rest)).put("every", s.every).put("hold", hold).put("active", true)
    }

    private fun run(context: Context) {
        var fails = 0
        var unsent = 0
        while (true) {
            while (declaring.get() > 0) pause(20)
            val mine: Int
            val s: Sub?
            val ask: JSONObject?
            synchronized(lock) {
                if (sub != null && SystemClock.elapsedRealtime() > frontUntil) { sub = null; gen++ }
                mine = gen
                s = sub
                ask = s?.let { body(it, 50) }
            }
            keepAlive(context, s != null)
            val p = prefs(context)
            if (s == null && !awayOn(context)) break
            try {
                if (s != null && ask != null) {
                    val reply = post(context, s.url, s.token, ask, 80_000, true)
                    fails = 0
                    val changed = reply.optJSONArray("changed")
                    if (changed == null || changed.length() == 0) continue
                    if (synchronized(lock) { gen != mine }) continue // the watch shows something else by now
                    val sent = runCatching {
                        Tasks.await(Wearable.getMessageClient(context).sendMessage(s.node, "/cuff-code/changed", zipped(reply.toString())), 15, TimeUnit.SECONDS)
                    }.isSuccess
                    if (sent) {
                        unsent = 0
                        synchronized(lock) { if (gen == mine) took(reply) }
                    } else if (++unsent >= 3) {
                        // The watch is out of reach: nothing more until it says what it shows again.
                        unsent = 0
                        synchronized(lock) { if (gen == mine) { sub = null; gen++ } }
                    } else pause(3_000)
                } else {
                    // Away: the home list, when it changed, at most every five minutes.
                    val had = p.getString("awayV", "").orEmpty()
                    val away = JSONObject().put("rest", JSONArray().put(JSONObject().put("path", AWAY_PATH).put("v", had))).put("every", 300).put("hold", 280)
                    val reply = post(context, p.getString("url", "")!!, SecretPrefs.of(context, "sync").get("token").orEmpty(), away, 310_000, true)
                    fails = 0
                    val item = reply.optJSONArray("changed")?.optJSONObject(0) ?: continue
                    if (item.has("error") || !item.has("data")) continue
                    val bytes = zipped(JSONObject().put("path", AWAY_PATH).put("v", item.optString("v")).put("time", reply.optLong("time")).put("data", item.getJSONObject("data")).toString())
                    if (bytes.size < 90_000) {
                        Tasks.await(Wearable.getDataClient(context).putDataItem(PutDataRequest.create(KEPT).setData(bytes)), 15, TimeUnit.SECONDS)
                    }
                    p.edit().putString("awayV", item.optString("v")).apply()
                    // No sooner than five minutes on: the bridge answers a change as it sees it.
                    pause(300_000)
                }
            } catch (e: Exception) {
                Thread.interrupted() // a cut's interrupt
                if (synchronized(lock) { gen != mine }) continue
                fails++
                if (s != null && fails == 2) {
                    // The watch stops waiting on what won't come, and asks for itself until this is back.
                    runCatching {
                        Tasks.await(Wearable.getMessageClient(context).sendMessage(s.node, "/cuff-code/changed",
                            zipped(JSONObject().put("error", e.message ?: e.javaClass.simpleName).toString())), 15, TimeUnit.SECONDS)
                    }
                }
                pause(minOf(300_000L, 2_000L shl minOf(fails, 7)))
            }
        }
        keepAlive(context, false)
    }

    /** Waits, unless the watch says something new first. */
    private fun pause(ms: Long) {
        try { Thread.sleep(ms) } catch (e: InterruptedException) {}
    }

    /** Without notification access Android would freeze the app between the watch's requests. */
    private fun keepAlive(context: Context, front: Boolean) {
        val want = front && !KeepAliveListener.connected
        if (want == keptAlive) return
        keptAlive = want
        if (want) VoiceKeepAlive.begin(context) else VoiceKeepAlive.end(context)
    }

    private fun post(context: Context, url: String, token: String, body: JSONObject, readMs: Int, held: Boolean): JSONObject {
        val conn = Bridge.open(context, "$url/api/sync")
        if (held) open = conn
        try {
            conn.connectTimeout = 8_000
            conn.readTimeout = readMs
            conn.setRequestProperty("Authorization", "Bearer $token")
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            if (conn.responseCode >= 400) throw Exception("HTTP ${conn.responseCode}")
            return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            if (held) open = null
            conn.disconnect()
        }
    }

    private fun zipped(text: String): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(text.toByteArray()) }
        return out.toByteArray()
    }
}

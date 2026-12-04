package dev.cuffcode

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.os.PowerManager
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * New replies pushed from the computer. The bridge does the checking (every minute, on mains
 * power); the phone only keeps one request open to it, which the bridge answers when Claude has
 * said something new, and then tells the watch. An open request that carries nothing costs next
 * to nothing: the phone works when an answer arrives, and to ask again when a hold runs out
 * (25 minutes, or less where something on the way drops idle requests).
 *
 * It runs as a thread of this app's process, which Android keeps while notification access is
 * granted (the listener) and starts for the watch's requests and the backup check. Android may
 * still pause it while the phone sleeps deeply; the backup check ([Poll]) covers that.
 */
object PushLink {
    private const val LONGEST = 1500 // seconds
    private val lock = Any()
    @Volatile private var worker: Thread? = null
    @Volatile private var open: HttpURLConnection? = null
    @Volatile private var kicked = false
    private var watching = false

    private fun enabled(context: Context): Boolean {
        val prefs = Poll.prefs(context)
        return prefs.getBoolean("push", false) && !prefs.getString("url", "").isNullOrEmpty() && !prefs.getString("node", "").isNullOrEmpty()
    }

    /** Starts the link when it should be up and isn't. Cheap to call often. */
    fun ensure(context: Context) {
        val app = context.applicationContext
        rebindListener(app)
        SyncLink.ensure(app)
        synchronized(lock) {
            if (!enabled(app) || worker?.isAlive == true) return
            if (!watching) {
                watching = true
                // A new network (Wi-Fi back, or left for mobile data): the old request is dead, ask again now.
                runCatching {
                    app.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                        override fun onAvailable(network: Network) = kick()
                    })
                }
            }
            worker = thread(name = "push-link", isDaemon = true) { run(app) }
        }
    }

    /**
     * What keeps this app (and so the link) running in the background is Android's connection to its
     * notification listener. An update of the app drops that connection, and Android doesn't always
     * make it again by itself: the app is then frozen seconds after it starts, and nothing reaches
     * the watch until a request from the watch wakes it. So it is asked for whenever the link starts.
     */
    private fun rebindListener(context: Context) {
        val allowed = KeepAliveListener.isEnabled(context)
        android.util.Log.i("CuffCode", "listener: allowed=$allowed connected=${KeepAliveListener.connected}")
        if (!allowed || KeepAliveListener.connected) return
        runCatching {
            android.service.notification.NotificationListenerService.requestRebind(
                android.content.ComponentName(context, KeepAliveListener::class.java),
            )
        }
    }

    /** Drops the open request and any wait before the next one: the setting or the network changed. */
    fun kick() {
        kicked = true
        val conn = open
        if (conn != null) thread { runCatching { conn.disconnect() } }
        worker?.interrupt()
    }

    /** Ends a wait between tries (the bridge couldn't be reached): try again now. An open request is left alone. */
    fun wake() {
        if (sleeping) worker?.interrupt()
    }

    @Volatile private var sleeping = false

    private fun run(context: Context) {
        val prefs = Poll.prefs(context)
        var hold = prefs.getInt("hold", LONGEST)
        var fails = 0
        var cuts = 0 // requests in a row cut off while held
        var whole = 0 // shortened holds in a row that ran their full length
        var undelivered = 0 // tries in a row at handing the same items to the watch
        while (enabled(context)) {
            val started = SystemClock.elapsedRealtime()
            kicked = false
            try {
                val reply = ask(context, hold)
                fails = 0
                cuts = 0
                val lasted = ((SystemClock.elapsedRealtime() - started) / 1000).toInt()
                if (deliver(context, reply, undelivered >= 10)) {
                    undelivered = 0
                } else {
                    // The watch couldn't be reached: the items stay asked-for and are tried again
                    // shortly (for about five minutes, then they are let go).
                    undelivered++
                    try { Thread.sleep(30_000) } catch (e: InterruptedException) {}
                    continue
                }
                // A shortened hold that keeps running its full length: whatever cut requests off may
                // be gone (another network, a restarted router), so try longer ones again.
                if (hold < LONGEST && lasted >= hold - 5 && ++whole >= 8) {
                    whole = 0
                    hold = minOf(LONGEST, hold * 2)
                    prefs.edit().putInt("hold", hold).apply()
                }
            } catch (e: Exception) {
                Thread.interrupted() // clear a kick's interrupt
                if (kicked) continue
                val lasted = ((SystemClock.elapsedRealtime() - started) / 1000).toInt()
                // Cut off while the bridge was holding it, twice running: something on the way drops
                // idle requests, so ask the bridge for shorter holds. (Once is a blip: the bridge
                // restarting, the computer going to sleep.)
                if (lasted in 60 until hold - 5) {
                    whole = 0
                    if (++cuts >= 2) {
                        cuts = 0
                        hold = maxOf(90, lasted * 4 / 5)
                        prefs.edit().putInt("hold", hold).apply()
                    }
                    continue
                }
                cuts = 0
                fails++
                sleeping = true
                try { Thread.sleep(minOf(300_000L, 5_000L shl minOf(fails, 6))) } catch (e: InterruptedException) {} finally { sleeping = false }
            }
        }
    }

    /** One held request: the bridge answers when there is something new, or when [hold] seconds are up. */
    private fun ask(context: Context, hold: Int): JSONObject {
        val prefs = Poll.prefs(context)
        val url = prefs.getString("url", "") + "/api/push?boot=" + URLEncoder.encode(prefs.getString("boot", ""), "UTF-8") +
            "&after=" + prefs.getLong("seq", 0) + "&hold=" + hold
        val conn = URL(url).openConnection() as HttpURLConnection
        open = conn
        try {
            conn.connectTimeout = 8_000
            conn.readTimeout = (hold + 30) * 1000
            conn.setRequestProperty("Authorization", "Bearer ${Poll.token(context)}")
            if (conn.responseCode >= 400) throw Exception("HTTP ${conn.responseCode}")
            return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            open = null
            conn.disconnect()
        }
    }

    /**
     * Tells the watch of each new reply, awake for long enough to hand them over. False when one
     * couldn't be handed over: the bridge is then asked for the same items again, unless [last].
     */
    private fun deliver(context: Context, reply: JSONObject, last: Boolean): Boolean {
        val prefs = Poll.prefs(context)
        var all = true
        val items = reply.optJSONArray("items")
        val awake = if (items != null && items.length() > 0) {
            runCatching { context.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "cuffcode:push").apply { acquire(20_000) } }.getOrNull()
        } else null
        try {
            val node = prefs.getString("node", "").orEmpty()
            for (i in 0 until (items?.length() ?: 0)) {
                val item = items!!.getJSONObject(i)
                android.util.Log.i("CuffCode", "push item ${item.optString("kind")} to node=$node")
                if (item.optString("kind") == "permission") {
                    // A session on the computer waits for Allow / Deny: to the watch as its own message.
                    val ask = JSONObject().put("id", item.optString("id")).put("title", item.optString("title")).put("text", item.optString("text"))
                        .put("done", item.optBoolean("done"))
                    runCatching { Tasks.await(Wearable.getMessageClient(context).sendMessage(node, "/cuff-code/permission", ask.toString().toByteArray()), 15, TimeUnit.SECONDS) }
                        .onSuccess { android.util.Log.i("CuffCode", "permission sent to watch: $it") }
                        .onFailure { all = false; android.util.Log.e("CuffCode", "permission not sent to watch", it) }
                    continue
                }
                // The periodic check or the wait after your message may have told the watch already.
                if (!Delivered.fresh(context, item.optString("session"), item.optLong("time"))) continue
                val note = JSONObject()
                    .put("project", item.optString("project"))
                    .put("session", item.optString("session"))
                    .put("title", item.optString("title"))
                    .put("since", item.optLong("time") - 1)
                    .put("time", item.optLong("time"))
                    .put("text", item.optString("text"))
                runCatching {
                    Tasks.await(Wearable.getMessageClient(context).sendMessage(node, "/cuff-code/done", note.toString().toByteArray()), 15, TimeUnit.SECONDS)
                }.onSuccess { Delivered.mark(context, item.optString("session"), item.optLong("time")) }.onFailure { all = false }
            }
            // Counted as taken only once the watch has them (or after enough tries).
            if (all || last) prefs.edit().putString("boot", reply.optString("boot")).putLong("seq", reply.optLong("seq")).apply()
        } finally {
            runCatching { if (awake?.isHeld == true) awake.release() }
        }
        return all || last
    }
}

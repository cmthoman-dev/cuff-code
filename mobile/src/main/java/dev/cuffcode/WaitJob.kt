package dev.cuffcode

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * Replies the watch asked to be told about: after it sends a message, the phone asks the bridge
 * when the chat's turn has ended and then tells the watch, which shows a notification.
 *
 * A wait is {node, url, token, project, session, title, since, added}. It is kept in this app's
 * private storage only until the reply is in, or for half an hour.
 */
object Waits {
    // A new chat may not have a title yet. Keep the watch from labelling a Codex or Antigravity reply as Claude.
    internal fun title(wait: JSONObject) = wait.optString("title").ifBlank {
        val project = wait.optString("project")
        when {
            project == "openai.codex" || project.startsWith("openai.codex.") -> "Codex"
            project == "google.antigravity" || project.startsWith("google.antigravity.") -> "Antigravity"
            else -> "Claude"
        }
    }

    private const val MAX_AGE = 30 * 60_000L
    private val lock = Any()
    @Volatile var working = false

    /** The waits hold the token, so the list is kept encrypted (see [SecretPrefs]). */
    private fun secrets(context: Context) = SecretPrefs.of(context, "waits")

    fun load(context: Context): List<JSONObject> = synchronized(lock) {
        val all = runCatching { JSONArray(secrets(context).get("list") ?: "[]") }.getOrElse { JSONArray() }
        val now = System.currentTimeMillis()
        List(all.length()) { all.getJSONObject(it) }.filter { now - it.optLong("added") < MAX_AGE }
    }

    private fun save(context: Context, list: List<JSONObject>) {
        secrets(context).put("list", JSONArray(list).toString())
    }

    /** Adds a wait (replacing one for the same session) and starts the job that works through them. */
    fun add(context: Context, node: String, wait: JSONObject) {
        require(Bridge.learn(context, wait.optString("url"), Bridge.pinIn(wait))) { "That is not a bridge address" }
        synchronized(lock) {
            wait.put("node", node).put("added", System.currentTimeMillis())
            save(context, load(context).filter { it.optString("session") != wait.optString("session") || it.optString("project") != wait.optString("project") } + wait)
        }
        if (working) return
        start(context)
    }

    /** Starts the job that works through the waits. */
    fun start(context: Context) {
        val job = JobInfo.Builder(JOB, ComponentName(context, WaitJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .build()
        context.getSystemService(JobScheduler::class.java).schedule(job)
    }

    fun remove(context: Context, wait: JSONObject) = synchronized(lock) {
        save(context, load(context).filter { it.optString("session") != wait.optString("session") || it.optLong("added") != wait.optLong("added") })
    }

    private const val JOB = 1
}

/** Asks the bridge about each wait in turn (it holds the request until the reply is in) and tells the watch. */
class WaitJob : JobService() {
    /** Set when the run it belongs to is told to stop: each run has its own, so an old run's thread can't be revived by the next. */
    @Volatile private var current: AtomicBoolean? = null

    override fun onStartJob(params: JobParameters): Boolean {
        val stopped = AtomicBoolean(false)
        current = stopped
        Waits.working = true
        thread {
            var misses = 0
            try {
                while (!stopped.get()) {
                    val all = Waits.load(this)
                    if (all.isEmpty()) break
                    for (wait in all) {
                        if (stopped.get()) break
                        val done = try {
                            ask(wait).also { misses = 0 }
                        } catch (e: Exception) {
                            // The bridge can't be reached just now: 5 s, then longer each time, a minute at most.
                            runCatching { Thread.sleep(minOf(60_000L, 5_000L shl minOf(misses++, 4))) }
                            null
                        }
                        if (done != null) {
                            Waits.remove(this, wait)
                            val time = done.optLong("time")
                            // The push link or the periodic check may have told the watch of this reply already.
                            if (time > 0 && !Delivered.fresh(this, wait.optString("session"), time)) continue
                            runCatching { tell(wait, done.optString("text"), time) }
                                .onSuccess { if (time > 0) Delivered.mark(this, wait.optString("session"), time) }
                        }
                    }
                }
            } finally {
                if (current === stopped) Waits.working = false
                if (!stopped.get()) {
                    jobFinished(params, false)
                    // A wait added just as this run ended saw it still working and started nothing.
                    if (current === stopped && Waits.load(this).isNotEmpty()) Waits.start(this)
                }
            }
        }
        return true
    }

    /** Out of time (a job gets about ten minutes): run again if replies are still awaited. */
    override fun onStopJob(params: JobParameters): Boolean {
        current?.set(true)
        return Waits.load(this).isNotEmpty()
    }

    /** The bridge's answer ({done, text, time}) once the turn has ended; null while a turn is in progress. */
    private fun ask(wait: JSONObject): JSONObject? {
        val enc = { s: String -> URLEncoder.encode(s, "UTF-8") }
        val url = wait.getString("url") + "/api/wait?project=" + enc(wait.getString("project")) +
            "&session=" + enc(wait.getString("session")) + "&since=" + wait.optLong("since")
        val conn = Bridge.open(this, url)
        try {
            conn.connectTimeout = 8_000
            conn.readTimeout = 60_000 // the bridge answers within 45 s
            conn.setRequestProperty("Authorization", "Bearer ${wait.getString("token")}")
            if (conn.responseCode >= 400) throw Exception("HTTP ${conn.responseCode}")
            val reply = JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
            return if (reply.optBoolean("done")) reply else null
        } finally {
            conn.disconnect()
        }
    }

    private fun tell(wait: JSONObject, text: String, time: Long) {
        val note = JSONObject()
            .put("project", wait.getString("project"))
            .put("session", wait.getString("session"))
            .put("title", Waits.title(wait))
            .put("since", wait.optLong("since"))
            .put("text", text)
        // When the reply was written, where the bridge says: the watch shows each reply once.
        if (time > 0) note.put("time", time)
        Tasks.await(
            Wearable.getMessageClient(this).sendMessage(wait.getString("node"), "/cuff-code/done", note.toString().toByteArray()),
            15, TimeUnit.SECONDS,
        )
    }
}

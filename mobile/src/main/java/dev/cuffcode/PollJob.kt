package dev.cuffcode

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The check for new replies, when the watch has asked for one: every so many minutes the phone
 * asks the bridge what Claude has said in any chat since the last check, and tells the watch,
 * which shows a notification for each.
 *
 * With the push link up ([PushLink]) this is the backup, for replies that came while Android had
 * the link paused.
 *
 * Kept in this app's private storage: {node, url, token, minutes, push} as the watch sent them, and the
 * bridge's clock at the last check. One small request per check; nothing runs in between.
 */
object Poll {
    private const val JOB = 2

    fun prefs(context: Context) = context.getSharedPreferences("poll", Context.MODE_PRIVATE)

    /** The bridge's token, kept encrypted in the same file (see [SecretPrefs]); empty when there is none. */
    fun token(context: Context): String = SecretPrefs.of(context, "poll").get("token").orEmpty()

    /** The watch's setting: [config] is {url, token, minutes}; zero minutes switches the check off. */
    fun set(context: Context, node: String, config: JSONObject) {
        // Not a bridge address (or one with a user name in it): nothing is kept, nothing is asked of it.
        require(Bridge.learn(context, config.optString("url"))) { "That is not a bridge address" }
        val minutes = config.optInt("minutes")
        val before = prefs(context)
        val same = before.getInt("minutes", 0) == minutes && before.getString("url", "") == config.optString("url")
        // What the push link runs on: only a change to it drops the request it holds open.
        val link = before.getString("url", "") == config.optString("url") && token(context) == config.optString("token") &&
            before.getBoolean("push", false) == config.optBoolean("push") && before.getString("node", "") == node
        SecretPrefs.of(context, "poll").put("token", config.optString("token"))
        before.edit()
            .putString("node", node)
            .putString("url", config.optString("url"))
            .putInt("minutes", minutes)
            .putBoolean("push", config.optBoolean("push"))
            .apply()
        // The computer pushes new replies over a request this app keeps open; see [PushLink]. The
        // watch repeats its setting whenever its app opens: the same one leaves an open request be
        // (asking again each time woke the phone's radio and the bridge for nothing), and only
        // ends a wait between tries, since you're there now.
        if (link) PushLink.wake() else PushLink.kick()
        PushLink.ensure(context)
        // The same setting again (the watch repeats it when its app opens) leaves a waiting check alone.
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (same && minutes > 0 && scheduler.getPendingJob(JOB) != null) return
        schedule(context)
    }

    /** The next check, [minutes] from now, when there is a network. */
    fun schedule(context: Context) {
        val scheduler = context.getSystemService(JobScheduler::class.java)
        scheduler.cancel(JOB)
        val minutes = prefs(context).getInt("minutes", 0)
        if (minutes <= 0) return
        val wait = minutes * 60_000L
        val job = JobInfo.Builder(JOB, ComponentName(context, PollJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setMinimumLatency(wait)
            .setOverrideDeadline(wait * 2)
            .build()
        scheduler.schedule(job)
    }
}

/** One check: asks the bridge for what is new, tells the watch, and sets up the next check. */
class PollJob : JobService() {

    override fun onStartJob(params: JobParameters): Boolean {
        PushLink.ensure(this) // in case the app was stopped since
        thread {
            try {
                runCatching { check() }
            } finally {
                jobFinished(params, false)
                Poll.schedule(this)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        Poll.schedule(this)
        return false
    }

    private fun check() {
        val prefs = Poll.prefs(this)
        val base = prefs.getString("url", "").orEmpty()
        val node = prefs.getString("node", "").orEmpty()
        if (base.isEmpty() || node.isEmpty()) return
        val conn = URL(base + "/api/news?since=" + prefs.getLong("since", 0)).openConnection() as HttpURLConnection
        val reply = try {
            conn.connectTimeout = 8_000
            conn.readTimeout = 40_000
            conn.setRequestProperty("Authorization", "Bearer ${Poll.token(this)}")
            if (conn.responseCode >= 400) return
            JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            conn.disconnect()
        }
        // The first check only notes the time: what was said before it is not news.
        prefs.edit().putLong("since", reply.optLong("now")).apply()
        val items = reply.optJSONArray("items") ?: return
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            // The push link has usually told the watch already: each reply wakes the watch once.
            if (!Delivered.fresh(this, item.optString("session"), item.optLong("time"))) continue
            val note = JSONObject()
                .put("project", item.optString("project"))
                .put("session", item.optString("session"))
                .put("title", item.optString("title"))
                .put("since", item.optLong("time") - 1)
                .put("time", item.optLong("time"))
                .put("text", item.optString("text"))
            runCatching {
                Tasks.await(
                    Wearable.getMessageClient(this).sendMessage(node, "/cuff-code/done", note.toString().toByteArray()),
                    15, TimeUnit.SECONDS,
                )
            }.onSuccess { Delivered.mark(this, item.optString("session"), item.optLong("time")) }
        }
    }
}

/**
 * The newest reply of each chat that has been handed to the watch, by when it was written. Replies
 * are found three ways (the push link, the periodic check, the wait after a message from the watch)
 * and each message to the watch wakes it: this keeps it to one.
 */
object Delivered {
    private fun prefs(context: Context) = context.getSharedPreferences("delivered", Context.MODE_PRIVATE)

    /** Whether the reply written at [time] in [session] is still to be handed to the watch. */
    fun fresh(context: Context, session: String, time: Long): Boolean =
        session.isEmpty() || time <= 0 || time > prefs(context).getLong(session, 0)

    fun mark(context: Context, session: String, time: Long) {
        if (session.isEmpty() || time <= 0) return
        val p = prefs(context)
        val edit = p.edit()
        if (p.all.size > 300) edit.clear() // old chats: start over rather than grow for ever
        if (time > p.getLong(session, 0)) edit.putLong(session, time)
        edit.apply()
    }
}

package dev.cuffcode

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.MessageEvent
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject

/** The chat on screen right now, so a reply you are already looking at raises no notification. */
object Showing {
    @Volatile var session = ""
    /** The app is in front. Compose state, so a chat can stop reading aloud when you leave. */
    var resumed by mutableStateOf(false)
    /**
     * Conversation mode, and you've sent a message in the open chat and are waiting for the answer. Stays set
     * until the reply wakes the watch for it or you leave the chat.
     */
    @Volatile var awaitingVoice = false
    /** The app is on screen dimmed, in ambient mode, while the screen sleeps. Compose state, to dim it. */
    var ambient by mutableStateOf(false)
    /**
     * A reply is being read aloud: the app stays in front, dimmed, until it's done. Counts for a while
     * after each stretch of speech too: between paragraphs (the next one's audio on its way) and
     * while more of the reply is still coming in, nothing is being said for a moment.
     */
    var reading: Boolean
        get() {
            // The reader's own word first: dimmed, the screen stops redrawing and what the chat set here goes stale.
            if (Voice.busy()) spokeAt = System.currentTimeMillis()
            return System.currentTimeMillis() - spokeAt < READ_GAP_MS
        }
        set(on) {
            if (speaking && !on) spokeAt = System.currentTimeMillis()
            // A reply starting to be read is new activity: the Screen timeout's count starts again.
            if (on && !speaking) ScreenKeeper.activity()
            speaking = on
        }
    @Volatile private var speaking = false
    @Volatile private var spokeAt = 0L
    private const val READ_GAP_MS = 30_000L
    /** A voice message is being recorded over the chat. */
    @Volatile var dictating = false
    /** When the screen went off with the app in front (wrist down); 0 if it didn't. */
    @Volatile var screenOffAt = 0L

    /** Call as the app's screen pauses: notes whether the screen going off was why. */
    fun paused(context: Context) {
        val on = context.getSystemService(android.os.PowerManager::class.java).isInteractive
        screenOffAt = if (on) 0L else System.currentTimeMillis()
    }

    /**
     * You are in [session]'s chat: on screen, recording a message for it, or it was on screen when the
     * screen went off a short while ago (raise your wrist and it's still there).
     */
    fun inChat(session: String): Boolean {
        if (this.session != session) return false
        return resumed || dictating || (screenOffAt > 0 && System.currentTimeMillis() - screenOffAt < SCREEN_OFF_GRACE_MS)
    }

    /** How long after the screen goes off a chat still counts as open. */
    private const val SCREEN_OFF_GRACE_MS = 20_000L
}

/** Counts the times the phone app has paired this watch with a bridge, so an open setup screen refreshes. */
object Paired {
    var count by mutableIntStateOf(0)
}

/**
 * The phone says a turn you started has ended (it asked the bridge on the watch's behalf): show a
 * notification that opens the chat, and reads the reply when conversation mode is on. Also takes the
 * bridge's address and token from the phone app when you pair without adb.
 */
class DoneListener : WearableListenerService() {

    /**
     * Pairing without adb: the phone app (same app id and signing key, over the Wear OS link only)
     * sends `{"link": "cuffcode://pair?url=...&token=...&pin=..."}`, the pairing code you scanned or
     * pasted from the bridge's setup page, which is parsed here as the phone parsed it
     * ([BridgeUrl.Link.parse]): an https address, a token and the pin of the bridge's key, or nothing is
     * saved. Answers `{"ok": true}` once saved, so the phone can say so.
     */
    override fun onRequest(nodeId: String, path: String, data: ByteArray): Task<ByteArray>? {
        if (path != PAIR_PATH) return null
        val pair = runCatching { JSONObject(String(data)) }.getOrNull()
        val link = BridgeUrl.Link.parse(pair?.optString("link"))
        val reply = if (link == null) {
            JSONObject().put("ok", false).put("error", "That is not a pairing code of the bridge (it needs its https address, token and pin): update the phone app and scan the code again")
        } else {
            Settings(this).pair(link)
            Paired.count++
            android.util.Log.i("CuffCode", "paired with a bridge from the phone")
            JSONObject().put("ok", true)
        }
        return Tasks.forResult(reply.toString().toByteArray())
    }

    override fun onMessageReceived(event: MessageEvent) {
        android.util.Log.i("CuffCode", "message ${event.path}")
        if (event.path == PermissionNotice.PATH) {
            runCatching { JSONObject(String(event.data)) }.getOrNull()?.let { PermissionNotice.show(this, it) }
            return
        }
        if (event.path != PATH) return
        val note = runCatching { JSONObject(String(event.data)) }.getOrNull() ?: return
        val session = note.optString("session")
        if (session.isEmpty() || !Settings(this).notify) return
        // The voice reply you were waiting for in this chat: the wait (and its ongoing activity) is over.
        val awaited = Showing.awaitingVoice && Showing.session == session
        if (awaited) Waiting.stop(this)
        // The chat is dimmed in ambient mode, still in front: it reads the reply itself there, with the
        // screen left dim (conversation mode keeps it so all through). No notification.
        if (awaited && Voice.on && Showing.ambient) {
            getSharedPreferences("notified", Context.MODE_PRIVATE).edit().putLong(session, maxOf(note.optLong("time"), System.currentTimeMillis())).apply()
            return
        }
        // The app went to the back as the screen slept: try to wake back into the chat.
        if (awaited && Voice.on && !Showing.resumed && Showing.screenOffAt > 0) {
            if (wake(session, note)) return
        }
        if (Showing.inChat(session)) {
            // You're in this chat: mark it seen, so a later check doesn't raise it after all.
            getSharedPreferences("notified", Context.MODE_PRIVATE).edit().putLong(session, maxOf(note.optLong("time"), System.currentTimeMillis())).apply()
            return
        }
        // Each reply once: the periodic check may find one a notification was already shown for,
        // or that you have since read in its chat.
        val seen = getSharedPreferences("notified", Context.MODE_PRIVATE)
        val time = note.optLong("time")
        if (time > 0 && time <= seen.getLong(session, 0)) return
        seen.edit().putLong(session, maxOf(time, System.currentTimeMillis())).apply()
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Chat replies", NotificationManager.IMPORTANCE_DEFAULT))
        // A project's coordinator answered: the wait's session is the project's own id.
        val coordinator = session.startsWith("chan_") && session == note.optString("project")
        val open = Intent(this, MainActivity::class.java)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .putExtra("open", if (coordinator) "project" else "chat")
            .putExtra("id", session)
            .putExtra("project", note.optString("project"))
            .putExtra("session", session)
            .putExtra("title", note.optString("title").ifEmpty { assistant(note) })
            .putExtra("readFrom", note.optLong("since").toString())
        val tap = PendingIntent.getActivity(this, id(session), open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val text = note.optString("text").ifEmpty { assistant(note) + " replied" }
        val shown = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(note.optString("title").ifEmpty { assistant(note) })
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            // What Claude wrote is for you, not for the lock screen: it says only that a chat replied.
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(PermissionNotice.publicVersion(this, "A chat replied", CHANNEL))
            .setContentIntent(tap)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .build()
        runCatching { manager.notify(id(session), shown) }
    }

    /**
     * Brings the app (still on the chat) back to the front with the screen on, where conversation mode reads
     * the reply. Android only lets a background app do that through a full-screen notification, which
     * opens the app straight away while the screen is off. False if that isn't allowed here.
     */
    private fun assistant(note: JSONObject) = if (Paths.isCodex(note.optString("project"))) "Codex" else "Claude"

    private fun wake(session: String, note: JSONObject): Boolean {
        val manager = getSystemService(NotificationManager::class.java)
        if (android.os.Build.VERSION.SDK_INT >= 34 && !manager.canUseFullScreenIntent()) return false
        manager.createNotificationChannel(NotificationChannel(WAKE_CHANNEL, "Wake for conversation replies", NotificationManager.IMPORTANCE_HIGH))
        // No "open": the app comes back as it was, on the chat.
        val front = Intent(this, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(MainActivity.WAKE, true)
        val pending = PendingIntent.getActivity(this, WAKE_ID, front, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val shown = Notification.Builder(this, WAKE_CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(note.optString("title").ifEmpty { assistant(note) })
            .setContentText("Reading the reply")
            // The chat's name is not for the lock screen either.
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(PermissionNotice.publicVersion(this, "A chat replied", WAKE_CHANNEL))
            .setFullScreenIntent(pending, true)
            .setContentIntent(pending)
            .setAutoCancel(true)
            .setCategory(Notification.CATEGORY_MESSAGE)
            .build()
        getSharedPreferences("notified", Context.MODE_PRIVATE).edit().putLong(session, maxOf(note.optLong("time"), System.currentTimeMillis())).apply()
        return runCatching { manager.notify(WAKE_ID, shown) }.isSuccess
    }

    companion object {
        const val PATH = "/cuff-code/done"
        const val PAIR_PATH = "/cuff-code/pair"
        private const val WAKE_CHANNEL = "wake"
        const val WAKE_ID = 0x57414b45

        /** Back in the app: the wake notification has done its job. */
        fun clearWake(context: Context) {
            runCatching { context.getSystemService(NotificationManager::class.java).cancel(WAKE_ID) }
        }
        private const val CHANNEL = "replies"
        fun id(session: String) = session.hashCode()

        /** The chat is open: its notification has done its job. */
        fun clear(context: Context, session: String) {
            runCatching { context.getSystemService(NotificationManager::class.java).cancel(id(session)) }
            context.getSharedPreferences("notified", Context.MODE_PRIVATE).edit().putLong(session, System.currentTimeMillis()).apply()
        }
    }
}

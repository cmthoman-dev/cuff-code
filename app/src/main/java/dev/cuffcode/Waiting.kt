package dev.cuffcode

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status

/**
 * Conversation mode's quiet ongoing activity (the small status icon timers and workouts show). The watch
 * keeps an app with one in front in ambient mode, instead of sending it back to the watch face after a
 * while, so the chat is still there when an awaited reply comes, a long reading carries on dimmed rather
 * than being cut off, and the dictation screen keeps the microphone open while the screen is dim.
 *
 * What it says, and whether it shows, is worked out afresh from the app's state each time that changes
 * ([Ongoing.of]): waiting for the reply, reading it, listening (only with the microphone open), and so on.
 * It goes the moment none of them holds. Why each case shows it: docs/ARCHITECTURE.md, "The always-on notices".
 */
object Waiting {
    private const val CHANNEL = "waiting"
    private const val ID = 0x57414954
    /** While it says the reply is being read, or more of it may come: looked at again this often, as nothing reports the end of a reading. */
    private const val RECHECK_MS = 2_000L

    private val main = Handler(Looper.getMainLooper())
    @Volatile private var app: Context? = null
    /** The chat the last wait was for, the notice's title. */
    @Volatile private var title = ""
    /** Where the conversation-mode dictation screen is (see [dictation]). */
    @Volatile var dictation = Ongoing.Dictation.NONE
        private set
    /** What the notice says now; null when it isn't up. */
    @Volatile var shown: Ongoing.State? = null
        private set
    @Volatile private var shownTitle = ""

    /** You sent a message in conversation mode: wait for the reply in front. */
    fun start(context: Context, title: String) {
        Showing.awaitingVoice = true
        this.title = title
        update(context)
    }

    /** The reply came, you left the chat, the message didn't go, or conversation mode was turned off: the wait is over. */
    fun stop(context: Context) {
        Showing.awaitingVoice = false
        update(context)
    }

    /** A message in conversation mode couldn't be sent: no reply is coming, so a wait for one ends. */
    fun notSent(context: Context) {
        if (Showing.awaitingVoice) stop(context)
    }

    /** Something has started being read aloud (the periodic look notices its end). */
    fun reading(context: Context) = update(context)

    /** The conversation-mode dictation screen is at [now] ([Ongoing.Dictation.NONE] once it is closed). */
    fun dictation(context: Context, now: Ongoing.Dictation) {
        dictation = now
        update(context)
    }

    /**
     * One of the app's screens stopped (it no longer shows). Looked at now, not later: once nothing of the app
     * shows, Wear OS freezes its process within moments, and a look put off until then never happens, leaving
     * the notice up on the watch face. (Going from the chat to the dictation screen and back is not leaving:
     * the screen that comes up has resumed before the one it covers stops.)
     */
    fun stopped(context: Context) = update(context)

    /**
     * Shows, changes or takes down the notice to match the app's state now. Also takes down one that a run
     * of the app that was ended left behind.
     */
    fun update(context: Context) {
        app = context.applicationContext
        main.removeCallbacks(check)
        if (Looper.myLooper() == Looper.getMainLooper()) check.run()
        else main.post(check)
    }

    /** Takes down a notice nothing stands behind any more (the app was ended while it showed). */
    fun clear(context: Context) = update(context)

    /**
     * Whether Claude's writing is being read aloud now. Not a line the app says, such as "Conversation mode on":
     * that is over in a moment, needs nothing kept in front, and is not a reply. (Tests set it.)
     */
    internal var readingReply: () -> Boolean = { Voice.readingReply() }
    /** Whether the reading of a reply is paused, to be resumed. (Tests set it.) */
    internal var pausedReply: () -> Boolean = { Voice.pausedReply() }
    /** When a reply was last seen being read: the pause after it counts from here ([READ_GAP_MS]). */
    @Volatile private var replyReadAt = 0L
    /** After a reply's reading goes quiet this long, more of it is no longer looked for. */
    private const val READ_GAP_MS = 30_000L

    /** The time now (tests set it). */
    internal var clock: () -> Long = { System.currentTimeMillis() }

    /** Forgets the last reply read and the pause after it (for tests, which share this object). */
    internal fun forgetReading() { replyReadAt = 0L }

    /** The app's state now, as [Ongoing.of] takes it. */
    fun facts(context: Context): Ongoing.Facts {
        val settings = Settings(context)
        val speaking = readingReply()
        val now = clock()
        if (speaking) replyReadAt = now
        return Ongoing.Facts(
            conversation = Voice.on,
            away = !Showing.resumed && !Showing.dictating && Showing.screenOffAt == 0L,
            followed = settings.notify && settings.viaPhone,
            dictation = dictation,
            speaking = speaking,
            paused = pausedReply(),
            readingGrace = speaking || (replyReadAt > 0 && now - replyReadAt < READ_GAP_MS),
            awaiting = Showing.awaitingVoice,
        )
    }

    private val check = object : Runnable {
        override fun run() {
            val c = app ?: return
            val now = Ongoing.of(facts(c))
            if (now == null) {
                cancel(c)
                shown = null
            } else if (now != shown || title != shownTitle) {
                show(c, title, now)
                shown = now
                shownTitle = title
            }
            // Nothing reports the end of a reading, of a pause (it ends by itself after a while) or of the while after
            // them: looked at again until they are over.
            if (now == Ongoing.State.READING || now == Ongoing.State.PAUSED || now == Ongoing.State.MORE) main.postDelayed(this, RECHECK_MS)
        }
    }

    private fun cancel(context: Context) {
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(ID) }
    }

    private fun show(context: Context, title: String, state: Ongoing.State) {
        runCatching {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Conversation mode in progress", NotificationManager.IMPORTANCE_LOW))
            val touch = PendingIntent.getActivity(
                context, ID,
                Intent(context, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(title.ifEmpty { "Cuff Code" })
                .setContentText(state.text)
                .setOngoing(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(touch)
            OngoingActivity.Builder(context, ID, builder)
                .setStaticIcon(R.drawable.ic_launcher)
                .setTouchIntent(touch)
                .setStatus(Status.Builder().addTemplate(state.status).build())
                .build()
                .apply(context)
            manager.notify(ID, builder.build())
        }.onFailure { android.util.Log.e("CuffCode", "waiting notice", it) }
    }
}

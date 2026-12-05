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
 * Conversation mode, waiting on a reply or reading one aloud: a quiet ongoing activity (the small status icon
 * timers and workouts show). The watch keeps an app with one in front in ambient mode, instead of
 * sending it back to the watch face after a minute, so the chat is still there to read the reply when
 * it comes, and a long reading carries on dimmed rather than being cut off.
 */
object Waiting {
    private const val CHANNEL = "waiting"
    private const val ID = 0x57414954
    /** After the reading goes quiet this long, the activity ends (unless waiting on a reply). */
    private const val READ_GAP_MS = 30_000L

    private val main = Handler(Looper.getMainLooper())
    @Volatile private var readingShown = false
    @Volatile private var app: Context? = null

    /** You sent a message in conversation mode: wait for the reply in front. */
    fun start(context: Context, title: String) {
        Showing.awaitingVoice = true
        show(context, title, "Waiting for the reply", "Waiting for reply")
    }

    /** The reply came, or you left the chat. Still reading aloud, the activity stays for that. */
    fun stop(context: Context) {
        Showing.awaitingVoice = false
        if (readingShown) show(context, "", "Reading the reply", "Reading reply")
        else cancel(context)
    }

    /** Something is being read aloud: stays in front, dimmed, until the reading has been quiet a while. */
    fun reading(context: Context) {
        val c = context.applicationContext
        app = c
        main.post {
            main.removeCallbacks(check)
            if (!readingShown && !Showing.awaitingVoice) show(c, "", "Reading the reply", "Reading reply")
            readingShown = true
            main.postDelayed(check, READ_GAP_MS)
        }
    }

    /**
     * The microphone is open for your answer while the screen stays dim: the app stays in front the
     * same way, for as long as the dictation screen is up, and until the reading-quiet grace after it.
     */
    fun listening(context: Context) {
        val c = context.applicationContext
        app = c
        main.post {
            main.removeCallbacks(check)
            if (!Showing.awaitingVoice) show(c, "", "Listening for you", "Listening")
            readingShown = true
            main.postDelayed(check, READ_GAP_MS)
        }
    }

    private val check = object : Runnable {
        override fun run() {
            if (Voice.busy() || Showing.dictating) { main.postDelayed(this, READ_GAP_MS); return }
            readingShown = false
            val c = app ?: return
            if (!Showing.awaitingVoice) cancel(c)
        }
    }

    /** Takes down a notice nothing stands behind any more (the app was ended while it showed). */
    fun clear(context: Context) = cancel(context)

    private fun cancel(context: Context) {
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(ID) }
    }

    private fun show(context: Context, title: String, text: String, status: String) {
        runCatching {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(NotificationChannel(CHANNEL, "Waiting for a conversation reply", NotificationManager.IMPORTANCE_LOW))
            val touch = PendingIntent.getActivity(
                context, ID,
                Intent(context, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val builder = NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(title.ifEmpty { "Claude" })
                .setContentText(text)
                .setOngoing(true)
                .setSilent(true)
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setContentIntent(touch)
            OngoingActivity.Builder(context, ID, builder)
                .setStaticIcon(R.drawable.ic_launcher)
                .setTouchIntent(touch)
                .setStatus(Status.Builder().addTemplate(status).build())
                .build()
                .apply(context)
            manager.notify(ID, builder.build())
        }.onFailure { android.util.Log.e("CuffCode", "waiting notice", it) }
    }
}

package dev.cuffcode

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

/**
 * Keeps the phone app running while it works for the watch: in the background Android freezes the app
 * after a few seconds, which cut voice messages off mid-sentence; a foreground service (with its small
 * notification) isn't frozen. Two things need it (why each, and what breaks without it:
 * docs/ARCHITECTURE.md, "The always-on notices"):
 *
 * - relaying a voice message between the watch and the PC ([RelayService], for each message);
 * - keeping the watch's screen up to date while the watch app is in front, when the phone has no
 *   notification access to keep it running otherwise ([SyncLink]).
 *
 * Its text says which; it stops when neither holds.
 */
class VoiceKeepAlive : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Voice messages", NotificationManager.IMPORTANCE_MIN))
        // (Started, it must go to the front even if what it was for has just ended; it stops right after.)
        val says = now()
        val note = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle(says ?: RELAYING)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(1, note)
        if (says == null) stopSelf()
        return START_NOT_STICKY
    }

    // Android 15+ caps a dataSync foreground service at about six hours a day, then calls this;
    // the service must stop itself. A relay of one voice message never gets near it.
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    companion object {
        private const val CHANNEL = "voice"
        const val RELAYING = "Relaying a voice message from the watch"
        const val SYNCING = "Keeping the watch's screen up to date"
        private val lock = Any()
        private var relays = 0
        private var syncing = false

        /**
         * What the notice says with [relays] voice messages being relayed and the watch's screen kept up to
         * date or not ([syncing]); null: nothing needs it, and it is taken down.
         */
        fun text(relays: Int, syncing: Boolean): String? = when {
            relays > 0 -> RELAYING
            syncing -> SYNCING
            else -> null
        }

        /** A voice message is being relayed. Paired with [end]. */
        fun begin(context: Context) { change(context) { relays++ } }

        /** That voice message is over. */
        fun end(context: Context) { change(context) { relays = maxOf(0, relays - 1) } }

        /** The watch app is in front and the phone has no notification access ([on]), or no longer ([on] false). */
        fun sync(context: Context, on: Boolean) { change(context) { syncing = on } }

        /** What it says now (null: not needed). */
        fun now(): String? = synchronized(lock) { text(relays, syncing) }

        // (Started or stopped inside the lock: two changes at once must not reach Android in the other order.)
        private fun change(context: Context, how: () -> Unit) {
            synchronized(lock) {
                val before = text(relays, syncing)
                how()
                val after = text(relays, syncing)
                if (before == after) return
                // Started anew, or its text changed: onStartCommand posts it as it is now.
                val intent = Intent(context, VoiceKeepAlive::class.java)
                if (after != null) runCatching { context.startForegroundService(intent) }
                else runCatching { context.stopService(intent) }
            }
        }
    }
}

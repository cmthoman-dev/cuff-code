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
import java.util.concurrent.atomic.AtomicInteger

/**
 * Keeps the phone app running while it relays a voice message between the watch and the PC. In the
 * background Android freezes the app after a few seconds, which cut messages off mid-sentence; a
 * foreground service (with its small notification) isn't frozen. Started by [RelayService] for each
 * message and stopped when the last one ends.
 */
class VoiceKeepAlive : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Voice messages", NotificationManager.IMPORTANCE_MIN))
        val note = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("Connected to the watch")
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(1, note)
        return START_NOT_STICKY
    }

    // Android 15+ caps a dataSync foreground service at about six hours a day, then calls this;
    // the service must stop itself. A relay of one voice message never gets near it.
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    companion object {
        private const val CHANNEL = "voice"
        private val active = AtomicInteger()

        fun begin(context: Context) {
            if (active.incrementAndGet() == 1) {
                runCatching { context.startForegroundService(Intent(context, VoiceKeepAlive::class.java)) }
            }
        }

        fun end(context: Context) {
            if (active.decrementAndGet() <= 0) {
                active.set(0)
                context.stopService(Intent(context, VoiceKeepAlive::class.java))
            }
        }
    }
}

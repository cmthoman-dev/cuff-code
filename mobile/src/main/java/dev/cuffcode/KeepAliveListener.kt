package dev.cuffcode

import android.content.ComponentName
import android.content.Context
import android.provider.Settings
import android.service.notification.NotificationListenerService
import java.io.File

/**
 * Reads nothing. Android keeps an app running in the background while its notification listener
 * is connected, and that is all this is for: the requests the phone holds open to the bridge for
 * the watch ([PushLink], [SyncLink]) would otherwise be frozen seconds after the watch last asked
 * for something. No notification is looked at, kept or sent anywhere.
 * Needs Notification access for Cuff Code, which the user grants in Android settings.
 */
class KeepAliveListener : NotificationListenerService() {

    override fun onListenerConnected() {
        connected = true
        // What an earlier version kept of the Claude app's notifications.
        runCatching { File(filesDir, "claude-replies.json").delete() }
        PushLink.ensure(this)
    }

    override fun onListenerDisconnected() {
        connected = false
    }

    companion object {
        /** Android's connection to this listener is up: it is what keeps the app running in the background. */
        @Volatile var connected = false

        fun isEnabled(context: Context): Boolean {
            val me = ComponentName(context, KeepAliveListener::class.java)
            // Asked of the system itself: the old settings list no longer names every listener that is allowed.
            if (android.os.Build.VERSION.SDK_INT >= 27) {
                runCatching { return context.getSystemService(android.app.NotificationManager::class.java).isNotificationListenerAccessGranted(me) }
            }
            val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
            return enabled.split(':').any { it == me.flattenToString() }
        }
    }
}

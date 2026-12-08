package dev.cuffcode

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.widget.Toast
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * A session on the computer is about to ask for permission (Claude Code's PermissionRequest hook asked
 * the bridge, which pushed it here through the phone). Shows it with Allow and Deny; the answer goes
 * back to the bridge. It also shows at the computer; whichever answers first wins.
 */
object PermissionNotice {
    const val PATH = "/cuff-code/permission"
    private const val CHANNEL = "permissions"

    /**
     * What a locked or ambient watch shows of a notification instead of its words: that something
     * needs you, from the app, and nothing of what it says or which chat it is. Use with
     * [Notification.Builder.setVisibility] private; [channel] is the notification's own.
     */
    fun publicVersion(context: Context, text: String, channel: String = CHANNEL): Notification =
        Notification.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("Cuff Code")
            .setContentText(text)
            .build()

    /** Takes the notification of prompt [id] down: it was answered in its chat (the bridge's word that it is over follows). */
    fun clear(context: Context, id: String) {
        runCatching { context.getSystemService(NotificationManager::class.java).cancel(id.hashCode()) }
    }

    fun show(context: Context, note: JSONObject) {
        val id = note.optString("id").ifEmpty { return }
        val manager = context.getSystemService(NotificationManager::class.java)
        // Answered at the computer (or it stopped waiting): nothing left to answer here.
        if (note.optBoolean("done")) { runCatching { manager.cancel(id.hashCode()) }; return }
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Permission requests", NotificationManager.IMPORTANCE_HIGH).apply {
            enableVibration(true)
        })
        fun action(allow: Boolean): PendingIntent = PendingIntent.getBroadcast(
            context, (id + allow).hashCode(),
            Intent(context, PermissionAnswer::class.java).putExtra("id", id).putExtra("allow", allow),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val text = note.optString("text")
        val shown = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle("Allow ${note.optString("title").ifEmpty { "this" }}?")
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            // The command it asks about is for you, not for whoever sees the watch lying on a table.
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setPublicVersion(publicVersion(context, "A chat needs you"))
            .addAction(Notification.Action.Builder(null, "Allow", action(true)).build())
            .addAction(Notification.Action.Builder(null, "Deny", action(false)).build())
            .setCategory(Notification.CATEGORY_CALL)
            .setTimeoutAfter(8 * 3600_000L) // the computer stops waiting after 8 hours
            .setAutoCancel(true)
            .build()
        runCatching { manager.notify(id.hashCode(), shown) }.onFailure { android.util.Log.e("CuffCode", "permission notice", it) }
        android.util.Log.i("CuffCode", "permission notice shown: $id")
    }
}

/** Allow or Deny tapped on a permission notification: tell the bridge. */
class PermissionAnswer : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getStringExtra("id") ?: return
        val allow = intent.getBooleanExtra("allow", false)
        val pending = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val result = runCatching { Api(Settings(context), context).answerPermission(id, allow) }
                // The notice goes once the answer is in (or the computer says it no longer waits for
                // one). An answer that couldn't be sent leaves it, with its buttons, to try again.
                val over = result.isSuccess || result.exceptionOrNull()?.message.orEmpty().startsWith("Already answered")
                if (over) context.getSystemService(NotificationManager::class.java).cancel(id.hashCode())
                withContext(Dispatchers.Main) {
                    val msg = result.fold({ if (allow) "Allowed" else "Denied" }, { "Not sent: ${it.message ?: "can't reach the computer"}" })
                    Toast.makeText(context, msg, Toast.LENGTH_SHORT).show()
                }
            } finally {
                pending.finish()
            }
        }
    }
}

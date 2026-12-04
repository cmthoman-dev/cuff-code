package dev.cuffcode

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Brings the push link back up after the phone restarts or the app is updated. Without it the link
 * waited for the watch's next request, and permission requests from the computer went nowhere.
 */
class StartLink : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        PushLink.ensure(context)
        // The periodic check doesn't outlive a restart or an update by itself.
        Poll.schedule(context)
    }
}

package dev.cuffcode

import android.content.Context
import android.content.pm.PackageManager

/**
 * Conversation mode keeps the app in front with the screen dimmed through its ongoing activity ([Waiting]),
 * which is a notification: on Android 13 and later it shows only with the notifications permission. Turning
 * conversation mode on asks for it, when it is missing and Android will still show the question:
 * the first time, and again on a later turning-on while Android says it would show it (after one
 * refusal). Once Android stops showing it (after a second refusal), it is not asked again. Conversation mode
 * turns on whatever the answer; without the permission the watch may leave the chat when the screen dims,
 * and a refusal is told so in one spoken line ([REFUSED]).
 */
object NoticePermission {
    const val PERMISSION = "android.permission.POST_NOTIFICATIONS"
    const val REFUSED = "Without notifications, the watch may leave the chat when the screen dims."

    /**
     * Whether turning conversation mode on asks. [sdk]: Android's version; [granted]: the permission is held;
     * [askedBefore]: turning it on has asked before; [wouldShow]: Android says it would show the question
     * again (shouldShowRequestPermissionRationale, true only after a refusal it still asks after).
     */
    fun shouldAsk(sdk: Int, granted: Boolean, askedBefore: Boolean, wouldShow: Boolean): Boolean =
        sdk >= 33 && !granted && (!askedBefore || wouldShow)

    /**
     * Switches conversation mode: [say] reads a line in the app's voice, [stopped] ends what conversation mode was
     * doing in the chat, [ask] puts up Android's question for a permission, [wouldShow] is Android's word on
     * whether it would. Turning it on asks for notifications as [shouldAsk] says.
     */
    fun switch(
        context: Context,
        settings: Settings,
        say: (String) -> Unit,
        stopped: () -> Unit,
        ask: (String) -> Unit,
        wouldShow: () -> Boolean,
        sdk: Int = android.os.Build.VERSION.SDK_INT,
    ) {
        Voice.on = !Voice.on
        settings.speak = Voice.on
        if (!Voice.on) {
            stopped()
            Waiting.stop(context)
            return
        }
        say("Conversation mode on")
        val granted = context.checkSelfPermission(PERMISSION) == PackageManager.PERMISSION_GRANTED
        if (shouldAsk(sdk, granted, settings.noticeAsked, wouldShow())) {
            settings.noticeAsked = true
            ask(PERMISSION)
        }
    }

    /** Android's answer: granted, the notice goes up at once if something needs it; refused, [say] says what that means. */
    fun answered(context: Context, granted: Boolean, say: (String) -> Unit) {
        Waiting.update(context)
        if (!granted && Voice.on) say(REFUSED)
    }
}

package dev.cuffcode

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.wear.remote.interactions.RemoteActivityHelper

/**
 * Something you picked on the watch that is not set up on the computer. The watch says so in a line or two and
 * offers the setup guide on the phone, where there is room to read it; it never just closes, or quietly does
 * something else than what was picked.
 */
enum class Missing(val text: String, val section: String) {
    /** Dictation switched to the computer, with no speech server installed there. */
    DICTATION("The dictation speech server isn't installed on your computer.", "#6-optional-dictation-on-your-computer"),

    /** Voice match, which the computer's speech server makes. */
    VOICE_MATCH("Voice match needs the dictation speech server. It isn't installed on your computer.", "#6-optional-dictation-on-your-computer"),

    /** The computer voice (its server is not installed). */
    VOICE("The computer voice server (Tontaube) isn't installed on your computer.", "#7-optional-a-natural-voice-from-your-computer"),

}

object SetupGuide {
    /** The setup guide, as GitHub shows it: readable on a phone, and the same for every version. */
    const val PAGE = "https://github.com/cmthoman-dev/cuff-code/blob/main/docs/SETUP.md"

    /** What the button that opens the guide says. */
    const val BUTTON = "Install guide"

    const val OPENED = "Opened on your phone"
    const val NO_PHONE = "Couldn't reach your phone"

    fun url(what: Missing) = PAGE + what.section

    /**
     * Opens the guide's section for [what] in the phone's browser (Wear OS hands the link to the paired phone).
     * [done] gets whether the phone took it.
     */
    fun openOnPhone(context: Context, what: Missing, done: (Boolean) -> Unit) {
        try {
            val link = Intent(Intent.ACTION_VIEW).addCategory(Intent.CATEGORY_BROWSABLE).setData(Uri.parse(url(what)))
            val sent = RemoteActivityHelper(context).startRemoteActivity(link)
            sent.addListener({ done(try { sent.get(); true } catch (e: Exception) { false }) }, androidx.core.content.ContextCompat.getMainExecutor(context))
        } catch (e: Exception) {
            done(false)
        }
    }
}

package dev.cuffcode

/**
 * What the Voice match screen says when it cannot record your voice. A dictation that cannot reach the
 * computer's speech server goes to the watch's own speech recogniser; a voiceprint cannot (only the
 * computer makes one), so the screen stays and says what is missing, in a line that fits a watch.
 */
object VoiceMatchProblem {
    const val NOT_SET_UP = "Dictation isn't set up on your computer. Voice match needs it: set it up there, then try again."
    const val NO_PHONE = "No phone connected. Voice match records through the phone."
    const val PHONE_BLOCKED = "The phone can't reach the speech server on your computer."
    const val NOT_STARTED = "The speech server on your computer didn't start. Its log there says why."
    const val NOT_READY = "The speech server on your computer isn't ready. Try again in a moment."

    /**
     * [why]: what stopped the recording (the reason a dictation would have fallen back for).
     * [serverError]: why the bridge says its speech server is off, empty when it did not say.
     */
    fun text(why: String, serverError: String = ""): String = when {
        why.contains("no phone") -> NO_PHONE
        why.contains("phone can't reach") -> PHONE_BLOCKED
        serverError.contains("not set up") -> NOT_SET_UP
        serverError.isNotBlank() -> NOT_STARTED
        else -> NOT_READY
    }
}

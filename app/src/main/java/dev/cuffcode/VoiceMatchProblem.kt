package dev.cuffcode

/**
 * What the Voice match screen says when it cannot record your voice. A dictation that cannot reach the
 * computer's speech server goes to the watch's own speech recogniser; a voiceprint cannot (only the
 * computer makes one), so the screen stays and says what is missing, in a line that fits a watch.
 */
object VoiceMatchProblem {
    const val NOT_SET_UP = "Install the speech server on your computer to use Voice match."
    const val NO_PHONE = "Connect your phone to record a voice sample."
    const val PHONE_BLOCKED = "The phone can't reach the speech server on your computer."
    const val NOT_STARTED = "The speech server didn’t start. Check the server log on your computer."
    const val NOT_READY = "The speech server on your computer isn't ready. Try again in a moment."
    const val NOT_HEARD = "No speech detected. Read the text aloud."
    const val NOT_SAVED = "Recording not saved. Tap Again to retry."
    const val NO_MODEL = "Recording not saved. Install the Voice match model on your computer."
    const val NO_ANSWER = "Your computer took too long to respond. Recording not saved. Tap Again to retry."

    /**
     * What the computer answered a voice sample with ([said]: the text of its answer): null when it saved
     * the voiceprint ("saved"). A sample is never anything else: whatever else came back (only a bridge from
     * before samples were marked could send words) is not shown, and nothing was saved.
     */
    fun reply(said: String): String? = when {
        said == "saved" -> null
        said.isBlank() -> NOT_HEARD
        else -> NOT_SAVED
    }

    /** What stopped a voice sample on its way ([message]: the error the computer or the connection gave, if any). */
    fun error(message: String?): String = when {
        message.isNullOrBlank() -> NO_ANSWER
        message.contains("speaker model") -> NO_MODEL
        else -> message
    }

    /** Problems the setup guide on the phone can fix, which trying again cannot. */
    fun needsGuide(problem: String) = problem == NOT_SET_UP || problem == NO_MODEL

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

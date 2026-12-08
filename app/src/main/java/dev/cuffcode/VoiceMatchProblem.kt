package dev.cuffcode

/**
 * What the Voice match screen says when it cannot record your voice. A dictation that cannot reach the
 * computer's speech server goes to the watch's own speech recogniser; a voiceprint cannot (only the
 * computer makes one), so the screen stays and says what is missing, in a line that fits a watch.
 */
object VoiceMatchProblem {
    const val NOT_SET_UP = "Voice match needs the dictation speech server. It isn't installed on your computer."
    const val NO_PHONE = "No phone connected. Voice match records through the phone."
    const val PHONE_BLOCKED = "The phone can't reach the speech server on your computer."
    const val NOT_STARTED = "The speech server on your computer didn't start. Its log there says why."
    const val NOT_READY = "The speech server on your computer isn't ready. Try again in a moment."
    const val NOT_HEARD = "Didn't hear you: read the text aloud"
    const val NOT_A_SAMPLE = "Nothing was saved: the computer took that as a message, not a voice sample. Tap Again."
    const val NO_MODEL = "Nothing was saved: your computer couldn't get the voice model that Voice match needs."
    const val NO_ANSWER = "Nothing was saved: your computer didn't answer in time. Tap Again to try once more."

    /**
     * What the computer answered a voice sample with ([said]: the text of its answer): null when it saved
     * the voiceprint ("saved"). Any other text means the computer read the sample as an ordinary message
     * (it was not told a sample was coming), so the words are not shown back as if they were a problem.
     */
    fun reply(said: String): String? = when {
        said == "saved" -> null
        said.isBlank() -> NOT_HEARD
        else -> NOT_A_SAMPLE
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

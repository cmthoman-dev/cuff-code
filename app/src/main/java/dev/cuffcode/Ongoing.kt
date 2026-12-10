package dev.cuffcode

/**
 * What the watch's ongoing activity ([Waiting]) says, and whether it shows at all, from the state of the
 * app alone, so each case can be tested. Why each case shows it, and what would break without it, is in
 * docs/ARCHITECTURE.md, "The always-on notices".
 *
 * It shows only in conversation mode, and only while something is really going on that needs the app kept
 * in front with the screen dimmed. It never says "Listening" unless the microphone is open.
 */
object Ongoing {
    /** Where a conversation-mode dictation (the dictation screen left to dim) is; [NONE] when none is up. */
    enum class Dictation {
        NONE,
        /** Up, the microphone not open yet (it opens at once, or once its permission is answered). */
        STARTING,
        /** The microphone is open and recording. */
        LISTENING,
        /** The microphone is closed; the computer is still turning the last words into text. */
        WRITING,
        /** The text is on the screen to check, waiting for a touch to send it. */
        REVIEW,
        /** It stopped on an error; nothing is recorded or kept. */
        FAILED,
    }

    /** What the notice says: [text] in the notification, [status] beside the small icon. */
    enum class State(val text: String, val status: String) {
        LISTENING("Listening for you", "Listening"),
        STARTING("Opening the microphone", "Starting"),
        WRITING("Writing down what you said", "Writing"),
        REVIEW("Your message is ready to send", "Ready to send"),
        READING("Reading the reply", "Reading reply"),
        /** You paused the reading of a reply (a button, the overlay or a headset's key): the app stays in front to resume it. */
        PAUSED("Reading paused", "Paused"),
        /** The reading paused between parts of the reply (more may follow): the app stays a while for it. */
        MORE("Waiting for more of the reply", "Waiting for reply"),
        WAITING("Waiting for the reply", "Waiting for reply"),
        // Waiting for a permission answer (issue #20) takes its place here, with its line in [of].
    }

    /**
     * The facts it is decided from. [conversation]: conversation mode is on. [away]: you left the app (the
     * watch face or another app) with the screen on, rather than the screen dimming or going off over it.
     * [followed]: the phone will say when an awaited reply has come (reply notifications on, through the
     * phone), so a wait left running away from the app still ends. [speaking]: a reply is being read
     * aloud now (not a line the app says, such as "Conversation mode on"). [paused]: the reading of a reply is paused,
     * to be resumed. [readingGrace]: reading a reply,
     * or that went quiet less than half a minute ago (see [Waiting.facts]). [awaiting]: a reply to what you said is awaited ([Showing.awaitingVoice]).
     */
    data class Facts(
        val conversation: Boolean,
        val away: Boolean = false,
        val followed: Boolean = false,
        val dictation: Dictation = Dictation.NONE,
        val speaking: Boolean = false,
        val readingGrace: Boolean = false,
        val awaiting: Boolean = false,
        val paused: Boolean = false,
    )

    /** What it says now; null: it is taken down (or not shown). */
    fun of(f: Facts): State? {
        if (!f.conversation) return null
        if (f.away) {
            // Away from the app, reading stops and so does the microphone: only a wait the phone will end
            // carries on (a tap on the small icon brings you back to the chat).
            return if (f.awaiting && f.followed) State.WAITING else null
        }
        when (f.dictation) {
            Dictation.LISTENING -> return State.LISTENING
            Dictation.STARTING -> return State.STARTING
            Dictation.WRITING -> return State.WRITING
            Dictation.REVIEW -> return State.REVIEW
            Dictation.FAILED, Dictation.NONE -> {}
        }
        if (f.speaking) return State.READING
        if (f.paused) return State.PAUSED
        if (f.awaiting) return State.WAITING
        if (f.readingGrace) return State.MORE
        return null
    }
}

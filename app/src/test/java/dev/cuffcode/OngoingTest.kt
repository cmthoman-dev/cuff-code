package dev.cuffcode

import dev.cuffcode.Ongoing.Dictation
import dev.cuffcode.Ongoing.Facts
import dev.cuffcode.Ongoing.State
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * When conversation mode's ongoing activity shows, and what it says, for each state of the app
 * (the audit in docs/ARCHITECTURE.md, "The always-on notices").
 */
class OngoingTest {
    private val on = Facts(conversation = true)

    @Test fun nothingGoingOnShowsNothing() {
        assertNull(Ongoing.of(on))
    }

    @Test fun conversationModeOffShowsNothingWhateverElseHolds() {
        for (f in every()) if (!f.conversation) assertNull(f.toString(), Ongoing.of(f))
    }

    @Test fun eachStateSaysWhatIsGoingOn() {
        assertEquals(State.WAITING, Ongoing.of(on.copy(awaiting = true)))
        assertEquals(State.READING, Ongoing.of(on.copy(speaking = true, readingGrace = true)))
        assertEquals(State.MORE, Ongoing.of(on.copy(readingGrace = true)))
        assertEquals(State.PAUSED, Ongoing.of(on.copy(paused = true)))
        assertEquals(State.STARTING, Ongoing.of(on.copy(dictation = Dictation.STARTING)))
        assertEquals(State.LISTENING, Ongoing.of(on.copy(dictation = Dictation.LISTENING)))
        assertEquals(State.WRITING, Ongoing.of(on.copy(dictation = Dictation.WRITING)))
        assertEquals(State.REVIEW, Ongoing.of(on.copy(dictation = Dictation.REVIEW)))
        // A dictation that failed keeps nothing and records nothing: no reason to hold the app in front.
        assertNull(Ongoing.of(on.copy(dictation = Dictation.FAILED)))
    }

    @Test fun theTextsAreTheOnesShown() {
        assertEquals("Waiting for the reply", State.WAITING.text)
        assertEquals("Reading the reply", State.READING.text)
        assertEquals("Waiting for more of the reply", State.MORE.text)
        assertEquals("Reading paused", State.PAUSED.text)
        assertEquals("Opening the microphone", State.STARTING.text)
        assertEquals("Listening for you", State.LISTENING.text)
        assertEquals("Writing down what you said", State.WRITING.text)
        assertEquals("Your message is ready to send", State.REVIEW.text)
        // No two say the same thing.
        assertEquals(State.entries.size, State.entries.map { it.text }.toSet().size)
    }

    @Test fun itNeverSaysListeningUnlessTheMicrophoneIsOpen() {
        for (f in every()) {
            val state = Ongoing.of(f) ?: continue
            val listening = state.text.contains("Listening", ignoreCase = true) || state.status.contains("Listening", ignoreCase = true)
            if (f.dictation != Dictation.LISTENING) assertNotEquals(f.toString(), true, listening)
        }
    }

    @Test fun theOpenMicrophoneComesFirst() {
        // (A reading that just ended, or a wait, is still there while you answer.)
        assertEquals(State.LISTENING, Ongoing.of(on.copy(dictation = Dictation.LISTENING, readingGrace = true, awaiting = true)))
        assertEquals(State.READING, Ongoing.of(on.copy(speaking = true, awaiting = true)))
        assertEquals(State.WAITING, Ongoing.of(on.copy(readingGrace = true, awaiting = true)))
        // A paused reading: the microphone and a reading under way come first; it comes before a wait or the pause after a reading.
        assertEquals(State.LISTENING, Ongoing.of(on.copy(dictation = Dictation.LISTENING, paused = true)))
        assertEquals(State.PAUSED, Ongoing.of(on.copy(paused = true, awaiting = true, readingGrace = true)))
    }

    @Test fun leavingTheAppTakesItDownUnlessAWaitThePhoneWillEndIsRunning() {
        val away = on.copy(away = true)
        assertNull(Ongoing.of(away))
        assertNull(Ongoing.of(away.copy(speaking = true, readingGrace = true)))
        assertNull(Ongoing.of(away.copy(dictation = Dictation.REVIEW)))
        assertNull(Ongoing.of(away.copy(paused = true)))
        // Nothing would tell the watch the reply came: it would stay up for good.
        assertNull(Ongoing.of(away.copy(awaiting = true)))
        assertEquals(State.WAITING, Ongoing.of(away.copy(awaiting = true, followed = true)))
    }

    /** Every combination of the facts. */
    private fun every(): List<Facts> {
        val out = ArrayList<Facts>()
        val tf = listOf(false, true)
        for (c in tf) for (a in tf) for (fo in tf) for (d in Dictation.entries) for (s in tf) for (g in tf) for (w in tf) for (p in tf)
            out.add(Facts(c, a, fo, d, s, g, w, p))
        return out
    }
}

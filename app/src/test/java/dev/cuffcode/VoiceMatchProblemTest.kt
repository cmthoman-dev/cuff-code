package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** What Voice match says when it cannot record (see [VoiceMatchProblem]): the reason, not a closed screen. */
class VoiceMatchProblemTest {
    @Test fun noDictationOnTheComputerSaysSo() =
        assertEquals(VoiceMatchProblem.NOT_SET_UP, VoiceMatchProblem.text("the speech server isn't ready", "Speech to text is not set up (no C:\\x\\.venv: install.ps1 -Dictation)"))

    @Test fun aServerThatCouldNotStartPointsAtItsLog() =
        assertEquals(VoiceMatchProblem.NOT_STARTED, VoiceMatchProblem.text("the speech server isn't ready", "The speech server could not start: spawn ENOENT"))

    @Test fun aServerThatGaveNoReasonIsNotReadyYet() =
        assertEquals(VoiceMatchProblem.NOT_READY, VoiceMatchProblem.text("the speech server isn't ready"))

    @Test fun thePhoneIsNamedWhenItIsThePhone() {
        assertEquals(VoiceMatchProblem.NO_PHONE, VoiceMatchProblem.text("no phone connected", "Speech to text is not set up"))
        assertEquals(VoiceMatchProblem.PHONE_BLOCKED, VoiceMatchProblem.text("the phone can't reach the speech server"))
    }

    @Test fun aSavedSampleIsNoProblem() = assertNull(VoiceMatchProblem.reply("saved"))

    @Test fun nothingHeardSaysSo() = assertEquals(VoiceMatchProblem.NOT_HEARD, VoiceMatchProblem.reply(" "))

    /**
     * The bug: a sample the computer read as an ordinary message came back as its words, and the screen
     * showed them as the problem, with Again and Close and no word of what went wrong.
     */
    @Test fun wordsBackMeanTheComputerTookItForAMessage() {
        val line = VoiceMatchProblem.reply("Hi Claude, can you check the build and run the tests?")
        assertEquals(VoiceMatchProblem.NOT_A_SAMPLE, line)
        assertFalse(line!!.contains("check the build"))
    }

    /** The speech server's own words when its speaker model is missing or fails its checksum. */
    @Test fun aSpeakerModelThatCannotBeHadSaysSo() {
        assertEquals(VoiceMatchProblem.NO_MODEL, VoiceMatchProblem.error("the downloaded speaker model is not the expected file (checksum differs)"))
        assertEquals(VoiceMatchProblem.NO_MODEL, VoiceMatchProblem.error("the speaker model could not be downloaded (timed out)"))
        assertTrue(VoiceMatchProblem.needsGuide(VoiceMatchProblem.NO_MODEL))
        assertTrue(VoiceMatchProblem.needsGuide(VoiceMatchProblem.NOT_SET_UP))
        assertFalse(VoiceMatchProblem.needsGuide(VoiceMatchProblem.NOT_A_SAMPLE))
    }

    @Test fun noAnswerSaysNothingWasSaved() {
        assertEquals(VoiceMatchProblem.NO_ANSWER, VoiceMatchProblem.error(null))
        assertEquals(VoiceMatchProblem.NO_ANSWER, VoiceMatchProblem.error(""))
    }

    @Test fun theServersOwnPlainReasonIsShownAsItIs() =
        assertEquals("Not enough speech: read the text aloud for 15 seconds or so", VoiceMatchProblem.error("Not enough speech: read the text aloud for 15 seconds or so"))

    @Test fun everyLineFitsAWatch() {
        for (line in listOf(VoiceMatchProblem.NOT_SET_UP, VoiceMatchProblem.NO_PHONE, VoiceMatchProblem.PHONE_BLOCKED, VoiceMatchProblem.NOT_STARTED, VoiceMatchProblem.NOT_READY,
                VoiceMatchProblem.NOT_HEARD, VoiceMatchProblem.NOT_A_SAMPLE, VoiceMatchProblem.NO_MODEL, VoiceMatchProblem.NO_ANSWER)) {
            assertTrue(line, line.length <= 100)
        }
    }
}

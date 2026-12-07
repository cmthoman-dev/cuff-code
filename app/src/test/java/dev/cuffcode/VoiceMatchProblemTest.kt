package dev.cuffcode

import org.junit.Assert.assertEquals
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

    @Test fun everyLineFitsAWatch() {
        for (line in listOf(VoiceMatchProblem.NOT_SET_UP, VoiceMatchProblem.NO_PHONE, VoiceMatchProblem.PHONE_BLOCKED, VoiceMatchProblem.NOT_STARTED, VoiceMatchProblem.NOT_READY)) {
            assertTrue(line, line.length <= 100)
        }
    }
}

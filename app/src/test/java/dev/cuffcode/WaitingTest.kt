package dev.cuffcode

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.time.Duration

/**
 * Conversation mode's ongoing activity as the watch posts it: shown only while something is going on, saying
 * what, and taken down the moment it ends. It never says "Listening" without an open microphone.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WaitingTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    private fun idle(ms: Long = 0) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    private fun notice(): Notification? =
        shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications.firstOrNull { it.channelId == "waiting" }

    /** What it says; null when it is not up. */
    private fun says(): String? = notice()?.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    @Before fun inTheAppInConversationMode() {
        Voice.on = true
        Showing.awaitingVoice = false
        Showing.resumed = true
        Showing.dictating = false
        Showing.screenOffAt = 0
        Waiting.readingReply = { false }
        Waiting.pausedReply = { false }
        Waiting.forgetReading()
        Settings(context).notify = false
        Waiting.dictation(context, Ongoing.Dictation.NONE)
        idle()
    }

    @After fun reset() {
        Waiting.readingReply = { Voice.readingReply() }
        Waiting.pausedReply = { Voice.pausedReply() }
        Waiting.clock = { System.currentTimeMillis() }
        Waiting.forgetReading()
        Voice.on = false
        Showing.awaitingVoice = false
        Showing.resumed = false
        Waiting.dictation(context, Ongoing.Dictation.NONE)
        idle()
    }

    @Test fun notShownWithTheScreenAwakeAndNothingPending() {
        Waiting.update(context)
        idle()
        assertNull(says())
    }

    @Test fun waitingForTheReplySaysSoAndGoesWhenItComes() {
        Waiting.start(context, "Trip planner")
        idle()
        assertEquals("Waiting for the reply", says())
        assertEquals("Trip planner", notice()?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString())
        Waiting.stop(context)
        idle()
        assertNull(says())
    }

    @Test fun listeningGoesTheMomentTheDictationCloses() {
        // The dictation screen, dimmed, with the microphone open.
        Showing.dictating = true
        Waiting.dictation(context, Ongoing.Dictation.LISTENING)
        idle()
        assertEquals("Listening for you", says())
        // Cancelled (or sent) well before the half minute the reading's grace used to keep it.
        Waiting.dictation(context, Ongoing.Dictation.NONE)
        Showing.dictating = false
        idle()
        assertNull(says())
    }

    @Test fun theMicrophoneClosedIsNotListening() {
        Showing.dictating = true
        Waiting.dictation(context, Ongoing.Dictation.LISTENING)
        Waiting.dictation(context, Ongoing.Dictation.WRITING)
        idle()
        assertEquals("Writing down what you said", says())
        Waiting.dictation(context, Ongoing.Dictation.REVIEW)
        idle()
        assertEquals("Your message is ready to send", says())
        // Failed: nothing is kept, nothing needs the app in front.
        Waiting.dictation(context, Ongoing.Dictation.FAILED)
        idle()
        assertNull(says())
    }

    @Test fun anAnswerSentThenTheReplyCameLeavesNothingBehind() {
        Showing.dictating = true
        Waiting.dictation(context, Ongoing.Dictation.LISTENING)
        // Sent: the dictation screen closes and the chat waits for the reply.
        Waiting.dictation(context, Ongoing.Dictation.NONE)
        Showing.dictating = false
        Waiting.start(context, "Trip planner")
        idle()
        assertEquals("Waiting for the reply", says())
        // The reply came (nothing is being read yet): it used to say "Reading the reply" here, then "Listening".
        Waiting.stop(context)
        idle()
        assertNull(says())
    }

    /** You paused the reading: it says so, and stays while paused (the app kept in front to resume it), then goes. */
    @Test fun aPausedReadingSaysSoUntilItEnds() {
        var reading = true
        var paused = false
        var now = 1_000_000L
        Waiting.clock = { now }
        Waiting.readingReply = { reading }
        Waiting.pausedReply = { paused }
        Waiting.reading(context)
        idle()
        assertEquals("Reading the reply", says())
        reading = false; paused = true
        Waiting.reading(context)
        idle()
        assertEquals("Reading paused", says())
        // Still paused well past the half minute after the last sound.
        now += 60_000
        idle(2_000)
        assertEquals("Reading paused", says())
        // Resumed.
        paused = false; reading = true
        Waiting.reading(context)
        idle()
        assertEquals("Reading the reply", says())
    }

    @Test fun aReplyReadThenThePauseAfterItThenNothing() {
        var reading = true
        var now = 1_000_000L
        Waiting.clock = { now }
        Waiting.readingReply = { reading }
        Waiting.reading(context)
        idle()
        assertEquals("Reading the reply", says())
        // The reading ends: noticed at the next look, two seconds on at most.
        reading = false
        now += 2_000
        idle(2_000)
        assertEquals("Waiting for more of the reply", says())
        now += 30_000
        idle(2_000)
        assertNull(says())
    }

    @Test fun theConversationModeOnLineIsNotAReply() {
        // Read by the app's reader, as turning conversation mode on reads it: no notice, as nothing is kept in
        // front for a line that is over in a moment (it used to say "Reading the reply", for minutes where the
        // computer voice was still loading).
        Waiting.readingReply = { Voice.readingReply() }
        Voice.computer = false
        val reader = Voice.reader(context, Api(Settings(context), context))
        reader.say("Conversation mode on", reply = false)
        assertEquals(false, reader.readingReply)
        Waiting.update(context)
        idle()
        assertNull(says())
        reader.stop()
    }

    @Test fun goneAfterLeavingForTheWatchFace() {
        Showing.dictating = true
        Waiting.dictation(context, Ongoing.Dictation.REVIEW)
        idle()
        assertEquals("Your message is ready to send", says())
        // The screen paused and stopped with the screen on, and nothing of the app came up again. It goes at
        // once, with nothing left for later: Wear OS freezes the app's process moments after (seen on the
        // emulated watch, where a look put off by a second never ran and the notice stayed on the watch face).
        Showing.dictating = false
        Showing.resumed = false
        Waiting.stopped(context)
        assertNull(says())
        // Back in the app: it is there again, still waiting for a touch to send.
        Showing.dictating = true
        Waiting.update(context)
        idle()
        assertEquals("Your message is ready to send", says())
    }

    @Test fun goingToTheDictationScreenAndBackDoesNotTakeItDown() {
        Waiting.start(context, "Trip planner")
        idle()
        // The chat pauses as the dictation screen opens over it, which resumes before the chat stops.
        Showing.resumed = false
        Showing.dictating = true
        Waiting.dictation(context, Ongoing.Dictation.LISTENING)
        Waiting.stopped(context)
        assertEquals("Listening for you", says())
        // And back: the chat resumes before the dictation screen stops.
        Waiting.dictation(context, Ongoing.Dictation.NONE)
        Showing.dictating = false
        Showing.resumed = true
        Waiting.update(context)
        Waiting.stopped(context)
        assertEquals("Waiting for the reply", says())
    }

    @Test fun aWaitStaysAwayFromTheAppOnlyWhileThePhoneWillEndIt() {
        Waiting.start(context, "Trip planner")
        Showing.resumed = false
        Waiting.stopped(context)
        // Reply notifications off: nothing would ever say the reply came.
        assertNull(says())
        Settings(context).notify = true
        Settings(context).viaPhone = true
        Waiting.update(context)
        idle()
        assertEquals("Waiting for the reply", says())
    }

    @Test fun theScreenGoingOffKeepsAWait() {
        Waiting.start(context, "Trip planner")
        Showing.resumed = false
        Showing.screenOffAt = System.currentTimeMillis()
        Waiting.stopped(context)
        assertEquals("Waiting for the reply", says())
    }

    @Test fun aMessageThatDidNotGoEndsTheWait() {
        Waiting.start(context, "Trip planner")
        idle()
        Waiting.notSent(context)
        idle()
        assertEquals(false, Showing.awaitingVoice)
        assertNull(says())
    }

    @Test fun conversationModeOffShowsNothing() {
        Voice.on = false
        Waiting.start(context, "Trip planner")
        idle()
        assertNull(says())
    }

    @Test fun theDictationScreenTellsListeningOnlyWithTheMicrophoneOpen() {
        for (stage in VoiceActivity.Stage.entries) {
            assertEquals(Ongoing.Dictation.WRITING.takeIf { stage == VoiceActivity.Stage.LISTENING }
                ?: expected(stage), VoiceActivity.dictationNow(stage, micOpen = false))
            assertEquals(Ongoing.Dictation.LISTENING.takeIf { stage == VoiceActivity.Stage.LISTENING || stage == VoiceActivity.Stage.CHECKING }
                ?: expected(stage), VoiceActivity.dictationNow(stage, micOpen = true))
        }
    }

    private fun expected(stage: VoiceActivity.Stage) = when (stage) {
        VoiceActivity.Stage.CHECKING -> Ongoing.Dictation.STARTING
        VoiceActivity.Stage.LISTENING -> Ongoing.Dictation.LISTENING
        VoiceActivity.Stage.WORKING -> Ongoing.Dictation.WRITING
        VoiceActivity.Stage.REVIEW -> Ongoing.Dictation.REVIEW
        VoiceActivity.Stage.FAILED -> Ongoing.Dictation.FAILED
    }
}

package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * When a pause sends a dictated message by itself, with the clock moved only by the test. The bug these
 * pin: holding Send to resume, with Voice match on, counted the quiet from the PC's last "you" answer
 * and sent at once. Backspace waits 10 seconds, but only the last 3 show as a countdown.
 */
class SendTimerTest {
    private val loud = 2000.0
    private val quiet = 20.0
    private var now = 1_000_000L

    /** Voice match is on: the PC answers about each half second, a bit late. */
    private fun matching(autoMs: Int = 3_000): SendTimer = SendTimer(autoMs).also { it.reset(); it.onMatch(now) }

    /** Runs [ms] of microphone reads (100 ms each); the PC says every block was you when [mine]. Returns the first time it would send (ms into the run), or -1. */
    private fun run(t: SendTimer, ms: Int, rms: Double, mine: Boolean, paused: Boolean = false): Int {
        var sent = -1
        var at = 0
        while (at < ms) {
            now += 100; at += 100
            // The PC's answer for the block, as it arrives: you, or silence.
            if (at % 500 == 0) t.onVoice(now, mine)
            if (t.tick(now, 100, rms, paused) <= 0 && sent < 0) sent = at
        }
        return sent
    }

    @Test fun aPauseSendsAfterTheQuietYouSet() {
        val t = matching()
        run(t, 2_000, loud, true)
        val sent = run(t, 6_000, quiet, false)
        assertTrue("sent after about 3 s of quiet, was $sent", sent in 2_500..4_000)
    }

    @Test fun nothingSendsBeforeYouHaveSpoken() {
        val t = matching()
        assertEquals(-1, run(t, 20_000, quiet, false))
        assertFalse(t.heard)
    }

    @Test fun aBackspaceGivesTenSecondsThenSends() {
        val t = matching()
        run(t, 2_000, loud, true)
        run(t, 1_000, quiet, false)
        t.extend(now) // Backspace tapped
        val sent = run(t, 20_000, quiet, false)
        assertTrue("sent about 10 s after the tap, was $sent", sent in 9_500..11_500)
    }

    @Test fun speakingAfterABackspaceGoesBackToTheUsualPause() {
        val t = matching()
        run(t, 2_000, loud, true)
        t.extend(now)
        run(t, 2_000, quiet, false) // reading what it heard
        run(t, 2_000, loud, true)   // and saying the next thing
        val sent = run(t, 20_000, quiet, false)
        assertTrue("sent after the usual 3 s, was $sent", sent in 2_500..4_500)
    }

    @Test fun eachBackspaceStartsTheTenSecondsOver() {
        val t = matching()
        run(t, 2_000, loud, true)
        repeat(3) {
            t.extend(now)
            assertEquals("still waiting", -1, run(t, 6_000, quiet, false))
        }
        val sent = run(t, 20_000, quiet, false)
        assertTrue("sent 10 s after the last tap (6 s of it already gone), was $sent", sent in 3_000..5_000)
    }

    @Test fun holdingSendStopsItUntilResumed() {
        val t = matching()
        run(t, 2_000, loud, true)
        assertEquals(-1, run(t, 30_000, quiet, false, paused = true))
        t.restart(now) // held again: count the quiet from now
        val sent = run(t, 10_000, quiet, false)
        assertTrue("sent 3 s after resuming, was $sent", sent in 2_500..4_000)
    }

    @Test fun noVoiceMatchUsesLoudness() {
        val t = SendTimer(3_000).also { it.reset() }
        run(t, 2_000, loud, false)
        assertTrue(t.heard)
        val sent = run(t, 6_000, quiet, false)
        assertTrue("sent after about 3 s of quiet, was $sent", sent in 2_500..3_500)
    }

    @Test fun theTapItselfIsNotYouTalking() {
        val t = SendTimer(3_000).also { it.reset() } // no voice match: loudness counts, except just after the tap
        run(t, 2_000, loud, false)
        t.extend(now)
        run(t, 500, loud, false) // the click and buzz of the tap itself
        val sent = run(t, 20_000, quiet, false)
        assertTrue("the ten seconds stood, sent $sent", sent in 8_500..10_500)
    }

    @Test fun aBackspaceWaitsTenSecondsButCountsDownOnlyTheLastThree() {
        val t = matching()
        run(t, 2_000, loud, true)
        t.extend(now)
        var shownAt = -1
        var at = 0
        while (at < 12_000) {
            now += 100; at += 100
            if (at % 500 == 0) t.onVoice(now, false)
            val left = t.tick(now, 100, quiet, false)
            // The Send button and the dimmed ring show [left] only while it is within [span].
            if (shownAt < 0 && left in 1..t.span) shownAt = at
        }
        assertEquals(SendTimer.COUNTDOWN_MS, t.span)
        assertTrue("the countdown showed from about 7 s, was $shownAt", shownAt in 6_500..7_500)
    }

    @Test fun tappingSendDuringTheCountdownShowsTheFullTenSeconds() {
        val t = matching()
        run(t, 2_000, loud, true)
        run(t, 1_000, quiet, false)
        t.more()
        now += 100
        val left = t.tick(now, 100, quiet, false)
        assertEquals(SendTimer.EXTEND_TO_MS, t.span)
        assertTrue("about 10 s left, was $left", left in 9_000..10_000)
    }

    @Test fun anotherMessageStartsFresh() {
        val t = matching()
        run(t, 2_000, loud, true)
        t.extend(now)
        t.reset()
        assertFalse(t.heard)
        t.onMatch(now)
        assertEquals(-1, run(t, 10_000, quiet, false))
    }
}

/**
 * A busy PC reads the audio seconds late (0.3 s becomes 1 to 4 s). The count to send must not begin
 * until its text has caught up with the audio up to where the quiet began, so words arriving late can
 * never start it over after it was shown. [audio] is the test's own count of what the watch has sent.
 */
class SendTimerCatchUpTest {
    private val loud = 2000.0
    private val quiet = 20.0
    private var now = 1_000_000L
    private var audio = 0

    private fun matching(): SendTimer = SendTimer(3_000).also { it.reset(); it.onMatch(now) }
    private fun plain(): SendTimer = SendTimer(3_000).also { it.reset() }

    /** What a tick showed, as the Send button and the dimmed ring decide it. */
    private class Seen(var sent: Int = -1, var shownAt: Int = -1, var shownWhileBehind: Boolean = false, var left: Int = Int.MAX_VALUE, var grew: Boolean = false)

    /**
     * [ms] of reads, 100 ms each. The PC says each half second whether it was you, about half a second
     * late ([mine]), and its text covers [covers] of the audio then. [at] runs through the run.
     */
    private fun run(t: SendTimer, ms: Int, rms: Double, mine: Boolean, covers: (Int) -> Int, each: (Int) -> Unit = {}): Seen {
        val seen = Seen()
        var at = 0
        while (at < ms) {
            now += 100; at += 100; audio += 100
            if (at % 500 == 0) t.onVoice(now, mine, if (mine) maxOf(0, audio - 500) else -1)
            if (at % 200 == 0) t.onCovered(covers(audio))
            each(at)
            val left = t.tick(now, 100, rms, false)
            val shown = !t.behind && left in 1..t.span
            if (shown && t.heard && seen.shownAt < 0) seen.shownAt = at
            if (t.behind && shown) seen.shownWhileBehind = true
            if (shown && seen.left != Int.MAX_VALUE && left > seen.left) seen.grew = true
            if (shown) seen.left = left else seen.left = Int.MAX_VALUE
            if (left <= 0 && seen.sent < 0) seen.sent = at
        }
        return seen
    }

    private val keepingUp = { a: Int -> maxOf(0, a - 300) }
    /** While you talk it is 1.5 s behind, so when the quiet begins there is that much it has not read. */
    private val late = { a: Int -> maxOf(0, a - 1_500) }

    @Test fun theCountdownDoesNotStartWhileTheTextIsBehind() {
        val t = matching()
        run(t, 2_000, loud, true, late)
        val behind = run(t, 8_000, quiet, false, { 500 }) // the PC has only read the first half second
        assertEquals("nothing sent while behind", -1, behind.sent)
        assertEquals("no countdown shown while behind", -1, behind.shownAt)
        assertTrue(t.behind)
    }

    @Test fun itStartsOnceTheTextHasCaughtUp() {
        val t = matching()
        run(t, 2_000, loud, true, late)
        run(t, 4_000, quiet, false, { 500 })
        assertTrue(t.behind)
        val after = run(t, 8_000, quiet, false, keepingUp) // the late words arrive
        assertTrue("shown from the moment it caught up, was ${after.shownAt}", after.shownAt in 1..600)
        assertTrue("sent about 3 s after catching up, was ${after.sent}", after.sent in 2_500..4_000)
        assertFalse(t.behind)
    }

    /**
     * The PC says the text is still settling (the part's words not final, then its careful re-read): no
     * countdown shows and nothing is sent until it has settled; then the countdown runs whole.
     */
    @Test fun noCountdownWhileTheTextSettles() {
        val t = matching()
        t.onSettling(now, true)
        run(t, 2_000, loud, true, keepingUp)
        val after = run(t, 9_000, quiet, false, keepingUp) { at ->
            if (at == 2_000) t.onText(now) // the part is kept, and its careful re-read comes...
            if (at == 3_500) { t.onText(now); t.onSettling(now, false) } // ...and settles it
        }
        assertTrue("no countdown before it settled, was at ${after.shownAt}", after.shownAt >= 3_500)
        assertFalse("the countdown never went back up", after.grew)
        assertTrue("sent a whole countdown after it settled, was ${after.sent}", after.sent in 6_400..6_700)
    }

    /** Talking again while it settles starts the quiet over, as ever. */
    @Test fun talkingStillStartsItOver() {
        val t = plain()
        t.onSettling(now, true)
        run(t, 1_000, loud, false, keepingUp)
        run(t, 1_000, quiet, false, keepingUp)
        t.onSettling(now, false)
        run(t, 1_000, loud, false, keepingUp)
        val after = run(t, 8_000, quiet, false, keepingUp)
        assertTrue("sent a pause after the talking, was ${after.sent}", after.sent in 2_900..3_200)
    }

    /** Settled already, a long pause counts all of it: the countdown is its last part. */
    @Test fun aLongPauseCountsTheQuietBeforeTheCountdown() {
        val t = SendTimer(6_000).also { it.reset() }
        t.onSettling(now, true)
        run(t, 1_000, loud, false, keepingUp)
        val after = run(t, 9_000, quiet, false, keepingUp) { at -> if (at == 2_000) t.onSettling(now, false) }
        assertTrue("the countdown shows only from when it settled, was at ${after.shownAt}", after.shownAt in 3_000..3_200)
        assertTrue("sent 6 s after the talking, was ${after.sent}", after.sent in 5_900..6_200)
    }

    /** A server that never says it settled is not waited for past the cap. */
    @Test fun aServerThatNeverSettlesIsNotWaitedForever() {
        val t = plain()
        t.onSettling(now, true)
        run(t, 1_000, loud, false, keepingUp)
        val after = run(t, 16_000, quiet, false, keepingUp)
        assertTrue("sent after the cap, was ${after.sent}", after.sent in 10_000..13_500)
    }

    /** An older server says nothing of settling: a late change to the text still runs the countdown whole after it. */
    @Test fun withoutTheServersWordALateChangeRunsTheCountdownAfterIt() {
        val t = plain()
        run(t, 2_000, loud, false, keepingUp)
        val after = run(t, 8_000, quiet, false, keepingUp) { at -> if (at == 2_500) t.onText(now) }
        assertTrue("sent a countdown after the change, was ${after.sent}", after.sent in 5_300..5_800)
    }

    /**
     * A short opening the PC judged borderline is held back until the speech after it is known, then
     * answered all at once: the "yes" for the first block arrives late, with its earlier end, just before
     * the ones for the blocks after it. That must not confuse the quiet counting or the catch-up.
     */
    @Test fun aLateYesForAnEarlierBlockDoesNotConfuseTheCount() {
        val t = matching()
        // 1.5 s of speech with no answer from the PC at all (it is holding the opening back)
        repeat(15) { now += 100; audio += 100; t.tick(now, 100, loud, false) }
        assertFalse("nothing said to be you yet", t.heard)
        // then the answers for the three blocks so far, oldest first, and the text up to the third
        t.onVoice(now, true, 500); t.onVoice(now, true, 1_000); t.onVoice(now, true, 1_500)
        t.onCovered(1_200)
        now += 100; audio += 100
        assertTrue(t.tick(now, 100, loud, false) > 0)
        assertTrue(t.heard)
        run(t, 1_000, loud, true, keepingUp)
        val after = run(t, 8_000, quiet, false, keepingUp)
        assertFalse("no countdown while the text was behind", after.shownWhileBehind)
        assertFalse("the countdown never went back up", after.grew)
        assertTrue("sent about 3 s after the speech ended, was ${after.sent}", after.sent in 2_500..4_500)
    }

    @Test fun aPcThatNeverCatchesUpIsGivenUpOn() {
        val t = matching()
        run(t, 2_000, loud, true, late)
        val seen = run(t, 20_000, quiet, false, { 500 })
        assertTrue("sent after the cap of ${SendTimer.CATCHUP_CAP_MS} ms of quiet, was ${seen.sent}", seen.sent in 9_500..10_600)
    }

    @Test fun withoutVoiceMatchLoudnessIsWaitedOnTheSameWay() {
        val t = plain()
        run(t, 2_000, loud, false, late)
        assertTrue(t.heard)
        val behind = run(t, 5_000, quiet, false, { 500 })
        assertEquals(-1, behind.sent)
        assertEquals(-1, behind.shownAt)
        val after = run(t, 8_000, quiet, false, keepingUp)
        assertTrue("sent about 3 s after catching up, was ${after.sent}", after.sent in 2_500..4_000)
    }

    @Test fun speakingOnWhileBehindSendsNothingAndTheQuietCountsFromTheEnd() {
        val t = matching()
        run(t, 2_000, loud, true, { a -> maxOf(0, a - 1_500) }) // always 1.5 s behind, even while talking
        val seen = run(t, 10_000, quiet, false, { a -> maxOf(0, a - 1_500) }) // and a quiet where it catches up by itself
        // 1.5 s behind means the text reaches the end of the speech 1.5 s into the quiet.
        assertTrue("sent about 3 s after it caught up, was ${seen.sent}", seen.sent in 3_500..5_500)
    }

    @Test fun backspaceWhileBehindWaitsForTheCatchUpThenTenSecondsWithTheLastThreeShown() {
        val t = matching()
        run(t, 2_000, loud, true, late)
        run(t, 1_000, quiet, false, { 500 })
        t.extend(now)
        val behind = run(t, 3_000, quiet, false, { 500 })
        assertEquals(-1, behind.sent)
        assertEquals(-1, behind.shownAt)
        val after = run(t, 20_000, quiet, false, keepingUp)
        assertTrue("sent about 10 s after catching up, was ${after.sent}", after.sent in 9_000..11_500)
        assertTrue("the last 3 s showed from about 7 s, was ${after.shownAt}", after.shownAt in 6_500..8_000)
    }

    @Test fun aServerThatDoesNotSayHowFarItHasReadIsNotWaitedFor() {
        val t = matching()
        var at = 0
        while (at < 2_000) { now += 100; at += 100; if (at % 500 == 0) t.onVoice(now, true); t.tick(now, 100, loud, false) }
        var sent = -1
        at = 0
        while (at < 8_000) {
            now += 100; at += 100
            if (at % 500 == 0) t.onVoice(now, false)
            if (t.tick(now, 100, quiet, false) <= 0 && sent < 0) sent = at
        }
        assertTrue("sent after about 3 s, was $sent", sent in 2_500..4_000)
        assertFalse(t.behind)
    }

    // ---- The microphone opens before the channel to the PC: what it hears waits, then goes in at once. ----

    /** [ms] of microphone reads, 100 ms each, [at] answering for each read; the ms into the run it would first send, or -1. */
    private fun feed(t: SendTimer, ms: Int, rms: Double, each: (Int) -> Unit = {}): Int {
        var sent = -1
        var at = 0
        while (at < ms) {
            now += 100; at += 100
            each(at)
            if (t.tick(now, 100, rms, false) <= 0 && sent < 0) sent = at
        }
        return sent
    }

    /** A recording whose first second is speech and next 2.5 s quiet, all heard before the channel opened; 3.5 s of audio. */
    private fun bufferedStart(autoMs: Int = 3_000): SendTimer {
        val t = SendTimer(autoMs)
        t.reset(); t.holdForServer()
        assertEquals(-1, feed(t, 1_000, loud))
        assertEquals("the quiet before the channel is open doesn't send", -1, feed(t, 2_500, quiet))
        return t
    }

    @Test fun quietHeardBeforeTheChannelOpensNeverSendsOrShows() {
        val t = bufferedStart()
        assertEquals(-1, feed(t, 20_000, quiet)) // the channel never opens: nothing is counted
        assertTrue(t.behind)
    }

    @Test fun theBufferedStartIsNotSentBeforeTheServerHasIt() {
        val t = bufferedStart()
        t.channelOpen(now, 3_500) // the whole 3.5 s goes into the channel now
        // The server is working through the burst: no word yet. The quiet already gone stands for nothing.
        assertEquals(-1, feed(t, 2_900, quiet))
        assertTrue(t.behind)
    }

    @Test fun itCountsAfterTheServersFirstAnswerToTheBurst() {
        val t = bufferedStart()
        t.channelOpen(now, 3_500)
        feed(t, 1_000, quiet)
        t.onCovered(1_000) // its text now covers the first second: all that was said
        t.onText(now)
        val sent = feed(t, 8_000, quiet)
        assertFalse(t.behind)
        assertTrue("sent about 3 s after the answer, was $sent", sent in 2_500..4_000)
    }

    @Test fun aServerStillBehindTheSpeechKeepsItWaiting() {
        val t = bufferedStart()
        t.channelOpen(now, 3_500)
        feed(t, 500, quiet)
        t.onCovered(200) // it has read 0.2 s of the 1 s said
        assertEquals(-1, feed(t, 6_000, quiet))
        assertTrue(t.behind)
        t.onCovered(1_000) // the audio counts from the true start: its "at" is in the same ms as the watch's own count
        val sent = feed(t, 8_000, quiet)
        assertFalse(t.behind)
        assertTrue("sent about 3 s after catching up, was $sent", sent in 2_500..4_000)
    }

    @Test fun withoutAnAnswerItCountsAfterTheServerHadItsTime() {
        val t = bufferedStart()
        t.channelOpen(now, 3_500)
        val sent = feed(t, 12_000, quiet) // nothing ever comes back (silence heard, or no word)
        assertTrue("sent 3 s of waiting plus 3 s of quiet after the channel opened, was $sent", sent in 5_500..7_000)
    }

    @Test fun littleBufferedIsNotHeldBackAtAll() {
        val t = SendTimer(3_000)
        t.reset(); t.holdForServer()
        feed(t, 200, loud)
        t.channelOpen(now, 200) // the channel opened at once: nothing waited
        val sent = feed(t, 8_000, quiet)
        assertTrue("sent about 3 s after the speech, was $sent", sent in 2_500..4_000)
    }

    @Test fun voiceMatchAnswersToTheBurstCountFromWhenTheyArrive() {
        val t = bufferedStart()
        t.channelOpen(now, 3_500)
        feed(t, 300, quiet)
        t.onMatch(now)
        t.onVoice(now, true, 1_000) // the first second was you; its answer arrives only now
        t.onCovered(1_000)
        assertEquals("not at once", -1, feed(t, 2_400, quiet) { if (it % 500 == 0) t.onVoice(now, false) })
        val sent = feed(t, 4_000, quiet) { if (it % 500 == 0) t.onVoice(now, false) }
        assertTrue("sent about 3 s after the answer, was $sent", sent in 100..1_500)
    }

    @Test fun voiceMatchStillNeedsYourVoiceForTheBufferedStart() {
        val t = bufferedStart()
        t.channelOpen(now, 3_500)
        t.onMatch(now)
        // The PC says the buffered sound wasn't you: nothing was said, and nothing sends.
        assertEquals(-1, feed(t, 20_000, quiet) { if (it % 500 == 0) t.onVoice(now, false, 1_000) })
        assertFalse(t.heard)
    }

    @Test fun theBuzzIsNotYouTalking() {
        val t = SendTimer(3_000)
        t.reset()
        t.deafFor(now, 400)
        feed(t, 300, loud) // the watch's own buzz, heard by its microphone
        assertFalse(t.heard)
        assertFalse(t.sawSound)
        feed(t, 300, loud)
        assertTrue(t.heard)
        assertTrue(t.sawSound)
    }
}

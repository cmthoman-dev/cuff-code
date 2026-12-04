package dev.cuffcode

/**
 * When a pause sends a dictated message by itself (Settings, Send after a pause): the quiet is counted
 * here, one tick for each 100 ms the microphone gives, and [tick] says how long is left. Kept apart
 * from the screen so the rules can be tested with a clock that is only moved by the test.
 *
 * With Voice match the PC says which of what it heard was you ([onVoice], about a second late), and
 * that decides the quiet; without it, loudness does. Backspace
 * ([extend]) gives 10 seconds from that moment to fix the text (the Send button still counts down only the
 * last 3 of them), and speaking again goes back to the
 * usual pause. Only [paused] (Send held) stops sending by itself for good.
 *
 * Talking starts the quiet over. The text still settling does not start the countdown at all: the speech
 * server says while words of the part being spoken are not final, or a finished part is still being
 * re-read carefully ([onSettling]); meanwhile no countdown shows and it can't send. The quiet before
 * that counts towards the pause, but the countdown itself ([span]) runs only from when the text
 * settled (or last changed, for a server that doesn't say), so it never shows text still about to change.
 * A server that stays unsettled through [CATCHUP_CAP_MS] of quiet is not waited for any longer.
 *
 * The quiet counts only once the PC's text has caught up with what was said: its live passes take
 * 0.3 s, but a busy PC can be seconds behind, and words arriving late would start the count over.
 * The PC says how much of the audio its text covers ([onCovered]) and where each block it judged to
 * be you ends ([onVoice]); this counts the audio it has given the PC itself. While the text is behind
 * where the quiet began ([behind]) none of the quiet counts and no countdown shows. A PC that never
 * catches up is waited for [CATCHUP_CAP_MS] of quiet, then it goes on as it would without this; one
 * that doesn't say how far it has read (an older speech server) isn't waited for at all.
 *
 * The microphone opens before the channel to the PC does, and what it hears meanwhile is kept and sent
 * once the channel is up ([holdForServer], [channelOpen]). The ticks for that audio come in real time,
 * so [audioMs] counts it from the true start, the same audio the PC's "at" counts; but while it is
 * all still waiting to be sent none of the quiet counts and no countdown shows, and it goes on counting
 * from the PC's first answer to it (or a few seconds after the channel opened, if none comes).
 */
class SendTimer(
    /** Seconds of quiet that send, in ms (Settings); 0 is off. */
    private val autoMs: Int,
) {
    // What the PC says (set from the thread that reads its answers).
    @Volatile private var matchOn = false
    @Volatile private var heardMine = false
    @Volatile private var lastMineAt = 0L
    @Volatile private var lastServerAt = 0L
    /** When the text the PC sends last changed. */
    @Volatile private var textAt = 0L
    /** The PC says the text is still settling (see the class comment); [settleKnown] once it has said anything about it. */
    @Volatile private var textSettling = false
    @Volatile private var settleKnown = false
    /** When the PC last said the text had settled. */
    @Volatile private var settledAt = 0L
    /** Ms of audio the PC's text covers; -1 until it says (and always, for a server that can't). */
    @Volatile private var covered = -1
    /** Where, in ms of audio, the last block the PC judged to be you ends; -1 when it didn't say. */
    @Volatile private var mineEnd = -1
    /** When Backspace was tapped: the sound of that touch, heard just after, isn't you talking. */
    @Volatile private var extendAt = 0L
    /** When sending by itself was resumed: the quiet counts from then, whatever the PC last said was you. */
    @Volatile private var restartAt = 0L
    /** The audio heard so far is still waiting to reach the PC: none of the quiet counts yet. */
    @Volatile private var holding = false
    /** When the channel to the PC opened; 0 while it hasn't. */
    @Volatile private var channelAt = 0L
    /** Sound is not taken as talking until then (the buzz that says "speak now"). */
    @Volatile private var deafUntil = 0L

    // What the screen asks for (set from the main thread, taken on the next tick).
    @Volatile private var extending = false
    @Volatile private var moreAsked = false
    @Volatile private var restartAsked = false

    // The count itself (only [tick] touches these).
    /** Something was said (by you, with Voice match on): a pause may now send. */
    var heard = false
        private set
    /** How much of the quiet counts, in ms, and how much of the end of [limit] the Send button counts down. */
    var span = COUNTDOWN_MS
        private set
    private var quietMs = 0
    private var limit = autoMs
    private var lastLoudAt = 0L
    private var heldMs = 0
    private var heldFrom = 0L // the quiet the hold is counted against starts here
    private var audioMs = 0 // the sound read so far, in ms: the audio the PC is given, counted the same way
    private var speechEnd = 0 // where in it the last loud read ended (without Voice match's word on it)
    private var lastQuiet = 0
    private var notCounted = 0 // the part of the quiet that came while the text was behind
    /** Any sound loud enough to be speech was heard (by loudness alone, whoever it was). */
    var sawSound = false
        private set

    /** The text is behind where the quiet began: none of the quiet counts, no countdown shows. */
    var behind = false
        private set

    /** Ms of sound the microphone has given so far: the same audio the PC's "at" counts. */
    val audioHeardMs: Int get() = audioMs

    /** Where in that audio the last sound loud enough to be speech ended, in ms; -1 if none was heard. */
    @Volatile var lastSoundMs = -1
        private set

    /** How much of the audio the PC says its text covers, in ms; -1 until it says (and always, for an older server). */
    val coveredMs: Int get() = covered

    /** A new recording: nothing heard yet. */
    fun reset() {
        matchOn = false; heardMine = false; lastMineAt = 0; lastServerAt = 0; textAt = 0; extendAt = 0; restartAt = 0
        holding = false; channelAt = 0; deafUntil = 0; sawSound = false; lastSoundMs = -1
        textSettling = false; settleKnown = false; settledAt = 0
        extending = false; moreAsked = false; restartAsked = false
        heard = false; span = COUNTDOWN_MS; quietMs = 0; limit = autoMs; lastLoudAt = 0; heldMs = 0; heldFrom = 0
        covered = -1; mineEnd = -1; audioMs = 0; speechEnd = 0; lastQuiet = 0; notCounted = 0; behind = false
    }

    /** The PC said voice match is on. */
    fun onMatch(now: Long) { matchOn = true; lastServerAt = now }

    /** The PC's answer about a block of sound: was it you. */
    fun onVoice(now: Long, mine: Boolean, endsAtMs: Int = -1) {
        lastServerAt = now; holding = false
        if (mine) { heardMine = true; lastMineAt = now; if (endsAtMs >= 0) mineEnd = maxOf(mineEnd, endsAtMs) }
    }

    /** The PC says whether the text is still settling, at [now]. */
    fun onSettling(now: Long, still: Boolean) {
        if (textSettling && !still) settledAt = now
        textSettling = still; settleKnown = true
    }

    /** The text the PC sends changed. */
    fun onText(now: Long) { textAt = now; holding = false }

    /** The PC's text covers the first [ms] of the audio it was given. */
    fun onCovered(ms: Int) { if (ms >= 0) { covered = maxOf(covered, ms); holding = false } }

    /**
     * The microphone is open but the channel to the PC isn't: what is heard is kept for it, and none of
     * the quiet counts until the PC has had it ([channelOpen]).
     */
    fun holdForServer() { holding = true }

    /**
     * The channel opened at [now] with [bufferedMs] of audio waiting to go into it. Little or nothing
     * waiting: nothing to hold for. Otherwise the hold ends with the PC's first answer to it, or
     * [SERVER_ANSWER_MS] from now.
     */
    fun channelOpen(now: Long, bufferedMs: Int) { channelAt = now; if (bufferedMs < CATCHUP_TOLERANCE_MS) holding = false }

    /** The next [ms] of sound isn't talking (a buzz from the watch itself), counted from [now]. */
    fun deafFor(now: Long, ms: Int) { deafUntil = now + ms }

    /**
     * Backspace tapped: the quiet starts over, with 10
     * seconds before it sends, time to say what comes next; only the last 3 show as a countdown.
     */
    fun extend(now: Long) { extendAt = now; extending = true }

    /** The first tap on Send during the countdown: 10 more seconds, counted from what is left. */
    fun more() { moreAsked = true }

    /** Send was held to resume: count the quiet from now, so it doesn't send at once. */
    fun restart(now: Long) { restartAt = now; restartAsked = true }

    /**
     * One read of the microphone: [ms] of sound, [rms] loud, at [now]. Returns the ms left before it
     * sends by itself; [Int.MAX_VALUE] when it won't (off, nothing heard yet, or [paused]).
     */
    fun tick(now: Long, ms: Int, rms: Double, paused: Boolean): Int {
        // Just after Backspace or a wake, the touch itself (its click, the buzz) and voice-match answers
        // about what you said before it don't count as talking: the 10 seconds stand.
        audioMs += ms
        val settling = now - extendAt < (if (matchOn) 1_500 else 700)
        if (holding && channelAt > 0 && now - channelAt >= SERVER_ANSWER_MS) holding = false
        val loud = rms > SPEECH_RMS && !settling && now >= deafUntil
        if (loud) { sawSound = true; lastSoundMs = audioMs }
        // Voice match: the PC's word on what was you counts, not loudness (others talking nearby are
        // loud too). Its answers come about a second late; without one for a while, loudness again.
        // Sound the watch hears waits for that word, and meanwhile the countdown holds, so speaking
        // near its end never loses to the wait; if the PC says it wasn't you, it carries on from there.
        if (matchOn && now - lastServerAt < 2_500) {
            if (heardMine && now - lastMineAt < 300 && !settling) { limit = autoMs; span = COUNTDOWN_MS }
            heard = heardMine
            val from = maxOf(lastMineAt, extendAt, restartAt)
            if (from != heldFrom) { heldFrom = from; heldMs = 0 }
            if (loud) lastLoudAt = now
            if (lastLoudAt > lastMineAt && now - lastLoudAt < HOLD_MS) heldMs += ms
            quietMs = if (heardMine) (now - from).toInt() - heldMs else 0
        } else if (loud) {
            if (!matchOn) heard = true
            quietMs = 0; limit = autoMs; span = COUNTDOWN_MS
            speechEnd = audioMs
        } else quietMs += ms
        // The quiet that sends counts only once the PC's text has caught up with the audio up to where
        // the quiet began; until then none of it counts and none shows (see the class comment).
        val known = covered >= 0
        // An older speech server doesn't say how far it has read: the text still changing (the PC
        // catching up with what you said, or re-reading it) is all there is to go by, and the quiet
        // that sends it counts from when it settles.
        if (!known && textAt > 0) quietMs = minOf(quietMs, (now - textAt).toInt())
        if (quietMs < lastQuiet) notCounted = 0 // the quiet started over
        lastQuiet = quietMs
        val began = if (matchOn && now - lastServerAt < 2_500 && heardMine && mineEnd >= 0) mineEnd else speechEnd
        val lagging = known && heard && covered + CATCHUP_TOLERANCE_MS < began
        behind = lagging && quietMs < CATCHUP_CAP_MS
        if (behind) notCounted = quietMs else if (lagging) notCounted = 0 // given up waiting: as without it
        // Audio the PC hasn't been given yet: none of the quiet counts, whatever it will make of it.
        if (holding) { notCounted = quietMs; behind = true }
        var counted = quietMs - notCounted
        // The countdown starts only once the text has settled: until then the quiet counts up to the
        // countdown's start and no further, and none of it shows; from the moment it settled (or last
        // changed) the countdown runs whole.
        val beforeCountdown = maxOf(0, limit - span)
        val unsettled = settleKnown && textSettling && heard && quietMs < CATCHUP_CAP_MS
        if (unsettled) { counted = minOf(counted, beforeCountdown); behind = true }
        else {
            val from = if (settleKnown) maxOf(settledAt, textAt) else textAt
            if (from > 0) counted = minOf(counted, beforeCountdown + (now - from).toInt())
        }
        if (restartAsked) { restartAsked = false; quietMs = 0; counted = 0; notCounted = 0; lastQuiet = 0; limit = autoMs; span = COUNTDOWN_MS }
        if (extending) { extending = false; quietMs = 0; counted = 0; notCounted = 0; lastQuiet = 0; limit = EXTEND_TO_MS; span = COUNTDOWN_MS }
        if (moreAsked) { moreAsked = false; limit = counted + EXTEND_TO_MS; span = EXTEND_TO_MS }
        return if (autoMs > 0 && heard && !paused) limit - counted else Int.MAX_VALUE
    }

    companion object {
        /** The last stretch of an auto-send pause, shown on the Send button. */
        const val COUNTDOWN_MS = 3_000
        /** Where the first tap on Send during the countdown, and Backspace reset the wait to. */
        const val EXTEND_TO_MS = 10_000
        const val SPEECH_RMS = 400.0
        /** How long sound the watch heard holds the countdown while the PC decides whether it was you. */
        const val HOLD_MS = 3_000
        /** How far short of where the quiet began the PC's text may be and still count as caught up. */
        const val CATCHUP_TOLERANCE_MS = 300
        /** The most quiet waited through for a PC that doesn't catch up, before it goes on as if it had. */
        const val CATCHUP_CAP_MS = 10_000
        /** How long after the channel opens the PC is given to answer for the audio kept for it, before the quiet counts anyway. */
        const val SERVER_ANSWER_MS = 3_000
    }
}

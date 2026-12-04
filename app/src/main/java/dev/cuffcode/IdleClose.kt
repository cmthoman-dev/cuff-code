package dev.cuffcode

/**
 * When a dictation the watch opened by itself (after a reply was read aloud) closes because nothing
 * was said. It is judged from the PC's answers, which come late when the upload to the PC is slow
 * (a stalled channel, a busy PC), so a close that only counted 10 seconds could beat the PC's verdict
 * on words that really were said. This waits for that verdict:
 *
 * - nothing closes it while you were heard ([heard]);
 * - at [AFTER_MS] it still waits while there is audio the PC hasn't had (the channel isn't open, or
 *   [unsentMs] of it is still waiting to go) or hasn't read yet (its "at" is more than [READ_SLACK_MS]
 *   behind the audio), and, when the microphone itself heard sound loud enough for speech
 *   ([sawSound]), until the PC has read past the last of it and a moment more for its answer;
 * - never past [CAP_MS], whatever the PC says.
 *
 * Voice match is not touched: this only keeps the close from beating the PC's answer, it decides nothing about who spoke.
 * Kept apart from the screen so the rule can be tested with a clock that is only moved by the test.
 */
class IdleClose {
    /** When the PC was first seen to have caught up; 0 while it hasn't. */
    private var settledAt = 0L

    fun reset() { settledAt = 0 }

    /**
     * Whether to close now. [totalMs]: how long the microphone has been open; [audioMs] and [lastSoundMs]:
     * the audio so far and where the last speech-level sound ended in it (-1 for none); [coveredMs]: how far
     * the PC says it has read (-1 when it doesn't say); [unsentMs]: audio queued but not yet in the channel.
     */
    fun due(
        now: Long, totalMs: Int, heard: Boolean, sawSound: Boolean, linked: Boolean,
        unsentMs: Int, audioMs: Int, lastSoundMs: Int, coveredMs: Int,
    ): Boolean {
        if (heard || totalMs < AFTER_MS) { settledAt = 0; return false }
        if (totalMs >= CAP_MS) return true
        val unsent = !linked || unsentMs > UNSENT_SLACK_MS
        val told = coveredMs >= 0
        val unread = told && coveredMs + READ_SLACK_MS < audioMs
        // Sound that was heard: the PC must have read past it, so its verdict on it is in. An older server
        // that doesn't say how far it read gets a fixed wait after the last sound instead.
        val unjudged = sawSound && lastSoundMs >= 0 && (if (told) coveredMs < lastSoundMs else audioMs - lastSoundMs < BLIND_WAIT_MS)
        if (unsent || unread || unjudged) { settledAt = 0; return false }
        // Caught up: its answer for the last block follows in a moment (a different thread says each).
        if (settledAt == 0L) settledAt = now
        return now - settledAt >= SETTLE_MS
    }

    companion object {
        /** Quiet for this long after the microphone opened closes it (when the PC is up to date). */
        const val AFTER_MS = 10_000
        /** The most it waits for the PC, counted from the microphone opening. */
        const val CAP_MS = 25_000
        /** Audio waiting to go into the channel that doesn't hold the close back. */
        const val UNSENT_SLACK_MS = 600
        /** How far the PC's "read up to" may trail the audio and count as up to date (it holds back the block it is judging). */
        const val READ_SLACK_MS = 2_500
        /** A PC that doesn't say how far it read: this long after the last loud sound before closing. */
        const val BLIND_WAIT_MS = 4_000
        /** Caught up this long before closing, for its verdict on the last block. */
        const val SETTLE_MS = 700
    }
}

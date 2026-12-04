package dev.cuffcode

/**
 * Which word the dictation screen's Backspace takes off. The words are only hidden on the watch:
 * nothing is sent to the computer for it (it once wrote a second or two of silence into the audio so
 * that what you said next became a part of its own, which only delays the next words).
 *
 * The part being spoken keeps growing after a tap, so a count of words off its end would hide the
 * first new words. Each tap instead remembers where the part ended at that moment: words after that
 * place are new and always show.
 */
object Backspace {
    /**
     * A stretch of a part's words that lost its last [removed] words. It runs from where the one before
     * it ended to [end]; [END] is the end of the part, however long it is by then (a part that was
     * finished when tapped: the computer's re-read of it may change how many words it has, and the
     * count still comes off its end).
     */
    data class Cut(val end: Int, val removed: Int)

    const val END = Int.MAX_VALUE

    /** What one tap does: the words of [part] are now shown as [cuts] say. */
    data class Tap(val part: Int, val cuts: List<Cut>)

    /** [words] of a part without the words [cuts] took out. */
    fun shown(words: List<String>, cuts: List<Cut>): List<String> {
        val out = ArrayList<String>(words.size)
        var from = 0
        for (c in cuts) {
            val end = minOf(c.end, words.size)
            if (end > from) out.addAll(words.subList(from, maxOf(from, end - c.removed)))
            from = maxOf(from, end)
        }
        if (from < words.size) out.addAll(words.subList(from, words.size))
        return out
    }

    /**
     * [split]: the words of each part of the transcript, in order, the part being spoken last.
     * [cutsOf]: what earlier taps did to each part. The word comes off the last part that has one
     * showing; null when none has.
     */
    fun tap(split: List<List<String>>, cutsOf: (Int) -> List<Cut>): Tap? {
        val p = split.indices.lastOrNull { shown(split[it], cutsOf(it)).isNotEmpty() } ?: return null
        val words = split[p]
        val cuts = cutsOf(p)
        val tailFrom = cuts.lastOrNull()?.end ?: 0
        // Words after the last tap's place are new: the word comes off them, as a stretch of its own
        // (open-ended if the part is finished, as it will not grow).
        if (tailFrom < words.size) return Tap(p, cuts + Cut(if (p == split.lastIndex) words.size else END, 1))
        // Otherwise off the last stretch that still shows words.
        var from = 0
        val starts = cuts.map { c -> from.also { from = maxOf(from, minOf(c.end, words.size)) } }
        val i = cuts.indices.last { k -> minOf(cuts[k].end, words.size) - starts[k] - cuts[k].removed > 0 }
        return Tap(p, cuts.mapIndexed { k, c -> if (k == i) c.copy(removed = c.removed + 1) else c })
    }
}

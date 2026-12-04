package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Which word Backspace takes off, and that words said afterwards are never hidden by it. */
class BackspaceTest {
    private fun words(s: String) = s.split(" ").filter { it.isNotEmpty() }
    private fun parts(vararg s: String) = s.map { words(it) }

    /** The screen's state: taps and the transcript as the computer last said it. */
    private class Screen(var split: List<List<String>>) {
        val cuts = mutableMapOf<Int, List<Backspace.Cut>>()
        fun tap(): Boolean {
            val t = Backspace.tap(split) { cuts[it].orEmpty() } ?: return false
            cuts[t.part] = t.cuts
            return true
        }
        fun text() = split.mapIndexed { p, ws -> Backspace.shown(ws, cuts[p].orEmpty()) }.flatten().joinToString(" ")
    }

    @Test fun wordsSaidAfterATapOnThePartBeingSpokenShow() {
        // What once needed silence written into the audio, to make what you say next a part of its own:
        // a count of words off the end of a part that keeps growing would hide the first new words.
        val s = Screen(parts("one two three four"))
        s.tap()
        assertEquals("one two three", s.text())
        s.split = parts("one two three four five six")
        assertEquals("one two three five six", s.text())
    }

    @Test fun aRunOfTapsThenNewWords() {
        val s = Screen(parts("one two three four"))
        repeat(3) { s.tap() }
        assertEquals("one", s.text())
        s.split = parts("one two three four five")
        assertEquals("one five", s.text())
    }

    @Test fun tappingNewWordsTakesThoseOff() {
        val s = Screen(parts("one two three four"))
        s.tap()
        s.split = parts("one two three four five six")
        s.tap()
        assertEquals("one two three five", s.text())
        s.split = parts("one two three four five six seven")
        assertEquals("one two three five seven", s.text())
        s.tap(); s.tap()
        assertEquals("one two three", s.text())
        s.tap(); s.tap(); s.tap()
        assertEquals("", s.text())
        assertEquals(false, s.tap())
    }

    @Test fun aFinishedPartLosesWordsFromItsEnd() {
        // Its re-read by the computer may change how many words it has: the count still comes off the end.
        val s = Screen(parts("one two three", ""))
        s.tap()
        assertEquals("one two", s.text())
        s.split = parts("one two three four", "")
        assertEquals("one two three", s.text())
    }

    @Test fun backOverEarlierPartsAfterTheLastIsEmpty() {
        val s = Screen(parts("one two", "three four", ""))
        val got = List(4) { s.tap(); s.text() }
        assertEquals(listOf("one two three", "one two", "one", ""), got)
    }

    @Test fun nothingLeftToTake() {
        val s = Screen(parts("one"))
        assertEquals(true, s.tap())
        assertEquals(false, s.tap())
        assertNull(Backspace.tap(emptyList()) { emptyList() })
    }

    @Test fun anUntouchedPartIsAsItWas() {
        assertEquals(words("a b c"), Backspace.shown(words("a b c"), emptyList()))
    }
}

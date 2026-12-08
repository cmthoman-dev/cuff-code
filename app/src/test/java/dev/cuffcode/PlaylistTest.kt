package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reading aloud as a media player: pause and resume by sentence, next, previous (see Playlist). */
class PlaylistTest {
    private val trail = "The trail map now works offline. Tiles are cached for a week. Sync runs at night."
    private val icons = "The new icons are in. They match the guide."
    private val notes = "Release notes are drafted."

    private fun list(vararg texts: String) = Playlist().apply { texts.forEach { add(it, listOf("mark:$it")) } }

    @Test fun readsMessagesInOrder() {
        val p = list(trail, icons)
        assertEquals(trail, p.toRead?.text)
        p.done()
        assertEquals(icons, p.toRead?.text)
        p.done()
        assertFalse(p.reading)
        assertNull(p.toRead)
    }

    @Test fun pauseKeepsThePlaceAndResumeStartsAtThatSentence() {
        val p = list(trail, icons)
        val inSecond = trail.indexOf("cached")
        p.pause(inSecond)
        assertTrue(p.paused)
        assertTrue("paused still counts as reading", p.reading)
        assertNull("nothing is read while paused", p.toRead)
        assertEquals(trail.indexOf("Tiles"), p.from)
        p.resume()
        assertEquals(trail, p.toRead?.text)
        assertEquals("Tiles are cached for a week. Sync runs at night.", trail.substring(p.from))
    }

    @Test fun pausingAgainFromAResumedPlaceNeverGoesBackPastIt() {
        val p = list(trail)
        p.pause(trail.indexOf("Sync") + 2)
        p.resume()
        // Paused again before the sound got anywhere: still that sentence, not the message's start.
        p.pause(0)
        assertEquals(trail.indexOf("Sync"), p.from)
    }

    @Test fun pauseInTheFirstSentenceStartsTheMessageAgain() {
        val p = list(trail)
        p.pause(10)
        assertEquals(0, p.from)
    }

    @Test fun pauseAtTheVeryEndStillLeavesTheLastSentenceToRead() {
        val p = list(trail)
        p.pause(trail.length)
        assertEquals("Sync runs at night.", trail.substring(p.from))
    }

    @Test fun toggleIsPauseThenResume() {
        val p = list(trail)
        p.toggle(trail.indexOf("Tiles") + 3)
        assertTrue(p.paused)
        p.toggle(0)
        assertFalse(p.paused)
        assertEquals(trail.indexOf("Tiles"), p.from)
    }

    @Test fun nextSkipsTheRestOfTheMessage() {
        val p = list(trail, icons)
        p.pause(trail.indexOf("Sync"))
        p.next()
        assertEquals(icons, p.toRead?.text)
        assertEquals(0, p.from)
        assertFalse("next plays", p.paused)
    }

    @Test fun nextOnTheLastMessageEndsTheReading() {
        val p = list(trail)
        p.next()
        assertFalse(p.reading)
        p.next() // nothing more: no harm
        assertFalse(p.reading)
    }

    @Test fun previousNearTheStartGoesBackAMessage() {
        val p = list(trail, icons)
        p.done()
        p.previous(5)
        assertEquals(trail, p.toRead?.text)
        assertEquals(0, p.from)
    }

    @Test fun previousWellIntoAMessageStartsItAgain() {
        val p = list(icons, trail)
        p.done()
        p.previous(trail.indexOf("Sync"))
        assertEquals(trail, p.toRead?.text)
        assertEquals(0, p.from)
    }

    @Test fun previousOnTheFirstMessageStartsItAgain() {
        val p = list(trail)
        p.previous(3)
        assertEquals(trail, p.toRead?.text)
        assertEquals(0, p.from)
    }

    @Test fun previousAfterTheReadingEndedHearsTheLastMessageAgain() {
        val p = list(trail, icons)
        p.done(); p.done()
        assertFalse(p.reading)
        p.previous(0)
        assertEquals(icons, p.toRead?.text)
    }

    @Test fun previousAndNextResumeAPausedReading() {
        val p = list(icons, trail)
        p.done()
        p.pause(trail.indexOf("Sync") + 1)
        p.previous(0) // paused well into it: the place counts, so it starts again
        assertFalse(p.paused)
        assertEquals(trail, p.toRead?.text)
        assertEquals(0, p.from)
        p.pause(3)
        p.next()
        assertFalse(p.paused)
        assertFalse(p.reading)
    }

    @Test fun nothingToDoWithNothingRead() {
        val p = Playlist()
        p.pause(0); p.resume(); p.next(); p.previous(0)
        assertFalse(p.reading)
        assertFalse(p.paused)
    }

    @Test fun stopDropsWhatWasToComeButKeepsTheOneBeingReadForPrevious() {
        val p = list(trail, icons, notes)
        p.done()
        val left = p.stop()
        assertEquals(listOf("mark:$icons", "mark:$notes"), left)
        assertFalse(p.reading)
        assertEquals(listOf<String>(), p.unread())
        p.previous(0)
        assertEquals(icons, p.toRead?.text)
        p.done()
        assertFalse("the dropped message is gone", p.reading)
    }

    @Test fun clearForgetsEverything() {
        val p = list(trail, icons)
        p.pause(5)
        assertEquals(listOf("mark:$trail", "mark:$icons"), p.clear())
        assertFalse(p.reading)
        assertFalse(p.paused)
        p.previous(0)
        assertNull(p.toRead)
    }

    @Test fun aMessageAddedWhilePausedWaitsForResume() {
        val p = list(trail)
        p.pause(trail.indexOf("Sync"))
        p.add(icons)
        assertNull(p.toRead)
        p.resume()
        assertEquals(trail, p.toRead?.text)
        p.done()
        assertEquals(icons, p.toRead?.text)
    }

    @Test fun onlyTheLastFewMessagesAreKept() {
        val p = Playlist(history = 2)
        listOf("One.", "Two.", "Three.", "Four.").forEach { p.add(it); p.done() }
        p.previous(0); assertEquals("Four.", p.toRead?.text)
        p.previous(0); assertEquals("Three.", p.toRead?.text)
        p.previous(0); assertEquals("Three.", p.toRead?.text) // (two read ones were kept, and the one being read)
    }

    @Test fun sentencesEndAtAStopWithASpaceAfterIt() {
        val text = "Version 3.5 is out! Is it ready? Yes.\nNext line"
        assertEquals(0, Playlist.sentenceStart(text, text.indexOf("is out")))
        assertEquals(text.indexOf("Is it"), Playlist.sentenceStart(text, text.indexOf("ready")))
        assertEquals(text.indexOf("Yes"), Playlist.sentenceStart(text, text.indexOf("Yes") + 1))
        assertEquals(text.indexOf("Next"), Playlist.sentenceStart(text, text.indexOf("line")))
        assertEquals(0, Playlist.sentenceStart("", 5))
    }

    @Test fun whereTheComputersVoiceHasGot() {
        // Before the reading's length is known: the usual speed, a second early.
        assertEquals(0, heardChars(200, 500, 0))
        assertEquals(14 * 4 - 14, heardChars(200, 4000, 0))
        assertEquals(200, heardChars(200, 60_000, 0))
        // Once it is: a plain share of the text.
        assertEquals(100, heardChars(200, 5000, 10_000))
        assertEquals(200, heardChars(200, 12_000, 10_000))
    }
}

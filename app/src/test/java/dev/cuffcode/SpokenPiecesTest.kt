package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the watch's own voice is given when a reading can be paused, and what Previous goes back into. */
class SpokenPiecesTest {
    private val reply = "The trail map now works offline. Tiles are cached for a week!  Is sync at night? Yes. Version 3.5 is out."

    @Test fun aSentenceToAPieceEachStartingOnItsFirstLetter() {
        val pieces = spokenPieces(reply, 4000)
        assertEquals(listOf("The trail map now works offline. ", "Tiles are cached for a week!  ", "Is sync at night? ", "Yes. ", "Version 3.5 is out."), pieces)
    }

    @Test fun thePiecesPutTogetherAreTheTextSoAPiecesStartIsItsPlaceInIt() {
        for (text in listOf(reply, "  leading space. And more", "No stop at all", "", "One.\nTwo.\n\nThree. ")) {
            assertEquals(text, spokenPieces(text, 4000).joinToString(""))
        }
        // Where each piece starts is where a pause in it resumes: the start of that sentence.
        var at = 0
        for (piece in spokenPieces(reply, 4000)) {
            assertEquals(at, Playlist.resumeAt(reply, at + piece.trim().length / 2))
            at += piece.length
        }
    }

    @Test fun aLongSentenceIsCutAgainAfterItsCommas() {
        val list = "The update changes four things: the trail map now works offline, tiles are cached for a week, " +
            "sync runs at night when the watch is on its charger, the icons match the guide and the release notes are drafted " +
            "for the people who asked about them last week. Done."
        val pieces = spokenPieces(list, 4000)
        assertEquals(list, pieces.joinToString(""))
        assertTrue("more than the two sentences", pieces.size > 2)
        assertTrue(pieces.all { it.length <= Playlist.LONG_SENTENCE + 40 })
        assertTrue("cut after a comma or colon, or at a stop", pieces.dropLast(1).all { it.trimEnd().last() in ",:;." })
        assertEquals("Done.", pieces.last())
    }

    @Test fun nothingIsLongerThanTheEngineTakes() {
        val text = "word ".repeat(200)
        val pieces = spokenPieces(text, 100)
        assertTrue(pieces.all { it.length <= 100 })
        assertEquals(text.trimEnd(), pieces.joinToString("").trimEnd())
    }

    @Test fun onlyRepliesHeardToTheirEndAreWhatPreviousGoesBackInto() {
        val first = "The **icons** are in.\n\nThey match the guide."
        val second = "Release notes are drafted."
        val cutOff = "Sync runs at night.\n\nIt takes a minute."
        val read = setOf("The **icons** are in.", "They match the guide.", "Release notes are drafted.", "Sync runs at night.")
        assertEquals(
            listOf("The icons are in.. They match the guide.", "Release notes are drafted."),
            heardReplies(listOf(first, second, cutOff, "  "), read),
        )
        assertEquals("the last ten", 10, heardReplies(List(14) { second }, read).size)
    }
}

package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** What the watch says, and where it points, when something picked on it is not set up on the computer. */
class SetupGuideTest {
    @Test fun eachLinkIsASectionOfTheSetupGuide() {
        for (what in Missing.values()) {
            val url = SetupGuide.url(what)
            assertTrue(url, url.startsWith("https://github.com/cmthoman-dev/cuff-code/blob/main/docs/SETUP.md#"))
        }
    }

    /** The sections named are headings of docs/SETUP.md (GitHub makes the link from the heading's words). */
    @Test fun theSectionsAreHeadingsOfTheGuide() {
        val guide = java.io.File("../docs/SETUP.md").readLines()
        fun anchor(heading: String) = "#" + heading.removePrefix("## ").lowercase().filter { it.isLetterOrDigit() || it == ' ' || it == '-' }.replace(' ', '-')
        val anchors = guide.filter { it.startsWith("## ") }.map(::anchor)
        for (what in Missing.values()) assertTrue(what.section + " is not in " + anchors, what.section in anchors)
    }

    @Test fun everyLineFitsAWatch() {
        for (what in Missing.values()) assertTrue(what.text, what.text.length <= 100)
    }
}

package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Test

/** A long message the bridge has since cut short is not read again for the paragraph it was cut through. */
class HeardTest {
    private val whole = "First part.\n\n" + "Middle words. ".repeat(80).trim() + "\n\n" + "Last words here. ".repeat(60).trim()
    private fun cut(text: String) = text.take(1500) + "…"
    private fun unread(text: String, read: MutableSet<String>): List<String> {
        Heard.markCut(listOf(text), read)
        return paragraphs(text).filter { it !in read }
    }

    @Test fun aMessageReadWholeIsNotReadAgainOnceCut() {
        val read = paragraphs(whole).toMutableSet()
        assertEquals(1, paragraphs(cut(whole)).count { it !in read }) // the paragraph cut through
        assertEquals(emptyList<String>(), unread(cut(whole), read))
    }

    @Test fun aCutInsideACodeBlockIsNotReadAsWords() {
        val code = "Here it is.\n\n```\n" + "val a = 1\n\n".repeat(200) + "```"
        assertEquals(emptyList<String>(), unread(cut(code), paragraphs(code).toMutableSet()))
    }

    @Test fun aCutInsideTheOnlyParagraph() {
        val one = "A long line of words. ".repeat(100).trim()
        assertEquals(emptyList<String>(), unread(cut(one), mutableSetOf(one)))
    }

    @Test fun oneNotHeardYetIsStillRead() {
        assertEquals(paragraphs(cut(whole)), unread(cut(whole), mutableSetOf("Something else.")))
    }

    @Test fun aShortMessageEndingInDotsIsReadAsEver() {
        assertEquals(listOf("Wait…"), unread("First part.\n\nWait…", mutableSetOf("First part.")))
    }
}

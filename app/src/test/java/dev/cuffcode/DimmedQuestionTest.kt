package dev.cuffcode

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The dimmed chat in conversation mode shows a waiting question and its options, and still not a reply's words. */
class DimmedQuestionTest {
    private val owner = Any()

    @After fun leave() = Dimmed.release(owner)

    private fun card(n: Int, vararg labels: String) =
        DecisionCard("cmsg_$n", "$n. Which style?", labels.map { DecisionCard.Option(it, "Then ${it.lowercase()}.") }, 0, 1_000L * n)

    @Test fun theDimmedScreenKeepsTheQuestionItIsGiven() {
        val question = Dimmed.question(QuestionCards.dimmed(listOf(card(1, "High contrast", "Dark", "Keep it"))))
        Dimmed.show(owner, "Trail map", "Needs your answer" to question)
        assertEquals("Needs your answer", Dimmed.plain?.status)
        assertEquals("1. Which style?\n• High contrast\n• Dark\n• Keep it", Dimmed.plain?.said)
    }

    @Test fun aChangedQuestionRedrawsAndAnUnchangedOneDoesNot() {
        Dimmed.show(owner, "Trail map", "Needs your answer" to "Which?\n• A\n• B")
        val first = Dimmed.plain
        Dimmed.show(owner, "Trail map", "Needs your answer" to "Which?\n• A\n• B")
        assertEquals(true, Dimmed.plain === first)
        Dimmed.show(owner, "Trail map", "Needs your answer" to "Which?\n• A\n• C")
        assertEquals("Which?\n• A\n• C", Dimmed.plain?.said)
    }

    @Test fun withoutAQuestionNoWordsAreDrawn() {
        Dimmed.show(owner, "Trail map", "Your turn" to "")
        assertEquals("", Dimmed.plain?.said)
        Dimmed.show(owner, "Trail map", null)
        assertNull(Dimmed.plain)
    }

    @Test fun aQuestionIsKeptShort() {
        // Several questions: the first, and how many more.
        assertEquals("Which layout?\n• Compact\n• Roomy\n+1 more", Dimmed.question("Which layout?\n• Compact\n• Roomy\n\nWhich extras?\n• Map\n• Photos"))
        assertEquals("6 questions\n1. Which style?\n• Yes", Dimmed.question(QuestionCards.dimmed((1..6).map { card(it, "Yes") })))
        // A long line is cut, and so is a long list of options.
        val cut = Dimmed.question("Which of the many possible styles should the whole trail map use from now on, in bright sun and in the shade, in summer and in winter?")
        assertEquals(Dimmed.LINE, cut.length)
        assertEquals(true, cut.endsWith("…"))
        val many = Dimmed.question("Pick one\n" + (1..9).joinToString("\n") { "• Option $it" })
        assertEquals(Dimmed.LINES, many.lines().size)
        assertEquals(true, many.endsWith("…"))
        assertEquals("", Dimmed.question(" \n\n "))
    }
}

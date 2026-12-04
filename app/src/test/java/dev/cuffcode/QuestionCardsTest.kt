package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** A coordinator's question cards on the watch: which wait, which one shows, and what an answer says. */
class QuestionCardsTest {
    private fun card(n: Int, vararg labels: String, recommended: Int = 0) =
        DecisionCard("cmsg_$n", "$n. Question number $n?", labels.map { DecisionCard.Option(it, "Then ${it.lowercase()}.") }, recommended, 1_000L * n)

    private val six = (1..6).map { card(it, "Yes", "No", "Later") }

    @Test fun everyWaitingCardShowsLessTheOnesAnsweredHere() {
        assertEquals(6, QuestionCards.open(six, emptySet()).size)
        val left = QuestionCards.open(six, setOf("cmsg_1", "cmsg_4"))
        assertEquals(listOf("cmsg_2", "cmsg_3", "cmsg_5", "cmsg_6"), left.map { it.id })
    }

    @Test fun stepsThroughTheCardsAndGoesRound() {
        assertEquals(1, QuestionCards.next(0, 6))
        assertEquals(0, QuestionCards.next(5, 6))
        // One card, or none: nowhere to go; a step left over from more cards is brought back in.
        assertEquals(0, QuestionCards.next(3, 1))
        assertEquals(0, QuestionCards.next(2, 0))
        assertEquals(0, QuestionCards.next(9, 4))
    }

    @Test fun saysWhichQuestionOfHowMany() {
        assertEquals("Question 1 of 6", QuestionCards.position(0, 6))
        assertEquals("Question 6 of 6", QuestionCards.position(5, 6))
        assertEquals("Question", QuestionCards.position(0, 1))
        assertEquals("Question 6 of 6", QuestionCards.position(40, 6))
    }

    @Test fun theAnswerIsInYourWordsAndNamesTheQuestion() {
        // The bridge sends and logs the same words, so the chat shows them once.
        assertEquals("Answer to your card \"2. Question number 2?\": Later", QuestionCards.answerLine(six[1], 2))
    }

    @Test fun aStatusLineSaysTheQuestionAndItsOptions() {
        assertEquals("1. Question number 1?\n• Yes\n• No\n• Later", QuestionCards.summary(six[0]))
        assertEquals("", QuestionCards.dimmed(emptyList()))
        assertEquals(QuestionCards.summary(six[0]), QuestionCards.dimmed(listOf(six[0])))
        assertTrue(QuestionCards.dimmed(six).startsWith("6 questions\n1. Question number 1?"))
    }
}

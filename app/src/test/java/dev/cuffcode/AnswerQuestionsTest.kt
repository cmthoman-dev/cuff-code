package dev.cuffcode

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Answering a session's question dialog by tapping: what a tap does, what is sent, and how the bridge's word is read. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class AnswerQuestionsTest {
    private fun ask(multi: Boolean = false) = AskedQuestion(
        "Which layout?", "Layout", multi,
        listOf(AskedOption("Compact", "Fits more"), AskedOption("Roomy", "Bigger targets"), AskedOption("Wide", "")),
    )

    @Test fun oneChoiceReplacesTheLastOneAndAnyWordsSaid() {
        val q = ask()
        val first = AnswerQuestions.tap(q, Chosen(), 1)
        assertEquals(Chosen(setOf(1), ""), first)
        assertEquals(Chosen(setOf(2), ""), AnswerQuestions.tap(q, first, 2))
        // Words said, then an option: the option is the answer.
        assertEquals(Chosen(setOf(0), ""), AnswerQuestions.tap(q, Chosen(emptySet(), "Something else"), 0))
        // A number that isn't an option changes nothing.
        assertEquals(first, AnswerQuestions.tap(q, first, 7))
        assertEquals(first, AnswerQuestions.tap(q, first, -1))
    }

    @Test fun severalChoicesToggleAndKeepWhatWasSaid() {
        val q = ask(multi = true)
        var c = AnswerQuestions.tap(q, Chosen(), 2)
        c = AnswerQuestions.tap(q, c, 0)
        assertEquals(setOf(0, 2), c.picks)
        c = AnswerQuestions.tap(q, c, 2)
        assertEquals(setOf(0), c.picks)
        c = AnswerQuestions.said(q, c, "  and the old one  ")
        assertEquals(Chosen(setOf(0), "and the old one"), c)
        assertEquals(Chosen(setOf(0, 1), "and the old one"), AnswerQuestions.tap(q, c, 1))
    }

    @Test fun wordsOfYourOwnAreTheAnswerToASingleQuestion() {
        val q = ask()
        assertEquals(Chosen(emptySet(), "Neither"), AnswerQuestions.said(q, Chosen(setOf(1), ""), "Neither"))
        assertEquals(Chosen(emptySet(), ""), AnswerQuestions.said(q, Chosen(setOf(1), ""), "   "))
    }

    @Test fun aQuestionNeedsAChoiceOrWordsAndOnlyASingleOneIsSettledByTheTap() {
        assertFalse(AnswerQuestions.complete(Chosen()))
        assertFalse(AnswerQuestions.complete(Chosen(emptySet(), "  ")))
        assertTrue(AnswerQuestions.complete(Chosen(setOf(0))))
        assertTrue(AnswerQuestions.complete(Chosen(emptySet(), "words")))
        assertTrue(AnswerQuestions.settles(ask()))
        assertFalse(AnswerQuestions.settles(ask(multi = true)))
        assertTrue(AnswerQuestions.ready(listOf(Chosen(setOf(0)), Chosen(emptySet(), "x")), 2))
        assertFalse(AnswerQuestions.ready(listOf(Chosen(setOf(0)), Chosen()), 2))
        assertFalse(AnswerQuestions.ready(listOf(Chosen(setOf(0))), 2))
    }

    @Test fun theAnswersGoToTheBridgeInOrderWithTheOptionNumbersAndTheWords() {
        val body = AnswerQuestions.given(listOf(Chosen(setOf(2)), Chosen(setOf(1, 0), "and more"), Chosen(emptySet(), "mine")))
        assertEquals("""[{"picks":[2]},{"picks":[0,1],"other":"and more"},{"picks":[],"other":"mine"}]""", body.toString())
    }

    @Test fun aTickShowsOnAChosenOptionOfSeveralOnly() {
        assertEquals("Roomy", AnswerQuestions.optionLabel(ask(), Chosen(setOf(1)), 1))
        assertEquals("✓ Roomy", AnswerQuestions.optionLabel(ask(multi = true), Chosen(setOf(1)), 1))
        assertEquals("Compact", AnswerQuestions.optionLabel(ask(multi = true), Chosen(setOf(1)), 0))
        assertEquals("Say your own answer", AnswerQuestions.otherHint(Chosen()))
        assertEquals("mine", AnswerQuestions.otherHint(Chosen(emptySet(), "mine")))
    }

    @Test fun saysWhichQuestionOfHowMany() {
        assertEquals("Question · Layout", AnswerQuestions.position(0, 1, "Layout"))
        assertEquals("Question", AnswerQuestions.position(0, 1, ""))
        assertEquals("Question 2 of 3 · Extras", AnswerQuestions.position(1, 3, "Extras"))
        assertEquals("Question 3 of 3", AnswerQuestions.position(9, 3, " "))
    }

    @Test fun aStatusLineSaysEachQuestionAndItsOptions() {
        val p = PendingQuestion("t", true, listOf(ask(), ask(multi = true).copy(question = "Which extras?")))
        assertEquals("Which layout?\n• Compact\n• Roomy\n• Wide\n\nWhich extras?\n• Compact\n• Roomy\n• Wide", AnswerQuestions.summary(p))
    }

    @Test fun theDraftStepsThroughTheQuestionsAndKeepsEachOnesChoice() {
        val p = PendingQuestion("t", true, listOf(ask(), ask(multi = true)))
        val d = AnswerDraft(p)
        assertEquals(false, d.last)
        d.set(AnswerQuestions.tap(d.question, d.current(), 1))
        d.step += 1
        assertTrue(d.last)
        d.set(AnswerQuestions.tap(d.question, d.current(), 0))
        d.set(AnswerQuestions.tap(d.question, d.current(), 2))
        d.step -= 1
        assertEquals(Chosen(setOf(1)), d.current())
        assertEquals(listOf(Chosen(setOf(1)), Chosen(setOf(0, 2))), d.chosen.toList())
        assertTrue(AnswerQuestions.ready(d.chosen.toList(), p.questions.size))
    }

    private val dialog = """{"tool":"toolu_1","answerable":true,"questions":[
        {"question":"Which layout?","header":"Layout","multiSelect":false,"options":[{"label":"Compact","description":"Fits more"},{"label":"Roomy"}]},
        {"question":"Which extras?","multiSelect":true,"options":[{"label":"Map","description":""}]}]}"""

    @Test fun theBridgesQuestionIsRead() {
        val p = Parse.pending(JSONObject(dialog))
        assertNotNull(p)
        p!!
        assertEquals("toolu_1", p.tool)
        assertTrue(p.answerable)
        assertEquals(2, p.questions.size)
        assertEquals(AskedQuestion("Which layout?", "Layout", false, listOf(AskedOption("Compact", "Fits more"), AskedOption("Roomy", ""))), p.questions[0])
        assertTrue(p.questions[1].multiSelect)
        assertEquals("", p.questions[1].header)
    }

    @Test fun anAnswerableFlagLeftOutMeansItIsNot() {
        assertFalse(Parse.pending(JSONObject(dialog.replace("\"answerable\":true,", "")))!!.answerable)
    }

    @Test fun whatTheWatchCannotShowAsButtonsIsLeftToTheOldNote() {
        assertNull(Parse.pending(null))
        assertNull(Parse.pending(JSONObject("{}")))
        assertNull(Parse.pending(JSONObject("""{"tool":"","answerable":true,"questions":[{"question":"Q?","options":[{"label":"A"}]}]}""")))
        assertNull(Parse.pending(JSONObject("""{"tool":"t","answerable":true,"questions":[]}""")))
        assertNull(Parse.pending(JSONObject("""{"tool":"t","answerable":true,"questions":[{"question":"Q?","options":[]}]}""")))
        assertNull(Parse.pending(JSONObject("""{"tool":"t","answerable":true,"questions":[{"question":"Q?"}]}""")))
        assertNull(Parse.pending(JSONObject("""{"tool":"t","answerable":true,"questions":"none"}""")))
        assertNull(Parse.pending(JSONObject("""{"tool":"t","answerable":true,"questions":[{"options":[{"label":"A"}]}]}""")))
        assertNull(Parse.pending(JSONObject("""{"tool":"t","answerable":true,"questions":[{"question":"Q?","options":[{"description":"no label"}]}]}""")))
    }

    @Test fun anOlderBridgeSendsNoQuestionAndTheChatReadsAsBefore() {
        // (no "pending" in the chat's answer: the chat is read with nothing to tap)
        assertNull(Parse.pending(JSONObject("""{"messages":[],"busy":true,"ask":"Which layout?"}""").optJSONObject("pending")))
    }
}

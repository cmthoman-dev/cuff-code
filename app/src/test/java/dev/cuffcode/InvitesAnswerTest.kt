package dev.cuffcode

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Conversation mode opens the microphone by itself after a reply Claude gave out of turn only when the reply
 * invites an answer: its last sentence ends in a question mark. Status lines and acknowledgements don't.
 */
class InvitesAnswerTest {
    @Test fun aQuestionInvitesAnAnswer() {
        assertTrue(invitesAnswer("Want me to push it?"))
        assertTrue(invitesAnswer("The build passed. Should I merge it?"))
        assertTrue(invitesAnswer("The helper finished.\n\nShall I start the next one?"))
    }

    @Test fun marksAfterTheQuestionMarkDontCount() {
        assertTrue(invitesAnswer("Want me to push it? "))
        assertTrue(invitesAnswer("Do you want **the long version?**"))
        assertTrue(invitesAnswer("Is that right (the second one?)"))
        assertTrue(invitesAnswer("Ready to go on?\""))
        assertTrue(invitesAnswer("Ready to go on? 🙂"))
        assertTrue(invitesAnswer("Soll ich weitermachen？"))
    }

    @Test fun statusAndAcknowledgementsDont() {
        assertFalse(invitesAnswer("Done."))
        assertFalse(invitesAnswer("The helper finished and all 12 tests pass."))
        assertFalse(invitesAnswer("Got it, I'll start on that now!"))
        assertFalse(invitesAnswer(""))
        assertFalse(invitesAnswer("   "))
    }

    @Test fun onlyTheLastSentenceCounts() {
        assertFalse(invitesAnswer("Should I merge it? I went ahead and merged it."))
        assertFalse(invitesAnswer("Want me to push it?\n\nI'll push it now."))
    }

    @Test fun aCodeBlockOrAQuestionMarkInsideDoesNot() {
        assertFalse(invitesAnswer("Is this what you meant?\n\n```\nx = a ? b : c\n```"))
        assertFalse(invitesAnswer("See https://example.com/page?id=3 for the report."))
    }
}

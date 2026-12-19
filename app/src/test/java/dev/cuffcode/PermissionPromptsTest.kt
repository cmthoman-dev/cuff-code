package dev.cuffcode

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A permission prompt as the bridge sends it with a chat, its buttons and what they answer, and the status a
 * chat blocked on one shows in the lists: "Waiting for permission", not "Working".
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PermissionPromptsTest {
    @Test fun codexPromptNamesTheRightAssistant() {
        assertTrue(PermissionPrompts.sent(PermissionPrompts.Answer(false), false, "Codex").contains("Codex"))
    }

    private val sent = """{"id":"perm1","tool":"Bash","text":"npm test","where":"trail","more":1,
        "options":[{"label":"Always allow","detail":"Bash(npm test:*) · this project"},{"label":"Allow all edits","detail":"this session"}]}"""

    @Test fun aPromptIsReadWithItsChoices() {
        val p = Parse.permission(JSONObject(sent))!!
        assertEquals("perm1", p.id)
        assertEquals("Allow Bash?", PermissionPrompts.title(p))
        assertEquals("npm test", p.text)
        assertEquals("trail", p.where)
        assertEquals(1, p.more)
        assertEquals(listOf("Always allow", "Allow all edits"), p.options.map { it.label })
    }

    @Test fun noPromptOrOneWithoutAnIdIsNone() {
        assertNull(Parse.permission(null))
        assertNull(Parse.permission(JSONObject("""{"tool":"Bash"}""")))
        // From an older bridge: no choices, only Allow and Deny.
        assertEquals(emptyList<PermissionOption>(), Parse.permission(JSONObject("""{"id":"x","tool":"Bash"}"""))!!.options)
    }

    @Test fun theButtonsAreAllowTheChoicesInOrderAndDeny() {
        val buttons = PermissionPrompts.buttons(Parse.permission(JSONObject(sent))!!)
        assertEquals(listOf("Allow", "Always allow", "Allow all edits", "Deny"), buttons.map { it.first })
        assertEquals(
            listOf(PermissionPrompts.Answer(true), PermissionPrompts.Answer(true, 0), PermissionPrompts.Answer(true, 1), PermissionPrompts.Answer(false)),
            buttons.map { it.third },
        )
        // The scope of a lasting rule on a line by itself.
        assertEquals("Bash(npm test:*)\nthis project", buttons[1].second)
        assertEquals("this session", buttons[2].second)
    }

    @Test fun theScopeOfARuleGoesOnALineByItself() {
        assertEquals("WebFetch\neverywhere", PermissionPrompts.detailLines("WebFetch · everywhere"))
        // Only the last " · " is the scope's: one inside the rule stays.
        assertEquals("Bash(a · b)\nthis project", PermissionPrompts.detailLines("Bash(a · b) · this project"))
        assertEquals("files in notes", PermissionPrompts.detailLines("files in notes"))
    }

    @Test fun theChatsMessagesCarryThePrompt() {
        val thread = JSONObject("""{"messages":[],"busy":true,"permission":$sent}""")
        // (Read as the chat screen reads it: Thread carries it beside the question dialog.)
        val p = Parse.permission(thread.optJSONObject("permission"))
        assertEquals("perm1", p?.id)
    }

    @Test fun aChatWaitingOnAPromptSaysSoInsteadOfWorking() {
        val home = Parse.home(JSONObject("""{"quickId":"q","sessions":[
            {"project":"p","id":"s1","title":"Fix it","updated":5,"busy":true,"permission":true},
            {"project":"p","id":"s2","title":"Busy","updated":5,"busy":true}],
            "projects":[{"id":"chan_1","name":"Trailhead","threads":2,"busy":true,"permission":true}]}"""))
        assertTrue(home.sessions[0].permission)
        assertFalse(home.sessions[1].permission)
        assertEquals("Waiting for permission", describe(home.sessions[0]))
        assertEquals("Working…", describe(home.sessions[1]))
        assertEquals("2 threads · waiting for permission", describe(home.projects[0]))
        assertTrue(threadLine(home.sessions[0]).startsWith("Waiting for permission"))
    }

    @Test fun anAnswerFromElsewhereIsOver() {
        assertTrue(PermissionPrompts.over("Already answered, or it timed out"))
        assertFalse(PermissionPrompts.over("Can't reach the bridge"))
        assertEquals("Allowed · Claude carries on", PermissionPrompts.sent(PermissionPrompts.Answer(true, 0), false))
        assertEquals("Denied · Claude is told", PermissionPrompts.sent(PermissionPrompts.Answer(false), false))
        assertEquals("Sending…", PermissionPrompts.sent(PermissionPrompts.Answer(false), true))
    }
}

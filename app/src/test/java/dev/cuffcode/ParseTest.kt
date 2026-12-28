package dev.cuffcode

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * What the bridge sends is read field by field. A reply that is not in the shape the watch expects
 * (a missing id, a number where a list should be, an array of strings) is the ordinary error a
 * screen shows with its Retry: a [BadReply], never some other exception that nothing catches.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class ParseTest {
    private fun json(text: String) = JSONObject(text)

    private fun <T> assertBad(what: String, read: () -> T) {
        try {
            read()
            fail("$what: read without complaint")
        } catch (e: BadReply) {
            assertTrue(e.message.orEmpty().isNotEmpty())
        }
    }

    private val session = """{"project":"p","id":"s1","title":"Fix it","updated":5}"""

    @Test fun codexFreeTextIsExplicit() {
        val prompt = json("""{"tool":"question","answerable":true,"questions":[{"question":"Which name?","options":[],"freeText":true}]}""")
        assertTrue(Parse.pending(prompt)!!.questions.single().freeText)
        prompt.getJSONArray("questions").getJSONObject(0).remove("freeText")
        assertTrue(Parse.pending(prompt) == null)
    }

    @Test fun newChatUsesSignedInProviders() {
        val home = Home(emptyList(), emptyList(), 0, "quick", codex = true, antigravity = true)
        val claude = Account("a", "Personal", 10)
        val openai = Account(Paths.CODEX, "ChatGPT", 20)
        val google = Account(Paths.ANTIGRAVITY, "Antigravity", 15)
        assertTrue(home.providers.isEmpty())
        assertEquals(listOf(ChatProvider.ANTHROPIC), home.copy(accounts = listOf(claude)).providers)
        assertEquals(listOf(ChatProvider.OPENAI), home.copy(accounts = listOf(openai)).providers)
        assertEquals(listOf(ChatProvider.GOOGLE), home.copy(accounts = listOf(google)).providers)
        assertEquals(ChatProvider.entries.toList(), home.copy(accounts = listOf(google, openai, claude, claude.copy(id = "work"))).providers)
        assertEquals(null, joinProviders(emptyList()))
        assertEquals("Anthropic", joinProviders(listOf(ChatProvider.ANTHROPIC)))
        assertEquals("Anthropic or OpenAI", joinProviders(listOf(ChatProvider.ANTHROPIC, ChatProvider.OPENAI)))
        assertEquals("Anthropic, OpenAI or Google", joinProviders(ChatProvider.entries.toList()))
    }

    @Test fun antigravityIsOptInAndKeepsItsOwnUsageAndLabels() {
        val payload = json("""{"sessions":[],"quickId":"q"}""")
        assertTrue(!Parse.home(payload).antigravity)
        assertTrue(Parse.home(payload.put("antigravity", true)).antigravity)
        assertEquals("Antigravity", Paths.assistantName(Paths.ANTIGRAVITY))
        assertEquals("Codex", Paths.assistantName(Paths.CODEX))
        assertEquals("Claude", Paths.assistantName("D--repo"))
        assertEquals("Antigravity", dated(Message(false, "hi"), "Antigravity").label)
        assertEquals(-1, ChatRef().apply { project = Paths.ANTIGRAVITY }.weekly())
        val prevFive = Rings.fiveHour
        Rings.fiveHour = 77
        val ref = ChatRef().apply { project = Paths.ANTIGRAVITY; session = "s" }
        Rings.took(ref, Usage(14, 38, 42, ref.project))
        assertEquals(14, ref.weekly())
        assertEquals(38, ref.context.intValue)
        assertEquals(42, ref.five.intValue)
        assertEquals(77, Rings.fiveHour)
        Rings.byAccount.remove(ref.project)
        Rings.fiveHour = prevFive
    }

    @Test fun badgeNamesCoverClaudeGptAndGeminiModels() {
        assertEquals("C\u00b7OP", badgeName("Opus 5.5 \u00b7 high"))
        assertEquals("C\u00b7SO", badgeName("Sonnet 4.6 \u00b7 medium"))
        assertEquals("G\u00b7AS", badgeName("GPT-6.3 Astra \u00b7 high"))
        assertEquals("G\u00b7PR", badgeName("GPT-5.4 Pro \u00b7 high"))
        assertEquals("A\u00b7NE", badgeName("Gemini 4 Neon \u00b7 high"))
        assertEquals("A\u00b7CA", badgeName("Gemini 4 Carbon \u00b7 medium"))
        assertEquals("A\u00b7HE", badgeName("Gemini Helium \u00b7 xhigh"))
        assertEquals("A\u00b7HY", badgeName("Gemini 4 Hydrogen \u00b7 high"))
        assertEquals("A\u00b7ON", badgeName("Orchestrator Neon \u00b7 high"))
        assertEquals("A\u00b7OC", badgeName("Orchestrator Carbon \u00b7 high"))
        assertEquals("A\u00b7PR", badgeName("Gemini 2.5 Pro \u00b7 high"))
        assertEquals("A\u00b7FL", badgeName("Gemini 2.5 Flash \u00b7 low"))
    }

    @Test fun codexIsOptInAndDoesNotShowClaudeUsage() {
        val payload = json("""{"sessions":[],"quickId":"q"}""")
        assertTrue(!Parse.home(payload).codex)
        assertTrue(Parse.home(payload.put("codex", true)).codex)
        assertEquals(-1, ChatRef().apply { project = Paths.CODEX }.weekly())
    }

    @Test fun codexVoiceWaitsForTheNewWatchMessageButReadsUnreadHistory() {
        val older = listOf(Message(true, "retry", time = 1), Message(false, "Desktop answer", time = 2))
        assertEquals(older, CodexPrompts().answers(older, true))
        val p = CodexPrompts().add("retry", older)
        assertTrue(p.answers(older, true).isEmpty())
        assertTrue(p.answers(older, false).isEmpty())
        val answer = Message(false, "Watch answer", time = 4)
        assertEquals(listOf(answer), p.closed().answers(older + Message(true, "retry", time = 3) + answer, false))
    }

    @Test fun queuedVoicePromptsKeepTheFirstAnswerAndFallBackToTheLatest() {
        val a = listOf(Message(true, "A"), Message(false, "first"))
        val b = listOf(Message(true, "B"), Message(false, "second"))
        val first = CodexPrompts().add("A", emptyList())
        val both = first.add("B", emptyList())
        fun heard(p: CodexPrompts, rows: List<Message>) = p.answers(rows, false).filterNot { it.fromUser }.map { it.text }
        assertEquals(listOf("first", "second"), heard(both, a + b))
        assertEquals(listOf("first", "second"), heard(first.settled(listening = true).add("B", a), a + b))
        assertEquals(listOf("second"), heard(first.settled(listening = false).add("B", a), a + b))
        assertEquals(listOf("second"), heard(both, b))
        assertEquals(listOf("first"), heard(first, a))
        assertEquals(listOf("second"), heard(first.closed().add("B", a), a + b))
        assertEquals(listOf("second"), heard(CodexPrompts().add("B", a), a + b))
    }

    @Test fun identicalQueuedPromptsKeepBothAnswersAndExcludeEarlierDesktopReplies() {
        val old = listOf(Message(true, "continue", time = 1), Message(false, "Desktop", time = 2))
        val first = old + Message(true, "continue", time = 3) + Message(false, "First", time = 4)
        val both = first + Message(true, "continue", time = 5) + Message(false, "Second", time = 6)
        val prompts = CodexPrompts().add("continue", old).add("continue", first)
        assertEquals(old, prompts.before(both))
        assertEquals(listOf("First", "Second"), prompts.closed().answers(both, false).filterNot { it.fromUser }.map { it.text })
    }

    @Test fun clippedVoicePromptPrecedesVisibleRepeatsAndExpires() {
        val text = "Caf\u00e9 \uD83D\uDE00"
        val clipped = Parse.clippedPrompt(json("""{"clippedPrompt":{"hash":"OyYTXPUfgEW5243P-h8wI3LeFwDDEZUow447rzhgLZ4","time":3}}"""))!!
        val rows = List(30) { Message(false, "Answer $it") }
        val first = CodexPrompts().add(" $text ", emptyList())
        assertEquals(rows, first.answers(rows, false, clipped))
        assertTrue(first.answers(rows, true, clipped).isEmpty())
        assertTrue(first.answers(rows, false, Parse.clippedPrompt(json("{}"))).isEmpty())
        assertTrue(first.answers(rows, false, clipped.copy(hash = "other")).isEmpty())
        val repeated = rows.take(28) + Message(true, text, time = 5) + Message(false, "Second")
        for (next in listOf(text, "Other")) {
            val both = first.add(next, rows, clipped)
            assertTrue(both.before(repeated, clipped).isEmpty())
            assertEquals(repeated, both.answers(repeated, false, clipped))
        }
        val retry = first.closed().add(text, rows, clipped)
        assertTrue(retry.answers(rows, false, clipped).isEmpty())
        assertEquals(listOf(repeated.last()), retry.answers(repeated, false, clipped))
        assertEquals(rows, retry.answers(rows, false, clipped.copy(time = 6)))
    }

    @Test fun voiceFollowsAReplenishedQueuePastTheHistoryLimit() {
        var prompts = CodexPrompts()
        val history = mutableListOf<Message>()
        val heard = linkedSetOf<String>()
        for (i in 1..65) {
            prompts = prompts.add("Send $i", history.takeLast(30))
            if (i <= 10) continue
            val turn = i - 10
            history.add(Message(true, "Send $turn"))
            history.add(Message(false, "Answer $turn"))
            val rows = history.takeLast(30)
            for (m in prompts.answers(rows, false)) if (!m.fromUser) heard.add(m.text)
            assertEquals((1..turn).map { "Answer $it" }, heard.toList())
        }
        assertTrue(prompts.answers(history.take(2), false).isEmpty())
    }

    @Test fun onlyOlderQueueFailuresAreStale() {
        assertTrue(staleQueueFailure(10, 11))
        for ((failed, sent) in listOf(11L to 10L, 0L to 10L, 10L to 0L, 10L to 10L)) {
            assertTrue(!staleQueueFailure(failed, sent))
        }
    }

    @Test fun reportedEffortDoesNotSetThePicker() {
        val m = Parse.model(json("""{"model":"claude-opus-5-5","effort":"","reportedEffort":"medium"}"""))
        assertEquals("medium", m.reportedEffort)
        assertEquals("", m.effort)
    }

    @Test fun displaySettingsKeepChatListsAndAccountsIndependent() {
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        val settings = Settings(context)
        assertEquals(40, settings.homeLimit)
        assertEquals(8, settings.updatesLimit)
        assertEquals("", settings.weeklyAccount)
        settings.homeLimit = 5
        settings.updatesLimit = 10
        settings.weeklyAccount = Paths.CODEX
        val saved = Settings(context)
        assertEquals(5, saved.homeLimit)
        assertEquals(10, saved.updatesLimit)
        assertEquals(Paths.CODEX, saved.weeklyAccount)
        assertEquals("", saved.selectedAccount(ChatProvider.OPENAI))
        val api = Api(saved, context)
        assertEquals("/api/usage?max=300&account=${Paths.CODEX}", api.usagePath("", "", 300, saved.weeklyAccount))
        assertEquals("/api/usage?max=300&project=p&session=s", api.usagePath("p", "s", 300, saved.weeklyAccount))
        val home = Home(emptyList(), emptyList(), 0, "", 42, listOf(
            Account(Paths.CODEX, "ChatGPT", 28), Account("a", "Work", 0), Account(Paths.ANTIGRAVITY, "Google", 11),
        ))
        assertEquals(42, home.weeklyFor(""))
        assertEquals(28, home.weeklyFor(saved.weeklyAccount))
        assertEquals(0, home.weeklyFor("a"))
        assertEquals(11, home.weeklyFor(Paths.ANTIGRAVITY))
        assertEquals(-1, home.weeklyFor("missing"))
        val ref = ChatRef()
        try {
            Rings.took(home)
            Rings.weeklyAccount = saved.weeklyAccount
            assertEquals(28, ref.weekly())
            Rings.took(ref, Usage(35, -1, account = Paths.CODEX), ref.preferredAccount())
            assertEquals(35, ref.weekly())
            assertEquals(42, Rings.weekly)
            Rings.took(home.copy(accounts = emptyList()))
            Rings.took(ref, Usage(42, -1, account = "a"), ref.preferredAccount())
            assertEquals(-1, ref.weekly())
        } finally {
            Rings.weeklyAccount = ""
            Rings.weekly = -1
            Rings.byAccount.clear()
        }
    }

    @Test fun codexAccountUsageDoesNotEraseTheChatsContext() {
        val ref = ChatRef().apply { project = Paths.CODEX; session = "s" }
        ref.context.intValue = 46
        try {
            // /messages puts context beside usage. Only /usage includes it in the figures.
            Rings.took(ref, Usage(28, -1, 11, ref.project))
            assertEquals(46, ref.context.intValue)
            assertEquals(11, ref.five.intValue)
            Rings.took(ref, Usage(28, 0, 11, ref.project))
            assertEquals(0, ref.context.intValue)
            Rings.took(ref, Thread(emptyList(), false, "", context = 57, usage = Usage(29, -1, 12, ref.project)))
            assertEquals(57, ref.context.intValue)
            assertEquals(12, ref.five.intValue)
            val helper = ChatRef().apply { project = Paths.CODEX; session = "s"; readOnly = true }
            Rings.took(helper, Usage(28, 62, 11, ref.project))
            assertEquals(-1, helper.context.intValue)
        } finally {
            Rings.byAccount.remove(ref.project)
        }
    }

    @Test fun codexModelsOfferOnlyTheirOwnEfforts() {
        val m = Parse.model(json("""{"model":"a","effort":"high","efforts":["high"],"models":[
            {"id":"a","name":"A","efforts":["high"]},
            {"id":"b","name":"B","efforts":["low","medium"],"defaultEffort":"medium"}]}"""))
        assertEquals(listOf("low", "medium"), m.levels("b"))
        assertEquals("medium", m.effortFor("b", "high"))
        assertEquals("low", m.effortFor("b", "low"))
        val ref = ChatRef().apply { project = "openai.codex.work"; session = "s" }
        Rings.took(ref, Usage(28, 62, 11, ref.project))
        assertEquals(28, ref.weekly())
        assertEquals(62, ref.context.intValue)
        assertEquals(11, ref.five.intValue)
        Rings.byAccount.remove(ref.project)
    }

    @Test fun aWellFormedHomeListIsRead() {
        val home = Parse.home(json("""{"sessions":[$session],"quickId":"q","quick":2,"projects":[{"id":"chan_1","name":"Trailhead"}]}"""))
        assertEquals("s1", home.sessions.single().id)
        assertEquals("chan_1", home.projects.single().id)
        assertEquals("q", home.quickId)
    }

    @Test fun aHomeListMissingWhatItNeedsIsABadReply() {
        assertBad("no sessions") { Parse.home(json("""{"quickId":"q"}""")) }
        assertBad("no quickId") { Parse.home(json("""{"sessions":[]}""")) }
        assertBad("session without an id") { Parse.home(json("""{"sessions":[{"project":"p","title":"t","updated":1}],"quickId":"q"}""")) }
        assertBad("session without a time") { Parse.home(json("""{"sessions":[{"project":"p","id":"s","title":"t"}],"quickId":"q"}""")) }
        assertBad("a time that is not a number") { Parse.home(json("""{"sessions":[{"project":"p","id":"s","title":"t","updated":"soon"}],"quickId":"q"}""")) }
        assertBad("sessions not a list") { Parse.home(json("""{"sessions":"none","quickId":"q"}""")) }
        assertBad("sessions are not objects") { Parse.home(json("""{"sessions":["a","b"],"quickId":"q"}""")) }
        assertBad("project without a name") { Parse.home(json("""{"sessions":[],"quickId":"q","projects":[{"id":"x"}]}""")) }
        assertBad("account without an id") { Parse.home(json("""{"sessions":[],"quickId":"q","accounts":[{"name":"x"}]}""")) }
    }

    @Test fun aProjectMissingWhatItNeedsIsABadReply() {
        assertBad("empty") { Parse.projectDetail(json("{}")) }
        assertBad("no threads") { Parse.projectDetail(json("""{"id":"p","name":"n","feed":[]}""")) }
        assertBad("feed entry without a time") {
            Parse.projectDetail(json("""{"id":"p","name":"n","threadList":[],"feed":[{"kind":"sent","text":"hi"}]}"""))
        }
        assertBad("a card without an id") {
            Parse.projectDetail(json("""{"id":"p","name":"n","threadList":[],"feed":[],"cards":[{"question":"?","options":[{"label":"a"}]}]}"""))
        }
        val ok = Parse.projectDetail(json("""{"id":"p","name":"n","threadList":[$session],"feed":[{"kind":"reply","time":3,"text":"hi"}]}"""))
        assertEquals("p", ok.project.id)
        assertEquals(1, ok.feed.size)
    }

    @Test fun otherListsAreCheckedToo() {
        assertBad("helpers") { Parse.helpers(json("""{"sessions":[]}""")) }
        assertBad("helper without a title") { Parse.helpers(json("""{"sessions":[],"agents":[{"agent":"a"}]}""")) }
        assertBad("projects") { Parse.projects(json("""{"projects":[{"id":"p","name":"n"}]}""")) }
        assertBad("sessions") { Parse.sessions(json("""{"sessions":[{"id":"s"}]}""")) }
        assertBad("sessions as a number") { Parse.sessions(json("""{"sessions":7}""")) }
        assertBad("cards of strings") { Parse.cards(json("""{"c":["a"]}""").getJSONArray("c")) }
        assertBad("voices of strings") { Parse.voices(json("""{"voices":["a"]}""")) }
        assertBad("models of strings") { Parse.model(json("""{"models":["a"]}""")) }
        assertBad("tasks of strings") { TaskParse.info(json("""{"tasks":["a"]}""")) }
        assertBad("updates") { Updates.parse(json("""{"recent":[{"title":"x"}]}""")) }
        assertEquals(1, Parse.sessions(json("""{"sessions":[{"id":"s","title":"t","updated":1}]}""")).size)
    }

    @Test fun anOldBridgeWithoutTheFieldsAScreenAsksForStillWorks() {
        // The optional parts have always been optional: absent, they are empty.
        val voices = Parse.voices(json("{}"))
        assertTrue(voices.voices.isEmpty())
        assertEquals("", Parse.model(json("{}")).model)
        assertTrue(Parse.cards(null).isEmpty())
        assertTrue(Parse.decisionCards(null).isEmpty())
        assertTrue(TaskParse.info(json("{}")).tasks.isEmpty())
    }
}

package dev.cuffcode

import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipe
import androidx.compose.ui.test.click
import androidx.compose.ui.test.longClick
import androidx.compose.ui.test.performRotaryScrollInput
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import javax.net.ssl.SSLServerSocket
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.AfterClass
import org.junit.Before
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Draws the watch's screens on the PC for the user guide (docs/GUIDE.md), against a pretend
 * bridge with made-up chats. Run: ./gradlew :app:recordRoborazziDebug
 * The pictures land in docs/guide/screens; docs/guide/annotate.py adds the callouts.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w240dp-h240dp-round-watch-xhdpi", shadows = [ShadowWearable::class])
class GuideScreens {
    @get:Rule val compose = createComposeRule()

    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    @Before
    fun pointAtPretendBridge() {
        // Paired as the phone app pairs it: the pretend bridge's https address, a token and the pin of its key.
        Settings(context).apply {
            pair(TestBridgeKey.link("https://127.0.0.1:${server.localPort}", "guide-token"))
            viaPhone = false
        }
        CuffThemes.current = CuffThemes.default
        Rings.passiveSec = 0
        SettingsPlace.top()
        Rings.weekly = 42
        Rings.textWidth = 1
        Rings.fiveHour = -1
        fiveHour = -1
        standInPhone()
        if (picture.isEmpty()) picture = samplePicture()
    }

    /** The phone, for what the watch asks it itself: answers come gzipped, as the phone sends them. */
    private fun standInPhone() {
        val phone = org.mockito.Mockito.mock(com.google.android.gms.wearable.Node::class.java).also {
            org.mockito.Mockito.`when`(it.id).thenReturn("phone")
            org.mockito.Mockito.`when`(it.isNearby).thenReturn(true)
        }
        ShadowWearable.nodes = org.mockito.Mockito.mock(com.google.android.gms.wearable.NodeClient::class.java).also {
            org.mockito.Mockito.`when`(it.connectedNodes).thenReturn(com.google.android.gms.tasks.Tasks.forResult(listOf(phone)))
        }
        ShadowWearable.messages = org.mockito.Mockito.mock(com.google.android.gms.wearable.MessageClient::class.java).also {
            org.mockito.Mockito.`when`(it.sendRequest(org.mockito.Mockito.anyString(), org.mockito.Mockito.anyString(), org.mockito.Mockito.any())).thenAnswer { call ->
                val json = answer(call.getArgument<String>(1), "").toString().toByteArray()
                val zipped = java.io.ByteArrayOutputStream().also { b -> java.util.zip.GZIPOutputStream(b).use { it.write(json) } }.toByteArray()
                com.google.android.gms.tasks.Tasks.forResult(zipped)
            }
        }
    }

    /** A trail map, for the picture in a Files card. */
    private fun samplePicture(): String {
        val bmp = android.graphics.Bitmap.createBitmap(360, 220, android.graphics.Bitmap.Config.ARGB_8888)
        val c = android.graphics.Canvas(bmp)
        c.drawColor(android.graphics.Color.rgb(214, 226, 196))
        val p = android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG)
        p.color = android.graphics.Color.rgb(170, 200, 150)
        c.drawCircle(90f, 70f, 70f, p); c.drawCircle(280f, 160f, 90f, p)
        p.color = android.graphics.Color.rgb(140, 190, 230)
        c.drawRect(0f, 150f, 360f, 175f, p)
        p.color = android.graphics.Color.rgb(150, 60, 160); p.style = android.graphics.Paint.Style.STROKE; p.strokeWidth = 7f
        val path = android.graphics.Path().apply { moveTo(20f, 200f); cubicTo(90f, 40f, 200f, 220f, 340f, 30f) }
        c.drawPath(path, p)
        val out = java.io.ByteArrayOutputStream()
        bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 85, out)
        return android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
    }

    /** Shows [screens] (the last on top) and saves a picture once [ready] is on screen. */
    private fun shot(name: String, vararg screens: Screen, ready: String, scroll: Int = 0, tap: String? = null, after: Int = 0, settle: Int = 0, nudge: Float = 0f, page: String? = null, pages: Int = 1, dim: Boolean = false, voice: Boolean = false, reading: String? = null, pause: Boolean = false, overlay: Boolean = false) {
        val settings = Settings(context)
        val stack = mutableStateListOf(*screens)
        // The clock moves only when told: a chat that is working polls forever, and with the clock
        // running by itself the test would wait for it to settle forever.
        compose.mainClock.autoAdvance = false
        // The pretend bridge answers at once, and the test's effects continue on the thread that got the
        // answer (an IO thread), so a screen's state is written there. Written while the main thread is
        // still laying the screen out for the first time, the lazy list can miss it for good (its cached
        // items are stamped current after the write): a screen that shows what it loads, as Details does,
        // then stays on its spinner. So the answers wait until the first frames are on screen, as they
        // would on a real network.
        answers = java.util.concurrent.CountDownLatch(1)
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        repeat(3) { step() }
        letAnswersLand()
        val until = System.currentTimeMillis() + 15_000
        while (compose.onAllNodes(hasText(ready, substring = true)).fetchSemanticsNodes().isEmpty()) {
            if (System.currentTimeMillis() > until) {
                compose.onRoot().captureRoboImage("build/guide-failed/$name.png")
                error("$name: \"$ready\" never showed")
            }
            step()
        }
        // A page beside the chat: swipe right to left ([pages] times, one for each page on the way), and wait for [page] to show.
        if (page != null) {
            repeat(pages) { swipeLeft() }
            val shownBy = System.currentTimeMillis() + 15_000
            while (compose.onAllNodes(hasText(page, substring = true)).fetchSemanticsNodes().isEmpty()) {
                if (System.currentTimeMillis() > shownBy) {
                    compose.onRoot().captureRoboImage("build/guide-failed/$name.png")
                    error("$name: \"$page\" never showed")
                }
                step()
            }
        }
        // Scrolled by [scroll] slow swipes of a fifth of the screen each: positive goes down the list,
        // negative up (a chat opens at its end). The test library's own scroll waits for the screen to
        // settle, and some never do.
        repeat(settle) { step() } // a chat that is working may still be moving to its end
        swipes(scroll)
        if (nudge != 0f) nudge(nudge)
        // Then a tap (as you would, e.g. to pick a setting) and [after] more swipes.
        if (tap != null) {
            compose.onNode(hasText(tap) and androidx.compose.ui.test.hasClickAction()).performClick()
            // (The tap's state change reaches the screen through the main looper, which the test's clock doesn't run.)
            repeat(6) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
            swipes(after)
        }
        repeat(10) { step() }
        // A reply being read aloud in conversation mode (it hangs at the pretend bridge, so it stays being read).
        // [overlay]: a long press on the chat opens the playback overlay. [pause]: the reading is paused (by the
        // overlay's button when it is open).
        if (reading != null) {
            val reader = startReading(reading)
            if (overlay) openOverlay()
            if (pause) {
                if (overlay) compose.onNode(androidx.compose.ui.test.hasContentDescription("Pause reading")).performClick() else reader.togglePause()
                until("the reading never paused") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.paused && (!overlay || described("Resume reading")) }
            }
            repeat(6) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
        }
        // The watch dimmed in conversation mode: the chat is drawn as plain words on black (see Dimmed).
        if (dim) {
            Voice.on = true
            Showing.ambient = true
            // (The state's change reaches the screen's effects through the main looper, which the test's clock doesn't run.)
            until("the dimmed chat never showed its words") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); Dimmed.plain != null }
            repeat(10) { step() }
        }
        // Conversation mode on, the chat still drawn: the Reply button's bars go from dim to full strength.
        if (voice) {
            Voice.on = true
            repeat(6) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
        }
        compose.onRoot().captureRoboImage("../docs/guide/screens/$name.png")
    }

    @After
    fun lightAgain() {
        Voice.on = false
        Showing.ambient = false
        Voice.current?.pause()
        speech.countDown()
        ReadingVolume.hide()
    }

    /** A swipe from the right of the screen to its left (a page beside the current one comes in), or back with [back]. */
    private fun swipeLeft(back: Boolean = false) {
        compose.onRoot().performTouchInput {
            // A quick flick across most of the screen, as a finger does.
            val a = Offset(width * 0.85f, height * 0.5f)
            val b = Offset(width * 0.15f, height * 0.5f)
            if (back) swipe(b, a, 150) else swipe(a, b, 150)
        }
        repeat(10) { step() }
    }

    /** Opens the chat on [stack] and waits for its messages ([ready] shows). */
    private fun openChat(stack: androidx.compose.runtime.snapshots.SnapshotStateList<Screen>, ready: String = "Next step") {
        val settings = Settings(context)
        compose.mainClock.autoAdvance = false
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        val until = System.currentTimeMillis() + 15_000
        while (compose.onAllNodes(hasText(ready, substring = true)).fetchSemanticsNodes().isEmpty()) {
            check(System.currentTimeMillis() < until) { "the chat never showed" }
            step()
        }
        repeat(5) { step() }
    }

    /**
     * Opens the pretend bridge's gate, waits (the test thread doing nothing) until its answers have been
     * read, and then draws a few frames with them. A screen's effects continue on the thread that got the
     * answer, so left to run beside the test thread a state write can land in the middle of a layout pass.
     * And the test's wait for idle (every look at the screen does it) cannot finish while a screen shows its
     * spinner: with the clock held ([shot] sets autoAdvance off) the test library lets infinite animations
     * run, and the indeterminate progress bar of a screen that is still loading, as the model screen is,
     * asks for a frame forever. So the screen must already have its answers when the waiting begins.
     */
    private fun letAnswersLand() {
        served.set(0)
        answers.countDown()
        var seen = 0
        var quietSince = System.currentTimeMillis()
        while (System.currentTimeMillis() - quietSince < 250) {
            java.lang.Thread.sleep(20)
            if (served.get() != seen) { seen = served.get(); quietSince = System.currentTimeMillis() }
        }
        repeat(6) { step() }
    }

    private fun shows(text: String) = compose.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()
    private fun described(label: String) = compose.onAllNodes(androidx.compose.ui.test.hasContentDescription(label)).fetchSemanticsNodes().isNotEmpty()

    /** Starts [text] being read aloud (in conversation mode unless [voice] is false); it hangs at the pretend bridge, so it stays being read. */
    private fun startReading(text: String = READ_ALOUD, voice: Boolean = true): Reader {
        speech = java.util.concurrent.CountDownLatch(1)
        Voice.on = voice
        Voice.computer = true
        val reader = Voice.reader(context, Api(Settings(context), context))
        reader.say(text)
        until("the reading never started") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.reading }
        repeat(3) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
        return reader
    }

    /** A long press in the middle of the screen. */
    private fun longPressChat() {
        compose.onRoot().performTouchInput { longClick(center) }
        repeat(4) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
    }

    private fun openOverlay() {
        longPressChat()
        until("the playback overlay never opened") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); described("Pause reading") }
    }

    private fun idleSteps(n: Int) = repeat(n) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }

    private fun overlayShown() = described("Pause reading") || described("Resume reading")

    /** Steps until [done], for up to ten seconds (the pretend bridge answers in real time). */
    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 10_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { what }
            step()
        }
    }

    /**
     * A question dialog the bridge can carry an answer for shows its options as buttons. A tap on an option of a
     * single question goes on to the next; the several-choice one waits for what is chosen; the answers are posted
     * once, together, naming the call, and the chat says so.
     */
    @Test fun aQuestionTheBridgeCanCarryIsAnsweredByTapping() {
        posted.clear()
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Chat(PROJECT, "s-answer", "Trail page"))
        openChat(stack, ready = "Which layout?")
        check(!shows("Answer at the computer")) { "it offered buttons and said to go to the computer" }
        tapButton("Roomy")
        scrollTo("Which extras?")
        check(posted.none { it.first == "/api/session/answer" }) { "answered before the last question" }
        tapButton("Map")
        tapButton("Photos")
        scrollTo("✓ Photos")
        check(shows("✓ Map")) { "the first choice was not ticked" }
        tapButton("✓ Map") // toggled off again
        scrollTo("Map")
        check(!shows("✓ Map")) { "a second tap did not untick it" }
        tapButton("Send answer")
        until("the answer was not posted") { posted.any { it.first == "/api/session/answer" } }
        val sent = JSONObject(posted.single { it.first == "/api/session/answer" }.second)
        check(sent.getString("tool") == "toolu_trail") { sent.toString() }
        check(sent.getString("session") == "s-answer" && sent.getString("project") == PROJECT) { sent.toString() }
        check(sent.getJSONArray("answers").toString() == """[{"picks":[1]},{"picks":[1]}]""") { sent.toString() }
        scrollTo("Answer sent")
        check(!shows("Send answer")) { "the buttons stayed after the answer" }
    }

    /** Scrolls the chat until [text] shows (a lazy list only draws what is in view). */
    private fun scrollTo(text: String) {
        var swipes = 0
        while (!shows(text)) {
            check(swipes++ < 14) { "$text never showed" }
            swipes(1)
        }
    }

    /** Taps the button [label], scrolling to the middle of the screen first (a tap lands at the button's centre). */
    private fun tapButton(label: String) {
        val button = hasText(label) and androidx.compose.ui.test.hasClickAction()
        var tries = 0
        val seen = mutableListOf<String>()
        while (true) {
            check(tries++ < 24) { "$label never came to the middle of the screen (where it was: $seen)" }
            val found = compose.onAllNodes(button).fetchSemanticsNodes()
            if (found.isEmpty()) { seen += "-"; swipes(1); continue }
            // (Where it really is, not its bounds clipped to the screen: one just off the top has a clipped centre of 0.)
            val node = found.first()
            val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
            val at = (node.positionInRoot.y + node.size.height / 2f - root.top) / root.height
            seen += "%.2f".format(at)
            if (at in 0.3f..0.7f) break
            swipes(if (at > 0.7f) 1 else -1)
        }
        compose.onNode(button).performClick()
        repeat(12) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
    }

    /** Where the bridge can't carry an answer back, the question shows as before and says where to answer. */
    @Test fun aQuestionTheBridgeCannotCarryIsAnsweredAtTheComputer() {
        posted.clear()
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Chat(PROJECT, "s-nopend", "Trail page"))
        openChat(stack, ready = "Needs your answer")
        until("it did not say where to answer") { shows("Answer at the computer") }
        check(compose.onAllNodes(hasText("Roomy") and androidx.compose.ui.test.hasClickAction()).fetchSemanticsNodes().isEmpty()) { "there were buttons" }
        check(!shows("Send answer"))
    }

    /**
     * A chat blocked on a permission prompt shows it under the last message, says it waits for permission, and
     * answers it there: a choice the prompt offers goes to the bridge with its number, as the notification's answer
     * does, and the buttons give way to what was answered.
     */
    @Test fun aPermissionPromptIsAnsweredInItsChat() {
        posted.clear()
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Chat(PROJECT, "s-perm", "Run the trail tests"))
        openChat(stack, ready = "Allow Bash?")
        check(shows("Waiting for permission")) { "it did not say it waits for permission" }
        check(!shows("Claude is working")) { "it said it was working" }
        tapButton("Always allow")
        until("the answer was not posted") { posted.any { it.first == "/api/permission/answer" } }
        val sent = JSONObject(posted.single { it.first == "/api/permission/answer" }.second)
        check(sent.getString("id") == "perm1" && sent.getBoolean("allow") && sent.getInt("option") == 0) { sent.toString() }
        scrollTo("Allowed")
        check(compose.onAllNodes(hasText("Deny") and androidx.compose.ui.test.hasClickAction()).fetchSemanticsNodes().isEmpty()) { "the buttons stayed after the answer" }
    }

    /**
     * A lasting rule's button shows all of what it allows and, on the last line, where (here as long a rule as the
     * bridge sends, 120 characters, cut there with "…"): nothing of it is hidden behind an ellipsis.
     */
    @Test fun aLongRuleShowsItsWholeTextAndScope() {
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Chat(PROJECT, "s-longrule", "Run the tile tests"))
        openChat(stack, ready = "Allow Bash?")
        scrollTo("this project")
        val node = compose.onAllNodes(hasText("this project", substring = true), useUnmergedTree = true).fetchSemanticsNodes()
            .first { androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult in it.config }
        val layouts = mutableListOf<androidx.compose.ui.text.TextLayoutResult>()
        node.config[androidx.compose.ui.semantics.SemanticsActions.GetTextLayoutResult].action?.invoke(layouts)
        val layout = layouts.single()
        val text = layout.layoutInput.text.text
        check(text.startsWith(LONG_RULE.substringBefore(" · "))) { text }
        check((0 until layout.lineCount).none { layout.isLineEllipsized(it) } && !layout.hasVisualOverflow) {
            "the detail was cut: ${layout.lineCount} lines of \"$text\""
        }
        check(layout.lineCount > 2) { "a 120-character rule on ${layout.lineCount} lines" }
        val last = text.substring(layout.getLineStart(layout.lineCount - 1), layout.getLineEnd(layout.lineCount - 1)).trim()
        check(last == "this project") { "the last line is \"$last\"" }
    }

    /** Deny from the chat: a plain no, with no choice named. */
    @Test fun aPermissionPromptIsDeniedInItsChat() {
        posted.clear()
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Chat(PROJECT, "s-perm", "Run the trail tests"))
        openChat(stack, ready = "Allow Bash?")
        tapButton("Deny")
        until("the answer was not posted") { posted.any { it.first == "/api/permission/answer" } }
        val sent = JSONObject(posted.single { it.first == "/api/permission/answer" }.second)
        check(sent.getString("id") == "perm1" && !sent.getBoolean("allow") && !sent.has("option")) { sent.toString() }
        scrollTo("Denied")
    }

    /** In the chat list a chat blocked on a prompt says so, not "Working". */
    @Test fun aChatWaitingForPermissionSaysSoInTheList() {
        homePermission = true
        try {
            val stack = mutableStateListOf<Screen>(Screen.Home)
            openChat(stack, ready = "Trailhead")
            // (Your sessions are further down the list: a lazy list draws only what is in view.)
            scrollTo("Fix the sync test")
            until("the list did not say it waits for permission") { shows("Waiting for permission") }
            check(!compose.onAllNodes(hasText("Fix the sync test", substring = true) and hasText("Working", substring = true)).fetchSemanticsNodes().any()) { "it still said Working" }
        } finally { homePermission = false }
    }

    /** Swipe right to left opens the page beside the chat. */
    @Test fun swipeLeftOpensTheTasksPage() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openChat(stack)
        swipeLeft()
        until("the tasks page did not open") { shows("Update the guide") }
        check(stack.size == 2) { "the chat was left: " }
    }

    /** Swiping right from the chat still goes back a screen, with the page beside it there to its right. */
    @Test fun swipeRightFromTheChatGoesBack() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openChat(stack)
        swipeLeft(back = true)
        until("swiping right on the chat did not go back: ") { stack.size == 1 }
    }

    /** The same swipe on a screen with no page beside it, to tell a broken swipe from a broken test. */
    @Test fun swipeRightFromAPlainScreenGoesBack() {
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Display)
        compose.mainClock.autoAdvance = false
        val settings = Settings(context)
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        repeat(5) { step() }
        swipeLeft(back = true)
        until("swiping right did not go back: ") { stack.size == 1 }
    }

    /** On the page beside the chat, swiping right returns to the chat; only a second swipe goes back. */
    @Test fun swipeRightOnTheTasksPageReturnsToTheChat() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openChat(stack)
        swipeLeft()
        until("the tasks page did not open") { shows("Update the guide") }
        swipeLeft(back = true)
        repeat(20) { step() }
        check(stack.size == 2) { "the swipe back from the tasks page left the chat: " }
        swipeLeft(back = true)
        until("the second swipe right did not go back: ") { stack.size == 1 }
    }

    /** Tapping a helper agent's job on the tasks page opens its read-only chat, with what it ran on; Back returns to the tasks page. */
    @Test fun tappingAHelperJobOpensItsChat() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openChat(stack)
        swipeLeft()
        until("the tasks page did not open") { shows("Update the guide") }
        swipes(8) // down to the background jobs
        until("the jobs did not show") { shows("Review the download button") }
        // The job's card shows what the helper ran on.
        until("the helper's model line is not on its card") { shows("Sonnet 5.5 · medium") }
        compose.onNode(hasText("Review the download button")).performClick()
        until("the helper's chat did not open") { stack.size == 3 }
        val opened = stack.last() as Screen.Chat
        check(opened.agent == "ag2" && opened.session == "s-trail") { "opened $opened" }
        until("the helper's own messages did not show") { shows("progress ring updates") }
        // Its model and effort are at the top.
        until("the helper's model badge is not showing") {
            compose.onAllNodes(androidx.compose.ui.test.hasContentDescription("Sonnet 5.5 · medium")).fetchSemanticsNodes().isNotEmpty()
        }
        // Back: the chat again, on its tasks page.
        swipeLeft(back = true)
        until("Back did not return to the chat: ") { stack.size == 2 }
        check((stack.last() as Screen.Chat).page == 1) { "the chat does not reopen on its tasks page" }
        until("the tasks page is not showing again") { shows("Update the guide") }
    }

    /** A job that is a command has nothing to open: tapping it stays on the tasks page. */
    @Test fun tappingACommandJobDoesNothing() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openChat(stack)
        swipeLeft()
        until("the tasks page did not open") { shows("Update the guide") }
        swipes(8)
        until("the jobs did not show") { shows("Run the phone tests") }
        compose.onNode(hasText("Run the phone tests")).performClick()
        repeat(10) { step() }
        check(stack.size == 2) { "a command opened something" }
    }

    /** The chats the Updates page lists: the watch has seen the icons chat since it changed, nothing else. */
    private fun seedSeen() {
        context.getSharedPreferences("seen", android.content.Context.MODE_PRIVATE).edit().clear()
            .putLong("_base", ago(2000)).putLong("s-icons", ago(100)).apply()
    }

    /** Swipe left twice (tasks, then updates) and wait for the list. */
    private fun openUpdates(stack: androidx.compose.runtime.snapshots.SnapshotStateList<Screen>) {
        seedSeen()
        openChat(stack)
        swipeLeft()
        until("the tasks page did not open") { shows("Update the guide") }
        swipeLeft()
        until("the updates page did not open") { shows("Pick a map style") }
    }

    /** The third page lists the other chats with news, what needs you first, and not this chat. */
    @Test fun updatesPageListsOtherChats() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openUpdates(stack)
        until("the rows did not show") { shows("Offline maps plan") && shows("Release") }
        check(!shows("Trail map offline mode")) { "the chat itself is listed" }
        check(stack.size == 2) { "the chat was left" }
    }

    /** A tap switches to that chat in place of this one: Back goes to Home, not to the chat before. */
    @Test fun tappingAnUpdateSwitchesChats() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openUpdates(stack)
        compose.onNode(hasText("Pick a map style")).performClick()
        until("the chat did not switch: ") { stack.size == 2 && (stack.last() as? Screen.Chat)?.session == "s-ask" }
        until("the other chat did not show") { shows("Needs your answer") }
        swipeLeft(back = true)
        until("Back did not go to Home: ") { stack.size == 1 }
    }

    /** A project's thread is opened as the chat the project list opens, with its cloud id. */
    @Test fun tappingAThreadUpdateOpensTheThread() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openUpdates(stack)
        swipes(2) // down to the thread's row
        until("the thread's row did not show") { shows("Draft release notes") }
        compose.onNode(hasText("Draft release notes", substring = true)).performClick()
        until("the thread did not open: ") { (stack.last() as? Screen.Chat)?.session == "t3" }
        check((stack.last() as Screen.Chat).cloud == "cse_t3") { "opened ${stack.last()}" }
        check(stack.size == 2) { "the chat was piled up" }
    }

    /** A project's chat has the page too, as its second; the project itself is left out of it. */
    @Test fun projectChatHasUpdatesToo() {
        seedSeen()
        val stack = mutableStateListOf<Screen>(Screen.Home, project)
        compose.mainClock.autoAdvance = false
        val settings = Settings(context)
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        until("the project did not show") { shows("release notes") }
        swipeLeft()
        until("the updates page did not open") { shows("Pick a map style") }
        check(!shows("ready for you")) { "the project itself is listed" }
        compose.onNode(hasText("Pick a map style")).performClick()
        until("the chat did not switch: ") { stack.size == 2 && (stack.last() as? Screen.Chat)?.session == "s-ask" }
    }

    /** Home has the page too, one swipe left. A chat opened there goes back to it, and from there to the home list. */
    @Test fun homeHasUpdatesToo() {
        seedSeen()
        val stack = mutableStateListOf<Screen>(Screen.Home)
        compose.mainClock.autoAdvance = false
        val settings = Settings(context)
        var left = false
        compose.setContent { WatchApp(stack, Api(settings, context), settings) { left = true } }
        until("the home list did not show") { shows("Trailhead") }
        // (The pager keeps the page beside the one showing composed, so being there is not enough.)
        fun onScreen(text: String) = compose.onAllNodes(hasText(text)).fetchSemanticsNodes().any { it.boundsInRoot.width > 0 }
        swipeLeft()
        until("the updates page did not open") { onScreen("Updates") && !onScreen("Cuff Code") }
        compose.onNode(hasText("Offline maps plan") and hasText("Plan to approve", substring = true)).performClick()
        until("the chat did not open") { stack.size == 2 && (stack.last() as? Screen.Chat)?.session == "s-plan" }
        repeat(10) { step() }
        swipeLeft(back = true)
        until("Back did not go to Home") { stack.size == 1 }
        until("Home is not on its updates page") { onScreen("Updates") && !onScreen("Cuff Code") }
        swipeLeft(back = true)
        until("the home list did not come back") { onScreen("Cuff Code") && !onScreen("Updates") }
        check(!left) { "the swipe back from the updates page closed the app" }
        swipeLeft(back = true)
        until("swiping right on the home list did not close the app") { left }
    }

    /**
     * Opens the project's chat from a reply notification in conversation mode, the watch holding [held] of it from
     * before, and gives back what was asked to be read aloud.
     */
    private fun readFromNotice(held: JSONArray): List<String> {
        Live.put(Paths.project("chan_trail"), JSONObject(answer("/api/project", "").toString()).put("chat", held))
        return askedToRead(project.copy(readFrom = ago(30)), "draft them from the merged")
    }

    /** Opens [screen] in conversation mode, waits for [ready], and gives back what was asked to be read aloud. */
    private fun askedToRead(screen: Screen, ready: String): List<String> {
        // The reading hangs at the pretend bridge, so everything asked for stays in the reader's list.
        speech = java.util.concurrent.CountDownLatch(1)
        val settings = Settings(context)
        val api = Api(settings, context)
        val reader = Voice.reader(context, api)
        try {
            Voice.on = true
            Voice.computer = true
            Showing.resumed = true
            compose.mainClock.autoAdvance = false
            val stack = mutableStateListOf(Screen.Home, screen)
            compose.setContent { WatchApp(stack, api, settings) {} }
            until("the reply did not show") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); shows(ready) }
            until("nothing was read") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.unread().isNotEmpty() }
            // (Long enough for the fresh copy, and for anything that would read it again.)
            repeat(60) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
            return reader.unread()
        } finally {
            reader.stop()
            speech.countDown()
            Showing.resumed = false
            Live.front(api, context, false)
            readFromReset()
        }
    }

    /** Each test opens the notification anew, and starts with nothing held of the project. */
    private fun readFromReset() {
        @Suppress("UNCHECKED_CAST")
        (Class.forName("dev.cuffcode.MainActivityKt").getDeclaredField("readFromUsed").also { it.isAccessible = true }.get(null) as MutableSet<String>).clear()
        Live.put(Paths.project("chan_trail"), answer("/api/project", ""))
    }

    private val oldReply get() = obj("kind" to "reply", "time" to ago(90), "text" to "The sync fix is in.")

    /** The saved copy shows first, without the reply; the reply comes with the fresh one. It was read twice. */
    @Test fun aNoticeReplyIsReadOnceWhenAnOldCopyWasHeld() {
        val said = readFromNotice(arr(oldReply))
        check(said.size == 1 && "draft them from the merged" in said[0]) { "asked to read: $said" }
    }

    /** The replies of the trail chat, as the pretend bridge has them. */
    private fun trailReplies(): List<String> = answer("/api/messages", "s-trail").getJSONArray("messages").let { a ->
        List(a.length()) { a.getJSONObject(it) }.filter { it.getString("role") == "assistant" }.map { it.getString("text") }.filter { it.isNotBlank() }
    }

    private fun checkOnce(said: List<String>) {
        val parts = trailReplies().flatMap { paragraphs(it) }.map { speakable(it) }.filter { it.length > 20 }.distinct()
        val all = said.joinToString(" ")
        check(parts.last() in all) { "the newest reply was not read: $said" }
        for (p in parts) check(all.split(p).size <= 2) { "read more than once: $p in $said" }
    }

    /** A session's chat from a reply notification, and from the Updates page or a list (picking up after what was heard). */
    @Test fun aSessionsReplyIsReadOnceFromANotice() = checkOnce(askedToRead(chat.copy(readFrom = 1), "Next step"))
    @Test fun aSessionsReplyIsReadOnceFromUpdates() {
        Heard.save(context, "s-trail", listOf("Something heard before."))
        checkOnce(askedToRead(chat, "Next step"))
    }

    /** The saved copy has the reply already. */
    @Test fun aNoticeReplyIsReadOnceWhenItWasHeld() {
        val said = readFromNotice(answer("/api/project", "").getJSONArray("chat").put(oldReply))
        check(said.size == 1 && "draft them from the merged" in said[0] && "sync fix" !in said[0]) { "asked to read: $said" }
    }

    /** Swiping right on the updates page comes back a page at a time. */
    @Test fun swipeRightOnUpdatesGoesBackAPage() {
        val stack = mutableStateListOf<Screen>(Screen.Home, chat)
        openUpdates(stack)
        swipeLeft(back = true)
        until("the tasks page did not come back") { shows("Update the guide") }
        check(stack.size == 2) { "left the chat" }
    }

    /** One short slow swipe, [fraction] of the screen's height (positive: down the list), to place a picture between whole steps. */
    private fun nudge(fraction: Float) {
        compose.onRoot().performTouchInput {
            val down = fraction > 0
            val from = Offset(centerX, height * if (down) 0.65f else 0.35f)
            swipe(from, from.copy(y = from.y + height * (if (down) -1 else 1) * kotlin.math.abs(fraction)), 600)
        }
        repeat(8) { step() }
    }

    private fun swipes(scroll: Int) {
        repeat(kotlin.math.abs(scroll)) {
            val down = scroll > 0
            compose.onRoot().performTouchInput {
                val from = Offset(centerX, height * if (down) 0.65f else 0.35f)
                swipe(from, from.copy(y = height * if (down) 0.45f else 0.55f), 600)
            }
            repeat(8) { step() }
        }
    }

    /** A tenth of a second, in the app's time and in real time (for the pretend bridge's answers). */
    private fun step() {
        compose.mainClock.advanceTimeBy(100)
        java.lang.Thread.sleep(30)
    }

    private val chat = Screen.Chat(PROJECT, "s-trail", "Trail map offline mode", helpers = 2)
    private val project = Screen.Project("chan_trail", "Trailhead")

    /** A setting with two answers opens a screen with both, the one in use marked (here: Dictation, on the watch). */
    @Test fun choiceDictation() = shot("choice-dictation", Screen.Home, Screen.Display,
        Screen.Choice("Dictation", listOf("Watch" to "No setup needed", "Computer" to "Your speech server"), 0) { null }, ready = "Computer")

    /** A setting with more answers opens the same kind of screen (here: Send after a pause, off). */
    @Test fun choiceAutoSend() = shot("choice-send-after-a-pause", Screen.Home, Screen.Display,
        Screen.Choice("Send after a pause", VOICE_AUTO_SENDS.map { (if (it > 0) "$it seconds" else "Off") to "" }, 0) { null }, ready = "5 seconds")

    /** Conversation mode's Screen timeout: System default to start with, or 15 seconds to 2 minutes. */
    @Test fun choiceScreenTimeout() = shot("choice-screen-timeout", Screen.Home, Screen.Display,
        Screen.Choice("Screen timeout", SCREEN_TIMEOUTS.map { screenTimeoutLabel(it) to "" }, 0) { null }, ready = "15 seconds")

    /**
     * The Screen timeout row names the setting in use. A pick in its answers is kept and marked there, the answers
     * stay up, and going back lands on Settings where it was left, not at its top.
     */
    @Test fun pickingAScreenTimeout() {
        val settings = Settings(context)
        check(settings.screenTimeout == 0) { "the default is ${settings.screenTimeout}" }
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Display)
        compose.mainClock.autoAdvance = false
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        until("Settings did not show") { shows("Weekly usage ring") }
        // (Swipes, as the pictures do: the test library's scroll waits for an idle screen, and this one never is.)
        swipes(28)
        until("the row did not show") { shows("System default") }
        compose.onNode(hasText("Screen timeout") and androidx.compose.ui.test.hasClickAction()).performClick()
        until("its answers did not open") { stack.last() is Screen.Choice }
        until("the answers did not show") { shows("15 seconds") && shows("30 seconds") }
        compose.onNode(hasText("30 seconds") and androidx.compose.ui.test.hasClickAction()).performClick()
        until("the pick did not take") { Settings(context).screenTimeout == 30 }
        until("the pick is not marked") { shows("✓ In use") && shows("15 seconds") }
        check(stack.last() is Screen.Choice) { "the answers closed by themselves" }
        compose.runOnUiThread { stack.removeAt(stack.lastIndex) }
        until("the row does not name it, where Settings was left") { shows("Stays on for 30 seconds") }
        check(!shows("Weekly usage ring")) { "Settings opened at its top again" }
    }

    @Test fun notSetUpDictation() = shot("not-set-up-dictation", Screen.Home, Screen.NotSetUp(Missing.DICTATION), ready = Missing.DICTATION.text)
    @Test fun notSetUpVoice() = shot("not-set-up-voice", Screen.Home, Screen.NotSetUp(Missing.VOICE), ready = Missing.VOICE.text)
    @Test fun notSetUpVoiceMatch() = shot("not-set-up-voice-match", Screen.Home, Screen.NotSetUp(Missing.VOICE_MATCH), ready = Missing.VOICE_MATCH.text)

    /** Asked before something that started the app (a pairing link from outside it) points the watch at a bridge. */
    @Test fun pairConfirm() = shot("pair-confirm", Screen.Home, Screen.PairConfirm(TestBridgeKey.link("https://192.168.1.20:8477", "guide-token")) {}, ready = "Pair with")

    @Test fun home() = shot("home", Screen.Home, ready = "Trailhead", nudge = 0.18f)
    @Test fun homeUpdates() { seedSeen(); shot("home-updates", Screen.Home, ready = "Trailhead", page = "Pick a map style", settle = 10) }
    @Test fun homeLower() = shot("home-lower", Screen.Home, ready = "Trailhead", scroll = 9)
    @Test fun codexSwitch() {
        codexEnabled = true
        twoCodex = true
        try {
            shot("codex-switch", Screen.Home, Screen.NewChat, Screen.Provider(ChatProvider.OPENAI), ready = "Switch account", tap = "Switch account")
            check(shows("ChatGPT - Work"))
            check(shows("Week 73%"))
            check(!shows("5h 11%"))
            check(Settings(context).selectedAccount(ChatProvider.OPENAI) == "openai.codex.work")
        } finally {
            twoCodex = false
            codexEnabled = false
        }
    }

    @Test fun codexReply() {
        shot("codex-reply", Screen.Home, Screen.Chat(Paths.CODEX, "s-steer", "Review changes"), ready = "Codex is working…")
        check(shows("Reply") && !shows("Queue") && !shows("Steer"))
    }

    @Test fun codexBar() {
        check(badgeName("Claude Fable 5") == "C\u00b7FA")
        check(badgeName("gpt-5.5-mini") == "G\u00b7MI")
        check(badgeName("GPT-6.3 Astra") == "G\u00b7AS")
        check(badgeName("GPT-6.2 Sol") == "G\u00b7SO")
        check(badgeName("Sonnet 5.5") == "C\u00b7SO")
        check(badgeName("Opus 5.5") == "C\u00b7OP")
        shot("codex-bar", Screen.Home, Screen.Chat(Paths.CODEX, "s-codex", "Review changes"), ready = "Next step", scroll = -20)
    }

    @Test fun swipingBackFromModelShowsTheCachedBadgeThenRefreshesIt() {
        val id = "s-codex-back"
        // A chat that was first opened as New chat acquired its id on first send.
        val screen = Screen.Chat(Paths.CODEX, null, "Review changes").apply { activeSession.value = id }
        val stack = mutableStateListOf<Screen>(Screen.Home, screen, Screen.Model(Paths.CODEX, id, screen.title))
        val settings = Settings(context)
        val api = Api(settings, context)
        val original = "GPT-6.3 Astra · high"
        kotlinx.coroutines.runBlocking { check(api.thread(Paths.CODEX, id).model == original) }
        compose.mainClock.autoAdvance = false
        answers = java.util.concurrent.CountDownLatch(1)
        compose.setContent { WatchApp(stack, api, settings) {} }
        repeat(3) { step() }
        letAnswersLand()
        until("the model screen did not open") { shows("GPT-6.3 Astra") }
        until("the Model screen's newer context was lost") { api.cachedThread(Paths.CODEX, id)?.context == 62 }
        answers = java.util.concurrent.CountDownLatch(1)
        try {
            changedModel = true
            swipeLeft(back = true)
            until("the chat did not reopen") { stack.last() == screen && shows("Next step") }
            check(described(original)) { "the badge was lost while waiting for the bridge" }
            letAnswersLand()
            until("the badge did not refresh") { described("GPT-6.2 Sol · medium") }
            check(api.cachedThread(Paths.CODEX, id)?.context == 46)
        } finally {
            answers.countDown()
            changedModel = false
        }
    }

    @Test fun weeklyAccountPicker() {
        codexEnabled = true
        antigravityEnabled = true
        try {
            shot("weekly-account", Screen.Home, Screen.Display, Screen.WeeklyRing, ready = "Personal", scroll = 4, tap = "ChatGPT")
            check(Settings(context).weeklyAccount == Paths.CODEX)
            check(ChatRef().weekly() == 28)
            check(ChatRef().apply { project = PROJECT; session = "s"; account.value = "a2" }.weekly() == 18)
            check(ChatRef().apply { project = Paths.ANTIGRAVITY; session = "s" }.weekly() == 11)
        } finally {
            codexEnabled = false
            antigravityEnabled = false
            Rings.weeklyAccount = ""
        }
    }

    @Test fun historySettings() = shot("history-settings", Screen.Home, Screen.Display,
        ready = "Weekly usage ring", scroll = 9, nudge = 0.2f)

    @Test fun homeLimitPicker() {
        shot("home-limit", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 9, tap = "Home sessions")
        compose.onNode(hasText("10 chats") and androidx.compose.ui.test.hasClickAction()).performClick()
        until("Home limit was not saved") { Settings(context).homeLimit == 10 }
        check(Settings(context).updatesLimit == 8)
    }

    @Test fun updatesLimitPicker() {
        shot("updates-limit", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 10, tap = "Updates")
        compose.onNode(hasText("3 chats") and androidx.compose.ui.test.hasClickAction()).performClick()
        until("Updates limit was not saved") { Settings(context).updatesLimit == 3 }
        check(Settings(context).homeLimit == 40)
    }

    @Test fun codexModel() {
        shot("codex-model", Screen.Home, Screen.Model(Paths.CODEX, "s-codex", "Review changes"),
            ready = "Read only", settle = 10, scroll = 3)
    }

    @Test fun codexAccount() {
        codexEnabled = true
        try {
            shot("codex-account", Screen.Home, Screen.Account(Paths.CODEX, "ChatGPT"),
                ready = "OpenAI Codex", scroll = 3)
        } finally { codexEnabled = false }
    }

    @Test fun newCodexChat() {
        codexEnabled = true
        try {
            shot("new-codex-chat", Screen.Home, Screen.NewChat, ready = "OpenAI", tap = "OpenAI")
            check(shows("ChatGPT") && shows("Plus") && shows("Week 28%") && shows("5h 11%"))
            check(shows("Codex") && !shows("Switch account") && !shows("Claude Code"))
        } finally { codexEnabled = false }
    }

    @Test fun newAntigravityChat() {
        antigravityEnabled = true
        try {
            shot("new-antigravity-chat", Screen.Home, Screen.NewChat, ready = "Google", tap = "Google")
            check(shows("Antigravity") && shows("App + CLI") && shows("Week 11%") && shows("5h 42%"))
            check(!shows("Switch account") && !shows("Codex") && !shows("Claude Code"))
        } finally { antigravityEnabled = false }
    }

    @Test fun antigravityBar() {
        check(badgeName("Gemini 4 Neon \u00b7 high") == "A\u00b7NE")
        check(badgeName("Gemini 4 Carbon \u00b7 medium") == "A\u00b7CA")
        check(badgeName("Orchestrator Neon \u00b7 high") == "A\u00b7ON")
        shot("antigravity-bar", Screen.Home, Screen.Chat(Paths.ANTIGRAVITY, "s-agy", "Review changes", helpers = 1), ready = "Next step", scroll = -20)
    }

    @Test fun antigravityModel() {
        shot("antigravity-model", Screen.Home, Screen.Model(Paths.ANTIGRAVITY, "s-agy", "Review changes", helpers = 1),
            ready = "Gemini 4 Neon", settle = 10, scroll = 3)
        check(shows("Gemini 4 Carbon") && !shows("Read only") && !shows("Background workers"))
    }

    @Test fun antigravityAccount() {
        antigravityEnabled = true
        try {
            shot("antigravity-account", Screen.Home, Screen.Account(Paths.ANTIGRAVITY, "Antigravity"),
                ready = "Google Antigravity", scroll = 1)
        } finally { antigravityEnabled = false }
    }
    @Test fun newChat() {
        codexEnabled = true
        try {
            shot("new-chat", Screen.Home, Screen.NewChat, ready = "OpenAI")
            check(shows("Anthropic") && !shows("Switch account") && !shows("ChatGPT"))
        } finally { codexEnabled = false }
    }

    @Test fun newChatRemembersProfileAfterSwipeBack() {
        codexEnabled = true
        twoCodex = true
        try {
            val stack = mutableStateListOf<Screen>(Screen.Home, Screen.NewChat)
            openChat(stack, "OpenAI")
            fun tap(label: String) {
                until("Missing $label") { shows(label) }
                compose.onNode(hasText(label) and androidx.compose.ui.test.hasClickAction()).performClick()
                repeat(6) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
            }
            tap("OpenAI")
            tap("Switch account")
            check(shows("Week 73%"))
            swipeLeft(back = true)
            until("Expected provider list") { stack.last() == Screen.NewChat && shows("Anthropic") }
            tap("OpenAI")
            until("Lost the selected account") { shows("Week 73%") }
            swipes(2)
            tap("Codex")
            val chat = stack.last() as Screen.Chat
            check(chat.project == "openai.codex.work" && chat.session == null)
        } finally {
            twoCodex = false
            codexEnabled = false
        }
    }

    @Test fun newChatAnthropic() {
        Settings(context).selectAccount(ChatProvider.OPENAI, "openai.codex.work")
        shot("new-anthropic-chat", Screen.Home, Screen.NewChat, ready = "Anthropic", tap = "Anthropic")
        check(shows("Personal") && shows("Week 42%") && shows("Switch account"))
        compose.onNode(hasText("Switch account")).performClick()
        repeat(6) { org.robolectric.shadows.ShadowLooper.idleMainLooper(); step() }
        check(shows("Week 18%") && shows("you@work.example"))
        check(Settings(context).selectedAccount(ChatProvider.OPENAI) == "openai.codex.work")
        swipes(3)
        check(shows("Claude Code") && !shows("Codex"))
    }
    @Test fun project() = shot("project", Screen.Home, project, ready = "release notes")
    @Test fun projectRelay() = shot("project-relay", Screen.Home, Screen.Project("chan_harbor", "Harbor"), ready = "Set up relay")
    @Test fun threads() = shot("threads", Screen.Home, project, Screen.Threads("chan_trail", "Trailhead"), ready = "Working")
    @Test fun chatReply() = shot("chat-reply", Screen.Home, chat, ready = "Next step", scroll = -12)
    @Test fun chatCards() = shot("chat-cards", Screen.Home, chat, ready = "Next step", scroll = -7)
    /** The Reply button with conversation mode off and on: four bars beside the label, dim and then at full strength. */
    @Test fun chatVoiceOff() = shot("chat-voice-off", Screen.Home, chat, ready = "Next step", scroll = -12)
    @Test fun chatVoiceOn() = shot("chat-voice-on", Screen.Home, chat, ready = "Next step", scroll = -12, voice = true)
    @Test fun chatTop() = shot("chat-top", Screen.Home, chat, ready = "Next step", scroll = -20)
    @Test fun needsAnswer() = shot("chat-question", Screen.Home, Screen.Chat(PROJECT, "s-ask", "Pick a map style"), ready = "Needs your answer")
    /** A permission prompt in its chat: what it asks, then (scrolled) its answers. */
    @Test fun chatPermission() = shot("chat-permission", Screen.Home, Screen.Chat(PROJECT, "s-perm", "Run the trail tests"), ready = "Allow Bash?", settle = 10)
    @Test fun chatPermissionLower() = shot("chat-permission-lower", Screen.Home, Screen.Chat(PROJECT, "s-perm", "Run the trail tests"), ready = "Allow Bash?", settle = 10, scroll = 4)
    /** A rule as long as the bridge sends one: the button grows to show all of it, and its scope. */
    @Test fun chatPermissionLongRule() = shot("chat-permission-long-rule", Screen.Home, Screen.Chat(PROJECT, "s-longrule", "Run the tile tests"), ready = "Allow Bash?", settle = 10, scroll = 7)
    @Test fun dimmedChatPermission() {
        shot("chat-dim-permission", Screen.Home, Screen.Chat(PROJECT, "s-perm", "Run the trail tests"), ready = "Allow Bash?", settle = 10, dim = true)
        org.junit.Assert.assertEquals("Waiting for permission", Dimmed.plain?.status)
    }
    /** The chat list with a chat blocked on a permission prompt. */
    @Test fun homePermission() {
        homePermission = true
        try { shot("home-permission", Screen.Home, ready = "Trailhead", scroll = 7) } finally { homePermission = false }
    }
    @Test fun planCards() = shot("chat-plan", Screen.Home, Screen.Chat(PROJECT, "s-plan", "Offline maps plan"), ready = "Plan", scroll = -6)
    @Test fun fileCard() = shot("chat-file", Screen.Home, Screen.Chat(PROJECT, "s-plan", "Offline maps plan"), ready = "Plan")
    @Test fun codexTasks() = shot("codex-tasks", Screen.Home, Screen.Chat(Paths.CODEX, "s-codex", "Review changes"),
        ready = "Next step", page = "Check the build", settle = 10)

    @Test fun chatTasks() = shot("chat-tasks", Screen.Home, chat, ready = "Next step", page = "Update the guide", settle = 10)
    @Test fun chatTasksJobs() = shot("chat-tasks-jobs", Screen.Home, chat, ready = "Next step", page = "Update the guide", settle = 10, scroll = 8)
    @Test fun chatTasksEmpty() = shot("chat-tasks-empty", Screen.Home, Screen.Chat(PROJECT, "s-plan", "Offline maps plan"), ready = "Plan", page = "when Claude creates them")
    @Test fun chatUpdates() { seedSeen(); shot("chat-updates", Screen.Home, chat, ready = "Next step", page = "Pick a map style", pages = 2, settle = 10) }
    @Test fun chatUpdatesLower() { seedSeen(); shot("chat-updates-lower", Screen.Home, chat, ready = "Next step", page = "Pick a map style", pages = 2, settle = 10, scroll = 8) }
    @Test fun projectUpdates() { seedSeen(); shot("project-updates", Screen.Home, project, ready = "release notes", page = "Pick a map style") }
    @Test fun working() = shot("chat-working", Screen.Home, Screen.Chat(PROJECT, "s-busy", "Fix the sync test"), ready = "working", scroll = -1, settle = 40, nudge = -0.12f)
    /**
     * Conversation mode turned on while Claude is working: the reply is awaited from then on, so the ongoing
     * notice says so and keeps the chat in front when the screen dims (seen on the emulated watch: it waited
     * for nothing, as the wait started only when the chat began working). No picture.
     */
    @Test fun conversationModeTurnedOnMidTurnAwaitsTheReply() {
        val settings = Settings(context)
        Voice.on = false
        Showing.awaitingVoice = false
        compose.mainClock.autoAdvance = false
        answers = java.util.concurrent.CountDownLatch(1)
        compose.setContent { WatchApp(mutableStateListOf(Screen.Home, Screen.Chat(PROJECT, "s-busy", "Fix the sync test")), Api(settings, context), settings) {} }
        repeat(3) { step() }
        letAnswersLand()
        val until = System.currentTimeMillis() + 15_000
        while (compose.onAllNodes(hasText("working", substring = true)).fetchSemanticsNodes().isEmpty()) {
            check(System.currentTimeMillis() < until) { "the chat never showed it was working" }
            step()
        }
        org.junit.Assert.assertFalse(Showing.awaitingVoice)
        try {
            Voice.on = true // (as the long press on Reply sets it; the write is announced, as a tap's is)
            androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
            repeat(5) { step() }
            org.junit.Assert.assertTrue("no reply awaited after conversation mode was turned on", Showing.awaitingVoice)
        } finally {
            Voice.on = false
            Waiting.stop(context)
        }
    }
    @Test fun dimmedChat() {
        shot("chat-dim", Screen.Home, chat, ready = "Next step", dim = true)
        // The status once: a question's block (status and question) only shows for a question.
        val said = compose.onAllNodes(hasText("Your turn")).fetchSemanticsNodes().size
        check(said == 1) { "the status shows $said times" }
    }
    @Test fun chatReading() = shot("chat-reading", Screen.Home, chat, ready = "Next step", scroll = -12, reading = READ_ALOUD, overlay = true)
    @Test fun chatReadingPaused() = shot("chat-reading-paused", Screen.Home, chat, ready = "Next step", scroll = -12, reading = READ_ALOUD, overlay = true, pause = true)
    @Test fun projectReading() = shot("project-reading", Screen.Home, project, ready = "release notes", reading = READ_ALOUD, overlay = true)

    /** Nothing of playback shows on the lit chat until a long press opens the overlay; its buttons drive the reader. */
    @Test fun readingControlsWaitForALongPress() {
        openChat(mutableStateListOf(Screen.Home, chat))
        swipes(-12) // (a reply of Claude's in the middle, for the long press)
        val reader = startReading()
        idleSteps(10)
        check(!overlayShown()) { "playback controls showed before a long press" }
        openOverlay()
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Pause reading")).performClick()
        until("the pause button didn't pause") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.paused && described("Resume reading") }
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Resume reading")).performClick()
        until("the resume button didn't resume") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); !reader.paused }
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Next message")).performClick()
        until("the next button didn't skip") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); !reader.reading }
        idleSteps(3)
        check(!overlayShown()) { "the overlay stayed after the reading ended" }
    }

    /**
     * What the ongoing notice is told: a reply being read is "reading", paused it is "paused" (not reading), and a
     * line the app says, such as "Conversation mode on", is neither.
     */
    @Test fun aPausedReplyIsPausedNotReading() {
        speech = java.util.concurrent.CountDownLatch(1)
        Voice.on = true
        Voice.computer = true
        val reader = Voice.reader(context, Api(Settings(context), context))
        reader.say("Conversation mode on", reply = false)
        until("the line never started") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.reading }
        check(!reader.readingReply && !reader.pausedReply) { "a line the app says counted as a reply" }
        reader.togglePause()
        check(reader.paused && !reader.pausedReply) { "a paused line counted as a paused reply" }
        reader.stop()
        reader.say(READ_ALOUD)
        until("the reply never started") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.reading && !reader.paused }
        check(reader.readingReply && !reader.pausedReply) { "the reply isn't reading" }
        reader.togglePause()
        check(!reader.readingReply && reader.pausedReply) { "paused, it still counts as reading" }
        reader.togglePause()
        check(reader.readingReply && !reader.pausedReply) { "resumed, it isn't reading" }
    }

    /** The reading's volume at the right edge, a moment after the dial changed it. */
    @Test fun chatReadingVolume() {
        openChat(mutableStateListOf(Screen.Home, chat))
        swipes(-12)
        startReading()
        ReadingVolume.show(9, 0, 15)
        idleSteps(3) // (well inside the second it shows)
        compose.onRoot().captureRoboImage("../docs/guide/screens/chat-reading-volume.png")
    }

    private val audio get() = context.getSystemService(android.media.AudioManager::class.java)
    @OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
    private fun turnDial(detents: Int) {
        val px = android.view.ViewConfiguration.get(context).scaledVerticalScrollFactor * detents
        compose.onRoot().performRotaryScrollInput { rotateToScrollVertically(px) }
        idleSteps(2)
    }

    /** While a reply is read aloud the dial changes the reading's volume, clockwise louder, and shows it at the edge. */
    @Test fun theDialChangesTheVolumeWhileReading() {
        openChat(mutableStateListOf(Screen.Home, chat))
        swipes(-12)
        val stream = ReadingVolume.stream
        audio.setStreamVolume(stream, 5, 0)
        startReading()
        turnDial(3)
        check(audio.getStreamVolume(stream) == 8) { "louder by three: ${audio.getStreamVolume(stream)}" }
        check(ReadingVolume.shown) { "the level didn't show" }
        turnDial(-2)
        check(audio.getStreamVolume(stream) == 6) { "quieter by two: ${audio.getStreamVolume(stream)}" }
        compose.mainClock.advanceTimeBy(ReadingVolume.SHOWN_MS + 600)
        idleSteps(2)
        check(!ReadingVolume.shown) { "the level stayed" }
    }

    /**
     * With nothing read aloud the dial leaves the volume alone and goes on to the chat, which scrolls as ever.
     * (That it scrolls is checked on the emulated watch: the test library's dial doesn't scroll a list here.)
     */
    @Test fun theDialLeavesTheVolumeWhenNothingIsRead() {
        openChat(mutableStateListOf(Screen.Home, chat))
        val stream = ReadingVolume.stream
        audio.setStreamVolume(stream, 5, 0)
        turnDial(6)
        idleSteps(4)
        check(audio.getStreamVolume(stream) == 5) { "the volume changed: ${audio.getStreamVolume(stream)}" }
        check(!ReadingVolume.shown) { "the level showed" }
    }

    /**
     * Next starts the next message at once, though the reading it leaves is still waiting on the bridge (a request
     * that can't be cut short: here it hangs for good). Found on the emulated watch, where it took up to 8 s.
     */
    @Test fun nextDoesNotWaitForTheBridgeToAnswer() {
        speech = java.util.concurrent.CountDownLatch(1)
        Voice.on = true
        Voice.computer = true
        val reader = Voice.reader(context, Api(Settings(context), context))
        fun asked(text: String) = posted.any { (path, body) -> path == "/api/speech" && text in body }
        val first = "The beds go in this week."
        val second = "Then the paths, with wood chips."
        reader.say(first)
        reader.say(second)
        val until = System.currentTimeMillis() + 10_000
        while (!asked(first)) { check(System.currentTimeMillis() < until) { "the first reading never started" }; java.lang.Thread.sleep(20) }
        org.robolectric.shadows.ShadowLooper.idleMainLooper()
        reader.next()
        val by = System.currentTimeMillis() + 3_000
        while (!asked(second)) { check(System.currentTimeMillis() < by) { "next waited on the reading it left" }; java.lang.Thread.sleep(20) }
        check(reader.reading && second == reader.unread().firstOrNull()) { "not reading the next one: ${reader.unread()}" }
    }

    /** It closes by itself a while after it opened or a button was last pressed; the reading goes on. */
    @Test fun theOverlayClosesByItself() {
        openChat(mutableStateListOf(Screen.Home, chat))
        swipes(-12) // (a reply of Claude's in the middle, for the long press)
        val reader = startReading()
        openOverlay()
        compose.mainClock.advanceTimeBy(ReadingOverlay.CLOSE_AFTER_MS - 1_000)
        idleSteps(1)
        check(overlayShown()) { "closed too soon" }
        // A press starts the time again.
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Pause reading")).performClick()
        until("the pause button didn't pause") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.paused }
        compose.mainClock.advanceTimeBy(ReadingOverlay.CLOSE_AFTER_MS - 1_000)
        idleSteps(1)
        check(overlayShown()) { "a press didn't keep it open" }
        compose.mainClock.advanceTimeBy(1_500)
        idleSteps(2)
        check(!overlayShown()) { "it never closed by itself" }
        check(reader.reading && reader.paused) { "closing changed the reading" }
    }

    /** A tap outside its buttons closes it, and does nothing else: the reading goes on and the chat stays. */
    @Test fun aTapOutsideClosesTheOverlayOnly() {
        val stack = mutableStateListOf(Screen.Home, chat)
        openChat(stack)
        swipes(-12)
        val reader = startReading()
        openOverlay()
        compose.onRoot().performTouchInput { click(Offset(width * 0.5f, height * 0.25f)) }
        idleSteps(4)
        check(!overlayShown()) { "the tap didn't close it" }
        check(reader.reading && !reader.paused) { "the tap stopped or paused the reading" }
        check(stack.size == 2 && stack.last() == chat) { "the tap opened something: $stack" }
    }

    /** Outside conversation mode a long press while reading hears the chat from there, as it always has: no overlay. */
    @Test fun theOverlayIsOnlyForConversationMode() {
        openChat(mutableStateListOf(Screen.Home, chat))
        swipes(-12) // (a reply of Claude's in the middle, for the long press)
        val reader = startReading(voice = false)
        longPressChat()
        idleSteps(6)
        check(!overlayShown()) { "the overlay opened outside conversation mode" }
        until("the long press didn't read from there") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.unread().isNotEmpty() && READ_ALOUD !in reader.unread() }
    }

    /** With nothing being read, a long press hears the chat from there, in conversation mode too. */
    @Test fun aLongPressWithNothingReadHearsFromThere() {
        openChat(mutableStateListOf(Screen.Home, chat))
        swipes(-12) // (a reply of Claude's in the middle, for the long press)
        speech = java.util.concurrent.CountDownLatch(1)
        Voice.on = true
        Voice.computer = true
        val reader = Voice.reader(context, Api(Settings(context), context))
        check(!reader.reading)
        longPressChat()
        until("the long press didn't read from there") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.unread().isNotEmpty() }
        idleSteps(4)
        check(!overlayShown()) { "the overlay opened with no long press while reading" }
    }
    @Test fun dimmedChatReading() {
        shot("chat-dim-reading", Screen.Home, chat, ready = "Next step", reading = READ_ALOUD, dim = true)
        org.junit.Assert.assertEquals("Reading", Dimmed.plain?.status)
    }
    @Test fun dimmedChatPaused() {
        shot("chat-dim-paused", Screen.Home, chat, ready = "Next step", reading = READ_ALOUD, pause = true, dim = true)
        org.junit.Assert.assertEquals("Paused", Dimmed.plain?.status)
    }
    /**
     * A watch that lights its screen at a touch on the dimmed chat takes the rest of the touch away: the finger
     * is only ever seen going down. The control still works, and the lit chat comes back with the playback
     * controls open, to press again without a long press.
     */
    @Test fun aDimmedControlWorksAsTheFingerGoesDownAndTheLitChatShowsTheControls() {
        shot("chat-dim-reading", Screen.Home, chat, ready = "Next step", reading = READ_ALOUD, dim = true)
        val reader = Voice.current ?: error("no reader")
        check(!reader.paused && !ReadingOverlay.open)
        compose.onNode(androidx.compose.ui.test.hasContentDescription("Pause reading")).performTouchInput { down(center) }
        until("the dimmed control did nothing as the finger went down") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); reader.paused }
        compose.onRoot().performTouchInput { cancel() }
        // The screen lights: the chat is back, with the controls up and the reading still paused.
        Showing.ambient = false
        until("the lit chat came back without the playback controls") { org.robolectric.shadows.ShadowLooper.idleMainLooper(); overlayShown() && described("Resume reading") }
        org.junit.Assert.assertTrue(reader.paused)
    }
    @Test fun dimmedChatQuestion() {
        shot("chat-dim-question", Screen.Home, Screen.Chat(PROJECT, "s-ask", "Pick a map style"), ready = "Needs your answer", dim = true)
        org.junit.Assert.assertEquals("Needs your answer", Dimmed.plain?.status)
        org.junit.Assert.assertTrue(Dimmed.plain?.said.orEmpty(), Dimmed.plain?.said.orEmpty().startsWith("Which map style?"))
    }
    @Test fun dimmedChatWorking() = shot("chat-dim-working", Screen.Home, Screen.Chat(PROJECT, "s-busy", "Fix the sync test"), ready = "working", settle = 40, dim = true)
    @Test fun chatBar() {
        Rings.fiveHour = 40 // a plan with a five-hour window: the bar under the model badge (the rings aren't polled here)
        shot("chat-bar", Screen.Home, chat, ready = "Next step", scroll = -20)
    }
    @Test fun model() {
        fiveHour = 40
        shot("model", Screen.Home, chat, Screen.Model(PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Opus 5.5 · high")
    }
    @Test fun details() = shot("details", Screen.Home, chat, Screen.Details(PROJECT, "s-trail", "Trail map offline mode"), ready = "Runs in", scroll = 1)
    @Test fun modelLower() = shot("model-lower", Screen.Home, chat, Screen.Model(PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Opus 5.5 · high", scroll = 20, tap = "Max")
    @Test fun modelWorkers() = shot("model-workers", Screen.Home, chat, Screen.Model(PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Opus 5.5 · high", scroll = 20, tap = "Max", after = 3)
    @Test fun modelCompact() = shot("model-compact", Screen.Home, chat, Screen.Model(PROJECT, "s-rc", "Fix the sync test"), ready = "Opus 5.5 · high", scroll = 20, tap = "Max", after = 2)
    @Test fun archive() = shot("archive", Screen.Home, Screen.Archive(PROJECT, "s-icons", "Swap the app icons for the new set"), ready = "Archive chat?")
    @Test fun setup() {
        Settings(context).pair(TestBridgeKey.link("https://192.168.1.20:8477", "guide-token")) // an address as it would be at home (this screen asks nothing of it)
        shot("bridge-setup", Screen.Home, Screen.Display, Screen.Setup, ready = "Bridge setup", nudge = 0.25f)
        // Nothing to type: the address, token and pin come from pairing only.
        compose.onNode(hasText("Paired with 192.168.1.20:8477")).assertExists()
        for (typed in listOf("Bridge URL", "Token", "Not set")) compose.onAllNodes(hasText(typed)).assertCountEquals(0)
    }
    @Test fun helpers() = shot("helpers", Screen.Home, chat, Screen.Model(PROJECT, "s-trail", "Trail map offline mode", helpers = 2), Screen.Helpers(PROJECT, "s-trail", "Trail map offline mode"), ready = "Explore")
    @Test fun folders() = shot("folders", Screen.Home, Screen.Folders, ready = "trailhead-app")
    @Test fun folder() = shot("folder", Screen.Home, Screen.Folders, Screen.Folder(PROJECT, "trailhead-app"), ready = "New thread")
    @Test fun archived() = shot("archived", Screen.Home, Screen.Display, Screen.Archived, ready = "Rename the icons")
    @Test fun accounts() = shot("accounts", Screen.Home, Screen.Display, Screen.Accounts, ready = "Personal")
    @Test fun account() = shot("account", Screen.Home, Screen.Display, Screen.Accounts, Screen.Account("a1", "Personal"), ready = "Uses this account")
    @Test fun accountLower() = shot("account-lower", Screen.Home, Screen.Display, Screen.Accounts, Screen.Account("a1", "Personal"), ready = "Uses this account", scroll = 2, nudge = 0.2f)
    @Test fun voices() = shot("voices", Screen.Home, Screen.Display, Screen.Voices, ready = "Natural", scroll = 1, nudge = 0.2f)
    @Test fun settings1() = shot("settings-1", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 3)
    @Test fun settings2() = shot("settings-2", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 7, nudge = 0.12f)
    @Test fun settings3() = shot("settings-3", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 14, nudge = 0.105f)
    @Test fun settings4() = shot("settings-4", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 19, nudge = 0.105f)
    @Test fun settings5() = shot("settings-5", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 23, nudge = 0.105f)
    @Test fun settingsScreenTimeout() = shot("settings-screen-timeout", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 28, nudge = 0.162f)
    @Test fun settings6() = shot("settings-6", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 30, nudge = 0.127f)
    @Test fun settings7() = shot("settings-7", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 34)
    @Test fun settings8() = shot("settings-8", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 38)
    @Test fun settings9() = shot("settings-9", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 43)
    @Test fun settings10() = shot("settings-10", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 47)
    @Test fun settings11() = shot("settings-11", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 49)
    @Test fun settings12() = shot("settings-12", Screen.Home, Screen.Display, ready = "Weekly usage ring", scroll = 55)

    /** The theme picker, and a chat in each colour scheme (the default first): the rings, bubbles, badge and buttons all follow it. */
    @Test fun themes() = shot("themes", Screen.Home, Screen.Display, Screen.Themes, ready = "Amber", scroll = 1)
    @Test fun themeIndigo() { CuffThemes.current = CuffThemes.INDIGO; shot("theme-indigo", Screen.Home, chat, ready = "Next step", scroll = -20) }
    @Test fun themeAmber() { CuffThemes.current = CuffThemes.AMBER; shot("theme-amber", Screen.Home, chat, ready = "Next step", scroll = -20) }
    @Test fun themeMint() { CuffThemes.current = CuffThemes.MINT; shot("theme-mint", Screen.Home, chat, ready = "Next step", scroll = -20) }
    @Test fun themeRose() { CuffThemes.current = CuffThemes.ROSE; shot("theme-rose", Screen.Home, chat, ready = "Next step", scroll = -20) }
    @Test fun themeMono() { CuffThemes.current = CuffThemes.MONO; shot("theme-mono", Screen.Home, chat, ready = "Next step", scroll = -20) }
    @Test fun themeClay() { CuffThemes.current = CuffThemes.CLAY; shot("theme-clay", Screen.Home, chat, ready = "Next step", scroll = -20) }
    @Test fun themesLower() = shot("themes-2", Screen.Home, Screen.Display, Screen.Themes, ready = "Amber", scroll = 9)

    /** The settings row names the scheme in use, and a tap in the picker picks one: kept, and drawn at once. */
    @Test fun pickingATheme() {
        val settings = Settings(context)
        check(settings.theme == "clay") { "the default is ${settings.theme}" }
        val stack = mutableStateListOf<Screen>(Screen.Home, Screen.Display)
        compose.mainClock.autoAdvance = false
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        until("the Theme row did not show") { shows("Clay") }
        compose.onNode(hasText("Theme") and androidx.compose.ui.test.hasClickAction()).performClick()
        until("the picker did not open") { stack.last() == Screen.Themes }
        until("the schemes did not show") { shows("Indigo") && shows("Amber") }
        compose.onNode(hasText("Amber") and androidx.compose.ui.test.hasClickAction()).performClick()
        until("the pick did not take") { CuffThemes.current === CuffThemes.AMBER }
        check(Settings(context).theme == "amber") { "not kept: ${Settings(context).theme}" }
        compose.onRoot().captureRoboImage("build/theme-picked.png")
    }

    companion object {
        const val PROJECT = "D--code-trailhead-app"
        /** A reply being read aloud in the reading pictures. */
        const val READ_ALOUD = "The offline map is done. Tiles are cached for a week, and sync runs at night."
        /** The pretend bridge: https with a key of its own, as the bridge has ([TestBridgeKey]). */
        lateinit var server: SSLServerSocket
        /** The pretend bridge answers once this is counted down (open unless a test closes it). */
        /** How many requests the pretend bridge has answered (counted from [letAnswersLand]). */
        private val served = java.util.concurrent.atomic.AtomicInteger()
        @Volatile var answers = java.util.concurrent.CountDownLatch(0)
        /** Held closed, a reading asked for never starts. */
        @Volatile var speech = java.util.concurrent.CountDownLatch(0)
        /** What the watch posted to the pretend bridge: the path and the body of each. */
        val posted = java.util.concurrent.CopyOnWriteArrayList<Pair<String, String>>()
        /** The Files card's picture, base64 JPEG (made once, in the first test). */
        @Volatile var picture = ""
        /** The five-hour window's use the pretend bridge reports; -1: the plan has none. */
        @Volatile var fiveHour = -1
        private val now get() = System.currentTimeMillis()
        private fun ago(minutes: Long) = now - minutes * 60_000
        /** Like [ago], but the same at every answer: a chat that is working is asked again and again, and a message that changes each time makes it scroll back to the end. */
        private val started = System.currentTimeMillis()
        private fun fixed(minutes: Long) = started - minutes * 60_000

        @BeforeClass @JvmStatic
        fun start() {
            server = TestBridgeKey.serverSocket()
            thread(isDaemon = true) {
                while (!server.isClosed) {
                    val socket = try { server.accept() } catch (e: Exception) { break }
                    thread(isDaemon = true) { socket.use { serve(it) } }
                }
            }
        }

        /** One request: the line, the headers, a body if any; answered with JSON and closed. */
        private fun serve(socket: java.net.Socket) {
            val input = socket.getInputStream().bufferedReader()
            val (method, target) = input.readLine()?.split(' ')?.let { it[0] to it[1] } ?: return
            var length = 0
            while (true) {
                val line = input.readLine() ?: break
                if (line.isEmpty()) break
                if (line.startsWith("Content-Length:", ignoreCase = true)) length = line.substringAfter(':').trim().toInt()
            }
            val sent = CharArray(length).also { if (length > 0) input.read(it) }
            answers.await(10, java.util.concurrent.TimeUnit.SECONDS)
            val path = target.substringBefore('?')
            if (method == "POST") posted.add(path to String(sent))
            if (path == "/api/speech") speech.await(30, java.util.concurrent.TimeUnit.SECONDS)
            val query = target.substringAfter('?', "")
            served.incrementAndGet()
            val body = (if (method == "POST") post(path) else answer(path, query)).toString().toByteArray()
            val out = socket.getOutputStream()
            // (No pushes here: the watch asks for each thing itself. An "ok" would tell it that what it holds is current.)
            val status = if (path.startsWith("/api/sync")) "500 No pushes" else "200 OK"
            out.write("HTTP/1.1 $status\r\nContent-Type: application/json\r\nContent-Length: ${body.size}\r\nConnection: close\r\n\r\n".toByteArray())
            out.write(body)
            out.flush()
        }

        @AfterClass @JvmStatic
        fun stop() = server.close()

        private fun obj(vararg pairs: Pair<String, Any?>) = JSONObject().apply { pairs.forEach { (k, v) -> put(k, v ?: JSONObject.NULL) } }
        private fun arr(vararg items: Any) = JSONArray().apply { items.forEach { put(it) } }

        private fun item(id: String, title: String, minutes: Long, busy: Boolean = false, project: String = PROJECT, resolved: Boolean = false, status: String = "", helpers: Int = 0, cloud: String = "", permission: Boolean = false) =
            obj("project" to project, "id" to id, "title" to title, "updated" to ago(minutes), "threads" to 0, "helpers" to helpers,
                "busy" to busy, "asking" to false, "cloud" to cloud, "alt" to "", "resolved" to resolved, "status" to status, "paused" to "", "permission" to permission)

        /** A rule as long as the bridge sends one (cut at 120 characters with "…"), then its scope, as the bridge joins them. */
        val LONG_RULE = ("Bash(./gradlew :app:testDebugUnitTest --tests dev.trail.offline.TileCacheTest --tests dev.trail.offline.DownloadQueueTest:*)").let {
            if (it.length > 120) it.take(119) + "…" else it
        } + " · this project"

        /** The home list's working chat is blocked on a permission prompt (the pictures and tests of that set this). */
        @Volatile var twoCodex = false
        @Volatile var codexEnabled = false
        @Volatile var antigravityEnabled = false
        @Volatile var changedModel = false
        @Volatile var homePermission = false

        /** A chat on the Updates page (the home list's "recent"). */
        private fun update(id: String, title: String, minutes: Long, needs: String = "", text: String = "", where: String = "", cloud: String = "", project: String = PROJECT, coordinator: Boolean = false) =
            obj("project" to project, "id" to id, "title" to title, "where" to where, "updated" to ago(minutes), "needs" to needs, "text" to text).also {
                if (cloud.isNotEmpty()) it.put("cloud", cloud)
                if (coordinator) it.put("coordinator", true)
            }

        private val usage get() = obj("weekly" to 42, "resets" to now + 3 * 86_400_000L, "at" to now)

        private fun post(path: String): JSONObject = when (path) {
            "/api/voicematch" -> voiceMatch
            else -> obj("ok" to true)
        }

        /** What the pretend computer has set up (the "not set up" pictures turn these off). */
        @Volatile var dictationSetUp = true
        @Volatile var voiceSetUp = true

        private val voiceMatch = obj("on" to true, "enrolled" to true, "level" to 0.45, "levels" to arr(0.55, 0.45, 0.38, 0.3))

        private fun answer(path: String, query: String): JSONObject = when (path) {
            "/api/home" -> obj(
                "sessions" to arr(
                    item("s-busy", "Fix the sync test", 2, busy = true, permission = homePermission),
                    item("s-trail", "Trail map offline mode", 35, helpers = 2),
                    item("s-icons", "Swap the app icons for the new set", 190),
                ),
                "projects" to arr(obj("id" to "chan_trail", "name" to "Trailhead", "threads" to 6, "updated" to ago(12), "busy" to true,
                    "asking" to false, "otherAccount" to false, "account" to "", "paused" to "")),
                "recent" to arr(
                    update("s-ask", "Pick a map style", 4, needs = "question", text = "Which map style? High contrast, dark with bright trails, or keep the current style."),
                    update("s-plan", "Offline maps plan", 15, needs = "plan", text = "A plan is waiting for your approval."),
                    update("t3", "Release · 2.4 notes", 12, where = "Trailhead", cloud = "cse_t3", text = "Draft release notes are ready: offline maps, faster sync and the new icons."),
                    update("chan_trail", "Trailhead", 26, project = "chan_trail", coordinator = true, text = "Notes drafted by the release thread, ready for you to check."),
                    update("s-trail", "Trail map offline mode", 35, text = "Offline mode is in. The map now keeps the tiles for your saved trails."),
                    update("s-icons", "Swap the app icons for the new set", 190, text = "The new set is in, all four sizes."),
                ),
                "codex" to codexEnabled, "antigravity" to antigravityEnabled, "quick" to 3, "quickId" to "quick", "usage" to usage,
                "accounts" to arr(
                    obj("id" to "a1", "name" to "Personal", "email" to "you@example.com", "app" to true, "usage" to obj(
                        "weekly" to 42, "resets" to now + 3 * 86_400_000L, "at" to now - 4 * 60_000L,
                        "fiveHour" to 40, "fiveResets" to now + 2 * 3_600_000L, "fable" to 12, "fableResets" to now + 3 * 86_400_000L)),
                    obj("id" to "a2", "name" to "Work", "email" to "you@work.example", "usage" to obj("weekly" to 18, "at" to now, "fable" to 6), "app" to false),
                ),
            ).also { home ->
                if (codexEnabled) home.getJSONArray("accounts").put(obj("id" to Paths.CODEX,
                    "name" to "ChatGPT", "email" to "you@example.com", "plan" to "Plus",
                    "usage" to obj("weekly" to 28, "fiveHour" to 11, "at" to now)))
                if (twoCodex) home.getJSONArray("accounts").put(obj("id" to "openai.codex.work",
                    "name" to "ChatGPT - Work", "usage" to obj("weekly" to 73, "at" to now)))
                if (antigravityEnabled) home.getJSONArray("accounts").put(obj("id" to Paths.ANTIGRAVITY,
                    "name" to "Antigravity", "plan" to "App + CLI",
                    "usage" to obj("weekly" to 11, "fiveHour" to 42, "at" to now)))
            }
            // A project whose coordinator has no Watch relay thread yet: its chat shows the Set up relay row.
            "/api/project" -> if ("chan_harbor" in query) obj(
                "id" to "chan_harbor", "name" to "Harbor", "threads" to 2, "updated" to ago(50), "busy" to false, "asking" to false,
                "otherAccount" to false, "account" to "", "paused" to "", "coordinator" to "cse_harbor",
                "threadList" to arr(), "feed" to arr(),
                "chat" to arr(
                    obj("kind" to "sent", "time" to ago(55), "text" to "Which tests are still failing on the release branch?"),
                    obj("kind" to "reply", "time" to ago(50), "text" to "Two: the sync retry test and the tile layout test. **Sync · Lead** is on the retry test."),
                ),
                "relay" to true, "relayThread" to false, "relayAsked" to 0, "direct" to true, "relayAt" to ago(1), "checking" to false,
            ) else obj(
                "id" to "chan_trail", "name" to "Trailhead", "threads" to 6, "updated" to ago(12), "busy" to true, "asking" to false,
                "otherAccount" to false, "account" to "", "paused" to "", "coordinator" to "cse_coord",
                "threadList" to arr(
                    item("t1", "Sync · Lead", 3, busy = true, cloud = "cse_t1", status = "Rewriting the conflict merge"),
                    item("t2", "Maps · Offline tiles", 40, cloud = "cse_t2", status = "Waiting for review"),
                    item("t3", "Release · 2.4 notes", 300, cloud = "cse_t3", resolved = true, status = "Notes published"),
                ),
                "feed" to arr(),
                "chat" to arr(
                    obj("kind" to "sent", "time" to ago(30), "text" to "Can you get the release notes for 2.4 drafted?"),
                    obj("kind" to "reply", "time" to ago(26), "text" to "Yes. I've asked **Release · 2.4 notes** to draft them from the merged changes. I'll post them here for you to check."),
                    obj("kind" to "push", "time" to ago(12), "text" to "Draft release notes are ready: offline maps, faster sync and the new icons.", "thread" to "Release · 2.4 notes"),
                ),
                "relay" to true, "relayThread" to true, "relayAsked" to 0, "direct" to true, "relayAt" to ago(1), "checking" to false,
            )
            "/api/picture" -> obj("data" to picture)
            "/api/messages" -> if ("s-steer" in query) obj(
                "messages" to arr(obj("role" to "user", "time" to ago(10), "text" to "Check the tests.")),
                "busy" to true, "canQueue" to true, "model" to "GPT-6.3 Astra", "context" to 46
            ) else if ("agent=ag2" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to 0, "text" to "Review the new download button: tap targets, the progress ring and the error states."),
                    obj("role" to "assistant", "label" to "", "time" to 0, "text" to "The button is easy to hit, and the progress ring updates. One thing to fix: a failed download shows no message."),
                ),
                "busy" to false, "error" to "", "context" to -1, "model" to "Sonnet 5.5 · medium",
            ) else if ("s-ask" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to ago(6), "text" to "Make the trail map easier to read in sunlight.", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to ago(4), "text" to "I can do that a few ways. Which style should the map use?", "cards" to arr(
                        obj("kind" to "question", "text" to "", "ask" to "", "actions" to arr(), "items" to arr(
                            obj("text" to "Which map style?", "state" to 0, "options" to arr("High contrast", "Dark with bright trails", "Keep the current style")),
                        )),
                    )),
                ),
                "busy" to true, "error" to "", "cloud" to "", "context" to 22, "ask" to "Which map style? High contrast, dark with bright trails, or keep the current style.", "model" to "Opus 5.5 · high",
            ) else if ("s-answer" in query || "s-nopend" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to ago(6), "text" to "Set up the new trail page.", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to ago(4), "text" to "A few choices first.", "cards" to arr()),
                ),
                "busy" to true, "error" to "", "cloud" to "", "context" to 22, "model" to "Opus 5.5 · high",
                "ask" to "Which layout?\n• Compact\n• Roomy\n\nWhich extras?\n• Map\n• Photos",
                "pending" to obj(
                    "tool" to "toolu_trail", "answerable" to ("s-answer" in query),
                    "questions" to arr(
                        obj("question" to "Which layout?", "header" to "Layout", "multiSelect" to false, "options" to arr(
                            obj("label" to "Compact", "description" to "Fits more on the screen"), obj("label" to "Roomy", "description" to "Larger tap targets"))),
                        obj("question" to "Which extras?", "header" to "Extras", "multiSelect" to true, "options" to arr(
                            obj("label" to "Map", "description" to "A small map"), obj("label" to "Photos", "description" to "The trail photos"))),
                    ),
                ),
            ) else if ("s-longrule" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to fixed(3), "text" to "Run the tile cache tests.", "cards" to arr()),
                ),
                "busy" to true, "error" to "", "cloud" to "", "context" to 9, "ask" to "", "model" to "Opus 5.5 · high",
                "permission" to obj(
                    "id" to "perm2", "time" to fixed(1), "tool" to "Bash", "text" to "./gradlew :app:testDebugUnitTest --tests dev.trail.offline.TileCacheTest", "where" to "trailhead-app", "more" to 0,
                    "options" to arr(obj("label" to "Always allow", "detail" to LONG_RULE)),
                ),
            ) else if ("s-perm" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to fixed(3), "text" to "Run the trail tests and fix what fails.", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to fixed(2), "text" to "Running the tests first.", "cards" to arr()),
                ),
                "busy" to true, "error" to "", "cloud" to "", "context" to 14, "ask" to "", "model" to "Opus 5.5 · high",
                "permission" to obj(
                    "id" to "perm1", "time" to fixed(1), "tool" to "Bash", "text" to "npm test -- --runInBand", "where" to "trailhead-app", "more" to 0,
                    "options" to arr(obj("label" to "Always allow", "detail" to "Bash(npm test:*) · this project")),
                ),
            ) else if ("s-plan" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to ago(20), "text" to "Plan the offline maps work and show me the route.", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to ago(15), "text" to "Here is the plan, and the test route I'll use.", "cards" to arr(
                        obj("kind" to "plan", "text" to "1. Cache map tiles for each saved trail.\n2. Add a download button to the trail page.\n3. Show the storage used in Settings.", "ask" to "", "actions" to arr(), "items" to arr()),
                        obj("kind" to "file", "text" to "", "ask" to "", "actions" to arr(), "items" to arr(obj("text" to "test-route.jpg", "state" to 0, "image" to "route"))),
                    )),
                ),
                "busy" to false, "error" to "", "cloud" to "", "context" to 31, "ask" to "", "model" to "Opus 5.5 · high",
            ) else if ("s-busy" in query) obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to fixed(3), "text" to "The sync test fails on CI. Can you fix it?", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to fixed(2), "text" to "Reading the CI log.", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to fixed(2), "text" to "Found it: a clock bug.", "cards" to arr()),
                    obj("role" to "assistant", "label" to "", "time" to fixed(1), "text" to "Fixing the test now.", "cards" to arr()),
                ),
                "busy" to true, "error" to "", "cloud" to "", "context" to 18, "ask" to "", "model" to "Sonnet 5.5 · medium",
            ) else obj(
                "messages" to arr(
                    obj("role" to "user", "label" to "", "time" to ago(40), "text" to "Add an offline mode to the trail map.", "cards" to arr()),
                    obj("role" to "assistant", "label" to when {
                        "s-codex" in query -> "Codex"
                        "s-agy" in query -> "Antigravity"
                        else -> ""
                    }, "time" to ago(35), "text" to
                        "Offline mode is in. The map now keeps the tiles for your saved trails.\n\n- **Download:** tap the cloud icon on a trail.\n- **Storage:** about 40 MB per trail.\n\nTests pass on the phone and tablet layouts.",
                        "cards" to arr(
                            obj("kind" to "tasks", "text" to "", "ask" to "", "actions" to arr(), "items" to arr(
                                obj("text" to "Cache tiles for saved trails", "state" to 2),
                                obj("text" to "Add the download button", "state" to 2),
                                obj("text" to "Show storage used in Settings", "state" to 1),
                            )),
                            obj("kind" to "next", "text" to "Offline maps work for saved trails.", "ask" to "Should I add the storage figure to Settings next?",
                                "actions" to arr("Yes, go ahead", "Not now"), "items" to arr()),
                        )),
                ),
                "busy" to false, "error" to "", "cloud" to "", "context" to if ("s-agy" in query) 38 else 46, "ask" to "",
                "model" to when {
                    "s-codex" in query -> "GPT-6.3 Astra \u00b7 high"
                    "s-agy" in query -> "Gemini 4 Neon \u00b7 high"
                    else -> "Opus 5.5 · high"
                },
                "usage" to if ("s-agy" in query) obj("account" to Paths.ANTIGRAVITY, "weekly" to 11, "fiveHour" to 42, "context" to 38) else null,
            ).also {
                if ("s-codex-back" in query) {
                    it.put("usage", obj("account" to Paths.CODEX, "weekly" to 28, "fiveHour" to 11))
                    if (changedModel) it.put("model", "GPT-6.2 Sol · medium")
                }
            }
            "/api/model" -> if ("s-codex" in query) obj(
                "model" to "gpt-a", "name" to "GPT-6.3 Astra", "effort" to "high", "how" to "codex", "watchMode" to "read-only", "watchFolder" to "/work/trails",
                "models" to arr(obj("id" to "gpt-a", "name" to "GPT-6.3 Astra", "efforts" to arr("high", "max")),
                    obj("id" to "gpt-b", "name" to "GPT-6.2 Sol", "efforts" to arr("low", "medium"))),
                "efforts" to arr("high", "max"),
            ) else if ("s-agy" in query) obj(
                "model" to "gemini-4-neon", "name" to "Gemini 4 Neon", "effort" to "high", "how" to "antigravity",
                "models" to arr(
                    obj("id" to "gemini-4-neon", "name" to "Gemini 4 Neon", "efforts" to arr("low", "medium", "high", "xhigh"), "defaultEffort" to "high"),
                    obj("id" to "gemini-4-carbon", "name" to "Gemini 4 Carbon", "efforts" to arr("low", "medium", "high"), "defaultEffort" to "medium"),
                    obj("id" to "gemini-helium", "name" to "Gemini Helium", "efforts" to arr("low", "medium", "high", "xhigh"), "defaultEffort" to "high"),
                    obj("id" to "orchestrator-neon", "name" to "Orchestrator Neon", "efforts" to arr("high"), "defaultEffort" to "high"),
                ),
                "efforts" to arr("low", "medium", "high", "xhigh"),
            ) else obj(
                "model" to "claude-opus-5-5", "name" to "Opus 5.5", "effort" to "high", "how" to "bridge",
                "models" to arr(obj("id" to "claude-fable-5-2", "name" to "Fable 5.2"), obj("id" to "claude-opus-5-5", "name" to "Opus 5.5"),
                    obj("id" to "claude-sonnet-5-5", "name" to "Sonnet 5.5"), obj("id" to "claude-haiku-5-5", "name" to "Haiku 5.5")),
                "efforts" to arr("low", "medium", "high", "xhigh", "max"), "asked" to null, "problem" to "",
                // A chat the bridge runs as a background session (Remote Control) can be compacted.
                "rc" to ("s-rc" in query),
            )
            "/api/details" -> obj(
                "title" to "Trail map offline mode", "folder" to "~/code/trailhead-app", "runs" to "The Claude app",
                "account" to "sam@example.com", "model" to "Opus 5.5 · high", "started" to ago(1500), "updated" to ago(35),
            )
            "/api/tasks" -> if ("s-codex" in query) obj(
                "tasks" to arr(obj("text" to "Read the project guide", "state" to 2), obj("text" to "Check the build", "state" to 1)),
                "jobs" to arr(obj("kind" to "agent", "text" to "Review changes", "agent" to "worker", "state" to "running", "secs" to 24)),
                "busy" to true,
            ) else if ("s-plan" in query) obj("tasks" to arr(), "jobs" to arr(), "busy" to false) else obj(
                "tasks" to arr(
                    obj("text" to "Show storage used in Settings", "state" to 1, "owner" to "", "blocked" to false),
                    obj("text" to "Check the phone and tablet layouts", "state" to 0, "owner" to "", "blocked" to false),
                    obj("text" to "Update the guide", "state" to 0, "owner" to "", "blocked" to true),
                    obj("text" to "Cache tiles for saved trails", "state" to 2, "owner" to "", "blocked" to false),
                    obj("text" to "Add the download button", "state" to 2, "owner" to "", "blocked" to false),
                ),
                "jobs" to arr(
                    obj("kind" to "agent", "text" to "Review the download button", "state" to "running", "started" to ago(4), "secs" to 240, "agent" to "ag2", "model" to "Sonnet 5.5", "effort" to "medium"),
                    obj("kind" to "shell", "text" to "Run the phone tests", "state" to "running", "started" to ago(2), "secs" to 95),
                    obj("kind" to "agent", "text" to "Explore the map tile cache", "state" to "done", "started" to ago(38), "secs" to 130, "agent" to "ag1", "model" to "Haiku 5.5", "effort" to "low"),
                    obj("kind" to "shell", "text" to "Build the tablet layout", "state" to "failed", "started" to ago(30), "secs" to 52),
                ),
                "busy" to false,
            )
            "/api/helpers" -> obj(
                "sessions" to arr(),
                "agents" to arr(
                    obj("agent" to "ag1", "title" to "Explore the map tile cache", "kind" to "Explore", "updated" to ago(38), "busy" to false),
                    obj("agent" to "ag2", "title" to "Review the download button", "kind" to "general-purpose", "updated" to ago(36), "busy" to false),
                ),
            )
            "/api/projects" -> obj("projects" to arr(
                obj("id" to PROJECT, "name" to "trailhead-app", "sessions" to 3, "updated" to ago(2)),
                obj("id" to "D--code-trailhead-site", "name" to "trailhead-site", "sessions" to 1, "updated" to ago(600)),
            ))
            "/api/sessions" -> obj("sessions" to arr(
                obj("id" to "s-busy", "title" to "Fix the sync test", "updated" to ago(2), "project" to PROJECT),
                obj("id" to "s-trail", "title" to "Trail map offline mode", "updated" to ago(35), "project" to PROJECT),
            ))
            "/api/archived" -> obj("sessions" to arr(item("s-old", "Rename the icons folder", 4000)))
            "/api/voices" -> obj(
                "voices" to arr(obj("id" to "nora", "name" to "Nora", "style" to "conversational"), obj("id" to "arthur", "name" to "Arthur", "style" to "agentic"),
                    obj("id" to "clara", "name" to "Clara", "style" to "agentic")),
                "current" to "nora", "styles" to arr("conversational", "agentic", "audiobook"), "style" to "conversational",
                "engines" to arr(obj("id" to "v1", "name" to "Natural", "note" to "GPU, all voices"),
                    obj("id" to "cpu", "name" to "Natural (CPU)", "note" to "CPU, all voices, may pause"),
                    obj("id" to "flash", "name" to "Flash", "note" to "CPU, one voice")),
                "engine" to "v1", "running" to "v1", "state" to "ready",
            )
            "/api/voicematch" -> voiceMatch
            "/api/setup" -> obj("dictation" to dictationSetUp, "voice" to voiceSetUp)
            "/api/usage" -> if ("s-codex" in query) obj("account" to Paths.CODEX,
                "weekly" to 28, "context" to 62, "fiveHour" to 11) else if ("s-agy" in query || Paths.ANTIGRAVITY in query) obj("account" to Paths.ANTIGRAVITY,
                "weekly" to 11, "context" to 38, "fiveHour" to 42) else obj("weekly" to 42, "at" to now, "context" to 46, "fable" to 12).also { if (fiveHour >= 0) it.put("fiveHour", fiveHour) }
            "/api/settings" -> obj("workers" to obj("max" to 3, "model" to "sonnet", "effort" to "high"), "version" to "2.2.0", "candidate" to "", "channel" to "release", "apps" to obj("watch" to "2.2.0", "phone" to "2.2.0"))
            else -> obj()
        }
    }
}

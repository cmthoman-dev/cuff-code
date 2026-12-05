package dev.cuffcode

import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasScrollAction
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.down
import androidx.compose.ui.test.moveBy
import androidx.compose.ui.test.up
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import java.io.File
import org.json.JSONArray
import org.json.JSONObject
import org.junit.AfterClass
import org.junit.BeforeClass
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper

/**
 * The demo video's footage (demo/README.md): the real watch app, driven by swipes and taps against the
 * guide's pretend bridge and made-up chats (GuideScreens), saved frame by frame at 30 a second.
 * Not one of the app's tests: compiled only with -Pdemo.
 *   ./gradlew :app:recordRoborazziDebug -Pdemo --tests dev.cuffcode.DemoFrames
 * Each clip lands in demo/public/frames/<clip>/, with <clip>.json: its frame count and where each tap was.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w240dp-h240dp-round-watch-xhdpi", shadows = [ShadowWearable::class])
class DemoFrames {
    @get:Rule val compose = createComposeRule()

    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()
    private val out = File("../demo/public/frames")

    private var clip = ""
    private var frame = 0
    private val taps = JSONArray()

    private fun begin(name: String, vararg screens: Screen, ready: String, fiveHour: Int = -1) {
        clip = name; frame = 0
        File(out, clip).apply { deleteRecursively(); mkdirs() }
        val settings = Settings(context).apply {
            url = "http://127.0.0.1:${standIn.localPort}"
            token = "guide"
            viaPhone = false
        }
        CuffThemes.current = CuffThemes.default
        Rings.passiveSec = 0; Rings.onUseSec = 0; Rings.weekly = 42; Rings.textWidth = 1; Rings.fiveHour = fiveHour
        GuideScreens.fiveHour = fiveHour
        val stack = mutableStateListOf(*screens)
        compose.mainClock.autoAdvance = false
        GuideScreens.answers = java.util.concurrent.CountDownLatch(1)
        compose.setContent { WatchApp(stack, Api(settings, context), settings) {} }
        repeat(3) { tick(record = false) }
        GuideScreens.answers.countDown()
        settle(ready, record = false)
        repeat(6) { tick(record = false) }
    }

    private fun end() {
        File(out, "$clip.json").writeText(JSONObject().put("frames", frame).put("taps", JSONArray(taps.toString())).toString(1))
        while (taps.length() > 0) taps.remove(0)
    }

    /** One frame: a thirtieth of a second in the app's time (and a little real time, for the pretend bridge). */
    private fun tick(record: Boolean = true) {
        compose.mainClock.advanceTimeBy(33)
        ShadowLooper.idleMainLooper()
        java.lang.Thread.sleep(8)
        if (record) compose.onRoot().captureRoboImage(File(out, "$clip/%04d.png".format(frame++)).path)
    }

    private fun hold(frames: Int) = repeat(frames) { tick() }

    private fun shows(text: String) = compose.onAllNodes(hasText(text, substring = true)).fetchSemanticsNodes().isNotEmpty()

    private fun settle(text: String, record: Boolean = true) {
        val until = System.currentTimeMillis() + 15_000
        while (!shows(text)) { check(System.currentTimeMillis() < until) { "$clip: \"$text\" never showed" }; tick(record) }
    }

    /**
     * Scrolls the list on screen by [screens] screen heights (positive: down the list) over [frames] frames,
     * as a flick and its glide do: quick to start, slow to stop. (Injected swipes land all at once while the
     * test holds the clock, so the list would jump; a scroll by the list's own action moves a little each frame.)
     */
    private fun scroll(screens: Float, frames: Int = 24) {
        // The list on screen: not the pager (it scrolls sideways), nor a list on a page beside this one.
        val list = compose.onAllNodes(hasScrollAction()).fetchSemanticsNodes()
            .lastOrNull { androidx.compose.ui.semantics.SemanticsProperties.VerticalScrollAxisRange in it.config && it.boundsInRoot.width > 0f && it.boundsInRoot.center.x in 0f..compose.onRoot().fetchSemanticsNode().boundsInRoot.right } ?: error("$clip: nothing to scroll")
        val height = compose.onRoot().fetchSemanticsNode().boundsInRoot.height
        val total = screens * height
        var done = 0f
        for (i in 1..frames) {
            val t = i.toFloat() / frames
            // A fling: a quick pick-up, then a long glide to a stop.
            val glide = 1 - (1 - t) * (1 - t) * (1 - t)
            val smooth = t * t * (3 - 2 * t)
            val eased = 0.35f * smooth + 0.65f * glide
            val by = total * eased - done
            done += by
            compose.onNode(hasScrollAction() and SemanticsMatcher("node ${list.id}") { it.id == list.id })
                .performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            tick()
        }
    }

    /**
     * Scrolls down (or up) to [label]'s button as one glide: a steady pace while it is far off, then slowing,
     * as a flick does, until the button sits in the middle of the screen.
     */
    private fun bringUp(label: String, exact: Boolean = false, up: Boolean = false, centre: Boolean = true) {
        val button = hasText(label, substring = !exact) and hasClickAction()
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val list = compose.onAllNodes(hasScrollAction()).fetchSemanticsNodes()
            .lastOrNull { androidx.compose.ui.semantics.SemanticsProperties.VerticalScrollAxisRange in it.config && it.boundsInRoot.width > 0f && it.boundsInRoot.center.x in 0f..root.right } ?: error("$clip: nothing to scroll")
        var i = 0
        repeat(400) {
            val found = compose.onAllNodes(button).fetchSemanticsNodes().firstOrNull { it.boundsInRoot.height > 0f }
            val remaining = if (found == null) (if (up) -9f else 9f) * root.height else found.boundsInRoot.center.y - (root.top + root.height / 2)
            if (found != null && (kotlin.math.abs(remaining) < 3f || (!centre && found.boundsInRoot.top >= root.top && found.boundsInRoot.bottom <= root.bottom))) return
            val pace = (remaining * 0.26f).coerceIn(-0.13f * root.height, 0.13f * root.height) * minOf(1f, ++i / 7f)
            val by = if (kotlin.math.abs(pace) < 2f) kotlin.math.sign(remaining) * 2f else pace
            compose.onNode(hasScrollAction() and SemanticsMatcher("node ${list.id}") { it.id == list.id })
                .performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            tick()
        }
        error("$clip: \"$label\" never came to the middle")
    }

    /** A swipe across to the page beside this one (or back), a finger dragging frame by frame. */
    private fun swipeSideways(frames: Int = 10, back: Boolean = false) {
        val w = compose.onRoot().fetchSemanticsNode().boundsInRoot.width
        val from = if (back) 0.15f else 0.85f
        val dx = (if (back) 1 else -1) * w * 0.7f / frames
        compose.onRoot().performTouchInput { down(Offset(w * from, height * 0.5f)) }
        tick()
        repeat(frames) { compose.onRoot().performTouchInput { moveBy(Offset(dx, 0f)) }; tick() }
        compose.onRoot().performTouchInput { up() }
        hold(14)
    }

    /** The Updates page lists chats the watch hasn't seen change. */
    private fun seedSeen() {
        context.getSharedPreferences("seen", android.content.Context.MODE_PRIVATE).edit().clear()
            .putLong("_base", System.currentTimeMillis() - 2000 * 60_000L).putLong("s-icons", System.currentTimeMillis() - 100 * 60_000L).apply()
    }

    /** Taps what says [label] and notes where (in 480 px picture coordinates), for the video's tap mark. */
    private fun tap(label: String, exact: Boolean = false) {
        val matcher: SemanticsMatcher = hasText(label, substring = !exact) and hasClickAction()
        val node = compose.onAllNodes(matcher).fetchSemanticsNodes().firstOrNull() ?: error("$clip: no \"$label\" to tap")
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val c = node.boundsInRoot.center
        val scale = 480f / root.width
        taps.put(JSONObject().put("frame", frame).put("x", ((c.x - root.left) * scale).toInt()).put("y", ((c.y - root.top) * scale).toInt()))
        hold(4) // the finger comes down
        compose.onAllNodes(matcher)[0].performClick()
        tick()
    }

    @Test fun browse() {
        begin("browse", Screen.Home, ready = "Trailhead")
        hold(4)
        bringUp("Trailhead"); hold(2)
        tap("Trailhead"); settle("release notes"); hold(20)
        end()
    }

    /** Starting a chat, or a Claude Code session in one of the computer's folders. */
    @Test fun newchat() {
        begin("newchat", Screen.Home, ready = "New chat")
        hold(6)
        tap("New chat"); settle("Account"); hold(16)
        bringUp("Claude Code", exact = true); hold(4)
        tap("Claude Code", exact = true); settle("trailhead-app"); hold(14)
        tap("trailhead-app"); settle("New thread"); hold(28)
        end()
    }

    /** What comes back: a plan and a file as cards. */
    @Test fun plan() {
        begin("plan", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-plan", "Offline maps plan"), ready = "Plan")
        hold(16)
        scroll(-0.9f, 44); hold(30)
        end()
    }

    /** The tasks page beside a chat. */
    @Test fun tasks() {
        begin("tasks", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step")
        hold(8)
        swipeSideways(); settle("Update the guide"); hold(22)
        scroll(0.9f, 40); hold(22)
        end()
    }

    /** Usage and the model: a chat's rings and the badge at its top, the badge's page, then Max. */
    @Test fun model() {
        begin("model", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step", fiveHour = 40)
        hold(8)
        scroll(-1.5f, 200); hold(28)   // up the chat, rings around the edge, while the rings are explained
        val badge = androidx.compose.ui.test.hasContentDescription("Opus", substring = true) and hasClickAction()
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val c = compose.onAllNodes(badge).fetchSemanticsNodes().first().boundsInRoot.center
        taps.put(JSONObject().put("frame", frame).put("x", (c.x * 480f / root.width).toInt()).put("y", (c.y * 480f / root.width).toInt()))
        hold(4); compose.onAllNodes(badge)[0].performClick(); tick()
        settle("Context"); hold(40)
        bringUp("Xhigh", exact = true); hold(4)
        tap("Xhigh", exact = true); hold(24)
        end()
    }

    /** The settings behind the rings (and the tile). */
    @Test fun settings() {
        begin("settings", Screen.Home, Screen.Display, ready = "Weekly usage ring")
        hold(30)
        scroll(0.9f, 40); hold(34)
        end()
    }

    /** Two pages across from a chat: the Updates page, and what needs you on it. */
    @Test fun updates() {
        seedSeen()
        begin("updates", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step")
        hold(4)
        swipeSideways(8); settle("Update the guide"); swipeSideways(8); settle("Pick a map style"); hold(30)
        tap("Pick a map style"); settle("Needs your answer"); hold(24)
        end()
    }

    @Test fun answer() {
        begin("answer", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-answer", "Trail page"), ready = "Which layout?")
        hold(3)
        bringUp("Roomy", exact = true); hold(2)
        tap("Roomy", exact = true); hold(2)
        settle("Which extras?"); hold(2)
        bringUp("Map", exact = true); hold(2)
        tap("Map", exact = true); hold(2)
        bringUp("Send answer"); hold(2)
        tap("Send answer"); hold(4)
        settle("Answer sent"); hold(24)
        end()
    }

    @Test fun working() {
        begin("working", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-busy", "Fix the sync test"), ready = "working")
        hold(66)
        end()
    }

    /** A tour of the voices: Daniel (agentic), then on down the list to Nora (conversational), as the stand-in bridge is on Natural. */
    @Test fun voice() {
        voices = listOf(
            Triple("arthur", "Arthur", "agentic"), Triple("clara", "Clara", "agentic"), Triple("daniel", "Daniel", "agentic"),
            Triple("eleanor", "Eleanor", "agentic"), Triple("hannah", "Hannah", "conversational"), Triple("nora", "Nora", "conversational"))
        voiceNow = "arthur"; styleNow = "agentic"
        begin("voice", Screen.Home, Screen.Display, Screen.Voices, ready = "Natural")
        hold(37)
        bringUp("Daniel", exact = true); hold(2)
        tap("Daniel", exact = true); hold(86)           // "Hi, I'm Daniel, in the agentic style." (3 s)
        bringUp("Nora", exact = true); hold(2)
        tap("Nora", exact = true); hold(24)             // "And I'm Nora, in the conversational style. What would you like to build?"
        end()
    }

    /** The model screen, reached as in the usage clip: the model and effort lists (an effort is picked), then Background workers and their limits. */
    @Test fun workers() {
        begin("workers", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step", fiveHour = 40)
        hold(4)
        val badge = androidx.compose.ui.test.hasContentDescription("Opus", substring = true) and hasClickAction()
        compose.onAllNodes(badge)[0].performClick(); tick()
        settle("Context"); hold(10)
        scroll(1.0f, 120)
        bringUp("Xhigh", exact = true); hold(4)
        tap("Xhigh", exact = true); hold(24)
        bringUp("Helpers", exact = false); hold(8)
        scroll(0.7f, 50); hold(90)
        scroll(0.5f, 40); hold(60)
        end()
    }

    /** The tasks page, down to a background job, and the helper's own chat (read only). */
    @Test fun jobs2() {
        begin("jobs2", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step")
        hold(6)
        swipeSideways(); settle("Update the guide"); hold(8)
        bringUp("Review the download", centre = true); hold(60)
        tap("Review the download"); settle("easy to hit"); hold(70)
        end()
    }

    /** The tasks page, down to the background jobs (helper agents and commands). */
    @Test fun jobs() {
        begin("jobs", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step")
        hold(6)
        swipeSideways(); settle("Update the guide"); hold(8)
        bringUp("Review the download", centre = true); hold(90)
        end()
    }

    /** Settings, down to Voice match and how strict it is. */
    @Test fun match() {
        begin("match", Screen.Home, Screen.Display, ready = "Weekly usage ring")
        hold(6)
        bringUp("Voice match"); hold(70)
        bringUp("Match strictness"); hold(60)
        end()
    }

    @Test fun themes() {
        begin("themes", Screen.Home, Screen.Display, ready = "Theme")
        hold(3)
        tap("Theme"); settle("Amber"); hold(3)
        tap("Indigo", exact = true); hold(22)
        bringUp("Mint", exact = true); hold(2)
        tap("Mint", exact = true); hold(30)
        end()
    }

    companion object {
        // The computer voices the stand-in bridge offers; a pick changes them (the voice tour taps through).
        @Volatile var voices = listOf(Triple("nora", "Nora", "conversational"))
        @Volatile var voiceNow = "nora"
        @Volatile var styleNow = "conversational"

        /** The guide's pretend bridge, behind a small stand-in that answers /api/voices itself and passes the rest on. */
        lateinit var standIn: java.net.ServerSocket

        @BeforeClass @JvmStatic fun start() {
            GuideScreens.start()
            standIn = java.net.ServerSocket(0, 50, java.net.InetAddress.getLoopbackAddress()) // this computer only
            Thread { while (!standIn.isClosed) { val c = try { standIn.accept() } catch (e: Exception) { break }; Thread { c.use { relay(it) } }.start() } }.apply { isDaemon = true }.start()
        }

        @AfterClass @JvmStatic fun stop() { standIn.close(); GuideScreens.stop() }

        private fun voicesJson() = JSONObject()
            .put("voices", JSONArray().also { a -> voices.forEach { (id, name, style) -> a.put(JSONObject().put("id", id).put("name", name).put("style", style)) } })
            .put("current", voiceNow).put("styles", JSONArray(listOf("conversational", "agentic", "audiobook"))).put("style", styleNow)
            .put("engines", JSONArray().put(JSONObject().put("id", "v1").put("name", "Natural").put("note", "GPU, all voices"))
                .put(JSONObject().put("id", "cpu").put("name", "Natural (CPU)").put("note", "CPU, all voices, may pause"))
                .put(JSONObject().put("id", "flash").put("name", "Flash").put("note", "CPU, one voice")))
            .put("engine", "v1").put("running", "v1").put("state", "ready")

        /** One request: read it whole; answer /api/voices here, and send anything else to the guide's bridge. */
        private fun relay(client: java.net.Socket) {
            val input = client.getInputStream()
            val raw = java.io.ByteArrayOutputStream()
            var end = -1
            while (end < 0) {
                val b = input.read(); if (b < 0) return
                raw.write(b)
                val n = raw.size(); val a = raw.toByteArray()
                if (n >= 4 && a[n - 4] == 13.toByte() && a[n - 3] == 10.toByte() && a[n - 2] == 13.toByte() && a[n - 1] == 10.toByte()) end = n
            }
            val head = String(raw.toByteArray(), Charsets.ISO_8859_1)
            val length = Regex("Content-Length:\\s*(\\d+)", RegexOption.IGNORE_CASE).find(head)?.groupValues?.get(1)?.toInt() ?: 0
            val body = ByteArray(length).also { var got = 0; while (got < length) { val n = input.read(it, got, length - got); if (n < 0) break; got += n } }
            val path = head.substringBefore("\r\n").split(' ')[1].substringBefore('?')
            if (path == "/api/voices") {
                if (head.startsWith("POST")) {
                    val pick = runCatching { JSONObject(String(body)) }.getOrDefault(JSONObject())
                    if (pick.optString("voice").isNotEmpty()) { voiceNow = pick.getString("voice"); voices.firstOrNull { it.first == voiceNow }?.let { styleNow = it.third } }
                    if (pick.optString("style").isNotEmpty()) styleNow = pick.getString("style")
                }
                val json = voicesJson().toString().toByteArray()
                client.getOutputStream().apply {
                    write("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${json.size}\r\nConnection: close\r\n\r\n".toByteArray()); write(json); flush()
                }
            } else {
                java.net.Socket("127.0.0.1", GuideScreens.server.localPort).use { guide ->
                    guide.getOutputStream().apply { write(raw.toByteArray()); write(body); flush() }
                    guide.getInputStream().copyTo(client.getOutputStream())
                }
            }
        }
    }
}

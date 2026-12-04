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

    private fun begin(name: String, vararg screens: Screen, ready: String) {
        clip = name; frame = 0
        File(out, clip).apply { deleteRecursively(); mkdirs() }
        val settings = Settings(context).apply {
            url = "http://127.0.0.1:${GuideScreens.server.localPort}"
            token = "guide"
            viaPhone = false
        }
        CuffThemes.current = CuffThemes.default
        Rings.passiveSec = 0; Rings.onUseSec = 0; Rings.weekly = 42; Rings.textWidth = 1; Rings.fiveHour = -1
        GuideScreens.fiveHour = -1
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
    private fun bringUp(label: String, exact: Boolean = false) {
        val button = hasText(label, substring = !exact) and hasClickAction()
        val root = compose.onRoot().fetchSemanticsNode().boundsInRoot
        val list = compose.onAllNodes(hasScrollAction()).fetchSemanticsNodes()
            .lastOrNull { androidx.compose.ui.semantics.SemanticsProperties.VerticalScrollAxisRange in it.config && it.boundsInRoot.width > 0f && it.boundsInRoot.center.x in 0f..root.right } ?: error("$clip: nothing to scroll")
        var i = 0
        repeat(400) {
            val found = compose.onAllNodes(button).fetchSemanticsNodes().firstOrNull { it.boundsInRoot.height > 0f }
            val remaining = if (found == null) 9f * root.height else found.boundsInRoot.center.y - (root.top + root.height / 2)
            if (found != null && kotlin.math.abs(remaining) < 3f) return
            val pace = (remaining * 0.26f).coerceIn(-0.13f * root.height, 0.13f * root.height) * minOf(1f, ++i / 7f)
            val by = if (kotlin.math.abs(pace) < 2f) kotlin.math.sign(remaining) * 2f else pace
            compose.onNode(hasScrollAction() and SemanticsMatcher("node ${list.id}") { it.id == list.id })
                .performSemanticsAction(SemanticsActions.ScrollBy) { it(0f, by) }
            tick()
        }
        error("$clip: \"$label\" never came to the middle")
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
        hold(10)
        bringUp("Trailhead"); hold(6)
        tap("Trailhead"); settle("release notes"); hold(30)
        end()
    }

    @Test fun chat() {
        begin("chat", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-trail", "Trail map offline mode", helpers = 2), ready = "Next step")
        hold(10)
        scroll(-1.6f, 64); hold(24)
        end()
    }

    @Test fun answer() {
        begin("answer", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-answer", "Trail page"), ready = "Which layout?")
        hold(8)
        bringUp("Roomy", exact = true); hold(12)
        tap("Roomy", exact = true); hold(8)
        settle("Which extras?"); hold(10)
        bringUp("Map", exact = true); hold(10)
        tap("Map", exact = true); hold(10)
        bringUp("Send answer"); hold(10)
        tap("Send answer"); hold(4)
        settle("Answer sent"); hold(22)
        end()
    }

    @Test fun working() {
        begin("working", Screen.Home, Screen.Chat(GuideScreens.PROJECT, "s-busy", "Fix the sync test"), ready = "working")
        hold(75)
        end()
    }

    /** A tour of the voices: a style, then another, then another voice (the bridge pretends to be on Natural). */
    @Test fun voice() {
        GuideScreens.voiceList = listOf(
            Triple("arthur", "Arthur", "agentic"), Triple("clara", "Clara", "agentic"), Triple("daniel", "Daniel", "agentic"),
            Triple("eleanor", "Eleanor", "agentic"), Triple("hannah", "Hannah", "conversational"), Triple("nora", "Nora", "agentic"))
        GuideScreens.voiceCurrent = "nora"; GuideScreens.voiceStyle = "conversational"
        begin("voice", Screen.Home, Screen.Display, Screen.Voices, ready = "Natural")
        hold(46)
        bringUp("Conversational"); hold(4)
        tap("Conversational"); hold(96)   // "Hi, I'm Nora, speaking in the conversational style."
        tap("Agentic"); hold(8)
        bringUp("Daniel", exact = true); hold(6)        // (the scroll runs while the line before finishes)
        tap("Daniel", exact = true); hold(30)           // "Or there's me: Daniel, in the agentic style..."
        end()
        GuideScreens.voiceList = listOf(Triple("nora", "Nora", "conversational"), Triple("arthur", "Arthur", "agentic"), Triple("clara", "Clara", "agentic"))
    }

    @Test fun themes() {
        begin("themes", Screen.Home, Screen.Display, ready = "Theme")
        hold(10)
        tap("Theme"); settle("Amber"); hold(10)
        tap("Indigo", exact = true); hold(22)
        bringUp("Mint", exact = true); hold(6)
        tap("Mint", exact = true); hold(26)
        end()
    }

    companion object {
        @BeforeClass @JvmStatic fun start() = GuideScreens.start()
        @AfterClass @JvmStatic fun stop() = GuideScreens.stop()
    }
}

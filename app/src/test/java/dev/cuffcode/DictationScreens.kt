package dev.cuffcode

import android.Manifest
import android.app.Application
import android.content.Context
import android.content.Intent
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.github.takahirom.roborazzi.captureRoboImage
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.MessageClient
import com.google.android.gms.wearable.Node
import com.google.android.gms.wearable.NodeClient
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.time.Duration
import java.util.zip.GZIPOutputStream
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.any
import org.mockito.Mockito.anyString
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowAudioRecord
import org.robolectric.shadows.ShadowChoreographer

/**
 * The dictation screen for the user guide, drawn on the PC as the app has it. The phone (which
 * carries the audio to the bridge over the Wear data layer) and the microphone are played by the
 * test: the "phone" answers with the words as they are heard, the "microphone" gives a tone while
 * you speak and silence after. Run with the other pictures: ./gradlew :app:recordRoborazziDebug
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w240dp-h240dp-round-watch-xhdpi", shadows = [ShadowWearable::class])
class DictationScreens {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    /** True while "you" speak: the microphone gives a tone, else silence. */
    @Volatile private var speaking = true

    /** After this many silent reads (100 ms each) the microphone stops giving sound, which stops time
     *  for the screen: its countdown holds still for the picture. 0: never. */
    @Volatile private var holdAfterQuiet = 0
    @Volatile private var held = false
    private var quietReads = 0

    /** What the bridge says of its speech server (the phone relays the watch's asking): ready, or starting. */
    @Volatile private var serverState = "ready"

    /** Why it is off, as the bridge words it (empty: it did not say). */
    @Volatile private var serverWhy = ""

    /** The start of what the watch sent the phone over the audio channel. */
    private val toPhone = ByteArrayOutputStream()

    /** The first line the watch sent the phone with the audio: where it goes, and what it is. */
    private fun firstLine() = org.json.JSONObject(synchronized(toPhone) { String(toPhone.toByteArray(), Charsets.ISO_8859_1) }.substringBefore('\n'))

    /** Every request the watch had the phone pass to the bridge (url and body), in order. */
    private val askedBridge = java.util.concurrent.CopyOnWriteArrayList<String>()

    /** What the phone sends back to the watch, a JSON line at a time. */
    private lateinit var toWatch: PipedOutputStream

    @Before
    fun setUp() {
        // Frames only as the test moves the clock on: the level meter and spinner animate for ever.
        ShadowChoreographer.setPaused(true)
        ShadowChoreographer.setFrameDelay(Duration.ofMillis(16))
        shadowOf(context as Application).grantPermissions(Manifest.permission.RECORD_AUDIO)
        // Animations off (the system setting): the Send button's pulse would otherwise spin for ever
        // on the test's clock. Pictures are stills anyway.
        android.provider.Settings.Global.putFloat(context.contentResolver, android.provider.Settings.Global.ANIMATOR_DURATION_SCALE, 0f)
        Settings(context).apply {
            pair(TestBridgeKey.link("https://127.0.0.1:1", "guide-token"))
            voiceAutoSend = 5
        }
        // The microphone, at the pace of a real one: 100 ms a read.
        var phase = 0.0
        ShadowAudioRecord.setSource(object : ShadowAudioRecord.AudioRecordSource {
            override fun readInShortArray(audioData: ShortArray, offsetInShorts: Int, sizeInShorts: Int, isBlocking: Boolean): Int {
                java.lang.Thread.sleep(sizeInShorts * 1000L / 16_000)
                if (speaking) quietReads = 0 else quietReads++
                if (holdAfterQuiet > 0 && quietReads >= holdAfterQuiet) {
                    held = true
                    while (holdAfterQuiet > 0) java.lang.Thread.sleep(20)
                }
                for (i in 0 until sizeInShorts) {
                    phase += 2 * Math.PI * 220 / 16_000
                    // a voice-like level that rises and falls
                    val swell = 0.55 + 0.45 * Math.sin(phase / 60)
                    audioData[offsetInShorts + i] = if (speaking) (Math.sin(phase) * 5200 * swell).toInt().toShort() else 0
                }
                return sizeInShorts
            }
        })
        // The phone: ready, then a channel that takes the audio and answers with what it heard.
        val back = PipedInputStream(1 shl 16)
        toWatch = PipedOutputStream(back)
        val phone = mock(Node::class.java).also {
            `when`(it.id).thenReturn("phone")
            `when`(it.isNearby).thenReturn(true)
        }
        val ready = gzipped("""{"ready":true}""")
        ShadowWearable.nodes = mock(NodeClient::class.java).also { `when`(it.connectedNodes).thenReturn(Tasks.forResult(listOf(phone))) }
        ShadowWearable.messages = mock(MessageClient::class.java).also {
            `when`(it.sendRequest(anyString(), anyString(), any())).thenReturn(Tasks.forResult(ready))
            // The watch asks the bridge about its speech server (through the phone): an HTTP answer.
            val server = { gzipped(org.json.JSONObject().put("code", 200).put("body",
                org.json.JSONObject().put("ready", serverState == "ready").put("state", serverState).put("error", serverWhy).toString()).toString()) }
            `when`(it.sendRequest(anyString(), org.mockito.ArgumentMatchers.eq("/cuff-code/http"), any())).thenAnswer { call ->
                askedBridge += String(call.getArgument<ByteArray>(2))
                Tasks.forResult(server())
            }
        }
        val channel = mock(ChannelClient.Channel::class.java)
        // What the watch writes into the channel: its first line (where to, and what the audio is) is kept.
        val audioIn: OutputStream = object : OutputStream() {
            override fun write(b: Int) { if (toPhone.size() < 4096) toPhone.write(b) }
            override fun write(b: ByteArray, off: Int, len: Int) { if (toPhone.size() < 4096) toPhone.write(b, off, minOf(len, 4096)) }
        }
        ShadowWearable.channels = mock(ChannelClient::class.java).also {
            `when`(it.openChannel(anyString(), anyString())).thenReturn(Tasks.forResult(channel))
            `when`(it.getOutputStream(channel)).thenReturn(Tasks.forResult(audioIn))
            `when`(it.getInputStream(channel)).thenReturn(Tasks.forResult(back))
        }
    }

    private fun gzipped(json: String) = ByteArrayOutputStream().also { b -> GZIPOutputStream(b).use { it.write(json.toByteArray()) } }.toByteArray()

    private var controller: org.robolectric.android.controller.ActivityController<VoiceActivity>? = null

    @After
    fun tearDown() {
        // Close the screen, which stops its microphone, so the next picture starts clean.
        speaking = false
        holdAfterQuiet = 0
        try { controller?.pause()?.stop()?.destroy() } catch (e: Exception) {}
        pass(300)
        ShadowAudioRecord.clearSource()
        try { toWatch.close() } catch (e: Exception) {}
    }

    private fun say(words: String) {
        toWatch.write(("""{"partial":${org.json.JSONObject.quote(words)}}""" + "\n").toByteArray())
        toWatch.flush()
    }

    /** Runs [tasks] of the screen's queued work one at a time, moving its clock on a frame every few,
     *  so an animation (the countdown's) can't keep the screen busy for ever as [pass] would. */
    private fun crank(tasks: Int) {
        val looper = shadowOf(Looper.getMainLooper())
        repeat(tasks) { i ->
            if (i % 8 == 0) { org.robolectric.shadows.ShadowSystemClock.advanceBy(Duration.ofMillis(16)); java.lang.Thread.sleep(10) }
            androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
            if (!looper.isIdle) looper.runOneTask()
        }
    }

    /** Lets [ms] pass, in real time (the microphone) and on the app's clock. */
    private fun pass(ms: Long) {
        val until = System.currentTimeMillis() + ms
        while (System.currentTimeMillis() < until) {
            // The microphone and the phone change the screen's state from their own threads: hand those changes on.
            androidx.compose.runtime.snapshots.Snapshot.sendApplyNotifications()
            shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(50))
            java.lang.Thread.sleep(40)
        }
    }

    private fun open(enroll: Boolean = false): VoiceActivity =
        Robolectric.buildActivity(VoiceActivity::class.java, Intent(context, VoiceActivity::class.java).putExtra(VoiceActivity.EXTRA_ENROLL, enroll))
            .also { controller = it }.setup().get()
            .also { ShadowChoreographer.setPaused(false) } // open: frames as usual from here (pass() moves the clock)

    private fun VoiceActivity.shot(name: String) = window.decorView.captureRoboImage("../docs/guide/screens/$name.png")

    @Test
    fun listening() {
        val screen = open()
        pass(600)
        say("Add the storage")
        pass(700)
        say("Add the storage figure to the")
        pass(700)
        say("Add the storage figure to the settings screen,")
        pass(900)
        screen.shot("dictation-listening")
    }

    @Test
    fun countdown() {
        val screen = open()
        pass(600)
        say("Yes, go ahead and commit it.")
        holdAfterQuiet = 28
        pass(900)
        speaking = false
        // Send after a pause is 5 s; the last 3 s count down on Send. The microphone holds after 2.8 s
        // of quiet, so the picture shows about two seconds to go.
        val until = System.currentTimeMillis() + 20_000
        while (!held && System.currentTimeMillis() < until) crank(20)
        crank(150)
        screen.shot("dictation-countdown")
    }

    @Test
    fun serverStarting() {
        serverState = "starting" // the speech server on the computer is still loading
        speaking = false
        val screen = open()
        pass(2500)
        screen.shot("dictation-starting")
    }

    @Test
    fun enroll() {
        val screen = open(enroll = true)
        pass(2000)
        // Recording your sample has only Cancel and Send (not the Remove last word and Stop and edit
        // buttons of dictation), and leaving it saves nothing.
        org.junit.Assert.assertEquals(listOf("Cancel", "Send"), buttonsOf(screen))
        screen.shot("dictation-enroll")
        screen.onBackPressedDispatcher.onBackPressed()
        pass(300)
        org.junit.Assert.assertTrue(screen.isFinishing)
        org.junit.Assert.assertEquals(android.app.Activity.RESULT_CANCELED, shadowOf(screen).resultCode)
    }

    /**
     * The bug: with no dictation set up on the computer, Voice match closed the moment it opened (it
     * took the way a dictation takes, to the watch's own speech recogniser), so no voiceprint could be
     * recorded and nothing said why. It stays, says what is missing, and offers Again and Close.
     */
    @Test
    fun enrollWithoutDictation() {
        serverState = "off"
        serverWhy = "Speech to text is not set up (no .venv: install.ps1 -Dictation)"
        speaking = false
        val screen = open(enroll = true)
        pass(2500)
        org.junit.Assert.assertFalse("the screen closed", screen.isFinishing)
        // (The stage is held in `stageState`, as each change of it is told to the ongoing activity.)
        fun state(name: String) = (VoiceActivity::class.java.declaredFields.first { it.name == name + "\$delegate" || it.name == name + "State" }
            .apply { isAccessible = true }.get(screen) as androidx.compose.runtime.State<*>).value
        org.junit.Assert.assertEquals("FAILED", state("stage").toString())
        org.junit.Assert.assertEquals(VoiceMatchProblem.NOT_SET_UP, state("problem"))
        screen.shot("voice-match-no-dictation")
        // Close leaves and saves nothing; it does not open the watch's dictation.
        screen.onBackPressedDispatcher.onBackPressed()
        pass(300)
        org.junit.Assert.assertTrue(screen.isFinishing)
        org.junit.Assert.assertEquals(android.app.Activity.RESULT_CANCELED, shadowOf(screen).resultCode)
    }

    private fun stateOf(screen: VoiceActivity, name: String) =
        (VoiceActivity::class.java.getDeclaredField(name + "\$delegate").apply { isAccessible = true }.get(screen) as androidx.compose.runtime.State<*>).value

    /** A voice sample read aloud, then Send: the computer's answer is [answer] (a JSON line). */
    private fun sampleAnswered(answer: String): VoiceActivity {
        val screen = open(enroll = true)
        pass(1500)
        VoiceActivity::class.java.getDeclaredField("stopAsked").apply { isAccessible = true }.setBoolean(screen, true)
        speaking = false
        pass(400)
        toWatch.write((answer + "\n").toByteArray())
        toWatch.flush()
        pass(1500)
        return screen
    }

    /**
     * The bug: whether an upload was a voice sample depended on a separate request before it, so the two could
     * disagree and the passage was read as a message. The upload itself now says it is a sample.
     */
    @Test
    fun enrollUploadSaysItIsASample() {
        val screen = open(enroll = true)
        pass(1500)
        org.junit.Assert.assertEquals(true, firstLine().optBoolean("sample", false))
        org.junit.Assert.assertTrue(firstLine().has("sample"))
        screen.onBackPressedDispatcher.onBackPressed()
        pass(300)
    }

    @Test
    fun dictationUploadSaysItIsAMessage() {
        open()
        pass(1500)
        org.junit.Assert.assertTrue(firstLine().has("sample"))
        org.junit.Assert.assertEquals(false, firstLine().getBoolean("sample"))
    }

    /** Sent the words of the passage back (only a bridge from before samples were marked can): nothing saved, no words shown, no Send. */
    @Test
    fun enrollAnsweredWithWordsSavesNothing() {
        val screen = sampleAnswered("""{"text":"Hi Claude, can you check the build and run the tests?"}""")
        org.junit.Assert.assertEquals("FAILED", stateOf(screen, "stage").toString())
        org.junit.Assert.assertEquals(VoiceMatchProblem.NOT_SAVED, stateOf(screen, "problem"))
        org.junit.Assert.assertEquals(listOf("Again", "Close"), labelsOf(screen))
        noWayToSend(screen)
        // (Settings tells the bridge of the first sample, before this screen opens: not this screen.)
        org.junit.Assert.assertFalse(askedBridge.any { org.json.JSONObject(it).getString("url").endsWith("/api/voicematch") })
        tap(screen, "Again")
        pass(800)
        val told = askedBridge.filter { org.json.JSONObject(it).getString("url").endsWith("/api/voicematch") }
        org.junit.Assert.assertEquals(1, told.size)
        org.junit.Assert.assertTrue(told[0], org.json.JSONObject(org.json.JSONObject(told[0]).getString("body")).optBoolean("record"))
    }

    /** The computer could not get its speaker model (here: the download failed its checksum): said plainly, with the guide. */
    @Test
    fun enrollWithoutTheSpeakerModel() {
        val screen = sampleAnswered("""{"error":"the downloaded speaker model is not the expected file (checksum differs)"}""")
        org.junit.Assert.assertEquals("FAILED", stateOf(screen, "stage").toString())
        org.junit.Assert.assertEquals(VoiceMatchProblem.NO_MODEL, stateOf(screen, "problem"))
        org.junit.Assert.assertEquals(listOf("Install\nguide", "Close"), labelsOf(screen))
        screen.shot("voice-match-no-model")
        noWayToSend(screen)
        // Close leaves, saving nothing.
        tap(screen, "Close")
        org.junit.Assert.assertTrue(screen.isFinishing)
        org.junit.Assert.assertEquals(android.app.Activity.RESULT_CANCELED, shadowOf(screen).resultCode)
    }

    /** Words that came through before an error are never offered to Send on the sample screen (Send there would count as saved). */
    @Test
    fun enrollErrorAfterWordsIsNoMessageToSend() {
        val screen = open(enroll = true)
        pass(1000)
        say("Hi Claude, can you")
        pass(600)
        VoiceActivity::class.java.getDeclaredField("stopAsked").apply { isAccessible = true }.setBoolean(screen, true)
        speaking = false
        pass(400)
        toWatch.write(("""{"error":"The speech server stopped"}""" + "\n").toByteArray())
        toWatch.flush()
        pass(1500)
        org.junit.Assert.assertEquals("FAILED", stateOf(screen, "stage").toString())
        org.junit.Assert.assertEquals("The speech server stopped", stateOf(screen, "problem"))
        noWayToSend(screen)
    }

    /** The connection lost in the middle of a sample: an error for the sample, never the check screen or Send. */
    @Test
    fun enrollConnectionLost() {
        val screen = open(enroll = true)
        pass(1500)
        toWatch.close() // the phone's side of the channel gone while you read
        pass(300)
        VoiceActivity::class.java.getDeclaredField("stopAsked").apply { isAccessible = true }.setBoolean(screen, true)
        speaking = false
        pass(1500)
        org.junit.Assert.assertEquals("FAILED", stateOf(screen, "stage").toString())
        noWayToSend(screen)
    }

    /**
     * Wherever a sample ends, nothing on the screen sends it as a message: not the check screen, no Send
     * button, and the send itself refuses (a result of OK is what Settings reads as "saved").
     */
    private fun noWayToSend(screen: VoiceActivity) {
        org.junit.Assert.assertNotEquals("REVIEW", stateOf(screen, "stage").toString())
        org.junit.Assert.assertFalse(labelsOf(screen).toString(), labelsOf(screen).any { it.contains("Send") })
        screen.runOnUiThread { VoiceActivity::class.java.getDeclaredMethod("send").apply { isAccessible = true }.invoke(screen) }
        pass(200)
        org.junit.Assert.assertFalse(screen.isFinishing)
        org.junit.Assert.assertNotEquals(android.app.Activity.RESULT_OK, shadowOf(screen).resultCode)
    }

    /** The texts of the screen's tappable things, left to right (buttons labelled by a Text inside them). */
    private fun clickables(screen: VoiceActivity): List<Pair<String, androidx.compose.ui.semantics.SemanticsNode>> {
        val owner = generateSequence(listOf(screen.window.decorView)) { views ->
            views.flatMap { v -> (v as? android.view.ViewGroup)?.let { g -> List(g.childCount) { g.getChildAt(it) } }.orEmpty() }.takeIf { it.isNotEmpty() }
        }.flatten().filterIsInstance<androidx.compose.ui.platform.ViewRootForTest>().first().semanticsOwner
        val found = mutableListOf<Triple<Float, String, androidx.compose.ui.semantics.SemanticsNode>>()
        fun textIn(n: androidx.compose.ui.semantics.SemanticsNode): String =
            (n.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.Text) { emptyList() }.joinToString(" ") { it.text } + n.children.joinToString("") { textIn(it) })
        fun walk(n: androidx.compose.ui.semantics.SemanticsNode) {
            if (n.config.contains(androidx.compose.ui.semantics.SemanticsActions.OnClick)) found += Triple(n.positionInRoot.x, textIn(n), n)
            n.children.forEach(::walk)
        }
        walk(owner.unmergedRootSemanticsNode)
        return found.sortedBy { it.first }.map { it.second to it.third }
    }

    private fun labelsOf(screen: VoiceActivity) = clickables(screen).map { it.first }

    private fun tap(screen: VoiceActivity, label: String) {
        val node = clickables(screen).first { it.first == label }.second
        screen.runOnUiThread { node.config[androidx.compose.ui.semantics.SemanticsActions.OnClick].action?.invoke() }
        pass(100)
    }

    @Test
    fun dictationButtons() {
        val screen = open()
        pass(1200)
        org.junit.Assert.assertEquals(listOf("Cancel", "Remove last word", "Stop and edit", "Send"), buttonsOf(screen))
    }

    /** The descriptions of the screen's tappable things, left to right. */
    private fun buttonsOf(screen: VoiceActivity): List<String> {
        val owner = generateSequence(listOf(screen.window.decorView)) { views ->
            views.flatMap { v -> (v as? android.view.ViewGroup)?.let { g -> List(g.childCount) { g.getChildAt(it) } }.orEmpty() }.takeIf { it.isNotEmpty() }
        }.flatten().filterIsInstance<androidx.compose.ui.platform.ViewRootForTest>().first().semanticsOwner
        val found = mutableListOf<Pair<Float, String>>()
        fun walk(n: androidx.compose.ui.semantics.SemanticsNode) {
            if (n.config.contains(androidx.compose.ui.semantics.SemanticsActions.OnClick)) {
                val d = n.config.getOrElse(androidx.compose.ui.semantics.SemanticsProperties.ContentDescription) { listOf("?") }.joinToString(" ")
                found += n.positionInRoot.x to d.substringBefore(".").substringBefore(" soon")
            }
            n.children.forEach(::walk)
        }
        walk(owner.unmergedRootSemanticsNode)
        return found.sortedBy { it.first }.map { it.second }
    }

    @Test
    fun failed() {
        val screen = open()
        pass(600)
        // Nothing was heard, and Stop and edit was tapped: the screen says so and offers Again and Watch.
        fun flag(name: String, on: Boolean) = VoiceActivity::class.java.getDeclaredField(name).apply { isAccessible = true }.setBoolean(screen, on)
        flag("sendWhenDone", false)
        flag("stopAsked", true)
        speaking = false
        pass(400)
        toWatch.write(("""{"text":""}""" + "\n").toByteArray())
        toWatch.flush()
        pass(1500)
        screen.shot("dictation-failed")
    }

    @Test
    fun review() {
        val screen = open()
        pass(600)
        say("Yes, go ahead and commit it, then push")
        pass(1200)
        // What the Stop and edit button (✎) does: stop listening, don't send.
        fun flag(name: String, on: Boolean) = VoiceActivity::class.java.getDeclaredField(name).apply { isAccessible = true }.setBoolean(screen, on)
        flag("sendWhenDone", false)
        flag("stopAsked", true)
        speaking = false
        pass(400)
        // The phone's last word: the whole message, re-read with care.
        toWatch.write(("""{"text":"Yes, go ahead and commit it, then push."}""" + "\n").toByteArray())
        toWatch.flush()
        pass(1500)
        screen.shot("dictation-review")
    }
}

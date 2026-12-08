package dev.cuffcode

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.animateFloat
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.offset
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.lifecycle.lifecycleScope
import androidx.wear.compose.material.Button
import androidx.wear.compose.material.ButtonDefaults
import androidx.wear.compose.material.CircularProgressIndicator
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.OutputStream
import java.util.concurrent.TimeUnit
import java.util.zip.GZIPInputStream
import kotlin.math.sqrt

/**
 * Voice input that the PC turns into text (the bridge's speech server: Whisper distil-small.en, on its
 * graphics card or its CPU), relayed by the phone app or sent direct over the watch's Wi-Fi. Records
 * here for up to [MAX_MS] (5 minutes) and streams the audio; the words come back as
 * you speak. Pauses don't stop it: it keeps listening until you tap Send (sends as soon as the last
 * words are in) or Edit (stops, and shows the text to fix with the keyboard first). With Send after
 * a pause set in Settings, that much quiet after you've spoken sends it as if you tapped Send; the
 * Send button counts down the last 3 seconds. Tapping it then resets the countdown to 10 seconds (once
 * per message); holding it pauses sending by itself for this message, and holding again resumes.
 *
 * Returns RESULT_OK with [EXTRA_TEXT] when you tap Send; [RESULT_FALLBACK] when the phone (or the
 * microphone) isn't available, so the caller opens the watch's own dictation instead.
 */
class VoiceActivity : ComponentActivity() {

    internal enum class Stage { CHECKING, LISTENING, WORKING, REVIEW, FAILED }

    private fun buzz() {
        runCatching {
            val vibrator = if (android.os.Build.VERSION.SDK_INT >= 31) getSystemService(android.os.VibratorManager::class.java).defaultVibrator
            else @Suppress("DEPRECATION") getSystemService(android.os.Vibrator::class.java)
            vibrator.vibrate(android.os.VibrationEffect.createOneShot(60, android.os.VibrationEffect.DEFAULT_AMPLITUDE))
        }
    }

    private val stageState = mutableStateOf(Stage.CHECKING)
    /** Where this screen is; each change is told to the ongoing activity in conversation mode (see [reportDictation]). */
    private var stage: Stage
        get() = stageState.value
        set(now) { stageState.value = now; reportDictation() }
    /** The microphone is open (between its start and its stop in [record]). */
    @Volatile private var micOpen = false
    private var level by mutableFloatStateOf(0f)
    /** The last couple of seconds of loudness, newest last: the wave along the top edge. */
    private val wave = androidx.compose.runtime.mutableStateListOf<Float>().apply { repeat(WAVE_BARS) { add(0f) } }
    /**
     * Words you took out with backspace, by part of the transcript (the PC cuts it into parts at
     * pauses, and re-reads them), as [Backspace.Cut]s: a re-read changes how many words come before,
     * and words said after a tap are new, not the ones taken out. Nothing is sent to the PC for it.
     */
    private val removed = androidx.compose.runtime.mutableStateMapOf<Int, List<Backspace.Cut>>()
    /** How many words each part of [live] has, as the PC last said; empty from a PC that doesn't say. */
    @Volatile private var parts: List<Int> = emptyList()
    private var text by mutableStateOf("")
    private var problem by mutableStateOf("")
    /** Why recording stopped by itself, shown above the text on the review screen. */
    private var note by mutableStateOf("")
    /** What the phone has made of the audio so far, while you are still speaking. */
    private var live by mutableStateOf("")
    private var recording: Job? = null
    private val ui = android.os.Handler(android.os.Looper.getMainLooper())
    @Volatile private var stopAsked = false
    /** Send was tapped: send as soon as the final text is in, without the review screen. */
    private var sendWhenDone = false
    /** Opened by itself after a reply: close if nothing is said at first (see [EXTRA_AUTO]). */
    private var closeIfQuiet = false
    @Volatile private var idleClosed = false
    /** Decides when that quiet closes it, waiting for the PC's verdict first (see [IdleClose]). */
    private val idle = IdleClose()
    /** The channel to the phone is open (the audio from before it opened has been handed to it). */
    @Volatile private var linked = false
    /** When [start] began, for the log: how long the microphone took to open. */
    private var startedAt = 0L
    /** Milliseconds left before a pause sends the message by itself, while it counts down; 0 otherwise. */
    private var countdownMs by androidx.compose.runtime.mutableIntStateOf(0)
    /** How long the countdown runs this time: 3 seconds, or 10 after the first tap asks for more. */
    private var countdownSpan by androidx.compose.runtime.mutableIntStateOf(COUNTDOWN_MS)
    /** Seconds of quiet that send the message by itself (Settings); 0 is off. */
    private val autoMs by lazy { if (enrolling) 0 else Settings(this).voiceAutoSend * 1000 }
    /** Recording the sample your voiceprint is made from (Settings, Voice match), not a message. */
    private val enrolling by lazy { intent.getBooleanExtra(EXTRA_ENROLL, false) }
    /** Voice samples started on this screen (the first is announced to the bridge by Settings, the rest by [start]). */
    private var samples = 0
    /**
     * The quiet that sends the message by itself, counted per read of the microphone (see [SendTimer]).
     * With Voice match on, the PC says which parts were you ({"voice"}), and that decides it.
     */
    private val timer by lazy { SendTimer(autoMs) }
    /** That first tap has been used for this message; taps after it send. */
    private var extended = false
    /** Send was held: no sending by itself for the rest of this message. */
    private var autoOff by mutableStateOf(false)
    /** The computer's speech server is still loading (just after the bridge or the computer started). */
    private var serverStarting by mutableStateOf(false)

    /**
     * Opened in conversation mode (see [EXTRA_DIM]): the screen is left to dim, and this screen carries on
     * recording and sending in ambient mode, as a plain dark text screen.
     */
    private val dim by lazy { !enrolling && intent.getBooleanExtra(EXTRA_DIM, false) }
    /** Conversation mode: the Screen timeout setting and the wrist-roll gesture, as in the chat (see [ScreenKeeper]). Only used when [dim]. */
    private val screen by lazy { ScreenKeeper(this) { dim } }
    /** The screen is dimmed (ambient mode). Compose state, to draw the plain dark screen. */
    private var ambient by mutableStateOf(false)
    @Volatile private var ambientNow = false

    private val askMic = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        askingMic = false
        if (granted) start() else fallback()
    }
    /** The system's microphone question is up (it covers this screen, which is then stopped). */
    private var askingMic = false
    /** The channel to the phone while a message is recorded or turned into text. */
    @Volatile private var openChannel: ChannelClient.Channel? = null
    /** The direct connection to the bridge, when the audio goes that way (see [DictationRoute]): drops it. */
    @Volatile private var openDirect: (() -> Unit)? = null

    /** Ends the channel to the phone (or the direct connection to the bridge): a write or read waiting on it gives up, so the microphone is let go. */
    private fun closeChannel() {
        openDirect?.let { openDirect = null; it() }
        val channel = openChannel ?: return
        openChannel = null
        runCatching { Wearable.getChannelClient(this).close(channel) }
    }

    override fun onDestroy() {
        closeChannel()
        if (dim) Waiting.dictation(this, Ongoing.Dictation.NONE)
        super.onDestroy()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (dim) {
            // Conversation mode doesn't turn the screen on, and holds it lit only for the Screen timeout setting
            // (none by default: the system timeout), as the chat does. Ambient aware, this screen stays in
            // front, resumed and recording, as the watch dims (and, opened while it is already dim, is told so at once).
            lifecycle.addObserver(androidx.wear.ambient.AmbientLifecycleObserver(this, object : androidx.wear.ambient.AmbientLifecycleObserver.AmbientLifecycleCallback {
                override fun onEnterAmbient(ambientDetails: androidx.wear.ambient.AmbientLifecycleObserver.AmbientDetails) {
                    ambientNow = true; ambient = true; Showing.ambient = true
                    screen.ambient(true)
                }
                override fun onExitAmbient() {
                    ambientNow = false; ambient = false; Showing.ambient = false
                    screen.ambient(false)
                    // Woken by a touch or the crown while listening: you want to check or fix what you
                    // said, so sending by itself pauses at once, as if Send were held. Hold Send to resume.
                    if (stage == Stage.LISTENING) autoOff = true
                }
            }))
        } else {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            // Opened when a reply read aloud ends, the screen may have dimmed meanwhile: turn it on to listen.
            if (android.os.Build.VERSION.SDK_INT >= 27) { setTurnScreenOn(true); setShowWhenLocked(true) }
        }
        CuffThemes.current = CuffThemes.byId(Settings(this).theme)
        setContent { MaterialTheme(colors = CuffThemes.current.colors) { Screen() } }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) start()
        else { askingMic = true; askMic.launch(Manifest.permission.RECORD_AUDIO) }
    }

    // Recording over a chat still counts as being in it: a reply there raises no notification.
    override fun onResume() {
        super.onResume()
        Showing.dictating = true
        Showing.screenOffAt = 0
        // Dim: the watch keeps this screen in front while the app has an ongoing activity.
        reportDictation()
        if (dim) screen.resume()
    }

    // Conversation mode: a touch or a turn of the crown starts the Screen timeout's count again.
    override fun onUserInteraction() {
        super.onUserInteraction()
        if (dim) screen.touched()
    }

    override fun onPause() {
        if (dim) screen.pause()
        Showing.dictating = false
        Showing.paused(this)
        super.onPause()
    }

    /** Closed (sent, cancelled, handed to the watch's dictation): the ongoing activity is told at once. */
    override fun finish() {
        if (dim) Waiting.dictation(this, Ongoing.Dictation.NONE)
        super.finish()
    }

    /**
     * Conversation mode: tells the ongoing activity where this screen is. It says "Listening" only while the
     * microphone is really open ([micOpen]): once it closes, the screen is writing down what was said.
     */
    private fun reportDictation() {
        // (Closing, it has already said so: a late word from the microphone's thread must not put it back.)
        if (!dim || isFinishing || isDestroyed) return
        Waiting.dictation(this, dictationNow(stage, micOpen))
    }

    override fun onStop() {
        super.onStop()
        // The screen went off (wrist down, palm over it) or you left: stop recording but keep what you
        // said. Back here, it's on the review screen, with More to carry on.
        if (stage == Stage.LISTENING && linked) { MicLog.why("screen stopped while listening: stop, keeping what was said"); sendWhenDone = false; stopAsked = true }
        // Before the phone has the audio (the microphone is open, the channel isn't yet): nothing to keep.
        // (Not while the microphone question covers this screen: its answer is what starts the recording.)
        else if ((stage == Stage.CHECKING || stage == Stage.LISTENING) && !askingMic) { MicLog.why("screen stopped before the channel was open (stage=$stage): cancelled"); recording?.cancel(); closeChannel(); finish() }
        // Left the app from here: the ongoing activity goes now, before Wear OS freezes the app (see Waiting.stopped).
        Waiting.stopped(this)
    }

    private fun fallback() {
        setResult(RESULT_FALLBACK)
        finish()
    }

    private fun cancel() {
        MicLog.why("cancelled (✕ tapped, or closed for quiet)")
        recording?.cancel()
        closeChannel()
        setResult(RESULT_CANCELED)
        finish()
    }

    private fun send() {
        // A voice sample is never a message: it ends saved (in [start]) or not at all.
        if (enrolling) { MicLog.why("send refused: a voice sample is not a message"); return }
        setResult(Activity.RESULT_OK, Intent().putExtra(EXTRA_TEXT, text.trim()))
        finish()
    }

    /**
     * Records and streams until a pause or Done. The microphone opens at once: what it hears while the
     * speech server is checked and the channel to the phone opens is kept, and goes into the channel,
     * in order, as soon as it is open (see [listen]). [more]: keep talking; what you say next is added
     * to the text so far.
     */
    private fun start(more: Boolean = false) {
        closeIfQuiet = !more && intent.getBooleanExtra(EXTRA_AUTO, false)
        startedAt = android.os.SystemClock.elapsedRealtime()
        linked = false
        timer.reset()
        idle.reset()
        // Heard before the PC has it: none of the quiet counts until it has (see SendTimer).
        timer.holdForServer()
        // Again (not More) is a new message: holding Send and the one extra tap were for the last one.
        if (!more) { autoOff = false; extended = false }
        idleClosed = false
        val before = if (more) text.trim() else ""
        stage = Stage.CHECKING
        stopAsked = false
        sendWhenDone = false
        countdownMs = 0
        text = before
        live = ""
        removed.clear()
        parts = emptyList()
        note = ""
        // The upload itself says it is a voice sample ([where], [DirectSpeech.path]). A bridge or phone app from
        // before that goes by being told just before instead (Settings tells it for the first one): Again tells it once more.
        val again = enrolling && samples++ > 0
        recording = lifecycleScope.launch {
            val result = runCatching {
                if (again) Api(Settings(this@VoiceActivity), this@VoiceActivity).recordVoiceMatch()
                listen()
            }
            result.onSuccess { said ->
                if (enrolling) {
                    val problemNow = VoiceMatchProblem.reply(said)
                    if (problemNow == null) { setResult(Activity.RESULT_OK, Intent().putExtra(EXTRA_TEXT, said)); finish() }
                    else { problem = problemNow; stage = Stage.FAILED }
                    return@onSuccess
                }
                if (idleClosed) { cancel(); return@onSuccess }
                if (said.isBlank() && before.isEmpty()) {
                    problem = "Didn't catch that"
                    stage = Stage.FAILED
                } else {
                    text = listOf(before, edited(said)).filter { it.isNotEmpty() }.joinToString(" ")
                    live = "" // the final text has taken over: with the live words too the screen showed them twice until it sent
                    if (sendWhenDone && text.isNotBlank()) send() else stage = Stage.REVIEW
                }
            }.onFailure { e ->
                if (e is kotlinx.coroutines.CancellationException) return@onFailure
                if (e is NeedsFallback && enrolling) {
                    // A voiceprint can only be made by the computer's speech server: the watch's own dictation is no
                    // way round it. Say what is missing and stay, rather than closing as a dictation would.
                    MicLog.why("voice match can't record: ${e.why}")
                    problem = VoiceMatchProblem.text(e.why, serverError)
                    stage = Stage.FAILED
                    return@onFailure
                }
                if (enrolling) {
                    // Never the check screen with Send: a sample is not a message. Say why nothing was saved.
                    MicLog.why("voice sample not saved: ${e.message}")
                    problem = VoiceMatchProblem.error(e.message)
                    stage = Stage.FAILED
                    return@onFailure
                }
                if (e is NeedsFallback) { MicLog.why("fallback to the watch's dictation: ${e.why}"); fallback(); return@onFailure }
                val why = e.message ?: "The phone couldn't turn that into text"
                MicLog.why("failed: $why")
                val sofar = listOf(before, edited(live)).filter { it.isNotEmpty() }.joinToString(" ")
                if (sofar.isNotBlank()) {
                    // Keep what came through: on the review screen, with More to carry on.
                    text = sofar
                    live = ""
                    note = "Stopped: $why"
                    stage = Stage.REVIEW
                } else {
                    problem = why
                    stage = Stage.FAILED
                }
            }
        }
    }

    private fun words(s: String) = s.trim().split(SPACES).filter { it.isNotEmpty() }

    private fun counts(msg: JSONObject): List<Int> = msg.optJSONArray("parts")?.let { a -> List(a.length()) { a.optInt(it) } }.orEmpty()

    /** [server]'s words by part ([parts]); all in one part when the counts don't add up. */
    private fun byPart(server: String): List<List<String>> {
        val all = words(server)
        val parts = parts // one look: the reader thread replaces it as the PC sends more
        if (parts.isEmpty() || parts.any { it < 0 } || parts.sum() != all.size) return listOf(all)
        var at = 0
        return parts.map { n -> all.subList(at, at + n).also { at += n } }
    }

    /** The transcript without the words you backspaced; starts with a capital. */
    private fun edited(server: String): String {
        val out = byPart(server).flatMapIndexed { p, ws -> Backspace.shown(ws, removed[p].orEmpty()) }.joinToString(" ")
        return out.replaceFirstChar { it.uppercase() }
    }

    /** Takes the last word you can see off the message; keep talking and new words follow on. */
    private fun backspace() {
        val tap = Backspace.tap(byPart(live)) { removed[it].orEmpty() } ?: return
        removed[tap.part] = tap.cuts
    }

    /** The bridge didn't answer the watch itself: the phone is tried instead. */
    private class DirectUnreachable(why: String) : Exception(why)

    /**
     * Whether the bridge's speech server is (or within [SERVER_WAIT_MS] becomes) ready, by [ask]
     * (through the phone, or straight from the watch, which throws [DirectUnreachable] when the bridge doesn't answer).
     */
    /** Why the bridge's speech server is off, in the bridge's words (empty: it did not say). */
    private var serverError = ""

    private suspend fun waitForServer(ask: suspend () -> JSONObject): Boolean {
        val until = System.currentTimeMillis() + SERVER_WAIT_MS
        try {
            while (true) {
                val o = try { ask() } catch (e: kotlinx.coroutines.CancellationException) { throw e } catch (e: DirectUnreachable) { throw e } catch (e: Exception) { return false }
                serverError = o.optString("error")
                if (o.optBoolean("ready")) return true
                // Off with a reason: not set up on that computer. (Off without one: the ask just started it.)
                val state = o.optString("state")
                if (state != "starting" && !(state == "off" && o.optString("error").isEmpty())) return false
                if (System.currentTimeMillis() > until) return false
                serverStarting = true
                kotlinx.coroutines.delay(1_000)
            }
        } finally {
            serverStarting = false
        }
    }

    /** The bridge (the PC whose speech server turns it into text), for the phone to relay to. */
    /** ([sample]: the audio is a voice sample for Voice match, which the bridge only ever saves as one, or a message.) */
    private fun where(): String = Settings(this).let { JSONObject().put("url", it.url).put("token", it.token).put("pin", it.pin).put("pause", it.voicePause).put("sample", enrolling).toString() }

    /** The phone to relay through, and whether it is nearby (Bluetooth) or only reached through the cloud. */
    private class Phone(val id: String, val nearby: Boolean)

    /** The phone to relay through: the nearby one, else the first connected. */
    private fun phoneNode(): Phone? = try {
        val nodes = Tasks.await(Wearable.getNodeClient(this).connectedNodes, 3, TimeUnit.SECONDS)
        (nodes.firstOrNull { it.isNearby } ?: nodes.firstOrNull())?.let { Phone(it.id, it.isNearby) }
    } catch (e: Exception) {
        null
    }

    /** The phone says it can reach the bridge's speech server (asks the bridge itself, from the phone's network). */
    private fun phoneReady(node: String): Boolean = try {
        val bytes = Tasks.await(Wearable.getMessageClient(this).sendRequest(node, READY_PATH, where().toByteArray()), 5, TimeUnit.SECONDS)
        JSONObject(GZIPInputStream(bytes.inputStream()).bufferedReader().use { r -> r.readText() }).optBoolean("ready")
    } catch (e: Exception) {
        false
    }

    /** The phone (or the speech server) can't be used: the watch's own dictation instead, and what was kept of the audio is thrown away. */
    private class NeedsFallback(val why: String = "") : Exception(why)

    /** The channel to the phone is open: where the answers come from. */
    private class Link(val final: java.util.concurrent.CompletableFuture<JSONObject>, val reader: java.lang.Thread)

    /**
     * Listens, and returns what the phone made of it. The microphone opens at once and runs from here
     * until you stop it; checking the speech server and opening the channel to the phone go on beside
     * it, and the audio heard meanwhile waits in the [AudioPipe] and goes into the channel, in order and
     * whole, when it is open. If the server can't be used, that audio is thrown away and the
     * microphone let go before the watch's dictation opens ([NeedsFallback]).
     */
    private suspend fun listen(): String {
        val pipe = AudioPipe()
        // Conversation mode: the Wi-Fi radio is held out of power-save for this dictation only (released below, whatever ends it).
        val wifi = WifiHold(this)
        val diag = MicLog(this, pipe, wifi)
        val settings = Settings(this)
        val api = Api(settings, this)
        // Straight to the bridge over the watch's Wi-Fi if it can be (see [DictationRoute]); else through the phone.
        val direct = DictationRoute.tryDirect(api.onWatchWifi(), settings.viaPhone, settings.configured, api.syncDirect(), System.currentTimeMillis())
        diag.plan = if (direct) DictationRoute.DIRECT else "phone"
        // Dim: the screen is not what keeps the watch awake while it listens, so this does.
        val awake = if (dim) runCatching {
            getSystemService(android.os.PowerManager::class.java).newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "cuffcode:listen").apply { acquire(MAX_MS + 90_000L) }
        }.getOrNull() else null
        // Conversation mode, or the audio going over the watch's own Wi-Fi: its radio is held out of power-save.
        if (dim || (direct && api.onWatchWifi())) wifi.acquire()
        try {
            return kotlinx.coroutines.coroutineScope {
                val mic = async(Dispatchers.IO) { record(pipe, diag) }
                val connection = async { connect(api, pipe, diag, direct) }
                mic.await()
                countdownMs = 0; stage = Stage.WORKING
                // Closed for quiet: nothing is sent, whatever the channel is doing.
                if (idleClosed) {
                    connection.cancel(); pipe.discard()
                    return@coroutineScope ""
                }
                // Only silence heard before the channel is up: no need for it.
                if (!connection.isCompleted && !timer.heard && !timer.sawSound) {
                    connection.cancel(); pipe.discard()
                    return@coroutineScope ""
                }
                val link = connection.await()
                // What is queued goes first, all of it however slowly the channel takes it; then the channel
                // closes, which tells the phone the audio is complete.
                withContext(Dispatchers.IO) { runCatching { pipe.finish() } }
                // Nothing was loud enough to be speech: nothing to wait for. (Sound the PC hasn't called yours yet
                // may still be: its answer comes late on a slow channel, and the final text is voice-matched
                // there, so what isn't you is not in it.)
                if (!timer.heard && !timer.sawSound) return@coroutineScope ""
                // A first voice sample may wait on the computer fetching its speaker model: longer than a message.
                val reply = withContext(Dispatchers.IO) { link.final.get(if (enrolling) ENROLL_REPLY_S else 60L, TimeUnit.SECONDS) }
                link.reader.interrupt()
                if (reply.has("error")) throw Exception(reply.getString("error"))
                reply.optString("text")
            }
        } finally {
            closeChannel()
            val was = wifi.state()
            wifi.release()
            diag.wifiReleased(was, wifi.held())
            runCatching { if (awake?.isHeld == true) awake.release() }
        }
    }

    /**
     * Opens the way to the speech server, then hands it the audio kept so far ([pipe]) and the answers'
     * reader. Beside the microphone, which is already recording. [direct]: the watch is on Wi-Fi and the
     * bridge may answer there, so the audio is streamed to it straight (see [DictationRoute]); if that
     * doesn't open, the phone is used within the same dictation, and nothing has gone anywhere yet, so all
     * the audio kept is still there for it.
     */
    private suspend fun connect(api: Api, pipe: AudioPipe, diag: MicLog, direct: Boolean): Link {
        // What doesn't depend on the speech server's state goes beside its check: finding the phone;
        // then, once it is up, the phone's own look at it beside opening the channel. (They used to run
        // one after the other, each waiting for the last, and the channel took two to three seconds.)
        val node = kotlinx.coroutines.CoroutineScope(Dispatchers.IO).async { diag.timed("node") { phoneNode() } }
        try {
            if (direct) connectDirect(api, pipe, diag)?.let { return it }
            // The bridge is there but its speech server is loading: wait for it, rather than going
            // straight to the watch's dictation. No bridge, or none set up: the watch's at once.
            if (!diag.timed("server") { waitForServer { api.speechServer() } }) { pipe.discard(); throw NeedsFallback("the speech server isn't ready") }
            val phone = node.await()
            if (phone == null) { pipe.discard(); throw NeedsFallback("no phone connected") }
            return withContext(Dispatchers.IO) {
                // The server was asked through the phone and answered: the phone can reach it, no second ask.
                val ready = if (api.viaPhoneNow()) null else async { diag.timed("ready") { phoneReady(phone.id) } }
                val channels = Wearable.getChannelClient(this@VoiceActivity)
                val channel: ChannelClient.Channel = diag.timed("open") { Tasks.await(channels.openChannel(phone.id, CHANNEL_PATH), 5, TimeUnit.SECONDS) }
                openChannel = channel
                val (out, input) = diag.timed("streams") {
                    // (Asked together: each is a round trip to the phone's services.)
                    val o = channels.getOutputStream(channel); val i = channels.getInputStream(channel)
                    Tasks.await(o, 5, TimeUnit.SECONDS) to Tasks.await(i, 5, TimeUnit.SECONDS)
                }
                if (ready?.await() == false) { pipe.discard(); throw NeedsFallback("the phone can't reach the speech server") }
                out.write((where() + "\n").toByteArray()) // which PC to send it to
                // The phone answers line by line: {"partial"} while you speak, then {"text"} or {"error"}.
                val link = answers(input, "The phone")
                opened(pipe, diag, DictationRoute.phone(phone.nearby), ready == null)
                pipe.attach(out)
                link
            }
        } finally {
            node.cancel()
        }
    }

    /**
     * The audio straight to the bridge: its speech server checked, the stream opened and the answers'
     * reader started. Null when the bridge can't be used from the watch (not reachable on its Wi-Fi, or
     * it won't open the stream), with nothing sent: the phone is next. [NeedsFallback] when the bridge
     * answered but its speech server can't be used (the phone would find the same).
     */
    private suspend fun connectDirect(api: Api, pipe: AudioPipe, diag: MicLog): Link? {
        val settings = Settings(this)
        val base = api.directBase()
        val known = api.syncDirect()
        val probe = DictationRoute.probeMs(known)
        val began = android.os.SystemClock.elapsedRealtime()
        try {
            val up = diag.timed("dserver") {
                waitForServer {
                    try { withContext(Dispatchers.IO) { DirectSpeech.ready(base, settings.token, settings.pin, probe) } }
                    catch (e: kotlinx.coroutines.CancellationException) { throw e }
                    catch (e: Exception) { throw DirectUnreachable(e.message ?: "no answer") }
                }
            }
            if (!up) { pipe.discard(); throw NeedsFallback("the speech server isn't ready") }
            return withContext(Dispatchers.IO) {
                val d = try { diag.timed("dopen") { DirectSpeech.open(base, settings.token, settings.pin, settings.voicePause.toDouble(), probe, enrolling) } }
                catch (e: Exception) { throw DirectUnreachable(e.message ?: "the stream wouldn't open") }
                openDirect = d.close
                val link = answers(d.input, "The PC")
                opened(pipe, diag, DictationRoute.DIRECT, true)
                DictationRoute.worked()
                pipe.attach(d.out)
                link
            }
        } catch (e: DirectUnreachable) {
            DictationRoute.failed(System.currentTimeMillis())
            closeChannel()
            diag.directFailed(android.os.SystemClock.elapsedRealtime() - began, e.message.orEmpty())
            return null
        }
    }

    /** Reads the answers on [input], line by line, on a thread of its own; [who] is what the error says stopped. */
    private fun answers(input: java.io.InputStream, who: String): Link {
        val final = java.util.concurrent.CompletableFuture<JSONObject>()
        val reader = java.lang.Thread {
            try {
                input.bufferedReader().use { lines ->
                    while (true) {
                        val line = lines.readLine() ?: break
                        val msg = JSONObject(line)
                        if (msg.has("match")) timer.onMatch(System.currentTimeMillis())
                        else if (msg.has("voice")) timer.onVoice(System.currentTimeMillis(), msg.optBoolean("voice"), msg.optInt("at", -1))
                        else if (msg.has("partial")) {
                            if (msg.has("at")) timer.onCovered(msg.optInt("at")) // how much of the audio this text covers
                            parts = counts(msg)
                            val now = msg.getString("partial").trim()
                            if (now != live) timer.onText(System.currentTimeMillis())
                            if (msg.has("settling")) timer.onSettling(System.currentTimeMillis(), msg.optBoolean("settling"))
                            live = now
                        }
                        else { if (msg.has("parts")) parts = counts(msg); final.complete(msg); break }
                    }
                }
                final.complete(JSONObject().put("error", "$who stopped answering"))
            } catch (e: Exception) {
                final.complete(JSONObject().put("error", e.message ?: "$who stopped answering"))
            }
        }.apply { start() }
        return Link(final, reader)
    }

    /**
     * The way to the PC is open ([route]): what the microphone heard meanwhile goes in now, from its true
     * start, nothing left out; the timer is told first so the PC's answers to that burst can't be taken
     * for the usual ones. (The caller attaches the pipe right after.)
     */
    private fun opened(pipe: AudioPipe, diag: MicLog, route: String, readyAskSkipped: Boolean) {
        val buffered = pipe.queued.get() - pipe.sent.get()
        timer.channelOpen(System.currentTimeMillis(), (buffered / BYTES_PER_MS).toInt())
        diag.channelOpened(route, buffered, readyAskSkipped)
        linked = true
    }

    /** The microphone: reads until [stopAsked], the end of the time allowed, or a stop here, and puts it all into [pipe]. */
    @SuppressLint("MissingPermission") // asked for in onCreate
    private suspend fun record(pipe: AudioPipe, diag: MicLog) {
        val size = maxOf(AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), RATE / 5)
        // The call microphone: noise suppression and echo cancelling, tuned to the voice nearest the
        // watch, so people talking nearby come through quieter.
        fun openMic() = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size * 2)
        fun suppressor(m: AudioRecord) = if (android.media.audiofx.NoiseSuppressor.isAvailable()) runCatching { android.media.audiofx.NoiseSuppressor.create(m.audioSessionId)?.also { it.enabled = true } }.getOrNull() else null
        val mic = openMic()
        val noise = suppressor(mic)
        val buf = ShortArray(RATE / 10) // 100 ms
        var totalMs = 0
        var empty = 0 // reads in a row that gave no sound
        try {
            diag.begin(android.os.SystemClock.elapsedRealtime() - startedAt)
            mic.startRecording()
            micOpen = true
            ui.post { reportDictation() }
            // Listening from here: the screen says so (and the wave moves) before the computer is checked.
            // Opened by itself after a reading: a short buzz, so you know to answer without looking; the
            // buzz itself is not you talking.
            if (closeIfQuiet) timer.deafFor(System.currentTimeMillis(), BUZZ_DEAF_MS)
            ui.post { if (stage == Stage.CHECKING) stage = Stage.LISTENING; if (closeIfQuiet) buzz() }
            while (kotlin.coroutines.coroutineContext.isActive && !stopAsked && totalMs < (if (enrolling) ENROLL_MS else MAX_MS)) {
                val n = mic.read(buf, 0, buf.size)
                if (n <= 0) {
                    // The microphone has stopped giving sound (a call or another app took it, the
                    // audio service restarted): stop with what there is, rather than spin here.
                    if (n < 0 || ++empty > 50) throw Exception("The microphone stopped")
                    java.lang.Thread.sleep(10)
                    continue
                }
                empty = 0
                var sum = 0.0
                var peak = 0
                val bytes = ByteArray(n * 2)
                for (i in 0 until n) {
                    val s = buf[i].toInt()
                    sum += s * s
                    if (s > peak) peak = s else if (-s > peak) peak = -s
                    bytes[2 * i] = (s and 0xff).toByte()
                    bytes[2 * i + 1] = (s shr 8 and 0xff).toByte()
                }
                pipe.put(bytes)
                val rms = sqrt(sum / n)
                diag.read(mic, n, rms, peak, ambientNow, timer.heard)
                // (Exact zeros for a while are normal here: the call microphone's noise suppressor
                // gives them in a pause. It is not re-opened for it: that clipped the start of speech.)
                level = (rms / 3000).toFloat().coerceIn(0f, 1f)
                // Dimmed there is no wave to draw: no ten wake-ups a second for it.
                // Posted, not waited for: a busy main thread must not hold up the microphone reads.
                if (!ambientNow) { val bar = level; ui.post { wave.removeAt(0); wave.add(bar) } }
                val ms = n * 1000 / RATE
                totalMs += ms
                // Send after a pause (Settings): quiet this long after speaking acts like tapping Send.
                // The last few seconds count down on the Send button (see the tap and hold there).
                val left = timer.tick(System.currentTimeMillis(), ms, rms, autoOff)
                val span = timer.span
                // Not if you've just tapped Edit (or the screen went off): that stop never sends.
                if (left <= 0 && !stopAsked) { MicLog.why("sent by itself after the pause"); sendWhenDone = true; stopAsked = true }
                // Opened by itself after a reply and you haven't said anything: close, sending nothing.
                // (Counted from the microphone opening, which is when listening began.)
                // (Judged from the PC's answers, which come late when the upload does: it waits for them, up to a cap; see IdleClose.)
                if (closeIfQuiet && !stopAsked && idle.due(
                        System.currentTimeMillis(), totalMs, timer.heard, timer.sawSound, linked,
                        ((pipe.queued.get() - pipe.sent.get()) / BYTES_PER_MS).toInt(), timer.audioHeardMs, timer.lastSoundMs, timer.coveredMs,
                    )) { idleClosed = true; stopAsked = true; MicLog.why("closed for quiet at ${totalMs}ms: heard=${timer.heard} sawSound=${timer.sawSound} linked=$linked covered=${timer.coveredMs}ms") }
                // Not while the PC's text is still behind what was said: the count hasn't begun.
                val shown = if (!timer.behind && left in 1..span) left else 0
                if (shown != countdownMs || span != countdownSpan) withContext(Dispatchers.Main) { countdownMs = shown; countdownSpan = span }
            }
        } finally {
            // Each on its own: a microphone that never started throws on stop, and the rest must still happen.
            // (Not "Listening" from here on, whatever the stage still says for a moment.)
            micOpen = false
            ui.post { reportDictation() }
            diag.end(totalMs)
            runCatching { mic.stop() }
            runCatching { noise?.release() }
            runCatching { mic.release() }
            runCatching { pipe.end() } // no more audio: the channel (when there is one) closes after what is queued
        }
    }

    @androidx.compose.runtime.Composable
    private fun Screen() {
        // The screen stays on while it listens and works. On the text to check, or an error, only for
        // a while: left there (the watch put down), the screen goes off on its own timeout.
        androidx.compose.runtime.LaunchedEffect(stage) {
            // Conversation mode: the Screen timeout setting holds it (see ScreenKeeper); the microphone opening
            // is new activity, and starts its count again.
            if (dim) { if (stage == Stage.LISTENING) screen.touched(); return@LaunchedEffect }
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            if (stage == Stage.REVIEW || stage == Stage.FAILED) {
                kotlinx.coroutines.delay(SCREEN_ON_AFTER_MS)
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
        // Conversation mode, the one exception: with sending by itself paused, nothing would ever send from a
        // dimmed screen, so the screen stays lit, its buttons showing, until you resume or send (whatever the
        // Screen timeout; the wrist-roll gesture doesn't dim it either).
        androidx.compose.runtime.LaunchedEffect(autoOff, stage) {
            if (!dim) return@LaunchedEffect
            screen.pin(autoOff && stage == Stage.LISTENING)
        }
        if (dim && ambient) { AmbientScreen(); return }
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            when (stage) {
                // (Only until the microphone is open: it opens at once, and the screen listens from then.)
                Stage.CHECKING -> CircularProgressIndicator()
                // The computer's speech server is still loading: say so (the microphone goes on keeping what you say).
                Stage.LISTENING, Stage.WORKING -> if (stage == Stage.LISTENING && serverStarting) Column(
                    Modifier.padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    CircularProgressIndicator()
                    Spacer(Modifier.height(8.dp))
                    Text("Starting speech on your computer…", fontSize = 13.sp, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(8.dp))
                    Button(onClick = { recording?.cancel(); fallback() }, colors = ButtonDefaults.secondaryButtonColors()) { Text("Watch", fontSize = 12.sp) }
                } else Box(Modifier.fillMaxSize()) {
                    EdgeWave(Modifier.fillMaxSize())
                    // Two short lines tucked just under the wave; the transcript moves down to make room.
                    if (autoOff) Text("Auto-send paused\nhold ➤ to resume", fontSize = 9.sp, lineHeight = 11.sp, color = MaterialTheme.colors.primary, textAlign = TextAlign.Center,
                        modifier = Modifier.align(Alignment.TopCenter).padding(top = 17.dp))
                    Column(Modifier.fillMaxSize().padding(start = 18.dp, end = 18.dp, top = if (autoOff) 41.dp else 24.dp, bottom = 84.dp).let {
                        // The sample's passage has the room the other buttons would take, and is kept
                        // inside the curve of the screen at the top.
                        if (enrolling) Modifier.fillMaxSize().padding(start = 22.dp, end = 22.dp, top = 34.dp, bottom = 56.dp) else it
                    }, horizontalAlignment = Alignment.CenterHorizontally) {
                        val shown = listOf(text, edited(live)).filter { it.isNotEmpty() }.joinToString(" ")
                        // All of it, as it is heard; kept scrolled to the newest words (scroll up to reread).
                        val scroll = rememberScrollState()
                        androidx.compose.runtime.LaunchedEffect(shown) { scroll.animateScrollTo(scroll.maxValue) }
                        // Older lines fade out toward the wave at the top instead of ending in a hard edge.
                        Box(
                            Modifier.weight(1f).fillMaxWidth()
                                .graphicsLayer { compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.Offscreen }
                                .drawWithContent {
                                    drawContent()
                                    // (Not over the passage: it is read from its first line, and none of it fades.)
                                    if (!enrolling) drawRect(
                                        androidx.compose.ui.graphics.Brush.verticalGradient(
                                            0f to Color.Transparent, 1f to Color.Black,
                                            endY = 46.dp.toPx(),
                                        ),
                                        blendMode = androidx.compose.ui.graphics.BlendMode.DstIn,
                                    )
                                }
                                .verticalScroll(scroll).padding(top = if (enrolling) 0.dp else 30.dp, bottom = 4.dp),
                            contentAlignment = if (enrolling) Alignment.Center else Alignment.BottomCenter,
                        ) {
                            Text(if (enrolling) PASSAGE else shown.ifEmpty { "Listening" }, fontSize = if (enrolling) 12.sp else 14.sp, lineHeight = if (enrolling) 16.sp else androidx.compose.ui.unit.TextUnit.Unspecified, textAlign = TextAlign.Center,
                                color = if (shown.isEmpty() && !enrolling) Color.Gray else Color.White, modifier = Modifier.fillMaxWidth())
                        }
                    }
                    if (stage == Stage.WORKING) {
                        // Only the last words are left to read: a moment, not a screen of its own.
                        CircularProgressIndicator(Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp).size(30.dp), strokeWidth = 3.dp)
                    } else {
                        // Along the bottom curve of the screen, just inside the edge, left to right.
                        // Recording your sample has only Cancel and Send, side by side at the bottom centre.
                        val buttons: List<Triple<String, String, () -> Unit>> = listOfNotNull(
                            Triple("✕", "Cancel", ::cancel),
                            if (enrolling) null else Triple("⌫", "Remove last word", { backspace(); timer.extend(System.currentTimeMillis()); countdownMs = 0 }),
                            if (enrolling) null else Triple("✎", "Stop and edit") { MicLog.why("✎ tapped"); sendWhenDone = false; stopAsked = true; countdownMs = 0 },
                            Triple("➤", "Send") {
                                // The first tap while it counts down to send by itself means "a bit longer":
                                // the countdown starts over from 10 seconds (once per message). Otherwise it sends.
                                if (countdownMs > 0 && !extended) { extended = true; timer.more() }
                                else { MicLog.why("➤ tapped"); sendWhenDone = true; stopAsked = true }
                            },
                        )
                        androidx.compose.foundation.layout.BoxWithConstraints(Modifier.fillMaxSize()) {
                            val r = minOf(maxWidth, maxHeight) / 2
                            val ring = r - 26.dp // centre of the buttons from the screen's centre
                            buttons.forEachIndexed { i, (symbol, label, act) ->
                                // 140° (bottom left) to 40° (bottom right); a pair sits either side of the bottom centre
                                val deg = if (enrolling) 103.0 - i * 26.0 else 140.0 - i * 33.3
                                val a = Math.toRadians(deg)
                                val x = ring * kotlin.math.cos(a).toFloat()
                                val y = ring * kotlin.math.sin(a).toFloat()
                                Box(Modifier.align(Alignment.Center).offset(x = x, y = y)) {
                                    if (i == buttons.lastIndex) SendButton(act)
                                    else Small(symbol, label, onClick = act)
                                }
                            }
                        }
                    }
                }
                Stage.REVIEW -> Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 28.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (note.isNotEmpty()) Text(note, fontSize = 11.sp, color = MaterialTheme.colors.primary, textAlign = TextAlign.Center, modifier = Modifier.padding(bottom = 4.dp))
                    // Tap the text to fix it with the keyboard.
                    androidx.compose.foundation.text.BasicTextField(
                        value = text,
                        onValueChange = { text = it },
                        textStyle = androidx.compose.ui.text.TextStyle(color = Color.White, fontSize = 14.sp),
                        cursorBrush = androidx.compose.ui.graphics.SolidColor(MaterialTheme.colors.primary),
                        modifier = Modifier.fillMaxWidth().clip(androidx.compose.foundation.shape.RoundedCornerShape(8.dp))
                            .background(MaterialTheme.colors.surface).padding(8.dp),
                    )
                    Text("Tap the text to edit", fontSize = 10.sp, color = Color.Gray, modifier = Modifier.padding(top = 2.dp))
                    Spacer(Modifier.height(10.dp))
                    Button(onClick = ::send, modifier = Modifier.fillMaxWidth().height(44.dp)) { Text("Send") }
                    Spacer(Modifier.height(6.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Button(onClick = { start(more = true) }, colors = ButtonDefaults.secondaryButtonColors()) { Text("More", fontSize = 12.sp) }
                        Button(onClick = ::cancel, colors = ButtonDefaults.secondaryButtonColors()) { Text("Cancel", fontSize = 12.sp) }
                    }
                }
                Stage.FAILED -> Column(Modifier.padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(problem, fontSize = 13.sp, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        // Not set up on the computer: trying again cannot help; the guide can.
                        if (enrolling && VoiceMatchProblem.needsGuide(problem)) Button(onClick = { SetupGuide.openOnPhone(this@VoiceActivity, Missing.VOICE_MATCH) { ok -> note = if (ok) SetupGuide.OPENED else SetupGuide.NO_PHONE } }) { Text("Install\nguide", fontSize = 11.sp, textAlign = TextAlign.Center) }
                        else Button(onClick = { start() }) { Text("Again", fontSize = 12.sp) }
                        // Recording a voiceprint has no watch dictation to fall back to: Close leaves, saving nothing.
                        if (enrolling) Button(onClick = ::cancel, colors = ButtonDefaults.secondaryButtonColors()) { Text("Close", fontSize = 12.sp) }
                        else Button(onClick = ::fallback, colors = ButtonDefaults.secondaryButtonColors()) { Text("Watch", fontSize = 12.sp) }
                    }
                }
            }
        }
    }

    /**
     * What shows while the screen is dimmed: mostly black, no animation, no buttons (a touch wakes the
     * screen, and they are there then). Only what changes the words or the state is worth a redraw,
     * which the watch does a few times a minute at most.
     */
    @androidx.compose.runtime.Composable
    private fun AmbientScreen() {
        val said = if (stage == Stage.REVIEW) text else listOf(text, edited(live)).filter { it.isNotEmpty() }.joinToString(" ")
        // The newest words only: a few lines of dim grey, well inside the edge for the burn-in shift.
        val tail = if (said.length > 90) "…" + said.takeLast(90).substringAfter(' ') else said
        val state = when (stage) {
            Stage.CHECKING -> "Getting ready"
            Stage.LISTENING -> if (serverStarting) "Getting ready" else "Listening"
            Stage.WORKING -> "Working"
            Stage.REVIEW -> "Touch to send"
            Stage.FAILED -> problem
        }
        Box(Modifier.fillMaxSize().background(Color.Black), contentAlignment = Alignment.Center) {
            // Sending by itself after the pause: the seconds left, top centre, in a thin ring that runs
            // out. Outline only and grey, as a dimmed screen should be; no motion between the steps.
            val counting = stage == Stage.LISTENING && countdownMs > 0
            if (counting) {
                val left = countdownMs / countdownSpan.toFloat()
                Box(Modifier.align(Alignment.TopCenter).padding(top = 30.dp).size(34.dp), contentAlignment = Alignment.Center) {
                    androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
                        val stroke = androidx.compose.ui.graphics.drawscope.Stroke(width = 2.dp.toPx())
                        drawCircle(Color(0xFF3A3A3A), style = stroke)
                        drawArc(Color(0xFFB4B4B4), startAngle = -90f, sweepAngle = 360f * left, useCenter = false, style = stroke)
                    }
                    Text(((countdownMs + 999) / 1000).toString(), fontSize = 14.sp, color = Color(0xFFB4B4B4))
                }
            }
            Column(Modifier.padding(horizontal = 36.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(if (counting) "Sending" else state, fontSize = 12.sp, color = Color(0xFF8C8C8C), textAlign = TextAlign.Center)
                if (tail.isNotEmpty() && stage != Stage.FAILED) Text(tail, fontSize = 13.sp, color = Color(0xFFB4B4B4), textAlign = TextAlign.Center, maxLines = 4, modifier = Modifier.padding(top = 6.dp))
            }
        }
    }

    /** A small round button that fits four across the bottom of a round screen. */
    @androidx.compose.runtime.Composable
    private fun Small(symbol: String, label: String, onClick: () -> Unit) = Small(symbol, label, false, onClick)

    @androidx.compose.runtime.Composable
    private fun Small(symbol: String, label: String, primary: Boolean, onClick: () -> Unit) {
        Button(
            onClick = onClick,
            colors = if (primary) ButtonDefaults.primaryButtonColors() else ButtonDefaults.secondaryButtonColors(),
            modifier = Modifier.size(34.dp).semantics { contentDescription = label },
        ) { Text(symbol, fontSize = 14.sp) }
    }

    /**
     * The Send button. In the last seconds before a pause sends the message it pulses, a ring around it
     * runs out, and it shows the seconds left. Tap: send (the first tap in a countdown instead resets it to
     * 10 seconds, once per message). Hold: pause sending by itself for this message (a ring in the accent colour shows it);
     * hold again to resume, with the quiet counted afresh.
     */
    @OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
    @androidx.compose.runtime.Composable
    private fun SendButton(onClick: () -> Unit) {
        val accent = MaterialTheme.colors.primary
        val counting = countdownMs > 0
        val left by androidx.compose.animation.core.animateFloatAsState(
            countdownMs / countdownSpan.toFloat(), androidx.compose.animation.core.tween(100, easing = androidx.compose.animation.core.LinearEasing), label = "left",
        )
        // Only while counting down: a running animation redraws every frame.
        val pulse = if (counting) androidx.compose.animation.core.rememberInfiniteTransition(label = "pulse").animateFloat(
            1f, 1.12f, androidx.compose.animation.core.infiniteRepeatable(androidx.compose.animation.core.tween(400), androidx.compose.animation.core.RepeatMode.Reverse), label = "scale",
        ) else null
        val haptics = androidx.compose.ui.platform.LocalHapticFeedback.current
        // Paused (held): a dark button with an accent arrow inside a full, still accent ring.
        val paused = autoOff
        Box(Modifier.size(42.dp), contentAlignment = Alignment.Center) {
            if (counting || paused) androidx.compose.foundation.Canvas(Modifier.fillMaxSize()) {
                val stroke = 3.dp.toPx()
                val topLeft = androidx.compose.ui.geometry.Offset(stroke / 2, stroke / 2)
                val arc = androidx.compose.ui.geometry.Size(size.width - stroke, size.height - stroke)
                if (paused) drawArc(accent, 0f, 360f, false, topLeft, arc, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
                else {
                    drawArc(accent.copy(alpha = 0.25f), 0f, 360f, false, topLeft, arc, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
                    drawArc(accent, -90f, 360f * left, false, topLeft, arc, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke, cap = androidx.compose.ui.graphics.StrokeCap.Round))
                }
            }
            Box(
                Modifier.size(34.dp)
                    .graphicsLayer { pulse?.value?.let { scaleX = it; scaleY = it } }
                    .clip(CircleShape)
                    .background(if (paused) MaterialTheme.colors.surface else MaterialTheme.colors.primary)
                    .combinedClickable(
                        onClick = onClick,
                        // Hold: pause sending by itself for this message; hold again to resume.
                        onLongClick = if (autoMs > 0) ({
                            haptics.performHapticFeedback(androidx.compose.ui.hapticfeedback.HapticFeedbackType.LongPress)
                            if (autoOff) { timer.restart(System.currentTimeMillis()); autoOff = false } else autoOff = true
                            countdownMs = 0
                        }) else null,
                    )
                    .semantics {
                        contentDescription = when {
                            paused -> "Send. Won't send by itself; hold to resume"
                            counting -> "Sending soon. Tap for 10 more seconds, hold to pause"
                            else -> "Send"
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                Text(if (counting) "${(countdownMs + 999) / 1000}" else "➤", fontSize = if (counting) 15.sp else 14.sp,
                    color = if (paused) accent else MaterialTheme.colors.onPrimary)
            }
        }
    }

    /**
     * The loudness of the last couple of seconds as bars along the top of the bezel, newest in the
     * middle and spreading out to both sides, so it ripples outward while you talk.
     */
    @androidx.compose.runtime.Composable
    private fun EdgeWave(modifier: Modifier) {
        val accent = MaterialTheme.colors.primary
        androidx.compose.foundation.Canvas(modifier) {
            val r = size.minDimension / 2
            val c = androidx.compose.ui.geometry.Offset(size.width / 2, size.height / 2)
            val spanDeg = 60f
            val bars = WAVE_BARS * 2 - 1
            val stroke = 2.2.dp.toPx()
            for (k in 0 until bars) {
                val age = kotlin.math.abs(k - (WAVE_BARS - 1)) // 0 = newest, in the middle
                val v = wave[WAVE_BARS - 1 - age]
                val deg = -90f - spanDeg / 2 + spanDeg * k / (bars - 1)
                val a = Math.toRadians(deg.toDouble())
                val len = 1.5.dp.toPx() + v * 7.dp.toPx()
                val outer = r - 2.dp.toPx()
                val dir = androidx.compose.ui.geometry.Offset(kotlin.math.cos(a).toFloat(), kotlin.math.sin(a).toFloat())
                drawLine(
                    color = accent.copy(alpha = 0.35f + 0.65f * (1f - age.toFloat() / WAVE_BARS)),
                    start = c + dir * outer, end = c + dir * (outer - len),
                    strokeWidth = stroke, cap = androidx.compose.ui.graphics.StrokeCap.Round,
                )
            }
        }
    }

    companion object {
        /**
         * What the ongoing activity is told of a screen at [stage]: listening only while the microphone is
         * open ([micOpen]); between its stop and the stage moving on, it is already writing down what was said.
         */
        internal fun dictationNow(stage: Stage, micOpen: Boolean): Ongoing.Dictation = when (stage) {
            Stage.CHECKING -> if (micOpen) Ongoing.Dictation.LISTENING else Ongoing.Dictation.STARTING
            Stage.LISTENING -> if (micOpen) Ongoing.Dictation.LISTENING else Ongoing.Dictation.WRITING
            Stage.WORKING -> Ongoing.Dictation.WRITING
            Stage.REVIEW -> Ongoing.Dictation.REVIEW
            Stage.FAILED -> Ongoing.Dictation.FAILED
        }
        private const val WAVE_BARS = 12
        const val EXTRA_TEXT = "text"
        /** Extra: opened by itself after a reply was read aloud; closes if you say nothing for [IdleClose.AFTER_MS]. */
        const val EXTRA_AUTO = "auto"
        /** Extra: opened in conversation mode. The screen is not turned on, is held lit only for the Screen timeout setting (see [ScreenKeeper]), and this screen records in ambient mode. */
        const val EXTRA_DIM = "dim"
        /** Extra: record the sample your voiceprint is made from (Settings, Voice match). */
        const val EXTRA_ENROLL = "enroll"
        /** The sample stops by itself after this; about 15 seconds of reading is plenty. */
        private const val ENROLL_MS = 30_000
        /** How long a voice sample's answer may take, in seconds: the first one waits on a ~29 MB download on the computer. */
        private const val ENROLL_REPLY_S = 180L
        /** What to read for the sample: a mix of sounds, in your usual voice. */
        private const val PASSAGE = "Read aloud, in your normal voice:\n\nHi Claude, can you check the build and run the tests? If they pass, commit the changes and push them. Then give me a short summary of what changed and anything I should look at."
        /** The audio kept for a channel that isn't open yet is capped at this much; past it the watch's dictation is used. */
        private const val MAX_BUFFER_MS = 30_000
        /** Bytes of audio (16-bit mono) in a millisecond. */
        private const val BYTES_PER_MS = 32 // 16 kHz, 16-bit
        /** The buzz that says "speak now" is not taken as talking for this long after the microphone opens. */
        private const val BUZZ_DEAF_MS = 400
        /** The phone can't transcribe: use the watch's own dictation. */
        /** How long to wait for the computer's speech server to load before using the watch's dictation. */
        private const val SERVER_WAIT_MS = 30_000L
        const val RESULT_FALLBACK = Activity.RESULT_FIRST_USER
        private const val READY_PATH = "/cuff-code/transcribe-ready"
        private const val CHANNEL_PATH = "/cuff-code/transcribe"
        private const val RATE = 16_000
        private const val MAX_MS = 5 * 60_000
        /** How long the screen is kept on once the text (or an error) is showing. */
        private const val SCREEN_ON_AFTER_MS = 45_000L
        private val SPACES = Regex("\\s+")
        private const val COUNTDOWN_MS = SendTimer.COUNTDOWN_MS
    }

    /**
     * What the microphone is doing, for the log (tag [TAG]): once a second at most, and once when it
     * opens and closes. Permanent and cheap, to tell afterwards whether the system muted the microphone
     * (all zeros, [silenced]), the app was not in front (importance), or the channel to the phone fell behind.
     */
    private class MicLog(private val context: android.content.Context, private val pipe: AudioPipe, private val wifi: WifiHold) {
        private var at = 0L
        /** How long each step of opening the channel took (ms), by name; they run partly side by side. */
        private val phases = java.util.concurrent.ConcurrentHashMap<String, Long>()
        private var reads = 0
        private var zeroReads = 0
        private var samples = 0
        private var sumSq = 0.0
        private var peakNow = 0
        @Volatile private var opened = 0L
        /** Where the audio is planned to go when the microphone opens: [DictationRoute.DIRECT] or "phone" (which phone link is known once it is found). */
        @Volatile var plan = ""

        private fun importance(): String = runCatching {
            val info = android.app.ActivityManager.RunningAppProcessInfo()
            android.app.ActivityManager.getMyMemoryState(info)
            when (info.importance) {
                100 -> "foreground(100)"; 125 -> "foreground-service(125)"; 150 -> "top-sleeping(150)"
                200 -> "visible(200)"; 230 -> "perceptible(230)"; 300 -> "service(300)"; 400 -> "cached(400)"
                else -> info.importance.toString()
            }
        }.getOrDefault("?")

        private fun power(): String = runCatching {
            val pm = context.getSystemService(android.os.PowerManager::class.java)
            "interactive=${pm.isInteractive} idle=${pm.isDeviceIdleMode} saver=${pm.isPowerSaveMode}"
        }.getOrDefault("power=?")

        private fun silenced(mic: AudioRecord): String =
            if (android.os.Build.VERSION.SDK_INT >= 29) runCatching { mic.activeRecordingConfiguration?.isClientSilenced?.toString() ?: "inactive" }.getOrDefault("?") else "n/a"

        /** Runs [block] (a step of opening the channel), noting how long it took under [name] for the log. */
        inline fun <T> timed(name: String, block: () -> T): T {
            val t = android.os.SystemClock.elapsedRealtime()
            try { return block() } finally { phases[name] = android.os.SystemClock.elapsedRealtime() - t }
        }

        /** [sinceStartMs]: how long after the screen began to record that the microphone opened. */
        fun begin(sinceStartMs: Long) {
            opened = android.os.SystemClock.elapsedRealtime()
            at = opened
            val lifecycle = (context as? androidx.lifecycle.LifecycleOwner)?.lifecycle?.currentState
            android.util.Log.i(TAG, "start after=${sinceStartMs}ms importance=${importance()} ${power()} lifecycle=$lifecycle ambient=${(context as? VoiceActivity)?.ambientNow} plan=$plan ${wifi.state()}")
        }

        /** One read of the microphone: [n] samples, [rms] and [peak] loud. */
        fun read(mic: AudioRecord, n: Int, rms: Double, peak: Int, ambient: Boolean, heard: Boolean) {
            reads++; samples += n; sumSq += rms * rms * n
            if (peak == 0) zeroReads++
            if (peak > peakNow) peakNow = peak
            val now = android.os.SystemClock.elapsedRealtime()
            if (now - at < 1_000) return
            val queued = pipe.queued.get(); val sent = pipe.sent.get()
            android.util.Log.i(TAG, "rms=${kotlin.math.sqrt(sumSq / samples).toInt()} peak=$peakNow zero=$zeroReads/$reads silenced=${silenced(mic)} " +
                "queued=${queued}B sent=${sent}B behind=${queued - sent}B slowWrite=${pipe.slowest.getAndSet(0)}ms ambient=$ambient heard=$heard wifilock=${wifi.held()} " +
                "importance=${importance()} ${power()} t=${(now - opened) / 1000}s")
            at = now; reads = 0; zeroReads = 0; samples = 0; sumSq = 0.0; peakNow = 0
        }

        /** The straight way to the bridge didn't work after [ms]: [why]; the phone is tried next. */
        fun directFailed(ms: Long, why: String) {
            android.util.Log.i(TAG, "route=${DictationRoute.DIRECT} failed after=${ms}ms ($why): falling back to the phone, buffered start kept (${pipe.queued.get() - pipe.sent.get()}B)")
        }

        /** The way to the PC opened over [route] with [bufferedBytes] of audio kept for it: the buffered start, sent in order from the true start. */
        fun channelOpened(route: String, bufferedBytes: Long, readyAskSkipped: Boolean) {
            val sinceMic = if (opened == 0L) -1 else android.os.SystemClock.elapsedRealtime() - opened
            // Where the time went (node and server ran together, then ready beside open; streams are the two stream requests).
            val steps = listOf("dserver", "dopen", "node", "server", "ready", "open", "streams").filter { phases.containsKey(it) || (route != DictationRoute.DIRECT && it in PHONE_STEPS) }
                .joinToString(" ") { n -> "$n=" + (phases[n]?.let { "${it}ms" } ?: if (n == "ready" && readyAskSkipped) "skipped" else "-") }
            android.util.Log.i(TAG, "route=$route open after=${sinceMic}ms since the microphone, buffered start=${bufferedBytes / BYTES_PER_MS}ms (${bufferedBytes}B) phases: $steps ${wifi.state()}")
        }

        /** The Wi-Fi lock was let go with the dictation. */
        fun wifiReleased(was: String, stillHeld: Boolean) { android.util.Log.i(TAG, "dictation over, wifi lock released (held now: $stillHeld); was: $was") }

        fun end(totalMs: Int) {
            android.util.Log.i(TAG, "stop audio=${totalMs}ms queued=${pipe.queued.get()}B sent=${pipe.sent.get()}B")
        }

        companion object {
            const val TAG = "cuffcode:mic"
            /** The steps always listed for the phone route (the direct ones only when it was tried). */
            private val PHONE_STEPS = setOf("node", "server", "ready", "open", "streams")
            /** Why a recording ended (or went to the watch's dictation), one line: what the other lines can't say. */
            fun why(reason: String) { android.util.Log.i(TAG, "end reason: $reason") }
        }
    }

    /**
     * The audio on its way to the phone, written from a thread of its own, in order. The microphone
     * reads, the wave and the send countdown never wait on the channel, however slow it is, or on the
     * second or two of silence Backspace writes into it at once. Before the channel is open ([attach])
     * the audio just waits here, up to [MAX_BUFFER_MS] of it, and all goes in, from the first byte, once it is.
     */
    private class AudioPipe {
        private val queue = java.util.concurrent.LinkedBlockingQueue<ByteArray>()
        @Volatile private var failure: Exception? = null
        @Volatile private var out: OutputStream? = null
        @Volatile private var writer: java.lang.Thread? = null
        @Volatile private var discarded = false
        /** Bytes put in, and bytes the channel has taken, for the log (what is between them is waiting). */
        val queued = java.util.concurrent.atomic.AtomicLong()
        val sent = java.util.concurrent.atomic.AtomicLong()
        /** The longest single write to the channel since the log last asked, in ms. */
        val slowest = java.util.concurrent.atomic.AtomicLong()

        /** The channel is open: [stream] gets everything queued so far, then everything that follows. */
        fun attach(stream: OutputStream) {
            out = stream
            writer = java.lang.Thread {
                // The channel is the slow part and it is what the words wait for: not a background thread.
                runCatching { android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO) }
                try {
                    var ended = false
                    while (!ended) {
                        var bytes = queue.take(); if (bytes.isEmpty()) break
                        // Behind: what is already waiting goes in one write (a second of it at most), not one
                        // call into the channel for each tenth of a second.
                        if (queue.peek() != null) {
                            val all = java.io.ByteArrayOutputStream(); all.write(bytes)
                            while (all.size() < MAX_WRITE) {
                                val more = queue.poll() ?: break
                                if (more.isEmpty()) { ended = true; break }
                                all.write(more)
                            }
                            bytes = all.toByteArray()
                        }
                        val t = android.os.SystemClock.elapsedRealtime()
                        stream.write(bytes)
                        sent.addAndGet(bytes.size.toLong())
                        val took = android.os.SystemClock.elapsedRealtime() - t
                        if (took > slowest.get()) slowest.set(took)
                    }
                } catch (e: Exception) { failure = e }
            }.apply { isDaemon = true; start() }
        }

        /**
         * Queues [bytes] to be sent after everything before it; throws what stopped the sending, or
         * [NeedsFallback] when too much has waited for a channel that still isn't open.
         */
        fun put(bytes: ByteArray) {
            failure?.let { throw it }
            if (discarded) return
            if (out == null && queued.get() + bytes.size > MAX_BUFFER_MS * BYTES_PER_MS) throw NeedsFallback("the channel still wasn't open after ${MAX_BUFFER_MS / 1000} s of audio")
            queued.addAndGet(bytes.size.toLong()); queue.put(bytes)
        }

        /** No more audio: what is queued goes first, then the writer stops. */
        fun end() { if (!discarded) queue.put(ByteArray(0)) }

        /** Throws away what is waiting; nothing more is kept or sent. */
        fun discard() { discarded = true; queue.clear() }

        /**
         * Waits for what is queued to be sent, then closes: that tells the phone the audio is complete. It
         * waits as long as the channel keeps taking it, however slowly (a stalled channel can be seconds
         * behind, and closing on it cut the end of the message off); a channel that has taken nothing for
         * [STALL_MS], or [MAX_WAIT_MS] in all, is given up on.
         */
        fun finish() {
            val w = writer
            if (w != null) {
                val began = android.os.SystemClock.elapsedRealtime()
                var last = sent.get()
                var movedAt = began
                while (w.isAlive) {
                    w.join(250)
                    val now = android.os.SystemClock.elapsedRealtime()
                    val s = sent.get()
                    if (s != last) { last = s; movedAt = now }
                    if (now - movedAt > STALL_MS || now - began > MAX_WAIT_MS) break
                }
            }
            out?.close()
        }

        private companion object {
            /** The most that goes into the channel in one write, in bytes (a second of audio). */
            const val MAX_WRITE = 32_000
            const val STALL_MS = 8_000L
            const val MAX_WAIT_MS = 60_000L
        }
    }
}

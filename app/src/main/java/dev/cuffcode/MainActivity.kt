package dev.cuffcode

import android.content.ActivityNotFoundException
import android.speech.RecognizerIntent
import android.app.RemoteInput
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.rotary.onPreRotaryScrollEvent
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.size
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.pager.PagerState
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.foundation.CurvedDirection
import androidx.wear.compose.foundation.CurvedLayout
import androidx.wear.compose.foundation.CurvedModifier
import androidx.wear.compose.foundation.background
import androidx.wear.compose.foundation.curvedComposable
import androidx.wear.compose.foundation.curvedRow
import androidx.wear.compose.foundation.padding
import androidx.wear.compose.material.curvedText
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.foundation.lazy.rememberScalingLazyListState
import androidx.wear.compose.material.Chip
import androidx.wear.compose.material.ChipDefaults
import androidx.wear.compose.material.CircularProgressIndicator
import androidx.wear.compose.material.CompactChip
import androidx.wear.compose.material.ListHeader
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.SwipeToDismissBox
import androidx.wear.compose.material.Text
import androidx.wear.compose.material.TitleCard
import androidx.wear.input.RemoteInputIntentHelper
import androidx.wear.tiles.TileService
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.PressInteraction
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import org.json.JSONObject

sealed interface Screen {
    data object Home : Screen
    /**
     * A setting's answers, each on a row of its own, with a line saying what it does where that helps; the one in
     * use is marked. A row in Settings opens this instead of changing on a tap, so it is plain what a tap chose.
     * [working] is what the tapped row says while [pick] runs.
     * [pick] makes the change: it returns a screen to show instead of going back (what is not installed), or null.
     * [permission]: the Android permission an answer needs, asked for before [pick].
     */
    class Choice(
        val title: String,
        val options: List<Pair<String, String>>,
        val current: Int,
        val permission: (Int) -> String? = { null },
        val working: String = "Saving…",
        val pick: suspend (Int) -> Screen?,
    ) : Screen

    /** Something picked on the watch is not set up on the computer: says so, and offers the guide on the phone. */
    data class NotSetUp(val what: Missing) : Screen
    data object Setup : Screen
    /**
     * Asks before the watch is pointed at a bridge by something that started the app (an adb command,
     * or any other app). [accept] saves the address and token it holds; the token is never shown.
     */
    class PairConfirm(val link: BridgeUrl.Link, val accept: () -> Unit) : Screen
    /** Settings: the rings, chat text width, voices, archived chats and the bridge. */
    data object Display : Screen
    data object WeeklyRing : Screen
    /** The colour schemes to pick from (a row of Settings). */
    data object Themes : Screen
    /** The open-source licences of the libraries in the app (the last row of Settings). */
    data object Licences : Screen
    /** Asks before archiving a chat (a long press on its row). */
    data class Archive(val project: String, val session: String, val title: String) : Screen
    /** Chats archived from the watch or in the Claude app; a tap brings one back. */
    data object Archived : Screen
    /** The claude.ai accounts the bridge is signed in to, with their weekly usage. */
    data object Accounts : Screen
    /** One of those accounts, with everything the bridge knows of it. */
    data class Account(val id: String, val name: String) : Screen
    /** The computer's voices and speaking styles, to pick from. */
    data object Voices : Screen
    data object Folders : Screen
    data object NewChat : Screen
    data class Provider(val provider: ChatProvider) : Screen
    data object ClaudeFolders : Screen
    /** A Claude Project: opens on the chat with its coordinator, like the Claude app. */
    /** [readFrom]: opened from a reply notification, conversation mode reads the coordinator's replies after that time. */
    data class Project(val id: String, val name: String, val readFrom: Long = 0) : Screen
    /** A project's threads, grouped Working / Idle / Resolved like the Claude app's overview. */
    data class Threads(val id: String, val name: String) : Screen
    /** What a session started: its helper agents, and sessions it spawned. */
    data class Helpers(val project: String, val session: String, val title: String) : Screen
    data class Folder(val project: String, val name: String) : Screen
    /**
     * A conversation. [cloud] (a thread's `cse_…` id) sends replies through the cloud, like the Claude
     * app; [agent] shows one helper agent's own conversation, read-only; [helpers] adds a Helpers row.
     */
    data class Chat(
        val project: String,
        val session: String?,
        val title: String,
        val cloud: String = "",
        val agent: String = "",
        val helpers: Int = 0,
        /** Opened from a reply notification: in conversation mode, read what Claude wrote after this time. */
        val readFrom: Long = 0,
        /** The page it opens on: 0 the chat, 1 the page beside it (tasks and background jobs). */
        val page: Int = 0,
    ) : Screen {
        // A newly started chat gets its id on first send. Keep it on the back stack too.
        val activeSession = mutableStateOf(session)
    }
    /** A session's details (tap a chat's title), with Rename. */
    data class Details(val project: String, val session: String, val title: String) : Screen
    /** A session's model and effort, and changing them. */
    data class Model(val project: String, val session: String, val title: String, val helpers: Int = 0) : Screen
}

class MainActivity : ComponentActivity() {
    companion object {
        /** Extra: opened by a voice reply to wake the watch (see DoneListener). */
        const val WAKE = "wake"
        /** Dimmed in ambient mode and not waiting on a reply: back to the watch face after this. */
        private const val AMBIENT_BACK_MS = 60_000L
    }

    private lateinit var settings: Settings
    private var api: Api? = null
    private val stack = mutableStateListOf<Screen>(Screen.Home)

    /**
     * Ambient mode: as the screen sleeps the app stays in front, dimmed, instead of the watch face.
     * Waiting on a voice reply, reading it, or listening for your answer, it stays, dimmed, for as long
     * as that takes (conversation mode doesn't light the screen, except to read a reply that came while it was
     * fully dark: see DoneListener.wake and VoiceActivity); otherwise
     * it steps back to the watch face after a minute, as the watch does for other apps.
     */
    private val toWatchFace = object : Runnable {
        override fun run() {
            // Not in the middle of reading a reply aloud: that carries on dimmed, and going back would stop it.
            // Nor while a voice reply is awaited, or your answer is being recorded (that is a screen of
            // its own over this one, and going back would take it along). All are looked at again shortly:
            // once they are over and the screen is still dimmed, the app steps back.
            if (Showing.ambient && (Showing.reading || Showing.awaitingVoice || Showing.dictating)) handler.postDelayed(this, 10_000L)
            else if (Showing.ambient) moveTaskToBack(true)
        }
    }
    private val handler = android.os.Handler(android.os.Looper.getMainLooper())
    /** Conversation mode with a chat in front: the Screen timeout setting and the wrist-roll gesture (see ScreenKeeper). */
    private val screen = ScreenKeeper(this) { Voice.on && Showing.session.isNotEmpty() }
    private val ambient = androidx.wear.ambient.AmbientLifecycleObserver(this, object : androidx.wear.ambient.AmbientLifecycleObserver.AmbientLifecycleCallback {
        override fun onEnterAmbient(ambientDetails: androidx.wear.ambient.AmbientLifecycleObserver.AmbientDetails) {
            Showing.ambient = true
            Dimmed.tick()
            handler.postDelayed(toWatchFace, AMBIENT_BACK_MS)
            screen.ambient(true)
        }
        // The watch's own ambient update, about once a minute: the dimmed chat's clock moves on with it.
        override fun onUpdateAmbient() { Dimmed.tick() }
        override fun onExitAmbient() {
            Showing.ambient = false
            handler.removeCallbacks(toWatchFace)
            screen.ambient(false)
        }
    })

    // A touch or a turn of the crown (both come through here) starts the Screen timeout's count again.
    override fun onUserInteraction() {
        super.onUserInteraction()
        screen.touched()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lifecycle.addObserver(ambient)
        settings = Settings(this)
        if (!settings.configured) stack.add(Screen.Setup) else openFrom(intent)
        // Not again when the screen turns: the intent that opened the app has been dealt with.
        if (savedInstanceState == null) askToPair(intent)
        // The token is opened here, off the main thread, so the first request doesn't wait for the keystore.
        kotlin.concurrent.thread { runCatching { settings.token } }
        val api = Api(settings, applicationContext)
        this.api = api
        api.savedHome()?.let { runCatching { Rings.took(Parse.home(it)) } }
        Voice.on = settings.speak
        Voice.computer = settings.computerVoice
        // A notice left by a run of the app that was ended has nothing behind it.
        Waiting.clear(this)
        if (Voice.on) Voice.speaker(this).warm()
        CuffThemes.current = CuffThemes.byId(settings.theme)
        Rings.showWeekly = settings.weeklyRing
        Rings.weeklyAccount = settings.weeklyAccount
        Rings.showContext = settings.contextRing
        Rings.textWidth = settings.textWidth
        Rings.passiveSec = settings.ringUpdates

        setContent { WatchApp(stack, api, settings) { finish() } }
    }

    override fun onDestroy() {
        handler.removeCallbacks(toWatchFace)
        Showing.ambient = false // or the next screen would start dimmed
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        Showing.resumed = true
        Showing.screenOffAt = 0
        DoneListener.clearWake(this)
        // Back in front: the ongoing activity shows again if something is still going on (see Waiting).
        Waiting.update(this)
        // Back from the dictation screen with the screen still dim: the pushes must not wait for a
        // redraw to be switched on again (a dimmed screen is hardly redrawn).
        if (Voice.on && ::settings.isInitialized && settings.configured) api?.let { Live.front(it, this, true) }
        screen.resume()
    }

    override fun onPause() {
        screen.pause()
        Showing.resumed = false
        api?.let { Live.front(it, this, false) } // nothing is sent to a watch that isn't looked at
        Showing.paused(this)
        // Only the wake itself turns the screen on, not every return to the app.
        if (android.os.Build.VERSION.SDK_INT >= 27) { setTurnScreenOn(false); setShowWhenLocked(false) }
        super.onPause()
    }

    override fun onStop() {
        super.onStop()
        // Left the app (not the screen dimming or going off over it): the ongoing activity goes now, unless a wait still needs it.
        Waiting.stopped(this)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        // A voice reply came in while the screen slept: screen on, back on the chat, which reads it.
        if (intent.getBooleanExtra(WAKE, false) && android.os.Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        }
        // Pairing is asked about over whatever is on screen; nothing else in the intent is looked at.
        if (askToPair(intent)) return
        openFrom(intent)
    }

    /**
     * Pairing from the shell: `adb shell am start ... --es link "'cuffcode://pair?url=...&token=...&pin=...'"`,
     * the command the bridge's setup page and pair.ps1 give: the same pairing link the phone app scans,
     * parsed the same way ([BridgeUrl.Link.parse]). (Without adb the phone app sends it: see
     * [DoneListener.onRequest].) The address, token or pin on their own are not taken.
     *
     * Any app on the watch can start this activity with that extra, so nothing is saved until the
     * person has seen where the watch would be pointed, and the start of the pin of the bridge's key,
     * and tapped Pair (never the token). True when that screen was put up.
     */
    private fun askToPair(intent: Intent?): Boolean {
        if (intent == null) return false
        val text = intent.getStringExtra("link")
        // An older command gave the parts on their own: say to copy the new one.
        val parts = listOf("url", "token", "pin").any { intent.hasExtra(it) }
        if (text == null && !parts) return false
        // The intent stays with the activity: don't leave the token in it.
        for (extra in listOf("link", "url", "token", "pin")) intent.removeExtra(extra)
        val link = BridgeUrl.Link.parse(text)
        if (link == null) {
            android.widget.Toast.makeText(this, "Invalid pairing link. Copy the full command from the bridge setup page and try again.", android.widget.Toast.LENGTH_LONG).show()
            return false
        }
        // The link the watch is paired with already. The system keeps the intent the app was started with and gives
        // it again each time it starts the app anew, so a pairing sent with adb would otherwise be asked about at
        // every launch.
        if (settings.pairedWith(link)) return false
        val ask = Screen.PairConfirm(link) {
            settings.pair(link)
            Rings.weeklyAccount = settings.weeklyAccount
            stack.clear()
            stack.add(Screen.Home)
        }
        if (stack.lastOrNull() is Screen.PairConfirm) stack.removeAt(stack.lastIndex)
        stack.add(ask)
        return true
    }

    /** Deep links from the tile. */
    private fun openFrom(intent: Intent?) {
        val target = when (intent?.getStringExtra("open")) {
            "chat" -> {
                val project = intent.getStringExtra("project") ?: return
                Screen.Chat(
                    project,
                    intent.getStringExtra("session"),
                    intent.getStringExtra("title") ?: Paths.assistantName(project),
                    cloud = intent.getStringExtra("cloud").orEmpty(),
                    helpers = intent.getStringExtra("helpers")?.toIntOrNull() ?: 0,
                    readFrom = intent.getStringExtra("readFrom")?.toLongOrNull() ?: 0,
                )
            }
            "project" -> Screen.Project(
                intent.getStringExtra("id") ?: return,
                intent.getStringExtra("title") ?: "Project",
                intent.getStringExtra("readFrom")?.toLongOrNull() ?: 0,
            )
            "new" -> Screen.NewChat
            // The tile's title: Home, on its list (not while the bridge is still to be set up).
            "home" -> {
                if (stack.firstOrNull() == Screen.Setup) return
                stack.clear()
                stack.add(Screen.Home)
                homeOpened.intValue++
                return
            }
            else -> return
        }
        stack.clear()
        stack.add(Screen.Home)
        stack.add(target)
    }
}

/**
 * Returns once the app is in front: at once when it is (dimmed in ambient mode counts, so a voice
 * reply is still fetched and read there). A screen that keeps asking the bridge waits here before
 * each look, so nothing is asked for from the watch face, another app, or with the screen off; the
 * look happens the moment you are back.
 */
suspend fun LifecycleOwner?.awaitFront() {
    val lifecycle = this?.lifecycle ?: return
    if (lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
    kotlinx.coroutines.suspendCancellableCoroutine<Unit> { wait ->
        val observer = object : LifecycleEventObserver {
            override fun onStateChanged(source: LifecycleOwner, event: Lifecycle.Event) {
                if (event != Lifecycle.Event.ON_RESUME) return
                lifecycle.removeObserver(this)
                if (wait.isActive) wait.resumeWith(Result.success(Unit))
            }
        }
        lifecycle.addObserver(observer)
        wait.invokeOnCancellation { runCatching { lifecycle.removeObserver(observer) } }
    }
}

/** Counts the times the tile's title opened Home: Home then shows its list, not its Updates page. */
val homeOpened = androidx.compose.runtime.mutableIntStateOf(0)

/** Reply notifications a chat has already read aloud ("<chat>:<since>"), so going to another screen and back doesn't read them again. */
private val readFromUsed = HashSet<String>()

/**
 * The app as it shows on the watch: the screen on top of [stack] with swipe-back, rings and edge
 * buttons. Also drawn by the screenshot tests (app/src/test), which give it a pretend bridge.
 */
@Composable
fun WatchApp(stack: SnapshotStateList<Screen>, api: Api, settings: Settings, exit: () -> Unit) {
    // A watch updated from before Dictation was a setting: decided when the app opens, and again once it is paired.
    LaunchedEffect(Paired.count) { DictationUpgrade.run(settings, api) }
    MaterialTheme(colors = CuffThemes.current.colors) {
        val go: (Screen) -> Unit = { next ->
            // A helper agent's chat opened from its parent chat (its tasks page) leaves the parent on
            // that page, so Back lands there again. (From Helpers, the screen below is Helpers.)
            val top = stack.lastOrNull()
            if (next is Screen.Chat && next.agent.isNotEmpty() && top is Screen.Chat && top.agent.isEmpty() && top.project == next.project && top.activeSession.value == next.session) {
                stack[stack.lastIndex] = top.copy(session = next.session, page = 1)
            }
            stack.add(next)
        }
        val back: () -> Unit = { if (stack.size > 1) stack.removeAt(stack.lastIndex) else exit() }
        // A chat's Updates page: another chat takes the place of this one, so Back doesn't pile up chats.
        val switchTo: (Screen) -> Unit = remember(stack) { { next -> if (stack.size > 1) stack[stack.lastIndex] = next else stack.add(next) } }
        BackHandler(onBack = back)
        // Each time the app comes to the front, the phone is told how often to check for new replies.
        LaunchedEffect(Showing.resumed) { if (Showing.resumed) api.syncPoll() }
        // What the screens show is kept current by the bridge while the app is in front (see Live).
        // Dimmed with the screen asleep counts only while a voice reply is awaited or being read.
        val liveContext = LocalContext.current
        LaunchedEffect(Showing.resumed, Showing.ambient, stack.firstOrNull() == Screen.Setup) {
            // (In conversation mode dimmed too: the replies come while the screen stays dim.)
            Live.front(api, liveContext, Showing.resumed && settings.configured && (!Showing.ambient || Voice.on || Showing.awaitingVoice || Showing.reading))
        }
        // Home's page is kept here, as Home itself goes while a chat is open: Back from a chat opened on
        // its Updates page lands there again.
        val homePager = rememberPagerState { 2 }
        LaunchedEffect(homeOpened.intValue) { if (homeOpened.intValue > 0) homePager.scrollToPage(0) }
        val current = stack.last()
        val previous = stack.getOrNull(stack.size - 2)
        // Swiping right goes back a screen; on the first screen it closes the app
        // (the window-level swipe is off, so this box has to handle it).
        SwipeToDismissBox(
            onDismissed = back,
            backgroundKey = previous ?: "exit",
            contentKey = current,
        ) { isBackground ->
            val screen = if (isBackground) previous else current
            Box(Modifier.fillMaxSize().background(MaterialTheme.colors.background)) {
                if (screen != null) key(screen) {
                    // Each screen has its own inner ring: a chat fills it in, the rest leave it off.
                    val chatRef = remember { ChatRef() }
                    CompositionLocalProvider(LocalChatRef provides chatRef, LocalSwitch provides switchTo) {
                        // Dimmed in conversation mode, the plain screen below stands in for the chat: this is laid out
                        // as ever, its effects run, but it is not drawn (see Dimmed).
                        val undrawn = Showing.ambient && Voice.on && Dimmed.plain != null && !isBackground
                        // While a reply is read aloud the dial changes its volume (before the list it would scroll); else it scrolls as ever.
                        Box(Modifier.fillMaxSize().onPreRotaryScrollEvent { !isBackground && ReadingVolume.turn(liveContext, it.verticalScrollPixels) }
                            .then(if (undrawn) Modifier.drawWithContent {} else Modifier)) {
                            Render(screen, api, settings, homePager, go, back)
                        }
                    }
                    if (!isBackground) RingUpdates(api, chatRef)
                    UsageRings(if (Rings.showWeekly) chatRef.weekly() else -1, if (Rings.showContext) chatRef.context.intValue else -1)
                    // The caps sit just inside the rings, which run all the way round.
                    val inset = when {
                        Rings.showContext && chatRef.context.intValue >= 0 -> 8.dp
                        Rings.showWeekly && chatRef.weekly() >= 0 -> 4.dp
                        else -> 0.dp
                    }
                    CompositionLocalProvider(LocalEdgeInset provides inset) {
                        // The caps belong to the chat itself: they fade as the page beside it comes in.
                        val shown = 1f - chatRef.position.floatValue.coerceIn(0f, 1f)
                        if (shown > 0.02f) Box(Modifier.fillMaxSize().graphicsLayer { alpha = shown }) {
                            chatRef.badge.value?.let { (line, open) -> ModelBadge(line, open, if (Paths.isExternalProvider(chatRef.project)) chatRef.five.intValue else Rings.fiveHour) }
                            chatRef.top.value?.let { (label, open) -> TopCap(label, open) }
                            // A chat reading aloud in conversation mode: the playback overlay a long press opens (under Reply).
                            if (chatRef.reply.value != null && !isBackground) ReadingOverlayHost()
                            chatRef.reply.value?.let { EdgeButton(it) }
                        }
                        // Which page: just above the Reply button, dropping to the edge where it has faded.
                        if (chatRef.pages > 1) PageDots(
                            chatRef.pages, chatRef.position.floatValue,
                            Modifier.align(Alignment.BottomCenter).padding(bottom = 7.dp + inset + (if (chatRef.reply.value != null) 21.dp * shown else 0.dp)),
                        )
                    }
                    // The reading's volume, for a moment after the dial changes it (see ReadingVolume).
                    if (!isBackground) VolumeArc()
                }
                // Ambient mode: dimmed, mostly black, while the screen sleeps.
                // In conversation mode a chat has a plain screen of its own (words and status, see Dimmed); else this dimming.
                if (Showing.ambient && !isBackground) {
                    val plain = Dimmed.plain
                    if (plain != null && Voice.on) DimmedChat(plain)
                    else Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.75f)))
                }
            }
        }
    }
}

/**
 * What the rings and chats draw from. [weekly] is plan usage as a percentage of the limit, from
 * the last home data (-1 when not known); the rest are the Display options, kept in [Settings].
 */
object Rings {
    var weekly by mutableIntStateOf(-1)
    var weeklyAccount by mutableStateOf("")
    var accounts by mutableStateOf(emptyList<Account>())
        private set

    fun took(home: Home) {
        weekly = home.weekly
        accounts = home.accounts
        byAccount.keys.retainAll(home.accounts.map { it.id }.toSet())
        for (a in home.accounts) byAccount[a.id] = a.weekly
    }
    /** Weekly usage per account (by its organization id), as last heard: a chat's ring is its account's. */
    val byAccount = mutableStateMapOf<String, Int>()
    /** The five-hour window's use, -1 where the plan has none: a bar under the model badge. */
    var fiveHour by mutableIntStateOf(-1)
    var showWeekly by mutableStateOf(true)
    var showContext by mutableStateOf(true)
    var textWidth by mutableIntStateOf(2)

    /** Display option: how often the rings' figures are asked for by themselves (seconds, 0 off). */
    var passiveSec by mutableIntStateOf(300)

    /** When the rings' figures were last asked for. */
    @Volatile var updatedAt = 0L

    /** Shows figures the bridge gave for [ref]'s chat. */
    fun took(ref: ChatRef, u: Usage, requested: String = "") {
        if (requested.isNotEmpty()) {
            // An older bridge can fall back to its primary account if this one signed out.
            if (u.account == requested) byAccount[requested] = u.weekly
            return
        }
        // /messages carries context alongside usage. Only /usage reliably includes it here.
        if (!ref.readOnly && ref.session.isNotEmpty() && u.context >= 0) ref.context.intValue = u.context
        if (u.account.isNotEmpty() && u.weekly >= 0) byAccount[u.account] = u.weekly
        if (Paths.isExternalProvider(ref.project)) {
            byAccount[ref.project] = u.weekly
            ref.five.intValue = u.fiveHour
            return
        }
        if (ref.session.isEmpty()) {
            if (u.weekly >= 0) weekly = u.weekly
        } else ref.account.value = u.account
        fiveHour = u.fiveHour
    }

    fun took(ref: ChatRef, thread: Thread) {
        thread.usage?.let { took(ref, it) }
        if (thread.context >= 0) ref.context.intValue = thread.context
    }

    /** The space a chat leaves at each side of its text. */
    val textPadding get() = PaddingValues(horizontal = TEXT_WIDTHS[textWidth.coerceIn(0, TEXT_WIDTHS.lastIndex)].second.dp)
}

/**
 * What a screen's inner ring is about: the chat it shows ([session] is empty when the screen has
 * no chat that can be asked about) and how full that chat's context window is (percent, -1 when
 * not known).
 */
class ChatRef {
    var project by mutableStateOf("")
    var session by mutableStateOf("")
    /** A helper agent's chat: its session is the parent's, which says the account but not the context. */
    var readOnly = false
    /** The organization id of the account the chat belongs to, once the bridge has said; empty when not known. */
    val account = mutableStateOf("")
    val context = mutableIntStateOf(-1)
    val five = mutableIntStateOf(-1)
    var providerWeek by mutableStateOf<Int?>(null)

    /** Only general screens use the preferred account. Chats and the provider picker have their own. */
    fun preferredAccount() = if (session.isEmpty() && project.isEmpty() && providerWeek == null) Rings.weeklyAccount else ""

    fun weekly(): Int = providerWeek ?: when {
        Paths.isExternalProvider(project) -> Rings.byAccount[project] ?: -1
        preferredAccount().isNotEmpty() -> Rings.byAccount[Rings.weeklyAccount] ?: -1
        session.isEmpty() -> Rings.weekly
        else -> Rings.byAccount[account.value] ?: Rings.weekly
    }

    /** The chat's model line and what opens its Model screen; drawn over the rings. */
    val badge = mutableStateOf<Pair<String, (() -> Unit)?>?>(null)

    /** A labelled button in the same place as the model badge, where a screen has no model (a project's Threads). */
    val top = mutableStateOf<Pair<String, () -> Unit>?>(null)

    /** The Reply button at the bottom edge, also over the rings: its label, whether it can be tapped, what it does. */
    val reply = mutableStateOf<EdgeAction?>(null)

    /**
     * Pages of the chat (1: just the chat), and which one is showing: 0 is the chat, 1 the page to its
     * right (tasks, then updates), between two while swiping. The edge buttons belong to the chat and fade out.
     */
    var pages by mutableIntStateOf(1)
    val position = androidx.compose.runtime.mutableFloatStateOf(0f)
}

val LocalChatRef = compositionLocalOf { ChatRef() }

/**
 * Keeps the rings current for the screen that is showing, for when nothing else does: the figures are asked for
 * every [Rings.passiveSec] while the app is in front. A chat's replies bring them by themselves (see
 * [Thread.usage]) and the home list has them too, so using the app sets off no request of its own.
 */
@Composable
fun RingUpdates(api: Api, ref: ChatRef) {
    val owner = LocalContext.current as? LifecycleOwner
    val passive = Rings.passiveSec
    val account = ref.preferredAccount()
    val project = ref.project
    val session = ref.session
    LaunchedEffect(passive, project, session, account) {
        if (passive <= 0) return@LaunchedEffect
        val path = api.usagePath(project, session, passive, account)
        while (true) {
            // Nothing is fetched while the app is not in front. In front, the bridge says when the
            // figures moved; where it can't, they are asked for every [passive] seconds as before.
            owner.awaitFront()
            Live.changed(path, passive * 1000L)
            try {
                Rings.took(ref, api.usageLive(project, session, passive, account), account)
                Rings.updatedAt = System.currentTimeMillis()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // The rings keep what they had.
            }
        }
    }
}

/**
 * Thin rings at the edge of a round screen, drawn over the content and never taking a touch.
 * Outside, solid: weekly usage, as on the tile. Inside it, dashed: how full the open chat's
 * context window is. Both run clockwise from 12 o'clock over a dim full circle, amber from 75%
 * and red from 90%; a negative value leaves a ring out. The content fades into the background
 * just before the rings, so nothing runs under them.
 */
@Composable
fun UsageRings(weekly: Int, context: Int) {
    if ((weekly < 0 && context < 0) || !LocalConfiguration.current.isScreenRound) return
    val primary = MaterialTheme.colors.primary
    val background = MaterialTheme.colors.background
    val scheme = CuffThemes.current
    Canvas(Modifier.fillMaxSize()) {
        val radius = size.minDimension / 2
        val inner = radius - (if (context >= 0) 8.dp else 4.dp).toPx()
        val clear = background.copy(alpha = 0f)
        drawRect(
            Brush.radialGradient(
                0f to clear, (inner - 8.dp.toPx()) / radius to clear, inner / radius to background, 1f to background,
                center = center, radius = radius,
            ),
        )
        fun ring(inset: Float, width: Float, percent: Int, base: Color, dash: PathEffect?) {
            val color = when {
                percent >= 90 -> Color(scheme.alert)
                percent >= 75 -> Color(scheme.warn)
                else -> base
            }
            val edge = inset + width / 2
            val topLeft = Offset(edge, edge)
            val box = Size(size.width - 2 * edge, size.height - 2 * edge)
            val stroke = Stroke(width, pathEffect = dash)
            drawArc(Color.White.copy(alpha = 0.2f), -90f, 360f, false, topLeft, box, style = stroke)
            if (percent > 0) drawArc(color, -90f, 3.6f * percent.coerceAtMost(100), false, topLeft, box, style = stroke)
        }
        if (weekly >= 0) {
            ring(0f, 3.dp.toPx(), weekly, primary, null)
            // A dark dot every 5% of the weekly ring, to read the figure off at a glance.
            val track = radius - 1.5.dp.toPx()
            for (i in 0 until 20) {
                val a = Math.toRadians(i * 18.0 - 90.0)
                drawCircle(background, 1.1.dp.toPx(), Offset(center.x + track * kotlin.math.cos(a).toFloat(), center.y + track * kotlin.math.sin(a).toFloat()))
            }
        }
        if (context >= 0) {
            val dashes = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 3.dp.toPx()))
            ring(5.dp.toPx(), 2.dp.toPx(), context, Color(0xFFE8EAED), dashes)
        }
    }
}

@Composable
fun Render(screen: Screen, api: Api, settings: Settings, homePager: PagerState, go: (Screen) -> Unit, back: () -> Unit) {
    when (screen) {
        Screen.Home -> HomeScreen(api, homePager, go)
        Screen.Setup -> SetupScreen(settings, go, back)
        is Screen.PairConfirm -> PairConfirmScreen(screen, back)
        Screen.Display -> DisplayScreen(settings, api, go)
        Screen.WeeklyRing -> WeeklyRingScreen(settings, api)
        Screen.Themes -> ThemesScreen(settings)
        Screen.Licences -> LicencesScreen()
        Screen.Voices -> VoicesScreen(api)
        is Screen.NotSetUp -> NotSetUpScreen(screen.what, back)
        is Screen.Choice -> ChoiceScreen(screen, go)
        is Screen.Archive -> ArchiveScreen(api, screen, back)
        Screen.Archived -> ArchivedScreen(api)
        Screen.Accounts -> AccountsScreen(api, go)
        is Screen.Account -> AccountScreen(api, screen)
        Screen.Folders -> FoldersScreen(api, go)
        Screen.NewChat -> NewChatScreen(api, go)
        is Screen.Provider -> ProviderScreen(api, settings, screen.provider, go)
        Screen.ClaudeFolders -> FoldersScreen(api, go, claudeOnly = true)
        // Threads whose project isn't known have no coordinator to chat with: just list them.
        is Screen.Project -> if (screen.id == Paths.OTHER_PROJECT) ThreadsScreen(api, Screen.Threads(screen.id, screen.name), go) else ProjectScreen(api, screen, go)
        is Screen.Threads -> ThreadsScreen(api, screen, go)
        is Screen.Helpers -> HelpersScreen(api, screen, go)
        is Screen.Folder -> FolderScreen(api, screen, go)
        is Screen.Chat -> ChatScreen(api, screen, go)
        is Screen.Model -> ModelScreen(api, screen, go)
        is Screen.Details -> DetailsScreen(api, screen)
    }
}

/** Opens the system text entry (keyboard + voice dictation) and returns what was entered. */
@Composable
fun rememberTextInput(label: String, onText: (String) -> Unit): () -> Unit {
    val current by rememberUpdatedState(onText)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val text = result.data?.let { RemoteInput.getResultsFromIntent(it) }?.getCharSequence("text")?.toString()?.trim()
        if (!text.isNullOrEmpty()) current(text)
    }
    return {
        val intent = RemoteInputIntentHelper.createActionRemoteInputIntent()
        RemoteInputIntentHelper.putRemoteInputsExtra(intent, listOf(RemoteInput.Builder("text").setLabel(label).build()))
        launcher.launch(intent)
    }
}

/**
 * Long-press Reply: switches conversation mode ([NoticePermission.switch]), its lines read by [speaker];
 * [stopped] ends what conversation mode was doing in the chat when it turns off.
 */
@Composable
fun rememberConversationSwitch(settings: Settings, speaker: Reader, stopped: () -> Unit): () -> Unit {
    val context = LocalContext.current
    val line: (String) -> Unit = { speaker.say(it, reply = false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted -> NoticePermission.answered(context, granted, line) }
    val onStopped by rememberUpdatedState(stopped)
    return {
        NoticePermission.switch(context, settings, line, { onStopped() }, { ask.launch(it) },
            { (context as? android.app.Activity)?.shouldShowRequestPermissionRationale(NoticePermission.PERMISSION) == true })
    }
}

/**
 * Opens the microphone and hands what was said to [onText]. First the phone's Whisper ([VoiceActivity]:
 * you review the text and tap Send); when the phone can't, the watch's own speech input, opened
 * by itself (nothing to tap); [fallback] (the keyboard)
 * where there is none.
 */
@Composable
fun rememberVoiceInput(onText: (String) -> Unit, fallback: () -> Unit, onClose: () -> Unit = {}): (Boolean) -> Unit {
    val current by rememberUpdatedState(onText)
    val closed by rememberUpdatedState(onClose)
    val context = LocalContext.current
    val system = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        Showing.dictating = false
        closed()
        val text = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)?.firstOrNull()?.trim()
        if (!text.isNullOrEmpty()) current(text)
    }
    val openSystem = {
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        // Dictating, as on the computer's screen (VoiceActivity): the "waiting" notice and the step back from a
        // dimmed screen leave the app alone while the watch's microphone is open.
        try { system.launch(intent); Showing.dictating = true } catch (e: ActivityNotFoundException) { Showing.dictating = false; closed(); fallback() }
    }
    val whisper = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == VoiceActivity.RESULT_FALLBACK) {
            openSystem()
            return@rememberLauncherForActivityResult
        }
        closed()
        val text = result.data?.getStringExtra(VoiceActivity.EXTRA_TEXT)?.trim()
        if (result.resultCode == android.app.Activity.RESULT_OK && !text.isNullOrEmpty()) current(text)
    }
    // [auto]: opened by itself after a reply was read; closes if nothing is said (VoiceActivity.EXTRA_AUTO).
    // In conversation mode the screen is left dim for it (VoiceActivity.EXTRA_DIM).
    // Where it is turned into text is a setting (Settings, Dictation): the watch's own dictation unless the computer
    // was chosen. Chosen, the screen still checks and starts the speech server, and comes back here for the watch's
    // (RESULT_FALLBACK) when the computer cannot do it.
    return { auto ->
        if (!Settings(context).computerDictation) openSystem()
        else whisper.launch(Intent(context, VoiceActivity::class.java).putExtra(VoiceActivity.EXTRA_AUTO, auto).putExtra(VoiceActivity.EXTRA_DIM, Voice.on))
    }
}

@Composable
fun RowChip(
    label: String,
    secondary: String? = null,
    primary: Boolean = false,
    enabled: Boolean = true,
    /** A colour scheme's swatch at the row's start (the Theme rows). */
    swatch: CuffScheme? = null,
    /** A long press, when the row has one. */
    onLong: (() -> Unit)? = null,
    /** How many lines [secondary] may take before it is cut: one, unless every word of it must show. */
    secondaryLines: Int = 1,
    onClick: () -> Unit,
) {
    // A chip has no long press of its own: time the press, and let the tap that ends it pass.
    val source = remember { MutableInteractionSource() }
    val long by rememberUpdatedState(onLong)
    val haptic = LocalHapticFeedback.current
    var held by remember { mutableStateOf(false) }
    if (onLong != null) {
        LaunchedEffect(source) {
            var timer: Job? = null
            source.interactions.collect { i ->
                when (i) {
                    is PressInteraction.Press -> {
                        held = false
                        timer = launch {
                            delay(550)
                            held = true
                            haptic.performHapticFeedback(HapticFeedbackType.LongPress)
                            long?.invoke()
                        }
                    }
                    is PressInteraction.Release, is PressInteraction.Cancel -> timer?.cancel()
                }
            }
        }
    }
    Chip(
        label = { Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis) },
        secondaryLabel = secondary?.let { { Text(it, maxLines = secondaryLines, overflow = TextOverflow.Ellipsis) } },
        onClick = { if (held) held = false else onClick() },
        interactionSource = source,
        enabled = enabled,
        colors = if (primary) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
        icon = swatch?.let { { ThemeSwatch(it) } },
        modifier = Modifier.fillMaxWidth(),
    )
}

/** A round swatch of a colour scheme: its accent, and its raised surface as the other half, ringed so the surface shows on black. */
@Composable
fun ThemeSwatch(scheme: CuffScheme) {
    Canvas(Modifier.size(24.dp)) {
        val ring = 1.5.dp.toPx()
        val box = Size(size.width - ring, size.height - ring)
        val at = Offset(ring / 2, ring / 2)
        drawArc(Color(scheme.accent), 90f, 180f, true, at, box)
        drawArc(Color(scheme.surface), 270f, 180f, true, at, box)
        drawArc(Color(scheme.accentLight), 0f, 360f, false, at, box, style = Stroke(ring))
    }
}

/** The colour schemes: a tap picks one, and the whole app (and the tile) takes it at once. */
@Composable
fun ThemesScreen(settings: Settings) {
    val context = LocalContext.current
    ListScreen {
        item { Header("Theme") }
        CuffThemes.all.forEach { scheme ->
            item {
                RowChip(scheme.name, if (scheme === CuffThemes.current) "Current" else null, primary = scheme === CuffThemes.current, swatch = scheme) {
                    settings.theme = scheme.id
                    CuffThemes.current = scheme
                    // The tile is drawn by the system from what it was last given: ask for it again in the new colours.
                    TileService.getUpdater(context).requestUpdate(SessionsTileService::class.java)
                }
            }
        }
    }
}

@Composable
fun Note(text: String) {
    Text(text, textAlign = TextAlign.Center, style = MaterialTheme.typography.caption1, modifier = Modifier.fillMaxWidth().padding(8.dp))
}

/** Names given on the watch this time round, so a chat open behind the Details screen shows the new one. */
object Renamed {
    val names = androidx.compose.runtime.mutableStateMapOf<String, String>()
}

/** A session's details, from tapping a chat's title: what it is and where it runs, and Rename. */
@Composable
fun DetailsScreen(api: Api, screen: Screen.Details) {
    var d by remember { mutableStateOf<Api.Details?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var renaming by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(Unit) {
        try { d = api.details(screen.project, screen.session) } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message ?: "Can't reach the bridge" }
    }
    val rename = rememberTextInput("New name") { text ->
        if (text.isBlank()) return@rememberTextInput
        renaming = true
        error = null
        scope.launch {
            try {
                d = api.rename(screen.project, screen.session, text)
                Renamed.names[screen.session] = d!!.title
            } catch (e: CancellationException) { throw e } catch (e: Exception) { error = e.message ?: "Not renamed" }
            renaming = false
        }
    }
    val when_ = { t: Long -> if (t <= 0) "" else java.text.SimpleDateFormat("EEE d MMM, HH:mm", java.util.Locale.getDefault()).format(java.util.Date(t)) + " · " + ago(t) }
    ListScreen {
        val now = d
        item { Header(now?.title ?: Renamed.names[screen.session] ?: screen.title) }
        item { RowChip(if (renaming) "Renaming…" else "Rename", "Type a new name", primary = true, enabled = !renaming && now != null) { rename() } }
        error?.let { item { Note(it) } }
        if (now == null) {
            if (error == null) item { CircularProgressIndicator() }
            return@ListScreen
        }
        // The full name, which the header may cut short.
        item { Fact("Name", now.title) }
        if (now.folder.isNotEmpty()) item { Fact("Folder", now.folder) }
        item { Fact("Runs in", now.runs) }
        if (now.model.isNotEmpty()) item { Fact("Model", now.model) }
        if (now.account.isNotEmpty()) item { Fact("Account", now.account) }
        if (now.started > 0) item { Fact("Started", when_(now.started)) }
        if (now.updated > 0) item { Fact("Last active", when_(now.updated)) }
    }
}

/** A label and its value, as plain text in a list. */
@Composable
fun Fact(label: String, value: String) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 2.dp)) {
        Text(label, style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.onSurface.copy(alpha = 0.6f))
        Text(value, style = MaterialTheme.typography.body2)
    }
}

@Composable
fun Header(text: String) {
    ListHeader { Text(text, maxLines = 1, overflow = TextOverflow.Ellipsis) }
}

/** Data for one screen: shows the last saved response at once, then refreshes it from the bridge. */
class Load<T>(
    val data: T?,
    val error: String?,
    val retry: () -> Unit,
    /** The newest data, read from where it is kept: [data] is what the last redraw had, and a dimmed screen is hardly redrawn. */
    val latest: () -> T? = { data },
)

@Composable
fun <T> rememberLoad(api: Api, path: String, parse: (JSONObject) -> T): Load<T> {
    val dataState = remember(path) { mutableStateOf(api.cached(path)?.let { runCatching { parse(it) }.getOrNull() }) }
    var data by dataState
    var error by remember(path) { mutableStateOf<String?>(null) }
    var attempt by remember(path) { mutableIntStateOf(0) }
    val owner = LocalContext.current as? LifecycleOwner
    LaunchedEffect(path, attempt) {
        error = null
        var first = true
        while (true) {
            try {
                data = parse(api.get(path))
                error = null
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // A list that is showing keeps what it has when a later look fails.
                if (first || data == null) error = e.message ?: "Can't reach the bridge"
            }
            first = false
            if (!Live.watchable(path)) break
            // Nothing is asked for again by the clock: the bridge says when this changed (see Live).
            owner.awaitFront()
            Live.changed(path)
        }
    }
    return Load(data, error, { attempt++ }, { dataState.value })
}

/** Spinner, error and retry rows for a [Load]. */
fun ScalingLazyListScope.status(load: Load<*>) {
    val error = load.error
    when {
        error != null && load.data == null -> {
            item { Note(error) }
            item { RowChip("Retry", primary = true, onClick = load.retry) }
        }
        error != null -> item { Note("Offline: showing saved list") }
        load.data == null -> item { CircularProgressIndicator() }
    }
}

@Composable
fun ListScreen(content: ScalingLazyListScope.() -> Unit) {
    ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = rememberScalingLazyListState(), content = content)
}

fun ago(millis: Long): String {
    val minutes = (System.currentTimeMillis() - millis) / 60_000
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "${minutes}m ago"
        minutes < 60 * 24 -> "${minutes / 60}h ago"
        else -> "${minutes / (60 * 24)}d ago"
    }
}

fun count(n: Int, one: String, many: String) = if (n == 1) "1 $one" else "$n $many"

/** "3 threads · 2 helpers · 5m ago", or "… · Working…" while it is. */
fun describe(item: Item): String {
    val parts = mutableListOf<String>()
    if (item.threads > 0) parts += count(item.threads, "thread", "threads")
    if (item.helpers > 0) parts += count(item.helpers, "helper", "helpers")
    parts += if (item.paused.isNotEmpty()) "Paused" else if (item.permission) PermissionPrompts.WAITING else if (item.asking) "Needs your answer" else if (item.busy) "Working…" else ago(item.updated)
    return parts.joinToString(" · ")
}

fun describe(p: ClaudeProject): String {
    val parts = mutableListOf<String>()
    if (p.otherAccount) parts += "Other account" else if (p.account.isNotEmpty()) parts += p.account
    parts += count(p.threads, "thread", "threads")
    parts += if (p.paused.isNotEmpty()) "paused" else if (p.permission) PermissionPrompts.WAITING.lowercase() else if (p.asking) "needs you" else if (p.busy) "working" else ago(p.updated)
    return parts.joinToString(" · ")
}

fun chatOf(item: Item) = Screen.Chat(item.project, item.id, item.title, cloud = item.cloud, helpers = item.helpers + item.threads)

fun ScalingLazyListScope.sessionRows(list: List<Item>, archive: Boolean = false, go: (Screen) -> Unit) {
    items(list, key = { "s:" + it.project + ":" + it.id }) { s ->
        // Chats of your own can be archived; a project's threads are its coordinator's.
        val long = if (archive) ({ go(Screen.Archive(s.project, s.id, s.title)) }) else null
        RowChip(s.title, describe(s), onLong = long) { go(chatOf(s)) }
    }
}

fun ScalingLazyListScope.projectRows(list: List<ClaudeProject>, go: (Screen) -> Unit) {
    items(list, key = { "p:" + it.id }) { p -> RowChip(p.name, describe(p)) { go(Screen.Project(p.id, p.name)) } }
}

/** The home list, and to its right the Updates page that every chat has too ([pager] says which is showing). */
@Composable
fun HomeScreen(api: Api, pager: PagerState, go: (Screen) -> Unit) {
    // Both pages draw from the one home list, fetched once. Updates that can't be read leave the home list showing.
    val both = rememberLoad(api, Paths.HOME) { o -> Parse.home(o) to runCatching { Updates.parse(o) } }
    val load = Load(both.data?.first, both.error, both.retry)
    val updates = Load(both.data?.second?.getOrNull(), both.error ?: both.data?.second?.exceptionOrNull()?.message, both.retry)
    val scope = rememberCoroutineScope()
    val ringRef = LocalChatRef.current
    SideEffect { ringRef.pages = 2 }
    LaunchedEffect(pager) { snapshotFlow { pager.currentPage + pager.currentPageOffsetFraction }.collect { ringRef.position.floatValue = it } }
    BackHandler(enabled = pager.currentPage > 0) { scope.launch { pager.animateScrollToPage(0) } }
    val updatesListState = rememberScalingLazyListState()
    ChatPages(pager, scope, chat = { HomeList(load, go) }, updates = { ChatUpdatesPage(updates, null, updatesListState) })
}

@Composable
private fun HomeList(load: Load<Home>, go: (Screen) -> Unit) {
    val home = load.data
    val context = LocalContext.current
    val limit = remember(context) { Settings(context).homeLimit }
    ListScreen {
        item { Header("Cuff Code") }
        item {
            RowChip("New chat", home?.providers?.let(::joinProviders), primary = true) { go(Screen.NewChat) }
        }
        status(load)
        if (home != null) {
            if (home.projects.isNotEmpty()) {
                item { Header("Projects") }
                projectRows(home.projects, go)
            }
            item { Header("Your sessions") }
            sessionRows(home.sessions.take(limit), archive = true, go = go)
            item { RowChip("Quick chats", count(home.quick, "chat", "chats")) { go(Screen.Folder(home.quickId, "Quick chat")) } }
        }
        item { RowChip("Folders", "New thread in a repo") { go(Screen.Folders) } }
        item { RowChip("Settings", "Display, voice, bridge") { SettingsPlace.top(); go(Screen.Display) } }
    }
}

/** "30 s", "2 min". */
fun span(seconds: Int) = if (seconds < 60) "$seconds s" else "${seconds / 60} min"

/** The choice after [current], going round. */
fun next(choices: List<Int>, current: Int) = choices[(choices.indexOf(current) + 1) % choices.size]

/**
 * The computer's voices: the speaking style first, then every voice. A tap picks one and reads a
 * line with it.
 */
@Composable
fun VoicesScreen(api: Api) {
    val context = LocalContext.current
    val reader = remember { Voice.reader(context, api) }
    val scope = rememberCoroutineScope()
    var info by remember { mutableStateOf<VoiceInfo?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            info = api.voices()
            reader.warm()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = e.message ?: "Can't reach the bridge"
        }
    }
    DisposableEffect(Unit) { onDispose { reader.stop() } }
    fun pick(voice: String, style: String, engine: String = "") {
        scope.launch {
            try {
                var now = api.setVoice(voice, style, engine)
                info = now
                error = null
                if (engine.isNotEmpty()) {
                    // Another model is another server: wait for it to come up before the sample.
                    reader.stop()
                    var waited = 0
                    while (now.state != "ready" && waited++ < 80) {
                        delay(3000)
                        reader.warm()
                        now = api.voices()
                        info = now
                    }
                }
                val name = now.voices.firstOrNull { it.id == now.current }?.name ?: "your voice"
                reader.stop()
                reader.say("Hi, I’m $name. Here’s how a reply sounds in the ${now.style} style.")
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
            }
        }
    }
    val now = info
    ListScreen {
        item { Header("Computer voice") }
        if (now == null) {
            item { if (error == null) CircularProgressIndicator() else Note(error.orEmpty()) }
            return@ListScreen
        }
        val failure = error
        if (failure != null) item { Note(failure) }
        if (now.engines.isNotEmpty()) {
            item { Header("Model") }
            items(now.engines, key = { "e:" + it.first }) { (id, name, about) ->
                val mine = id == now.engine
                RowChip(name, if (mine && now.state != "ready") "Starting…" else if (mine) "Current · $about" else about, primary = mine) { if (!mine) pick("", "", id) }
            }
        }
        // The small model has one voice and one way of speaking.
        if (now.engine == "flash") return@ListScreen
        item { Header("Speaking style") }
        items(now.styles, key = { "s:$it" }) { style ->
            RowChip(style.replaceFirstChar { it.uppercase() }, if (style == now.style) "Current" else null, primary = style == now.style) { pick("", style) }
        }
        item { Header("Voice") }
        items(now.voices, key = { "v:" + it.id }) { voice ->
            RowChip(voice.name, if (voice.id == now.current) "Current" else voice.style.ifEmpty { null }, primary = voice.id == now.current) { pick(voice.id, "") }
        }
    }
}

/** Work a setting starts that must not end with the screen it was started from (telling the bridge, loading a server). */
object Background : CoroutineScope by CoroutineScope(SupervisorJob() + Dispatchers.Main)

/**
 * The computer's speech server being started because dictation was just switched to it, so the first dictation
 * does not wait for it. Settings shows [starting] on the Dictation row.
 */
object SpeechWarm {
    var starting by mutableStateOf(false)
    private var job: Job? = null

    fun start(api: Api) {
        job?.cancel()
        starting = true
        job = Background.launch {
            try {
                val until = System.currentTimeMillis() + 90_000
                while (System.currentTimeMillis() < until) {
                    val server = api.speechServer()
                    if (server.optBoolean("ready") || server.optString("state") != "starting") break
                    delay(2_000)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Not reachable now: a dictation checks again, and uses the watch's if it must.
            } finally {
                starting = false
            }
        }
    }

    fun stop() {
        job?.cancel()
        starting = false
    }
}

/**
 * [choice]'s answers, one a row; the one in use stands out. A tap makes the change and marks the row tapped: the
 * screen stays, and going back lands on Settings where it was left ([SettingsPlace]).
 */
@Composable
fun ChoiceScreen(choice: Screen.Choice, go: (Screen) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableIntStateOf(-1) }
    var asked by remember { mutableIntStateOf(-1) }
    var current by remember { mutableIntStateOf(choice.current) }
    val choose: (Int) -> Unit = { i ->
        if (busy < 0) {
            busy = i
            scope.launch {
                val next = try { choice.pick(i) } finally { busy = -1 }
                if (next != null) go(next) else current = i
            }
        }
    }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val i = asked
        asked = -1
        if (granted && i >= 0) choose(i)
    }
    ListScreen {
        item { Header(choice.title) }
        choice.options.forEachIndexed { i, (name, about) ->
            item {
                val line = if (busy == i) choice.working else if (i == current) "✓ " + about.ifEmpty { "In use" } else about.ifEmpty { null }
                RowChip(name, line, primary = i == current) {
                    val need = choice.permission(i)
                    if (need != null && context.checkSelfPermission(need) != android.content.pm.PackageManager.PERMISSION_GRANTED) { asked = i; ask.launch(need) } else choose(i)
                }
            }
        }
    }
}

/**
 * [what] is not set up on the computer: a line saying so, the setup guide on the phone, and OK. Shown only when
 * a setting is switched to something that cannot work without it, so nothing closes or changes unexplained. Conversation mode itself never
 * shows it: there the watch's dictation and voice simply take over.
 */
@Composable
fun NotSetUpScreen(what: Missing, back: () -> Unit) {
    val context = LocalContext.current
    var note by remember { mutableStateOf("") }
    Column(Modifier.fillMaxSize().padding(horizontal = 18.dp), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
        Text(what.text, fontSize = 13.sp, textAlign = TextAlign.Center)
        if (note.isNotEmpty()) Text(note, fontSize = 11.sp, color = Color.Gray, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 4.dp))
        Spacer(Modifier.height(8.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            // Named for what it opens: the install steps, on the phone, where there is room to read them.
            androidx.wear.compose.material.CompactChip(
                onClick = { note = "Opening…"; SetupGuide.openOnPhone(context, what) { ok -> note = if (ok) SetupGuide.OPENED else SetupGuide.NO_PHONE } },
                label = { Text(SetupGuide.BUTTON, fontSize = 12.sp, maxLines = 1) },
            )
            androidx.wear.compose.material.CompactChip(onClick = back, label = { Text("OK", fontSize = 12.sp) }, colors = androidx.wear.compose.material.ChipDefaults.secondaryChipColors())
        }
    }
}

/** Where Settings was scrolled to, kept while a screen opened from it is in front; Home opens it at its top. */
object SettingsPlace {
    var index = 1
    var offset = 0
    fun top() { index = 1; offset = 0 }
}

/** Choose which weekly figure appears outside chats and on the tile. */
@Composable
fun WeeklyRingScreen(settings: Settings, api: Api) {
    val context = LocalContext.current
    val load = rememberLoad(api, Paths.HOME, Parse::home)
    fun choose(id: String?) {
        settings.weeklyRing = id != null
        if (id != null) settings.weeklyAccount = id
        Rings.showWeekly = settings.weeklyRing
        Rings.weeklyAccount = settings.weeklyAccount
        TileService.getUpdater(context).requestUpdate(SessionsTileService::class.java)
    }
    val selected = if (Rings.showWeekly) Rings.weeklyAccount else null
    ListScreen {
        item { Header("Weekly usage ring") }
        item { RowChip("Automatic", "Claude app account", primary = selected == "") { choose("") } }
        status(load)
        load.data?.let { home ->
            items(home.accounts, key = { it.id }) { a ->
                val provider = when {
                    a.codex -> "OpenAI"
                    a.antigravity -> "Google"
                    else -> "Claude"
                }
                val about = if (a.weekly >= 0) "$provider · ${a.weekly}%" else "$provider · No figure"
                RowChip(a.name.ifBlank { a.email.ifBlank { provider } }, if (selected == a.id) "✓ $about" else about,
                    primary = selected == a.id) { choose(a.id) }
            }
            if (!selected.isNullOrEmpty() && home.accounts.none { it.id == selected }) {
                item { Note("Selected account unavailable. The ring is hidden until it returns.") }
            }
        }
        item { RowChip("Off", "No ring", primary = selected == null) { choose(null) } }
        item { Note("This applies to Home and the tile. Chats show their own account.") }
    }
}

/** Settings. A row names what is in use; a tap opens its answers on a screen of their own ([Screen.Choice]). */
@Composable
fun DisplayScreen(settings: Settings, api: Api, go: (Screen) -> Unit) {
    val context = LocalContext.current
    val workers = rememberWorkerLimits(api)
    // What the Voice match and Computer voice rows show is asked of the bridge once, when the screen
    // opens. Kept here, above the list: a row's own state goes when it scrolls out of sight, so held
    // in the rows these were asked for again (and a note like "Not saved" lost) each time they came back.
    var match by remember { mutableStateOf<Api.VoiceMatch?>(null) }
    var note by remember { mutableStateOf("Looking…") }
    LaunchedEffect(Unit) {
        note = try { api.voiceMatch().also { match = it }.let { if (!it.enrolled) "Off · tap to record your voice" else if (it.on) "On · only your voice" else "Off" } }
        catch (e: CancellationException) { throw e } catch (e: Exception) { "Not reachable" }
    }
    var versions by remember { mutableStateOf(Versions()) }
    var versionsAsked by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try { versions = api.versions() } catch (e: CancellationException) { throw e } catch (e: Exception) { }
        versionsAsked = true
    }
    var voiceLabel by remember { mutableStateOf("Looking…") }
    var voiceHas by remember { mutableStateOf(false) }
    // What is set up on the computer (null: an older bridge, or not reachable: nothing is said then).
    var setup by remember { mutableStateOf<Api.SetupInfo?>(null) }
    LaunchedEffect(Unit) { setup = api.setup() }
    LaunchedEffect(Unit) {
        voiceLabel = try {
            val got = api.voices()
            voiceHas = got.voices.isNotEmpty()
            if (!voiceHas) "Not set up" else (got.voices.firstOrNull { it.id == got.current }?.name ?: "Default") + " · " + got.style
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            "Not reachable"
        }
    }
    val place = rememberScalingLazyListState(SettingsPlace.index, SettingsPlace.offset)
    DisposableEffect(place) {
        onDispose { SettingsPlace.index = place.centerItemIndex; SettingsPlace.offset = place.centerItemScrollOffset }
    }
    ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = place) {
        item { Header("Settings") }
        item { Header("Display") }
        item {
            RowChip("Theme", CuffThemes.current.name) { go(Screen.Themes) }
        }
        item {
            val label = when {
                !Rings.showWeekly -> "Off"
                Rings.weeklyAccount.isEmpty() -> "Automatic"
                else -> Rings.accounts.find { it.id == Rings.weeklyAccount }?.let { it.name.ifBlank { it.email } } ?: "Account unavailable"
            }
            RowChip("Weekly usage ring", label) { go(Screen.WeeklyRing) }
        }
        item {
            RowChip("Context ring", if (Rings.showContext) "On, in chats" else "Off") {
                go(Screen.Choice("Context ring", listOf("On" to "In chats", "Off" to "No ring"), if (Rings.showContext) 0 else 1) { i ->
                    settings.contextRing = i == 0
                    Rings.showContext = settings.contextRing
                    null
                })
            }
        }
        item {
            RowChip("Chat text width", TEXT_WIDTHS[Rings.textWidth].first) {
                go(Screen.Choice("Chat text width", TEXT_WIDTHS.map { it.first to "" }, Rings.textWidth) { i ->
                    settings.textWidth = i
                    Rings.textWidth = i
                    null
                })
            }
        }
        item {
            // How often the figures are asked for when nothing brings them: a chat's replies and the home list do.
            val every = settings.ringUpdates
            RowChip("Ring updates", "Every ${span(every)}") {
                go(Screen.Choice("Ring updates", RING_UPDATES.map { "Every ${span(it)}" to "" }, RING_UPDATES.indexOf(every)) { i ->
                    settings.ringUpdates = RING_UPDATES[i]
                    Rings.passiveSec = settings.ringUpdates
                    null
                })
            }
        }
        item {
            val limit = settings.homeLimit
            RowChip("Home sessions", "Up to $limit chats") {
                go(Screen.Choice("Home sessions", HOME_LIMITS.map { "$it chats" to "" }, HOME_LIMITS.indexOf(limit)) { i ->
                    settings.homeLimit = HOME_LIMITS[i]
                    null
                })
            }
        }
        item {
            val limit = settings.updatesLimit
            RowChip("Updates", "Up to $limit chats") {
                go(Screen.Choice("Updates", UPDATE_LIMITS.map { "$it chats" to "" }, UPDATE_LIMITS.indexOf(limit)) { i ->
                    settings.updatesLimit = UPDATE_LIMITS[i]
                    null
                })
            }
        }
        item { Header("Dictation") }
        item {
            // Watch (the default) or Computer, chosen on a screen of its own. Choosing the computer asks the bridge first:
            // with no speech server installed there, it says so and stays on Watch. With one, the server is started
            // now, so the first dictation does not wait for it to load.
            val onComputer = settings.computerDictation
            RowChip("Dictation", if (!onComputer) "Watch" else if (SpeechWarm.starting) "Computer · starting…" else "Computer") {
                go(Screen.Choice("Dictation", listOf("Watch" to "No setup needed", "Computer" to "Your speech server"), if (onComputer) 1 else 0, working = "Checking…") { i ->
                    if (i == 0) {
                        settings.computerDictation = false
                        SpeechWarm.stop()
                        null
                    } else if (api.setup()?.dictation == false) {
                        Screen.NotSetUp(Missing.DICTATION)
                    } else {
                        settings.computerDictation = true
                        SpeechWarm.start(api)
                        null
                    }
                })
            }
        }
        item {
            // How long you can stop to think before the transcript starts a new sentence (a part the
            // PC has finished reading). Used by the next voice message.
            val pause = settings.voicePause
            RowChip("Pause before new sentence", "${pause}s") {
                go(Screen.Choice("Pause before new sentence", VOICE_PAUSES.map { (if (it == 1) "1 second" else "$it seconds") to "" }, VOICE_PAUSES.indexOf(pause)) { i ->
                    settings.voicePause = VOICE_PAUSES[i]
                    null
                })
            }
        }
        item {
            // Stop talking this long and the voice message sends itself, without tapping Send. The
            // Send button counts down the last 3 seconds; tap it then to keep thinking.
            val auto = settings.voiceAutoSend
            RowChip("Send after a pause", if (auto > 0) "After ${auto}s of silence" else "Off") {
                go(Screen.Choice("Send after a pause", VOICE_AUTO_SENDS.map { (if (it > 0) "$it seconds" else "Off") to "" }, VOICE_AUTO_SENDS.indexOf(auto)) { i ->
                    settings.voiceAutoSend = VOICE_AUTO_SENDS[i]
                    null
                })
            }
        }
        item { Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            // Voice match: the PC keeps only your voice, so people nearby aren't written down and don't
            // hold off the silence timers. Tap: on or off (the first time, record your voice). Hold:
            // record it again.
            val scope = rememberCoroutineScope()
            val record = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
                note = if (result.resultCode == android.app.Activity.RESULT_OK) "On · voice saved" else "Not saved · tap to try again"
                if (result.resultCode == android.app.Activity.RESULT_OK) match = Api.VoiceMatch(on = true, enrolled = true)
            }
            val startRecording: () -> Unit = {
                scope.launch {
                    note = "Getting ready…"
                    try {
                        api.recordVoiceMatch()
                        record.launch(Intent(context, VoiceActivity::class.java).putExtra(VoiceActivity.EXTRA_ENROLL, true))
                    } catch (e: CancellationException) { throw e } catch (e: Exception) { note = e.message ?: "Not reachable" }
                }
            }
            RowChip("Voice match", note, onLong = { if (setup?.dictation == false) go(Screen.NotSetUp(Missing.VOICE_MATCH)) else startRecording() }) {
                if (setup?.dictation == false) { go(Screen.NotSetUp(Missing.VOICE_MATCH)); return@RowChip }
                val now = match ?: return@RowChip
                if (!now.enrolled) startRecording()
                else go(Screen.Choice("Voice match", listOf("On" to "Only your voice", "Off" to "Every voice"), if (now.on) 0 else 1) { i ->
                    try { api.setVoiceMatch(i == 0) } catch (e: CancellationException) { throw e } catch (e: Exception) { }
                    null
                })
            }
            // Strictness: how alike to your voiceprint speech must be to be kept. Looser keeps more of what you
            // say, and more of other people.
            val m = match
            if (m != null && m.enrolled && m.levels.isNotEmpty()) {
                val names = listOf("Strict", "Normal", "Loose", "Very loose")
                val at = m.levels.indexOfFirst { kotlin.math.abs(it - m.level) < 0.001 }.coerceAtLeast(0)
                RowChip("Match strictness", names.getOrElse(at) { "%.2f".format(m.level) }) {
                    go(Screen.Choice("Match strictness", m.levels.mapIndexed { i, level -> names.getOrElse(i) { "%.2f".format(level) } to "" }, at) { i ->
                        try { api.setVoiceMatchLevel(m.levels[i]) } catch (e: CancellationException) { throw e } catch (e: Exception) { }
                        null
                    })
                }
            }
        } }
        item { Header("Conversation mode") }
        item {
            // Off: the watch voice reads, and the bridge unloads its voice model and leaves it so. On, with no voice
            // server installed on the computer, says so and stays off.
            RowChip("Use computer voice", if (Voice.computer) "On" else "Off · uses watch voice") {
                go(Screen.Choice("Use computer voice", listOf("On" to "Computer reads replies", "Off" to "Watch reads replies"), if (Voice.computer) 0 else 1, working = "Checking…") { i ->
                    if (i == 0 && api.setup()?.voice == false) return@Choice Screen.NotSetUp(Missing.VOICE)
                    Voice.computer = i == 0
                    settings.computerVoice = Voice.computer
                    Voice.reader(context, api).stop()
                    // Off unloads the voice model; on only loads it when conversation mode is on.
                    Background.launch { runCatching { if (!Voice.computer) api.voice(false) else if (Voice.on) api.voice(true) } }
                    null
                })
            }
        }
        item {
            // The computer's voice and speaking style, when the bridge has its speech server.
            // Chosen (Use computer voice is on) but not set up on the computer: the tap says so.
            val missing = Voice.computer && setup?.voice == false
            RowChip("Computer voice", if (Voice.computer) voiceLabel else "Off", enabled = missing || (voiceHas && Voice.computer)) {
                go(if (missing) Screen.NotSetUp(Missing.VOICE) else Screen.Voices)
            }
        }
        item {
            // The watch's voices, numbered. Picking one reads a line in it.
            val speaker = remember { Voice.speaker(context) }
            LaunchedEffect(Unit) { speaker.warm() }
            val picked = settings.voice
            val all = if (speaker.ready) speaker.choices() else emptyList()
            val at = all.indexOfFirst { it.name == picked.ifEmpty { speaker.current } }.coerceAtLeast(0)
            val label = when {
                !speaker.ready -> "Starting…"
                all.isEmpty() -> "None found"
                else -> "${at + 1} of ${all.size}" + if (all[at].isNetworkConnectionRequired) " · online" else ""
            }
            RowChip("Watch voice", label) {
                if (all.isNotEmpty()) go(Screen.Choice("Watch voice", all.mapIndexed { i, v -> "Voice ${i + 1}" to if (v.isNetworkConnectionRequired) "Online" else "" }, at) { i ->
                    settings.voice = all[i].name
                    speaker.use(all[i].name)
                    speaker.stop()
                    speaker.say("Here’s how your replies will sound.")
                    null
                })
            }
        }
        item {
            // How long conversation mode keeps the screen lit after a touch, the crown, a reply starting to be read or the
            // microphone opening (reading, waiting and dictating alike); the system timeout to start with.
            val timeout = settings.screenTimeout
            RowChip("Screen timeout", if (timeout > 0) "Stays on for ${screenTimeoutLabel(timeout)}" else "System default") {
                go(Screen.Choice("Screen timeout", SCREEN_TIMEOUTS.map { screenTimeoutLabel(it) to "" }, SCREEN_TIMEOUTS.indexOf(timeout)) { i ->
                    settings.screenTimeout = SCREEN_TIMEOUTS[i]
                    null
                })
            }
        }
        item { Header("Notifications") }
        item {
            // A notification when Claude has answered and the chat is no longer open; the phone does the waiting.
            val on = settings.notify
            RowChip("Reply notifications", if (!on) "Off" else if (settings.viaPhone) "On · via phone" else "Requires phone connection") {
                go(Screen.Choice(
                    "Reply notifications", listOf("On" to "When a chat replies", "Off" to "None"), if (on) 0 else 1,
                    permission = { i -> if (i == 0 && android.os.Build.VERSION.SDK_INT >= 33) android.Manifest.permission.POST_NOTIFICATIONS else null },
                ) { i ->
                    settings.notify = i == 0
                    // (Notifications may just have been allowed: conversation mode's notice goes up now if something needs it.)
                    Waiting.update(context)
                    Background.launch { runCatching { api.syncPoll() } }
                    null
                })
            }
        }
        item {
            // The computer checks every minute and pushes new replies in any chat over a request the phone keeps open.
            val push = settings.push
            RowChip("Push new replies", if (push) "On · about a minute" else "Off") {
                go(Screen.Choice("Push new replies", listOf("On" to "Within about a minute", "Off" to "Backup check only"), if (push) 0 else 1) { i ->
                    settings.push = i == 0
                    Background.launch { runCatching { api.syncPoll() } }
                    null
                })
            }
        }
        item {
            // The backup: the phone asks the bridge itself this often, for what a paused push missed.
            val minutes = settings.poll
            RowChip("Backup check", if (minutes == 0) "Never" else "Every $minutes min") {
                val steps = listOf(0, 5, 15, 30, 60)
                go(Screen.Choice("Backup check", steps.map { (if (it == 0) "Never" else "Every $it min") to "" }, steps.indexOf(minutes)) { i ->
                    settings.poll = steps[i]
                    Background.launch { runCatching { api.syncPoll() } }
                    null
                })
            }
        }
        item { Header("Chats and projects") }
        item { RowChip("Archived chats", "Tap a chat to restore it") { go(Screen.Archived) } }
        item {
            // Off: project chats are read with the computer's own login only, which costs nothing.
            val fallback = settings.relayFallback
            RowChip("Haiku relay fallback", if (fallback) "On · uses Haiku turns" else "Off") {
                go(Screen.Choice("Haiku relay fallback", listOf("On" to "May use Haiku turns", "Off" to "Computer login only"), if (fallback) 0 else 1) { i ->
                    settings.relayFallback = i == 0
                    Background.launch { runCatching { api.relayFallback(i == 0) } }
                    null
                })
            }
        }
        item { Header("Background workers") }
        workerLimitRows(workers, go)
        item { Header("Bridge") }
        item { RowChip("Accounts", "Sign-ins and weekly usage") { go(Screen.Accounts) } }
        item { RowChip("Bridge setup", if (settings.viaPhone) "Through phone" else "Watch Wi-Fi / LTE") { go(Screen.Setup) } }
        item { Header("About") }
        // The version of every part: this app's own, and the phone app's and the bridge's as the bridge says them.
        item { RowChip("Watch app", AppVersion.of(context).ifEmpty { Versions.NOT_KNOWN }) {} }
        item { RowChip("Phone app", if (versionsAsked) versions.phone.ifEmpty { Versions.NOT_KNOWN } else "Looking…") {} }
        item { RowChip("Bridge", if (versionsAsked) versions.bridgeLine("Not reachable") else "Looking…") {} }
        item { RowChip("Licences", "Open-source libraries in this app") { go(Screen.Licences) } }
    }
}

/**
 * The limits on helper agents Claude starts: how many at once, and the strongest model and effort
 * one gets unless you ask Claude for more. Kept on the bridge; a tap opens a row's answers. [chat]: a chat's own
 * limits over the defaults (on its Model screen). Read with [workerLimitRows], a row per list item
 * (one tall item at the end of a list can't scroll fully into view).
 */
class WorkerLimitsState(private val api: Api, val chat: Pair<String, String>?, private val scope: CoroutineScope) {
    var w by mutableStateOf<Api.Workers?>(null)
    var own by mutableStateOf(false)
    var failed by mutableStateOf(false)

    suspend fun load() {
        try {
            if (chat == null) w = api.workers() else api.chatWorkers(chat.first, chat.second).let { w = it.first; own = it.second }
        } catch (e: CancellationException) { throw e } catch (e: Exception) { failed = true }
    }

    /** Saves [next] and waits for the bridge: for a screen of answers, which outlives the list this state belongs to. */
    suspend fun save(next: Api.Workers) {
        try {
            if (chat == null) w = api.setWorkers(next)
            else api.setChatWorkers(chat.first, chat.second, next).let { w = it.first; own = it.second }
        } catch (e: CancellationException) { throw e } catch (e: Exception) { }
    }

    fun change(next: Api.Workers?) {
        val was = w
        if (next != null) w = next
        scope.launch {
            try {
                if (chat == null) w = api.setWorkers(next!!)
                else api.setChatWorkers(chat.first, chat.second, next).let { w = it.first; own = it.second }
            } catch (e: CancellationException) { throw e } catch (e: Exception) { w = was }
        }
    }
}

@Composable
fun rememberWorkerLimits(api: Api, chat: Pair<String, String>? = null): WorkerLimitsState {
    val scope = rememberCoroutineScope()
    val state = remember { WorkerLimitsState(api, chat, scope) }
    LaunchedEffect(Unit) { state.load() }
    return state
}

fun ScalingLazyListScope.workerLimitRows(s: WorkerLimitsState, go: (Screen) -> Unit) {
    val cap = { t: String -> t.replaceFirstChar { it.uppercase() } }
    val counts = listOf(1, 2, 3, 4, 6)
    val models = listOf("haiku", "sonnet", "opus", "fable")
    val efforts = listOf("low", "medium", "high", "xhigh", "max")
    item {
        val now = s.w
        if (now == null) Note(if (s.failed) "Can't reach the bridge" else "Loading…")
        else RowChip("At once", "Up to ${now.max} running") {
            go(Screen.Choice("At once", counts.map { (if (it == 1) "1 helper" else "$it helpers") to "" }, counts.indexOf(now.max)) { i -> s.save(now.copy(max = counts[i])); null })
        }
    }
    item { s.w?.let { now -> RowChip("Strongest model", cap(now.model)) { go(Screen.Choice("Strongest model", models.map { cap(it) to "" }, models.indexOf(now.model)) { i -> s.save(now.copy(model = models[i])); null }) } } }
    item { s.w?.let { now -> RowChip("Highest effort", cap(now.effort)) { go(Screen.Choice("Highest effort", efforts.map { cap(it) to "" }, efforts.indexOf(now.effort)) { i -> s.save(now.copy(effort = efforts[i])); null }) } } }
    if (s.chat != null) item {
        if (s.w == null) return@item
        if (s.own) RowChip("Use default", "Settings › Background workers") { s.change(null) }
        else Note("Using your defaults. Changes apply only to this chat.")
    }
}

private fun gist(s: String) = s.filterNot { it.isWhitespace() }.take(60)

/**
 * A project's chat with its coordinator, oldest first, all of it from the bridge. Where the bridge
 * can read the chat (directly, or through the project's "Watch relay" thread) this is the chat
 * itself, as the Claude app shows it. Where it can't, it is what this computer has seen: what you
 * sent, what threads notified you of, and the notes and reports that passed between the
 * coordinator and its threads.
 */
fun projectChat(detail: ProjectDetail?): List<FeedEntry> {
    if (detail != null && detail.relay) {
        // Messages sent from the watch are not chat posts, so they come from the bridge's own log.
        val posted = detail.chat.filter { it.kind == FeedEntry.Kind.SENT }.map { gist(it.text) }.toSet()
        val mine = detail.feed.filter { it.kind == FeedEntry.Kind.SENT && gist(it.text) !in posted }
        return (detail.chat + mine).sortedBy { it.time }.takeLast(40)
    }
    return detail?.feed.orEmpty().sortedBy { it.time }.takeLast(40)
}

/** The thread a chat entry is about, as a chat (with its helpers row when the thread is listed). */
fun threadChat(entry: FeedEntry, detail: ProjectDetail?): Screen.Chat =
    detail?.threadList?.firstOrNull { it.id == entry.session }?.let(::chatOf)
        ?: Screen.Chat(entry.project, entry.session, entry.thread, cloud = entry.cloud)

/** How far in from the bezel the edge caps start: the width of the rings drawn outside them. */
val LocalEdgeInset = compositionLocalOf { 0.dp }

/**
 * A cap of the round screen, [depth] deep at the top or bottom: the bezel is its outer edge and a
 * straight line its inner one. Drawn over the rings, with [content] centred in it.
 */
@Composable
fun BoxScope.EdgeCap(top: Boolean, depth: Dp, color: Color, content: @Composable () -> Unit) {
    val inset = LocalEdgeInset.current
    Canvas(Modifier.fillMaxSize()) {
        val r = size.minDimension / 2 - inset.toPx()
        val half = Math.toDegrees(kotlin.math.acos(((r - depth.toPx()) / r).toDouble())).toFloat()
        drawArc(color, (if (top) 270f else 90f) - half, 2 * half, useCenter = false, topLeft = Offset(center.x - r, center.y - r), size = Size(2 * r, 2 * r))
    }
    Box(
        Modifier.align(if (top) Alignment.TopCenter else Alignment.BottomCenter)
            .padding(top = if (top) 3.dp + inset else 0.dp, bottom = if (top) 0.dp else 4.dp + inset),
        contentAlignment = Alignment.Center,
    ) { content() }
}

/**
 * The chat's model and effort in a cap at the top edge, over the rings: the model's initial and
 * five bars, as many lit as the effort level. Opens the Model screen.
 */
@Composable
fun BoxScope.ModelBadge(line: String, onClick: (() -> Unit)?, five: Int = Rings.fiveHour) {
    val levels = listOf("low", "medium", "high", "xhigh", "max", "ultra", "persistent")
    val level = levels.indexOf(line.substringAfter(" · ", line.substringAfter(" / ", ""))) + 1
    val on = MaterialTheme.colors.primary
    val off = MaterialTheme.colors.onSurface.copy(alpha = 0.25f)
    EdgeCap(top = true, depth = EDGE_DEPTH, color = EDGE_BAND) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            val label = remember(line) { badgeName(line) }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(label, maxLines = 1, fontSize = 9.sp, color = on, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.caption2)
                if (level > 0) {
                    Spacer(Modifier.width(6.dp))
                    Canvas(Modifier.size(width = 14.dp, height = 8.dp)) {
                        val bars = maxOf(5, level)
                        val w = size.width / (2 * bars - 1)
                        for (i in 0 until bars) {
                            val h = size.height * (i + 2) / (bars + 1)
                            drawRect(if (i < level) on else off, Offset(i * 2 * w, size.height - h), Size(w, h))
                        }
                    }
                }
            }
            // Plans with a five-hour limit: how much of it is used, as a thin bar along the bottom.
            if (five >= 0) {
                Spacer(Modifier.height(2.dp))
                Canvas(Modifier.size(width = 34.dp, height = 2.dp)) {
                    drawRect(off, Offset.Zero, size)
                    val used = size.width * five.coerceIn(0, 100) / 100f
                    drawRect(if (five >= 90) Color(CuffThemes.current.alert) else on, Offset.Zero, Size(used, size.height))
                }
            }
        }
    }
    // What you tap: the cap and a little below it (nothing to tap on a helper agent's chat).
    Box(
        Modifier.align(Alignment.TopCenter).size(width = 110.dp, height = EDGE_DEPTH + 10.dp + LocalEdgeInset.current)
            .then(if (onClick != null) Modifier.clickable(onClickLabel = "Model and effort", onClick = onClick) else Modifier)
            .semantics { contentDescription = line.ifEmpty { "Model" } },
    )
}

/** A labelled button in a cap at the top edge, where the model badge sits in a session chat. */
@Composable
fun BoxScope.TopCap(label: String, onClick: () -> Unit) {
    EdgeCap(top = true, depth = EDGE_DEPTH + 2.dp, color = EDGE_BAND) {
        Text(label, maxLines = 1, color = MaterialTheme.colors.primary, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.caption2)
    }
    Box(
        Modifier.align(Alignment.TopCenter).size(width = 110.dp, height = EDGE_DEPTH + 12.dp + LocalEdgeInset.current)
            .clickable(onClickLabel = label, onClick = onClick),
    )
}

/**
 * What the bottom edge button does. [voice] is null where there is no conversation mode; otherwise
 * [onLong] switches it and a [VoiceMark] shows beside the label, full strength when it is on.
 */
class EdgeAction(val label: String, val enabled: Boolean, val onClick: () -> Unit, val onLong: (() -> Unit)? = null, val voice: Boolean? = null)

/** The chat's Reply button as a cap at the bottom edge, over the rings. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun BoxScope.EdgeButton(action: EdgeAction) {
    val enabled = action.enabled
    val text = if (enabled) MaterialTheme.colors.onPrimary else MaterialTheme.colors.onSurface.copy(alpha = 0.6f)
    val haptics = LocalHapticFeedback.current
    EdgeCap(top = false, depth = EDGE_DEPTH + 4.dp, color = if (enabled) MaterialTheme.colors.primary else EDGE_BAND) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(action.label, maxLines = 1, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.caption1, color = text)
            val voice = action.voice
            if (voice != null) VoiceMark(voice, text)
        }
    }
    Box(
        Modifier.align(Alignment.BottomCenter).size(width = 110.dp, height = EDGE_DEPTH + 14.dp + LocalEdgeInset.current)
            .combinedClickable(
                onClickLabel = action.label,
                onLongClickLabel = if (action.onLong != null) "Conversation mode" else null,
                onLongClick = action.onLong?.let { long -> { haptics.performHapticFeedback(HapticFeedbackType.LongPress); long() } },
                onClick = { if (enabled) action.onClick() },
            ),
    )
}

/** How [VoiceMark] is drawn: four bars like a voice's level meter, each a share of the height. */
object VoiceMarks {
    val BARS = listOf(0.45f, 1f, 0.7f, 0.35f)

    /** The bars at full strength when conversation mode is on, dimmed when it is off. */
    fun color(base: Color, on: Boolean) = if (on) base else base.copy(alpha = 0.55f)
}

/** The sign of conversation mode beside the Reply label: four rounded bars, like the dictation screen's level meter. */
@Composable
fun VoiceMark(on: Boolean, color: Color) {
    val tint = VoiceMarks.color(color, on)
    Canvas(Modifier.size(width = 13.dp, height = 11.dp)) {
        val stroke = 2.dp.toPx()
        val gap = (size.width - stroke) / (VoiceMarks.BARS.size - 1)
        VoiceMarks.BARS.forEachIndexed { i, share ->
            // The round caps add half a stroke at each end, so the line is that much shorter.
            val half = (share * size.height - stroke).coerceAtLeast(0f) / 2
            val x = stroke / 2 + i * gap
            drawLine(tint, Offset(x, size.height / 2 - half), Offset(x, size.height / 2 + half), stroke, StrokeCap.Round)
        }
    }
}

private val EDGE_DEPTH = 17.dp

/** The edge caps' resting colour: solid, so the rings don't show through. */
private val EDGE_BAND get() = Color(CuffThemes.current.surface)

/** A button that stays at the bottom (or top) of the screen, over a scrolling list. */
@Composable
fun BoxScope.PinnedButton(label: String, enabled: Boolean = true, top: Boolean = false, primary: Boolean = true, onClick: () -> Unit) {
    val edge = if (top) Alignment.TopCenter else Alignment.BottomCenter
    val clear = Color.Transparent
    val solid = MaterialTheme.colors.background
    Box(
        Modifier.align(edge).fillMaxWidth().height(60.dp)
            .background(Brush.verticalGradient(if (top) listOf(solid, clear) else listOf(clear, solid))),
    )
    CompactChip(
        onClick = onClick,
        label = { Text(label, maxLines = 1) },
        enabled = enabled,
        colors = if (primary) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
        modifier = Modifier.align(edge).padding(vertical = 8.dp),
    )
}

/**
 * A Claude Project, laid out like the Claude app: it opens on the chat with its coordinator
 * ([projectChat]), with Reply to message it and Threads for the threads it started.
 */
@Composable
fun ProjectScreen(api: Api, project: Screen.Project, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.project(project.id), Parse::projectDetail)
    val detail = load.data
    val name = detail?.project?.name ?: project.name
    val chat = remember(detail) { projectChat(detail) }
    val otherAccount = detail?.project?.otherAccount == true
    var sending by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<String?>(null) }
    var sent by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var placed by remember { mutableStateOf(false) }
    var hotUntil by remember { mutableStateOf(System.currentTimeMillis() + 60_000) }
    var relayAsking by remember { mutableStateOf(false) }
    var relayAskedHere by remember { mutableStateOf(0L) }
    // The coordinator's question cards waiting on you (less those answered here a moment ago, until the
    // bridge no longer lists them), the one shown, and an answer being sent.
    var answered by remember { mutableStateOf(emptySet<String>()) }
    var cardStep by remember { mutableIntStateOf(0) }
    var answering by remember { mutableStateOf(false) }
    val cards = QuestionCards.open(detail?.cards.orEmpty(), answered)
    val scope = rememberCoroutineScope()
    val listState = rememberScalingLazyListState()

    val context = LocalContext.current
    val settings = remember { Settings(context) }
    val speaker = remember { Voice.reader(context, api) }
    DisposableEffect(Unit) { onDispose { speaker.stop() } }
    LaunchedEffect(Voice.on) { if (Voice.on) speaker.warm() }
    // Conversation mode: the coordinator's replies to what you just sent are read aloud, then the
    // microphone opens for your answer.
    val read = remember { LinkedHashSet<String>() }
    // What has been heard here is kept for next time (see Heard): saved on leaving.
    var primed by remember { mutableStateOf(false) }
    // (Only once the chat has loaded: left before that, nothing is known of what was heard, and
    // saving that would have the whole chat read out as new next time.)
    DisposableEffect(project.id) { onDispose { read.removeAll(speaker.pause().toSet()); if (primed) Heard.save(context, project.id, read) } }
    var voiceTurn by remember { mutableStateOf(false) }
    var voiceUntil by remember { mutableStateOf(0L) }
    var spoke by remember { mutableStateOf(false) }
    var listening by remember { mutableStateOf(false) }
    // The coordinator spoke up out of turn (a thread reported back) and that reply is being read: once it
    // has been read, the microphone opens if it asks you something (see invitesAnswer).
    var unprompted by remember { mutableStateOf(false) }
    var lastRead by remember { mutableStateOf("") }
    // (From the newest data, not the last redraw's: dimmed, the screen is hardly redrawn, and conversation mode goes on there.)
    val replyParts = { projectChat(load.latest()).filter { it.kind == FeedEntry.Kind.REPLY }.flatMap { paragraphs(it.text) } }

    // Sends [text] to the coordinator, by [via] when it goes another way (an answer to a question card).
    val deliver: (String, (suspend () -> Unit)?) -> Unit = { text, via ->
        if (Voice.on) {
            // What is already here counts as read; only what answers this message is spoken.
            speaker.stop()
            read.addAll(replyParts())
            voiceTurn = true
            unprompted = false
            voiceUntil = System.currentTimeMillis() + 15 * 60_000 // (the wait for a slow coordinator reply: the app stays in front, dimmed, for this long)
            spoke = false
            // Waiting for the answer the app stays in front, dimmed, instead of holding the screen on.
            if (!Showing.awaitingVoice) Waiting.start(context, name)
            val until = voiceUntil
            scope.launch {
                delay(15 * 60_000L + 1_000)
                if (Showing.awaitingVoice && voiceUntil == until) Waiting.stop(context)
            }
        }
        sending = true
        pending = text
        error = null
        hotUntil = System.currentTimeMillis() + 5 * 60_000
        scope.launch {
            try {
                if (via != null) via() else api.cloudSend(project.id, null, text)
                sent = true
                // A notification when the coordinator has answered and this chat isn't on screen.
                api.notifyWhenDone(project.id, project.id, name)
                load.retry()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = "Not sent: ${e.message ?: "can't reach the bridge"}"
                pending = null
                Waiting.notSent(context) // no reply is coming: no wait for one (it held for 15 minutes)
            }
            sending = false
        }
    }
    val send: (String) -> Unit = { text -> deliver(text, null) }
    val message = rememberTextInput("Message coordinator", send)
    // A tap on an option of a question card: the bridge sends the coordinator your answer; the next card shows.
    val answerCard: (DecisionCard, Int) -> Unit = { card, option ->
        answering = true
        deliver(QuestionCards.answerLine(card, option)) {
            try {
                api.answerCard(project.id, card.id, option)
                answered = answered + card.id
                cardStep = 0
            } finally {
                answering = false
            }
        }
    }
    // This chat is on screen: a reply here needs no notification, and one that brought you here is done with.
    DisposableEffect(project.id) {
        Showing.session = project.id
        DoneListener.clear(context, project.id)
        // (Unless another chat has taken the screen since: a screen drawn behind a swipe goes away after it.)
        onDispose { if (Showing.session == project.id) Showing.session = "" }
    }
    // Opened from a reply notification: conversation mode reads the replies since the message it answers. They are
    // left out of what counts as read at first, so the one place below that reads replies reads them, once,
    // whether they are in the copy held from before or come with the fresh one.
    var readOpened by remember { mutableStateOf(project.readFrom == 0L || "${project.id}:${project.readFrom}" in readFromUsed) }
    val noticeRead = { readOpened = true; readFromUsed.add("${project.id}:${project.readFrom}") }
    val hear = rememberVoiceInput(send, fallback = message) { listening = false }
    // Long-press Reply switches conversation mode (asking for notifications as it turns on: see NoticePermission).
    val switchConversation = rememberConversationSwitch(settings, speaker) { voiceTurn = false; speaker.stop() }
    val listen = { auto: Boolean -> listening = true; hear(auto) }
    // What was cut off by leaving counts as unread again, so it is read from there on coming back.
    LaunchedEffect(Showing.resumed) {
        if (!Showing.resumed) {
            read.removeAll(speaker.pause().toSet())
            if (primed) Heard.save(context, project.id, read)
            unprompted = false // away: nothing is read and the microphone stays shut
        }
    }
    // Conversation mode goes on with the screen dim, where nothing is redrawn for a minute at a time: these two
    // follow the state itself (snapshotFlow) rather than waiting for a redraw to restart an effect.
    LaunchedEffect(Unit) {
        var rebase = false // back from away: what arrived meanwhile is not read as a reply out of turn
        var away = false // leaving stopped the reading and forgot its messages
        snapshotFlow { load.latest() to Showing.resumed }.collect {
            val now = load.latest()
            if (!Showing.resumed) { rebase = true; away = true }
            // First load: what you heard here before counts as read, and in conversation mode the rest is read
            // now, then the microphone opens. A chat never opened in conversation mode starts fresh.
            if (!primed && now != null) {
                primed = true
                val heard = Heard.of(context, project.id)
                val all = replyParts()
                if (!readOpened) read.addAll(projectChat(now).filter { it.kind == FeedEntry.Kind.REPLY && it.time <= project.readFrom - 2000 }.flatMap { paragraphs(it.text) })
                else if (heard == null || !Voice.on || project.readFrom != 0L) read.addAll(all)
                else {
                    read.addAll(all.filter { Heard.key(it) in heard })
                    if (all.any { it !in read }) {
                        speaker.warm()
                        voiceTurn = true
                        voiceUntil = System.currentTimeMillis() + 15 * 60_000
                        spoke = false
                    }
                }
                // Previous can go back into the replies heard before (see Reader.before).
                speaker.before(heardReplies(projectChat(now).filter { it.kind == FeedEntry.Kind.REPLY }.map { it.text }, read))
            } else if (primed && away && Showing.resumed) {
                // Back in front: the same, before anything is read.
                away = false
                speaker.before(heardReplies(projectChat(now).filter { it.kind == FeedEntry.Kind.REPLY }.map { it.text }, read))
            }
            // A reply out of turn (none of yours is on): in conversation mode it is read, then the microphone opens
            // if it asks you something. Not read: what came in while away, or while you dictate. (The reply a
            // notification opened this for did come while away, and is read.)
            if (voiceTurn) rebase = false
            else if (primed) {
                if (!Voice.on || (rebase && readOpened)) {
                    if (read.addAll(replyParts()) && !readOpened) noticeRead()
                    if (Showing.resumed) rebase = false
                } else if (!listening && Showing.resumed) {
                    val late = replyParts().filter { read.add(it) }
                    if (late.isNotEmpty()) {
                        speaker.say(speakable(late.joinToString("\n\n")), late)
                        if (!readOpened) { noticeRead(); rebase = false }
                        lastRead = late.last()
                        unprompted = true
                    }
                }
            }
            if (!Voice.on || !voiceTurn || listening || !Showing.resumed) return@collect
            val fresh = replyParts().filter { read.add(it) }
            if (fresh.isNotEmpty()) {
                // The answer is here: the wait (and its ongoing activity) is over.
                if (Showing.awaitingVoice) Waiting.stop(context)
                speaker.say(speakable(fresh.joinToString("\n\n")), fresh)
                spoke = true
            }
        }
    }
    // The coordinator answers in one message: once it has been read, the microphone opens.
    val openMic by rememberUpdatedState { listen(true) }
    LaunchedEffect(Unit) {
        snapshotFlow { Triple(spoke, speaker.speaking, Showing.resumed) }.collectLatest {
            if (!Voice.on || !voiceTurn || !spoke || listening || !Showing.resumed) return@collectLatest
            delay(1200) // the reading takes a moment to start
            // Nothing changed meanwhile (a tap, leaving, conversation mode off, more being read): not opened late or stale.
            if (speaker.speaking || !Voice.on || !voiceTurn || listening || !Showing.resumed) return@collectLatest
            voiceTurn = false
            spoke = false
            openMic()
        }
    }
    // A reply out of turn has been read: the microphone opens if it asks you something (dimmed, with the
    // buzz, like after a reply to you). Not if the app left the front, conversation mode went off, you stopped
    // the reading, or a turn of yours began.
    LaunchedEffect(Unit) {
        snapshotFlow { unprompted to speaker.speaking }.collect { (late, speaking) ->
            if (!late || speaking) return@collect
            unprompted = false
            if (Voice.on && !voiceTurn && !listening && Showing.resumed && invitesAnswer(lastRead)) listen(true)
        }
    }
    // Reading carries on in ambient mode, dimmed (the app stays in front).
    DisposableEffect(speaker.speaking) {
        Showing.reading = speaker.speaking
        onDispose { Showing.reading = false }
    }
    // Dimmed in conversation mode the chat is drawn as a status line and the coordinator's newest words (see Dimmed),
    // following the state, not a redraw, like the effects above.
    val dimmedBy = remember { Any() }
    DisposableEffect(Unit) { onDispose { Dimmed.release(dimmedBy) } }
    // The dimmed screen's Reply does what the chat's own does in conversation mode.
    val dimReply by rememberUpdatedState {
        if (detail != null && !otherAccount && !sending) { voiceTurn = false; unprompted = false; speaker.stop(); listen(false) }
        else Dimmed.brighten(context)
    }
    LaunchedEffect(Unit) {
        snapshotFlow {
            if (!Voice.on) null
            else {
                // (From the newest data, like the chat itself.)
                val openNow = QuestionCards.open(load.latest()?.cards.orEmpty(), answered)
                val status = when {
                    listening -> "Listening"
                    speaker.speaking -> if (speaker.paused) "Paused" else "Reading"
                    sending -> "Sending"
                    voiceTurn -> "Waiting for Claude"
                    error != null -> error.orEmpty()
                    openNow.isNotEmpty() -> "Needs your answer"
                    else -> "Your turn"
                }
                // (Only a waiting question is drawn dimmed, not a reply's words.)
                val said = if (status == "Needs your answer") Dimmed.question(QuestionCards.dimmed(openNow)) else ""
                Triple(load.latest()?.project?.name ?: project.name, status, said)
            }
        }.collect { Dimmed.show(dimmedBy, it?.first.orEmpty(), it?.let { t -> t.second to t.third }) { dimReply() } }
    }
    // (Conversation mode never holds the screen on: waiting on the reply the app stays in front, dimmed, by
    // the ongoing activity, and the reply is read there.)
    DisposableEffect(Unit) { onDispose { if (Showing.awaitingVoice) Waiting.stop(context) } }

    // Have the bridge look at the chat now, then keep reading it while this screen is open:
    // often for the first minute and after a message, when an answer is expected.
    // The look happens when the screen opens and each time the app comes back to it (the watch
    // woke, or you returned from another app), at most once a minute.
    val reload by rememberUpdatedState(load.retry)
    val current by rememberUpdatedState(detail)
    val owner = LocalContext.current as? LifecycleOwner
    DisposableEffect(owner) {
        var looked = 0L
        val look = {
            if (System.currentTimeMillis() - looked > 60_000) {
                looked = System.currentTimeMillis()
                scope.launch {
                    runCatching { api.get(Paths.project(project.id) + "&refresh=1") }
                    reload()
                    // Read it every two seconds until the relay thread has looked (40 s at most).
                    for (i in 0 until 20) {
                        delay(2000)
                        if (i > 1 && current?.checking != true) break
                        reload()
                    }
                }
            }
        }
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_RESUME) look() }
        if (owner == null) look() else owner.lifecycle.addObserver(observer)
        onDispose { owner?.lifecycle?.removeObserver(observer) }
    }
    LaunchedEffect(Unit) {
        var tick = 0
        while (true) {
            delay(8000)
            owner.awaitFront() // nothing is asked for while the app is away
            if (System.currentTimeMillis() < hotUntil || ++tick % 4 == 0) load.retry()
        }
    }

    // The message being sent, until the bridge's log shows it.
    val unsent = pending?.takeIf { p -> chat.none { it.kind == FeedEntry.Kind.SENT && gist(it.text) == gist(p) } }
    val failure = error ?: load.error?.takeIf { detail == null }
    val last = 1 + chat.size + (if (unsent != null) 1 else 0) + (if (failure != null) 1 else 0)
    LaunchedEffect(chat.size, chat.lastOrNull(), unsent, cards.firstOrNull()?.id) {
        if (detail == null) return@LaunchedEffect
        if (placed) listState.animateScrollToItem(last) else listState.scrollToItem(last)
        placed = true
    }

    // The coordinator's chat is the first of two pages; the second lists the updates of other chats,
    // to switch to one (a swipe from right to left, as in a session's chat; see [ChatPages]).
    val pager = rememberPagerState { 2 }
    val ringRef = LocalChatRef.current
    val projectAccount = detail?.project?.account.orEmpty()
    val projectWeek = Rings.accounts.singleOrNull {
        projectAccount.isNotEmpty() && !it.codex && !it.antigravity && it.name == projectAccount
    }?.weekly ?: Rings.weekly
    SideEffect {
        ringRef.pages = 2
        ringRef.project = project.id
        ringRef.providerWeek = projectWeek
    }
    LaunchedEffect(pager) { snapshotFlow { pager.currentPage + pager.currentPageOffsetFraction }.collect { ringRef.position.floatValue = it } }
    BackHandler(enabled = pager.currentPage > 0) { scope.launch { pager.animateScrollToPage(0) } }
    val updatesListState = rememberScalingLazyListState()
    MarkSeen(project.id)
    ChatPages(pager, scope, updates = { ChatUpdatesPage(api, project.id, updatesListState) }, chat = {
    // (Reading: a long press anywhere on the chat opens the playback overlay, in conversation mode.)
    val buzz = LocalHapticFeedback.current
    Box(Modifier.fillMaxSize().then(if (speaker.speaking) Modifier.pointerInput(Unit) {
        detectTapGestures(onLongPress = { if (!ReadingOverlay.open && ReadingOverlay.longPress()) buzz.performHapticFeedback(HapticFeedbackType.LongPress) })
    } else Modifier)) {
        ScalingLazyColumn(modifier = Modifier.fillMaxSize(), state = listState, contentPadding = Rings.textPadding) {
            item { Header(name) }
            // (Two entries can share a time, thread and kind; the same key twice would end the app.)
            items(chat.distinctBy { "f:${it.time}:${it.session}:${it.kind}:${it.text.hashCode()}" }, key = { "f:${it.time}:${it.session}:${it.kind}:${it.text.hashCode()}" }) { entry ->
                // Hold a message to hear the chat from there on (the coordinator's replies and what
                // threads told you); a tap stops the reading.
                // (While a reply is read in conversation mode, the long press opens the playback overlay instead.)
                val hold: (() -> Unit)? = if (entry.kind == FeedEntry.Kind.SENT || entry.text.isBlank()) null else readingFirst {
                    voiceTurn = false; unprompted = false
                    speaker.pause()
                    speaker.warm()
                    val from = chat.indexOf(entry).coerceAtLeast(0)
                    // (Previous goes back from here into what comes before it in the chat.)
                    speaker.before(chat.take(from).filter { it.kind == FeedEntry.Kind.REPLY || it.kind == FeedEntry.Kind.PUSH }.takeLast(10).map { speakable(it.text) })
                    for (later in chat.drop(from)) {
                        if (later === entry || later.kind == FeedEntry.Kind.REPLY || later.kind == FeedEntry.Kind.PUSH) speaker.say(speakable(later.text))
                    }
                }
                val open: (() -> Unit)? = if (entry.session.isNotEmpty()) ({ go(threadChat(entry, detail)) }) else null
                ChatEntry(entry, onLong = hold, open = if (speaker.speaking) ({ voiceTurn = false; unprompted = false; speaker.stop() }) else open)
            }
            if (unsent != null) item { Bubble(Message(true, unsent)) }
            if (failure != null) item { Note(failure) }
            if (detail != null && !detail.relayThread && !otherAccount && project.id.startsWith("chan_")) item {
                // No Watch relay thread: model changes and Stop can't reach this project's threads.
                val askedAt = maxOf(detail.relayAsked, relayAskedHere)
                RowChip(
                    if (askedAt > 0) "Relay asked for" else "Set up relay",
                    if (askedAt > 0) "Request sent ${ago(askedAt)}" else "Switch models or stop threads",
                    enabled = !relayAsking && askedAt == 0L,
                ) {
                    relayAsking = true
                    scope.launch {
                        try { relayAskedHere = api.relaySetup(project.id) } catch (e: Exception) { error = e.message }
                        relayAsking = false
                    }
                }
            }
            // The coordinator's question cards waiting on you, one at a time, each with its options.
            questionCards(cards, cardStep, answering || sending, { cardStep = QuestionCards.next(cardStep, cards.size) }, answerCard)
            item {
                when {
                    detail == null && load.error == null -> CircularProgressIndicator()
                    sending -> Note("Sending…")
                    // Waiting on an answer to the last thing you said.
                    detail?.relay == true && (unsent != null || chat.lastOrNull()?.kind == FeedEntry.Kind.SENT) && System.currentTimeMillis() < hotUntil ->
                        Note("Waiting for the coordinator…")
                    sent && detail?.relay != true -> Note("Sent. You’ll see the reply when your phone gets a notification from Claude.")
                    detail?.checking == true -> Row(Modifier.fillMaxWidth().padding(6.dp), horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                        CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp)
                        Spacer(Modifier.size(6.dp))
                        Text("Checking for new messages…", style = MaterialTheme.typography.caption1)
                    }
                    chat.isEmpty() && detail != null -> Note("Tap Reply to message the coordinator.")
                    detail?.relay == true && detail.relayAt > 0 -> Note("Up to date · checked ${ago(detail.relayAt)}")
                    else -> Spacer(Modifier.height(8.dp))
                }
            }
        }
        // Threads sits in the cap at the top edge, where a session chat has its model badge.
        val edge = LocalChatRef.current
        SideEffect { edge.top.value = "Threads" to { go(Screen.Threads(project.id, name)) } }
        val label = if (otherAccount) "View only" else if (sending) "Sending…" else "Reply"
        val can = detail != null && !otherAccount && !sending
        SideEffect {
            edge.reply.value = EdgeAction(
                label, can,
                onClick = { voiceTurn = false; unprompted = false; speaker.stop(); if (Voice.on) listen(false) else message() },
                onLong = switchConversation,
                voice = if (otherAccount) null else Voice.on,
            )
        }
    }
    })
}

/**
 * One line of a project's chat. Yours sit on the right. The coordinator's replies and what a thread
 * notified you of show in full; the notes and reports between the coordinator and its threads are
 * cut short. A line about a thread opens that thread ([open]).
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
fun ChatEntry(entry: FeedEntry, onLong: (() -> Unit)? = null, open: (() -> Unit)?) {
    val haptics = LocalHapticFeedback.current
    val who = when (entry.kind) {
        FeedEntry.Kind.SENT -> ""
        FeedEntry.Kind.REPLY -> "Coordinator"
        FeedEntry.Kind.PUSH -> entry.thread
        FeedEntry.Kind.NOTE -> "To ${entry.thread}"
        FeedEntry.Kind.REPORT -> "From ${entry.thread}"
    }
    val background = entry.kind == FeedEntry.Kind.NOTE || entry.kind == FeedEntry.Kind.REPORT
    val message = Message(entry.kind == FeedEntry.Kind.SENT, entry.text, if (who.isEmpty()) "" else "${ago(entry.time)} · $who")
    val press = if (open == null && onLong == null) Modifier else Modifier.combinedClickable(
        onClick = { open?.invoke() },
        onLongClickLabel = if (onLong != null) "Read aloud from here" else null,
        onLongClick = onLong?.let { long -> { haptics.performHapticFeedback(HapticFeedbackType.LongPress); long() } },
    )
    Box(press) {
        Bubble(message, maxLines = if (background) 3 else Int.MAX_VALUE)
    }
}

/** "Working… · landed on main; verifying", "5m ago · 3 helpers". */
fun threadLine(t: Item): String {
    if (t.paused.isNotEmpty()) return t.paused
    val about = t.status.ifEmpty { if (t.helpers > 0) count(t.helpers, "helper", "helpers") else "" }
    return listOf(if (t.permission) PermissionPrompts.WAITING else if (t.asking) "Needs your answer" else if (t.busy) "Working…" else ago(t.updated), about).filter { it.isNotEmpty() }.joinToString(" · ")
}

/**
 * A project's threads, grouped like the Claude app's overview: Working, Idle, Resolved. Only threads
 * that ran on this computer are known here; ones idle for days sit under Older.
 */
@Composable
fun ThreadsScreen(api: Api, screen: Screen.Threads, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.project(screen.id), Parse::projectDetail)
    val detail = load.data
    var allResolved by remember { mutableStateOf(false) }
    var showOlder by remember { mutableStateOf(false) }
    ListScreen {
        item { Header(if (screen.id == Paths.OTHER_PROJECT) screen.name else "Threads") }
        status(load)
        if (detail != null) {
            val recent = System.currentTimeMillis() - 3 * 24 * 3600 * 1000L
            val all = detail.threadList
            val working = all.filter { it.busy }
            val idle = all.filter { !it.busy && !it.resolved && it.updated >= recent }
            val resolved = all.filter { !it.busy && it.resolved }
            val older = all.filter { !it.busy && !it.resolved && it.updated < recent }
            fun rows(list: List<Item>) = items(list, key = { "t:" + it.id }) { t -> RowChip(t.title, threadLine(t)) { go(chatOf(t)) } }
            if (working.isNotEmpty()) {
                item { Header("Working · ${working.size}") }
                rows(working)
            }
            if (idle.isNotEmpty()) {
                item { Header("Idle · ${idle.size}") }
                rows(idle)
            }
            if (resolved.isNotEmpty()) {
                item { Header("Resolved · ${resolved.size}") }
                rows(if (allResolved) resolved else resolved.take(5))
                if (!allResolved && resolved.size > 5) item { RowChip("Show ${resolved.size - 5} more") { allResolved = true } }
            }
            if (older.isNotEmpty()) {
                if (showOlder) {
                    item { Header("Older · ${older.size}") }
                    rows(older)
                } else {
                    item { RowChip("Show ${older.size} older", "Idle for 3+ days") { showOlder = true } }
                }
            }
            item { Note(if (all.isEmpty()) "No threads on this computer." else "Threads that ran on this computer.") }
        }
    }
}

/** A session's helper agents (read-only) and any sessions it started. */
@Composable
fun HelpersScreen(api: Api, screen: Screen.Helpers, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.helpers(screen.project, screen.session), Parse::helpers)
    val data = load.data
    ListScreen {
        item { Header("Helpers") }
        status(load)
        if (data != null) {
            if (data.sessions.isEmpty() && data.agents.isEmpty()) item { Note("No helpers yet") }
            if (data.sessions.isNotEmpty()) {
                item { Header("Sessions it started") }
                sessionRows(data.sessions, go = go)
            }
            if (data.agents.isNotEmpty()) {
                if (data.sessions.isNotEmpty()) item { Header("Agents") }
                items(data.agents, key = { "a:" + it.agent }) { a ->
                    val detail = listOf(a.kind, if (a.busy) "Working…" else ago(a.updated)).filter { it.isNotEmpty() }.joinToString(" · ")
                    RowChip(a.title, detail) { go(Screen.Chat(screen.project, screen.session, a.title, agent = a.agent)) }
                }
            }
        }
    }
}

/** Center short menus as a group. Longer account details can still scroll on smaller watches. */
@Composable
private fun ChatMenu(content: ScalingLazyListScope.() -> Unit) {
    ScalingLazyColumn(
        modifier = Modifier.fillMaxSize(),
        state = rememberScalingLazyListState(0),
        autoCentering = null,
        // Leave room below the last full-width button so its label clears the round edge.
        contentPadding = PaddingValues(start = 10.dp, end = 10.dp, top = 8.dp, bottom = 48.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
        content = content,
    )
}

@Composable
fun NewChatScreen(api: Api, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.HOME, Parse::home)
    ChatMenu {
        item { Header("New chat") }
        status(load)
        load.data?.let { home ->
            val providers = home.providers
            if (providers.isEmpty()) item { Note("Sign in to an account in bridge setup.") }
            items(providers) { provider ->
                RowChip(provider.label, count(provider.accounts(home).size, "account", "accounts")) {
                    go(Screen.Provider(provider))
                }
            }
        }
    }
}

@Composable
fun ProviderScreen(api: Api, settings: Settings, provider: ChatProvider, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.HOME, Parse::home)
    val home = load.data
    val accounts = home?.let(provider::accounts).orEmpty()
    var selected by remember(provider) { mutableStateOf(settings.selectedAccount(provider)) }
    val account = accounts.find { it.id == selected } ?: accounts.firstOrNull()
    val ref = LocalChatRef.current
    SideEffect { ref.providerWeek = account?.weekly ?: -1 }
    fun select(a: Account) {
        selected = a.id
        settings.selectAccount(provider, a.id)
    }
    ChatMenu {
        item { Header(provider.label) }
        status(load)
        if (home == null) return@ChatMenu
        if (account == null) {
            item { Note("No account signed in. Check bridge setup.") }
            return@ChatMenu
        }
        val usage = listOfNotNull(
            account.weekly.takeIf { it >= 0 }?.let { "Week $it%" },
            account.fiveHour.takeIf { it >= 0 }?.let { "5h $it%" },
        )
        item {
            Column(
                Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 12.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(listOf(account.name, account.plan).filter { it.isNotBlank() }.joinToString(" \u00b7 "),
                    style = MaterialTheme.typography.body2, textAlign = TextAlign.Center)
                if (account.email.isNotBlank()) Text(account.email, style = MaterialTheme.typography.caption2, textAlign = TextAlign.Center)
                Text(usage.joinToString(" \u00b7 ").ifEmpty { "Usage unavailable" },
                    style = MaterialTheme.typography.caption1, color = MaterialTheme.colors.primary)
            }
        }
        if (accounts.size > 1) item {
            RowChip("Switch account") { select(accounts[(accounts.indexOf(account) + 1) % accounts.size]) }
        }
        when (provider) {
            ChatProvider.OPENAI -> item {
                RowChip("Codex", primary = true) {
                    select(account)
                    go(Screen.Chat(account.id, null, account.name))
                }
            }
            ChatProvider.GOOGLE -> item {
                RowChip("Antigravity", primary = true) {
                    select(account)
                    go(Screen.Chat(account.id, null, account.name))
                }
            }
            ChatProvider.ANTHROPIC -> {
                item {
                    RowChip("Chat", "Ask Claude anything", primary = true) {
                        select(account)
                        go(Screen.Chat(home.quickId, null, "Quick chat"))
                    }
                }
                item {
                    RowChip("Claude Code", "New session in a folder") {
                        select(account)
                        go(Screen.ClaudeFolders)
                    }
                }
                if (home.sameLogins.isNotEmpty()) item {
                    Note(home.sameLogins.joinToString("; ") + ". Choose a different account in bridge setup.")
                }
            }
        }
    }
}

/** Asks before a chat is archived: it leaves the watch's lists, and Settings can bring it back. */
@Composable
fun ArchiveScreen(api: Api, screen: Screen.Archive, back: () -> Unit) {
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    ListScreen {
        item { Header("Archive chat?") }
        item { Note(screen.title) }
        error?.let { item { Note(it) } }
        item {
            RowChip("Archive", "Settings can bring it back", primary = true, enabled = !busy) {
                busy = true
                scope.launch {
                    try {
                        api.archive(screen.project, screen.session, true)
                        back()
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        error = e.message ?: "Can't reach the bridge"
                        busy = false
                    }
                }
            }
        }
        item { RowChip("Cancel", onClick = back) }
    }
}

/** The claude.ai accounts the bridge is signed in to: which one the Claude app is on, and weekly usage. A tap opens the account. */
@Composable
fun AccountsScreen(api: Api, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.HOME, Parse::home)
    ListScreen {
        item { Header("Accounts") }
        status(load)
        load.data?.let { home ->
            if (home.accounts.isEmpty()) item { Note("Add an account in bridge setup.") }
            items(home.accounts, key = { it.id }) { a ->
                // Short, so the row never gets cut: the rest is on the account's own screen.
                val summary = listOfNotNull(
                    a.weekly.takeIf { it >= 0 }?.let { "$it% week" },
                    a.fable.takeIf { it >= 0 }?.let { "Fable $it%" },
                ).joinToString(" · ").ifEmpty { a.email }
                RowChip(a.name.ifEmpty { a.email }, summary, primary = a.inApp) { go(Screen.Account(a.id, a.name.ifEmpty { a.email })) }
            }
            item { Note("Choose the default account in Settings under Weekly usage ring. Add accounts in bridge setup on your computer.") }
        }
    }
}

/** "14:30" for a time today, else "Thu 14:30"; empty when it has passed or isn't known. */
fun resetAt(millis: Long): String {
    if (millis <= System.currentTimeMillis()) return ""
    val day = java.util.Calendar.getInstance().apply { timeInMillis = millis }
    val today = java.util.Calendar.getInstance()
    val same = day.get(java.util.Calendar.YEAR) == today.get(java.util.Calendar.YEAR) && day.get(java.util.Calendar.DAY_OF_YEAR) == today.get(java.util.Calendar.DAY_OF_YEAR)
    return java.text.SimpleDateFormat(if (same) "HH:mm" else "EEE HH:mm", java.util.Locale.getDefault()).format(java.util.Date(millis))
}

/** "42% · resets Thu 14:30", with the reset left out once it has passed. */
fun usageLine(percent: Int, resets: Long): String = resetAt(resets).let { if (it.isEmpty()) "$percent%" else "$percent% · resets $it" }

/** One claude.ai account, from a tap in the list: who it is, whether the Claude app uses it, and its usage windows. */
@Composable
fun AccountScreen(api: Api, screen: Screen.Account) {
    val load = rememberLoad(api, Paths.HOME, Parse::home)
    ListScreen {
        item { Header(screen.name) }
        status(load)
        load.data?.let { home ->
            val a = home.accounts.firstOrNull { it.id == screen.id }
            if (a == null) {
                item { Note("Sign in again in bridge setup.") }
                return@ListScreen
            }
            if (a.email.isNotEmpty()) item { Fact("Email", a.email) }
            if (a.codex) {
                item { Fact("Provider", "OpenAI Codex") }
                if (a.plan.isNotEmpty()) item { Fact("Plan", a.plan) }
                if (a.workspace.isNotEmpty()) item { Fact("Workspace", a.workspace) }
            } else if (a.antigravity) {
                item { Fact("Provider", "Google Antigravity") }
                if (a.plan.isNotEmpty()) item { Fact("Plan", a.plan) }
                if (a.workspace.isNotEmpty()) item { Fact("Workspace", a.workspace) }
            } else item { Fact("Claude app", if (a.inApp) "Uses this account" else "Uses another account") }
            if (a.weekly >= 0) item { Fact("Week", usageLine(a.weekly, a.resets)) }
            if (a.fiveHour >= 0) item { Fact("5-hour window", usageLine(a.fiveHour, a.fiveResets)) }
            if (a.fable >= 0) item { Fact("Fable only, week", usageLine(a.fable, a.fableResets)) }
            if (a.weekly < 0 && a.fiveHour < 0) item { Note("Usage isn’t available yet.") }
            else if (a.at > 0) item { Fact("Checked", ago(a.at)) }
        }
    }
}

/** Chats archived from the watch or in the Claude app, newest first. A tap brings one back to its list. */
@Composable
fun ArchivedScreen(api: Api) {
    val load = rememberLoad(api, Paths.ARCHIVED, Parse::sessions)
    val scope = rememberCoroutineScope()
    val restored = remember { mutableStateListOf<String>() }
    ListScreen {
        item { Header("Archived chats") }
        status(load)
        load.data?.let { list ->
            val left = list.filter { it.id !in restored }
            if (left.isEmpty()) item { Note("No archived chats. Press and hold a chat to archive it.") }
            items(left, key = { it.id }) { s ->
                RowChip(s.title, "Archived " + ago(s.updated)) {
                    scope.launch {
                        try {
                            api.archive(s.project, s.id, false)
                            restored.add(s.id)
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun FoldersScreen(api: Api, go: (Screen) -> Unit, claudeOnly: Boolean = false) {
    val load = rememberLoad(api, Paths.PROJECTS, Parse::projects)
    ListScreen {
        item { Header("Folders") }
        status(load)
        load.data?.let { list ->
            items(list.filterNot { claudeOnly && Paths.isExternalProvider(it.id) }, key = { it.id }) { p ->
                RowChip(p.name, if (p.sessions == 1) "1 thread" else "${p.sessions} threads") { go(Screen.Folder(p.id, p.name)) }
            }
        }
    }
}

@Composable
fun FolderScreen(api: Api, folder: Screen.Folder, go: (Screen) -> Unit) {
    val load = rememberLoad(api, Paths.sessions(folder.project), Parse::sessions)
    ListScreen {
        item { Header(folder.name) }
        item { RowChip("New thread", primary = true) { go(Screen.Chat(folder.project, null, folder.name)) } }
        status(load)
        load.data?.let { list ->
            items(list, key = { it.id }) { s ->
                RowChip(s.title, ago(s.updated), onLong = { go(Screen.Archive(folder.project, s.id, s.title)) }) { go(Screen.Chat(folder.project, s.id, s.title)) }
            }
        }
    }
}

@Composable
fun ChatScreen(api: Api, chat: Screen.Chat, go: (Screen) -> Unit) {
    val codex = Paths.isCodex(chat.project)
    val antigravity = Paths.isAntigravity(chat.project)
    val external = codex || antigravity
    val assistant = Paths.assistantName(chat.project)
    var desktop by remember { mutableStateOf(false) }
    var canQueue by remember { mutableStateOf(false) }
    var queued by remember { mutableIntStateOf(0) }
    val context = androidx.compose.ui.platform.LocalContext.current
    val readOnly = chat.agent.isNotEmpty()
    // A thread's Remote Control id: from where it was opened, else as the bridge reports it.
    var cloudId by remember { mutableStateOf(chat.cloud) }
    val cloud = cloudId.isNotEmpty()
    var session by chat.activeSession
    // Back from another screen (its details, its model, a helper): the chat as last fetched shows at
    // once while it is fetched again, in place of an empty screen.
    val kept = remember { session?.let { api.cachedThread(chat.project, it, chat.agent) } }
    // Pictures that couldn't be had last time are asked for again, once, each time the chat opens.
    LaunchedEffect(Unit) { api.retryPictures() }
    var messages by remember { mutableStateOf(kept?.messages ?: emptyList()) }
    var loading by remember { mutableStateOf(session != null && kept == null) }
    val owner = context as? LifecycleOwner
    var busy by remember { mutableStateOf(false) }
    var ask by remember { mutableStateOf("") }
    // The question dialog it waits on as something to tap (null: none, or an older bridge), the one answered
    // from here a moment ago (until the chat shows it gone), and whether an answer is on its way.
    var asked by remember { mutableStateOf<PendingQuestion?>(null) }
    var answeredTool by remember { mutableStateOf("") }
    var answering by remember { mutableStateOf(false) }
    // The permission prompt it is blocked on (null: none, or an older bridge), the answer given to it from here
    // (with the prompt's id, until the chat shows it gone), and whether that answer is on its way.
    var permission by remember { mutableStateOf(kept?.permission) }
    var permitted by remember { mutableStateOf<Pair<String, PermissionPrompts.Answer>?>(null) }
    var permitting by remember { mutableStateOf(false) }
    var model by remember { mutableStateOf(kept?.model.orEmpty()) }
    var sending by remember { mutableStateOf(false) }
    var waiting by remember { mutableStateOf(false) }
    var pending by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var sends by remember { mutableIntStateOf(0) }
    var placed by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val listState = rememberScalingLazyListState()
    val ringRef = LocalChatRef.current
    val settings = remember { Settings(context) }
    val speaker = remember { Voice.reader(context, api) }
    DisposableEffect(Unit) { onDispose { speaker.stop() } }
    // Conversation mode on: have the bridge get its voice ready while you read or speak.
    LaunchedEffect(Voice.on) { if (Voice.on) speaker.warm() }
    // Conversation mode: what has been read (or was there before you spoke), whether a turn you started is
    // being read, and whether that turn has ended.
    val read = remember { LinkedHashSet<String>() } // paragraphs already read, or there before you spoke
    // Kept for next time (see Heard): leaving the chat, what was cut off counts as unheard.
    var primed by remember { mutableStateOf(false) }
    DisposableEffect(session) {
        onDispose {
            val id = session
            if (id != null) {
                read.removeAll(speaker.pause().toSet())
                // Only once the chat has loaded: left before that, nothing is known of what was heard,
                // and saving that would have the whole chat read out as new next time.
                if (primed) Heard.save(context, id, read)
            }
        }
    }
    var voiceTurn by remember { mutableStateOf(false) }
    var turnDone by remember { mutableStateOf(false) }
    var spoke by remember { mutableStateOf(false) } // something was read since the microphone last opened
    var opened by remember { mutableStateOf(false) } // the microphone has opened for this turn
    var listening by remember { mutableStateOf(false) }
    // A long-pressed message is being read, and what arrives after it is read too, until the turn ends or a tap stops it.
    var follow by remember { mutableStateOf(false) }
    // Claude replied out of turn (a helper reported back, or it spoke up on its own) and that reply is being read:
    // once it has been read, the microphone opens if it asks you something (see invitesAnswer). [lastRead] is its
    // last paragraph. [watching]: a new reply while no turn of yours is on is read; off once you stop the reading
    // or send something, until the chat is quiet again.
    var unprompted by remember { mutableStateOf(false) }
    var lastRead by remember { mutableStateOf("") }
    var touchedAt by remember { androidx.compose.runtime.mutableLongStateOf(0L) } // the last touch on the chat
    var watching by remember { mutableStateOf(true) }
    // What you sent this voice turn, and when: only what comes after it is its answer. (What was on
    // screen counts as read too, but a message sent before the chat had loaded, just after the app or
    // the bridge restarted, would otherwise have the last twenty messages read out as new.)
    var turnText by remember { mutableStateOf("") }
    var turnAt by remember { androidx.compose.runtime.mutableLongStateOf(0L) }
    var clippedPrompt by remember { mutableStateOf(kept?.clippedPrompt) }
    var prompts by remember { mutableStateOf(CodexPrompts()) }
    LaunchedEffect(Voice.on) { if (!Voice.on) prompts = prompts.closed() }
    var sentAt by remember { androidx.compose.runtime.mutableLongStateOf(0L) }
    fun answerOf(all: List<Message>, waitingForDesktop: Boolean = desktop): List<Message> {
        if (follow || turnText.isEmpty()) return all
        if (codex) return prompts.answers(all, waitingForDesktop, clippedPrompt)
        val mine = turnText.take(60)
        val i = all.indexOfLast { it.fromUser && it.text.contains(mine) }
        return if (i >= 0) all.drop(i + 1) else all.filter { it.time >= turnAt - 30_000 }
    }
    // This chat is on screen: restore its rings once and clear any reply notification.
    DisposableEffect(ringRef, session) {
        ringRef.project = chat.project
        ringRef.session = session.orEmpty()
        ringRef.readOnly = readOnly
        kept?.let { Rings.took(ringRef, it) }
        val shown = session.orEmpty()
        Showing.session = shown
        session?.let { DoneListener.clear(context, it) }
        // (Unless another chat has taken the screen since: a screen drawn behind a swipe goes away after it.)
        onDispose { if (Showing.session == shown) Showing.session = "" }
    }
    var readOpened by remember { mutableStateOf(chat.readFrom == 0L || "${chat.session}:${chat.readFrom}" in readFromUsed) }
    var stopping by remember { mutableStateOf(false) }
    // "Stopping…" until the turn has ended, or for half a minute where the stop didn't take.
    LaunchedEffect(busy, stopping) {
        if (!busy) stopping = false
        else if (stopping) { delay(30_000); stopping = false }
    }

    // Fetch the thread when opened, then keep polling while Claude works on it. After a message
    // sent through the cloud, also wait (up to 90 s) for the thread to pick it up.
    LaunchedEffect(session, sends) {
        val id = session ?: return@LaunchedEffect
        val waitUntil = if (sends > 0 && cloud) System.currentTimeMillis() + 90_000 else 0L
        var refresh = codex && sends > 0
        var opening = sends == 0
        var started = false
        val begun = System.currentTimeMillis()
        var fails = 0
        var settled = false
        var rebase = false // back from away: what arrived meanwhile is not read as a reply out of turn
        while (true) {
            // Away from the app (the watch face, another app, the screen off) nothing is asked for:
            // the phone tells the watch when the turn ends. Back here, the chat is fetched at once.
            if (owner?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.RESUMED) == false) rebase = true
            owner.awaitFront()
            var failed = false
            try {
                val beforeSend = sends
                val thread = api.thread(chat.project, id, chat.agent, fresh = refresh, revalidate = opening)
                opening = false
                // A refresh started before a resend can still carry the previous queue failure.
                if (codex && (sending || sends != beforeSend)) {
                    while (sending) delay(100)
                    continue
                }
                if (codex && staleQueueFailure(thread.queueFailedAt, sentAt)) {
                    refresh = true
                    delay(400)
                    continue
                }
                refresh = false
                messages = thread.messages
                clippedPrompt = thread.clippedPrompt
                val replies = thread.messages.filter { !it.fromUser && it.text.isNotBlank() }.map { it.text }
                Heard.markCut(replies, read)
                // First look: what you heard here before counts as read. In conversation mode, the rest is read
                // now, picking up where you left off (a chat never opened in conversation mode starts fresh).
                if (!primed) {
                    primed = true
                    val heard = Heard.of(context, id)
                    val all = replies.flatMap { paragraphs(it) }
                    if (heard == null || !Voice.on || chat.readFrom != 0L || readOnly) read.addAll(all)
                    else {
                        read.addAll(all.filter { Heard.key(it) in heard })
                        Heard.markCut(replies, read)
                        if (all.any { it !in read }) {
                            speaker.warm()
                            voiceTurn = true
                            turnText = ""
                            turnDone = false
                            spoke = false
                            opened = false
                        }
                    }
                    // Previous can go back into the replies heard before (see Reader.before). (Not the reply a
                    // notification opened this for: that one is read now.)
                    speaker.before(heardReplies(thread.messages.filter { !it.fromUser && (readOpened || it.time <= chat.readFrom) }.map { it.text }, read))
                }
                // Opened from a reply notification: conversation mode reads that reply.
                if (!readOpened) {
                    readOpened = true
                    readFromUsed.add("$id:${chat.readFrom}")
                    if (Voice.on) {
                        speaker.warm()
                        for (m in thread.messages) {
                            if (m.fromUser || m.text.isBlank() || m.time <= chat.readFrom) continue
                            read.addAll(paragraphs(m.text))
                            speaker.say(speakable(m.text))
                            // Its reply came out of turn (you were away): the microphone opens after it if it asks you something.
                            lastRead = m.text
                            unprompted = true
                        }
                    }
                }
                if (thread.queueFailed && pending != null) {
                    prompts = prompts.closed()
                    voiceTurn = false
                    pending = null
                    watching = false
                    Waiting.stop(context)
                }
                // A desktop response skipped while queuing must not become an unread
                // reply when the watch turn finishes.
                if (codex && prompts.open && !thread.desktop) {
                    for (m in prompts.before(messages, clippedPrompt)) if (!m.fromUser) read.addAll(paragraphs(m.text))
                }
                // Conversation mode reads each part of the reply as it arrives.
                if ((Voice.on && voiceTurn || follow) && !listening && Showing.resumed) {
                    for (m in answerOf(thread.messages, thread.desktop)) {
                        if (m.fromUser || m.text.isBlank()) continue
                        // By paragraph: the bridge may join or split messages as a turn goes on.
                        val fresh = paragraphs(m.text).filter { read.add(it) }
                        if (fresh.isEmpty()) continue
                        speaker.say(speakable(fresh.joinToString("\n\n")), fresh)
                        spoke = true
                        lastRead = fresh.last()
                    }
                }
                // A reply out of turn (none of yours is on): in conversation mode it is read, then the microphone
                // opens if it asks you something. Not read: what came in while away, while you dictate, or
                // after you stopped the reading (it stays on screen).
                if (voiceTurn || follow || (codex && listening && prompts.open)) rebase = false
                else if (primed) {
                    val others = thread.messages.filter { !it.fromUser && it.text.isNotBlank() }
                    if (!Voice.on || readOnly || rebase || !watching) {
                        for (m in others) read.addAll(paragraphs(m.text))
                        if (Showing.resumed) rebase = false
                    } else if (!listening && Showing.resumed) {
                        val fresh = others.flatMap { paragraphs(it.text) }.filter { read.add(it) }
                        if (fresh.isNotEmpty()) {
                            speaker.say(speakable(fresh.joinToString("\n\n")), fresh)
                            spoke = true
                            lastRead = fresh.last()
                            unprompted = true
                        }
                    }
                }
                // Quiet again: a reply out of turn is read from the next one on.
                if (!thread.busy) watching = true
                error = thread.error.ifEmpty { null }
                busy = thread.busy
                ask = thread.ask
                desktop = thread.desktop
                canQueue = thread.canQueue
                queued = thread.queued
                asked = thread.pending
                permission = thread.permission
                if (thread.model.isNotBlank()) model = thread.model
                Rings.took(ringRef, thread)
                if (cloudId.isEmpty() && thread.cloud.isNotEmpty()) cloudId = thread.cloud
                if (thread.busy) started = true
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
                failed = true
            }
            if (failed && refresh) {
                delay(1500)
                continue
            }
            // Couldn't be fetched, and Claude isn't known to be working (where it is, the next look
            // follows anyway): a few more tries, as a blip would otherwise leave the chat empty until
            // you went out and came back in.
            if (failed && !busy && !waiting && fails < 3) {
                fails++
                delay(1500L * fails)
                continue
            }
            if (!failed) fails = 0
            loading = false
            waiting = !started && System.currentTimeMillis() < waitUntil
            if (!busy && !waiting) {
                if (!settled) {
                    settled = true
                    // A reply arriving while dictating the next prompt is still unread.
                    prompts = prompts.settled(listening)
                    sending = false
                    waiting = false
                    pending = null
                    follow = false
                    // Conversation mode: the reply to what you just sent is read aloud.
                    if (voiceTurn) turnDone = true
                    // The wait for the answer ends here, if the phone's word that it ended doesn't come
                    // (see the effect on `expecting`, which only a redraw runs).
                    if (Showing.awaitingVoice) {
                        val at = sends
                        scope.launch {
                            delay(if (settings.notify && settings.viaPhone) 20_000 else 3_000)
                            if (Showing.awaitingVoice && sends == at && !busy) Waiting.stop(context)
                        }
                    }
                    TileService.getUpdater(context).requestUpdate(SessionsTileService::class.java)
                }
                // Nothing is expected: the chat is read again only when the bridge says it changed
                // (a turn started at the computer shows here too). Nothing is asked for meanwhile.
                api.threadChanged(chat.project, id, chat.agent, null)
                continue
            }
            settled = false
            // Claude is working: the bridge sends each change as it happens (see Live). Where it
            // can't, the chat is asked for as before, often just after a message went out.
            api.threadChanged(chat.project, id, chat.agent, if (sends > 0 && System.currentTimeMillis() - begun < 20_000) 800L else 2500L)
        }
    }

    // Conversation mode: a turn of yours begins with [text] (empty: an answer tapped, which is no message in the chat).
    val beginVoiceTurn: (String) -> Unit = { text ->
        // Everything already here counts as read; only what answers this message is spoken.
        speaker.stop()
        if (!codex || text.isBlank() || !prompts.open) {
            for (m in messages) if (!m.fromUser) read.addAll(paragraphs(m.text))
        }
        unprompted = false
        watching = false
        voiceTurn = true
        turnText = text.trim()
        if (codex && turnText.isNotEmpty()) prompts = prompts.add(turnText, messages, clippedPrompt)
        turnAt = System.currentTimeMillis()
        turnDone = false
        spoke = false
        opened = false
        // Waiting for the answer the app stays in front, dimmed (also from here: dimmed, the screen
        // is hardly redrawn, and the effect below that does the same waits for a redraw).
        if (!Showing.awaitingVoice) Waiting.start(context, chat.title)
    }
    val say: (String) -> Unit = { text ->
        val earlier = prompts
        val priorPending = pending
        if (Voice.on) beginVoiceTurn(text) else prompts = CodexPrompts()
        sending = true
        pending = text
        error = null
        scope.launch {
            try {
                if (cloudId.isNotEmpty()) {
                    api.cloudSend(null, cloudId, text)
                    // Queued in the thread: another message can go in while it works.
                    sending = false
                } else {
                    val result = api.send(chat.project, session, text, queue = codex && busy && canQueue)
                    sentAt = result.at
                    session = result.session
                    // The bridge has it: from here Claude is working, not the message sending.
                    busy = true
                    sending = false
                }
                sends++
                session?.let { api.notifyWhenDone(chat.project, it, chat.title) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = "Not sent: ${e.message ?: "can't reach the bridge"}"
                sending = false
                if (codex && Voice.on && earlier.open && prompts.open) {
                    prompts = earlier
                    turnText = earlier.latest?.text.orEmpty()
                    pending = priorPending
                    voiceTurn = true
                } else {
                    if (codex) { prompts = CodexPrompts(); voiceTurn = false }
                    pending = null
                    Waiting.notSent(context)
                }
            }
        }
    }
    val reply = rememberTextInput("Message $assistant", say)

    // Conversation mode: read the finished reply, then open the input for your answer. The screen stays
    // awake only while a reply is awaited or being read.
    val hear = rememberVoiceInput(say, fallback = reply) { listening = false }
    // Long-press Reply switches conversation mode (asking for notifications as it turns on: see NoticePermission).
    val switchConversation = rememberConversationSwitch(settings, speaker) { voiceTurn = false; speaker.stop() }
    val listen = { auto: Boolean -> listening = true; hear(auto) }

    // Answering the question dialog it waits on by tapping (see AnswerQuestions): the draft lives as long as
    // that one dialog, and is only made where the bridge says it can carry an answer back.
    val draft = remember(asked?.tool, asked?.answerable) { asked?.takeIf { it.answerable }?.let { AnswerDraft(it) } }
    // (Read here, not inside the list's content, so a tap redraws the list.)
    val answerStep = draft?.step ?: 0
    val answerChosen = draft?.chosen?.toList().orEmpty()
    val submitAnswer: () -> Unit = submit@{
        val d = draft
        val id = session
        if (d == null || id == null || answering || !AnswerQuestions.ready(d.chosen.toList(), d.pending.questions.size)) return@submit
        answering = true
        error = null
        // What Claude says to the answer is read aloud and told of like the reply to a message.
        if (Voice.on) beginVoiceTurn("")
        scope.launch {
            try {
                api.answerQuestion(chat.project, id, d.pending.tool, AnswerQuestions.given(d.chosen.toList()))
                answeredTool = d.pending.tool
                api.notifyWhenDone(chat.project, id, chat.title)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
                Waiting.notSent(context) // the answer didn't go: nothing else would end the wait begun for it
            }
            answering = false
        }
    }
    val answerGoOn: () -> Unit = { draft?.let { d -> if (d.last) submitAnswer() else d.step += 1 } }
    // Answering the permission prompt it is blocked on, from here (see PermissionPrompts): the same answer as the
    // notification's, which comes off the watch at once (the bridge says so too, however it was answered).
    val answerPermission: (PermissionPrompt, PermissionPrompts.Answer) -> Unit = answer@{ p, a ->
        if (permitting) return@answer
        permitting = true
        permitted = p.id to a
        error = null
        PermissionNotice.clear(context, p.id)
        // What Claude does next is read aloud and told of like the reply to a message.
        if (Voice.on) beginVoiceTurn("")
        scope.launch {
            try {
                api.answerPermission(p.id, a.allow, a.option)
                session?.let { api.notifyWhenDone(chat.project, it, chat.title) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // Answered at the computer (or it stopped waiting) first: nothing to answer here any more.
                error = if (PermissionPrompts.over(e.message)) PermissionPrompts.ANSWERED_ELSEWHERE else "Not sent: ${e.message ?: "can't reach the bridge"}"
                permitted = null
            }
            permitting = false
        }
    }
    // The prompt as this chat shows it (not in a helper's chat), and the answer given to it from here, if any.
    val prompt = permission?.takeIf { !readOnly }
    val promptAnswer = permitted?.takeIf { it.first == prompt?.id }?.second
    // "Other": said (the same voice entry as Reply, with its voice match) or typed; for a single question it is the answer.
    val useOther: (String) -> Unit = { text ->
        draft?.let { d ->
            d.set(AnswerQuestions.said(d.question, d.current(), text))
            if (AnswerQuestions.settles(d.question)) answerGoOn()
        }
    }
    val typeOther = rememberTextInput("Your answer", useOther)
    val hearOther = rememberVoiceInput(useOther, fallback = typeOther) { listening = false }
    val answerOther = {
        voiceTurn = false; unprompted = false; watching = false; follow = false; speaker.stop()
        listening = true
        hearOther(false)
    }
    // The microphone opens when the turn has ended and the reading is over (not mid-turn: more may
    // be coming). Tap Reply to speak sooner.
    // Away from the app (the watch face, another app) nothing is read aloud and the microphone
    // stays shut. Back here, what came in meanwhile is read.
    LaunchedEffect(Showing.resumed) {
        if (!Showing.resumed) {
            // What was cut off by leaving counts as unread again, so it is read from there on coming back.
            read.removeAll(speaker.pause().toSet())
            if (primed) session?.let { Heard.save(context, it, read) }
            unprompted = false // away: nothing is read and the microphone stays shut
        } else {
            // Leaving stopped the reading and forgot its messages: Previous goes back into what was heard, as on opening.
            if (primed) speaker.before(heardReplies(messages.filter { !it.fromUser }.map { it.text }, read))
            if ((Voice.on && voiceTurn || follow) && !listening) for (m in answerOf(messages)) {
                if (m.fromUser || m.text.isBlank()) continue
                val fresh = paragraphs(m.text).filter { read.add(it) }
                if (fresh.isEmpty()) continue
                speaker.say(speakable(fresh.joinToString("\n\n")), fresh)
                spoke = true
                lastRead = fresh.last()
            }
        }
    }
    // (Following the state itself, not a redraw restarting an effect: conversation mode goes on with the screen
    // dim, where nothing is redrawn for a minute at a time.)
    // The reply to your turn has been read: the microphone opens promptly (see Reopen): when the turn is reported
    // done, or after a short grace when what was read asks you something (the turn may be stuck "busy" while
    // Claude's helpers or background work go on, and the question must not wait for that). It never opens late:
    // reading that ended long ago, or a touch on the chat since, opens nothing. Following the state itself (and
    // a timer), not a redraw: conversation mode goes on with the screen dim.
    val openMic by rememberUpdatedState { listen(true) }
    LaunchedEffect(Unit) {
        var readEnd = 0L
        var wasSpeaking = false
        var wasSpoke = false
        snapshotFlow { arrayOf(turnDone, speaker.speaking, spoke, Showing.resumed).toList() }.collectLatest {
            val now = System.currentTimeMillis()
            val speaking = speaker.speaking
            if (!spoke) readEnd = 0L
            else if (speaking || wasSpeaking || !wasSpoke) readEnd = now
            wasSpeaking = speaking
            wasSpoke = spoke
            if (!Voice.on || !voiceTurn || speaking || listening || !Showing.resumed) return@collectLatest
            val off = { !Voice.on || !voiceTurn || speaker.speaking || listening || !Showing.resumed }
            val wait = Reopen.delayFor(now, readEnd, turnDone, invitesAnswer(lastRead), opened, readEnd != 0L && touchedAt > readEnd)
            if (wait < 0) {
                // Over without opening (the reading ended long ago, or you moved on): the turn is closed, not left to open late.
                if (turnDone || (readEnd != 0L && touchedAt > readEnd)) {
                    delay(300) // (reading may be about to start: a return to the front reads what was missed)
                    if (!off()) { voiceTurn = false; turnDone = false; spoke = false; readEnd = 0L }
                }
                return@collectLatest
            }
            if (wait > 0) delay(wait)
            // Nothing changed meanwhile (a new reading restarts this; a touch or leaving ends it).
            if (off() || (readEnd != 0L && touchedAt > readEnd)) return@collectLatest
            if (turnDone) { voiceTurn = false; turnDone = false }
            spoke = false
            readEnd = 0L
            opened = true
            openMic()
        }
    }
    // A reply out of turn has been read: the microphone opens if it asks you something (the same opening
    // as after a reply to you: dimmed, with the buzz). Not if the app has left the front, conversation mode went
    // off, you stopped the reading, or another turn began.
    LaunchedEffect(Unit) {
        snapshotFlow { unprompted to speaker.speaking }.collect { (late, speaking) ->
            if (!late || speaking) return@collect
            unprompted = false
            if (Voice.on && !voiceTurn && !follow && !listening && Showing.resumed && invitesAnswer(lastRead)) listen(true)
        }
    }
    // Waiting on a reply, the screen sleeps on the watch's own timeout. Conversation mode: you sent something
    // and wait for the answer, so the reply wakes the watch back into this chat to be read (see
    // DoneListener) instead of notifying.
    val expecting = busy || waiting || sending
    DisposableEffect(Unit) { onDispose { if (Showing.awaitingVoice) Waiting.stop(context) } }
    // (Conversation mode too: turned on while Claude works, the reply is awaited from then on.)
    LaunchedEffect(expecting, Voice.on) {
        if (expecting && Voice.on && !Showing.awaitingVoice) Waiting.start(context, chat.title)
        else if (!expecting && Showing.awaitingVoice) {
            // The turn is over as far as this chat can see. The phone's word that it ended (which
            // brightens a dimmed screen for the reading) gets a moment to come in; with reply
            // notifications off it never comes, and the wait would stay up, and the app in front,
            // until you left the chat.
            delay(if (settings.notify && settings.viaPhone) 20_000 else 3_000)
            if (Showing.awaitingVoice) Waiting.stop(context)
        }
    }
    // Reading aloud doesn't keep the screen lit: it dims to ambient on the watch's own timeout and the
    // reading carries on there (the app stays in front, only dimmed), saving the battery.
    val reading = speaker.speaking
    DisposableEffect(reading) {
        Showing.reading = reading
        onDispose { Showing.reading = false }
    }
    // Dimmed in conversation mode the chat is drawn as a status line and its newest words (see Dimmed). They follow
    // the state itself, not a redraw, like the effects above, and are kept ready while lit, so the first dimmed
    // frame has them; the chat itself stays composed under it.
    val dimmedBy = remember { Any() }
    DisposableEffect(Unit) { onDispose { Dimmed.release(dimmedBy) } }
    // The dimmed screen's Reply does what the chat's own does in conversation mode (when a reply can go in).
    val dimReply by rememberUpdatedState {
        if (!readOnly && !sending && !(busy && !cloud && ((external && !canQueue) || ask.isNotEmpty())) && (cloud || !loading)) {
            voiceTurn = false; unprompted = false; watching = false; follow = false; speaker.stop(); listen(false)
        } else Dimmed.brighten(context)
    }
    LaunchedEffect(Unit) {
        snapshotFlow {
            if (!Voice.on) null
            else {
                val status = when {
                    listening -> "Listening"
                    speaker.speaking -> if (speaker.paused) "Paused" else "Reading"
                    sending -> "Sending"
                    // Blocked on a permission prompt not yet answered from here. (Read from the state itself: this
                    // flow outlives the redraw that made `prompt`.)
                    !readOnly && permission != null && permitted?.first != permission?.id -> PermissionPrompts.WAITING
                    // A question that waits comes first, as in the chat itself (the turn is still "busy" on it),
                    // unless its answer is on the way.
                    ask.isNotEmpty() && !(asked != null && asked?.tool == answeredTool) -> "Needs your answer"
                    busy -> if (cloudId.isNotEmpty()) "Thread is working" else "$assistant is working"
                    waiting || (voiceTurn && !turnDone) -> "Waiting for $assistant"
                    error != null -> error.orEmpty()
                    loading -> "Loading"
                    else -> "Your turn"
                }
                // (Only a waiting question or prompt is drawn dimmed, not a reply's words.)
                val said = if (status == "Needs your answer") Dimmed.question(ask)
                    else if (status == PermissionPrompts.WAITING) permission?.let { Dimmed.question(PermissionPrompts.summary(it)) }.orEmpty() else ""
                Triple(Renamed.names[session.orEmpty()] ?: chat.title, status, said)
            }
        }.collect { Dimmed.show(dimmedBy, it?.first.orEmpty(), it?.let { t -> t.second to t.third }) { dimReply() } }
    }

    // The message being sent, until the transcript shows it.
    val unsent = pending?.takeIf { p -> messages.none { it.fromUser && it.text == p } }
    val shown = if (unsent != null) messages + Message(true, unsent) else messages
    val failure = error

    // Open at the latest message (at once: a long thread is many screens tall), then follow new ones.
    val last = 1 + (if (loading) 1 else 0) + shown.size + (if (failure != null) 1 else 0)
    LaunchedEffect(shown.size, shown.lastOrNull(), busy) {
        if (shown.isEmpty()) return@LaunchedEffect
        if (placed) listState.animateScrollToItem(last) else listState.scrollToItem(last)
        placed = true
    }
    // The next question of a dialog being answered by tapping comes in under the last message: bring it to the top.
    LaunchedEffect(answerStep) { if (answerStep > 0 && placed) listState.animateScrollToItem(last) }
    // A permission prompt that comes in while the chat is open is brought into view under the last message.
    LaunchedEffect(prompt?.id) { if (prompt != null && placed) listState.animateScrollToItem(last) }

    // The pages beside the chat: its tasks and jobs as last fetched (not for a helper's chat, nor before
    // there is a session), then the updates of the other chats; and which page is showing.
    val tasksPage = session != null && !readOnly
    val pages = if (tasksPage) 3 else 2
    val pager = rememberPagerState(initialPage = chat.page.coerceIn(0, pages - 1)) { pages }
    var taskInfo by remember { mutableStateOf<TaskInfo?>(null) }
    var taskError by remember { mutableStateOf<String?>(null) }
    val tasksListState = rememberScalingLazyListState()
    val updatesListState = rememberScalingLazyListState()
    if (!readOnly) MarkSeen(session)
    SideEffect { ringRef.pages = pages }
    LaunchedEffect(pager) { snapshotFlow { pager.currentPage + pager.currentPageOffsetFraction }.collect { ringRef.position.floatValue = it } }

    // A tap on the chat stops the reading.
    val haptics = LocalHapticFeedback.current
    // (Any touch on the chat is noted, for dictation not to open under a hand that has moved on: see Reopen.)
    val touchedNote = Modifier.pointerInput(Unit) {
        awaitPointerEventScope { while (true) { awaitPointerEvent(androidx.compose.ui.input.pointer.PointerEventPass.Initial); touchedAt = System.currentTimeMillis() } }
    }
    val quiet = (if (speaker.speaking) Modifier.pointerInput(Unit) {
        detectTapGestures(
            // (A long press opens the playback overlay, in conversation mode.)
            // (A message's long press comes first, and may already have opened it: one buzz.)
            onLongPress = { if (!ReadingOverlay.open && ReadingOverlay.longPress()) haptics.performHapticFeedback(HapticFeedbackType.LongPress) },
        ) { prompts = prompts.closed(); voiceTurn = false; unprompted = false; watching = false; follow = false; speaker.stop() }
    } else Modifier).then(touchedNote)
    // Scrolled to the top, the title stops a little above the middle, clear of the model badge
    // (by default the list stops with the item after it in the middle, which can push the title
    // under the badge when that item is a long message).
    // The offset also takes as much off the room left below the last item, so the end gets it back
    // as padding: the last message still clears Reply.
    val stopDp = (androidx.compose.ui.platform.LocalConfiguration.current.screenHeightDp * 0.2f).dp
    val topStop = with(androidx.compose.ui.platform.LocalDensity.current) { stopDp.roundToPx() }
    val side = Rings.textPadding.calculateLeftPadding(androidx.compose.ui.unit.LayoutDirection.Ltr)
    // The chat is the first of up to three pages; the page to its right shows what the chat is working
    // through (tasks and background jobs), and the last one the updates of other chats (switch to one
    // from there). A swipe from right to left opens the next, and a swipe back closes it; on the chat
    // itself a swipe to the right still goes back, as ever.
    // (Why the pager's own drag is off on the chat: see [pageFromRight].) The hardware back goes
    // from any other page to the chat first.
    BackHandler(enabled = pager.currentPage > 0) { scope.launch { pager.animateScrollToPage(0) } }
    ChatPages(pager, scope, chat = {
            Box(Modifier.fillMaxSize().then(quiet)) {
                ScalingLazyColumn(
                    modifier = Modifier.fillMaxSize(), state = listState, contentPadding = PaddingValues(start = side, end = side, bottom = stopDp),
                    autoCentering = androidx.wear.compose.foundation.lazy.AutoCenteringParams(itemIndex = 0, itemOffset = topStop),
                ) {
                    // The title: a tap opens the session's details, where it can be renamed.
                    item {
                        val title = Renamed.names[session.orEmpty()] ?: chat.title
                        val id = session
                        if (id == null || readOnly) Header(title)
                        else Box(Modifier.clickable(onClickLabel = "Details") { go(Screen.Details(chat.project, id, title)) }) { Header(title) }
                    }
                    if (loading) item { CircularProgressIndicator() }
                    items(shown.size) { n ->
                        val m = shown[n]
                        val newest = n == shown.lastIndex
                        // Long-press one of Claude's messages to hear the chat from there on; a tap stops the reading.
                        val hold = if (m.fromUser || m.text.isBlank()) Modifier else Modifier.pointerInput(n, shown.size) {
                            detectTapGestures(
                                onTap = { if (speaker.speaking) { prompts = prompts.closed(); voiceTurn = false; unprompted = false; watching = false; follow = false; speaker.stop() } },
                                onLongPress = {
                                    haptics.performHapticFeedback(HapticFeedbackType.LongPress)
                                    // (While a reply is read in conversation mode, the long press opens the playback overlay instead.)
                                    if (ReadingOverlay.longPress()) return@detectTapGestures
                                    voiceTurn = false; unprompted = false; watching = false
                                    speaker.pause()
                                    speaker.warm()
                                    // (Previous goes back from here into the replies before it in the chat.)
                                    speaker.before(shown.take(n).filter { !it.fromUser && it.text.isNotBlank() }.takeLast(10).map { speakable(it.text) })
                                    // From here on, including what Claude adds while it works (it comes in as new messages).
                                    read.clear()
                                    for (earlier in shown.take(n)) if (!earlier.fromUser) read.addAll(paragraphs(earlier.text))
                                    for (later in shown.drop(n)) {
                                        if (later.fromUser || later.text.isBlank()) continue
                                        read.addAll(paragraphs(later.text))
                                        speaker.say(speakable(later.text))
                                    }
                                    follow = busy
                                },
                            )
                        }
                        Column(hold) {
                            if (m.text.isNotEmpty() || m.cards.isEmpty()) Bubble(dated(m, assistant))
                            for (card in m.cards) {
                                // A question still waiting on you shows below, as what needs your answer.
                                if (newest && ask.isNotEmpty() && card.kind == "question") continue
                                // The newest message's buttons answer it, when a reply can go in.
                                val canReply = newest && card.kind == "next" && !readOnly && !sending && (cloud || !busy)
                                CardView(card, if (canReply) say else null, { id, v -> api.picture(id, v) }, assistant)
                            }
                        }
                    }
                    if (failure != null) item { Note(failure) }
                    // Stopped on a question the bridge can carry an answer for: its options are buttons here.
                    val tapping = draft?.takeIf { !readOnly && !sending && ask.isNotEmpty() && it.pending.tool != answeredTool }
                    if (tapping != null) {
                        answerQuestions(
                            tapping.pending, answerStep, answerChosen, answering,
                            onTap = { n ->
                                tapping.set(AnswerQuestions.tap(tapping.question, tapping.current(), n))
                                if (AnswerQuestions.settles(tapping.question)) answerGoOn()
                            },
                            onOther = answerOther,
                            onDone = answerGoOn,
                            onBack = { if (tapping.step > 0) tapping.step -= 1 },
                        )
                    }
                    // Blocked on a permission prompt: what it asks, and its answers as buttons (until one is given here).
                    if (prompt != null && promptAnswer == null) permissionPrompt(prompt, permitting) { a -> answerPermission(prompt, a) }
                    item {
                        when {
                            readOnly -> Note(if (busy) "Helper is working…" else "Helper agent · read only")
                            sending -> Note("Sending…")
                            waiting && !busy -> Note("Sent · waiting for the thread…")
                            // The prompt's answer is on its way (or in): Claude carries on in a moment.
                            promptAnswer != null -> Note(PermissionPrompts.sent(promptAnswer, permitting, assistant))
                            prompt != null -> Spacer(Modifier.height(8.dp))
                            // The answer is on its way (or in): Claude carries on in a moment.
                            ask.isNotEmpty() && asked != null && asked?.tool == answeredTool -> Note(if (answering) "Sending…" else "Answer sent")
                            tapping != null -> Spacer(Modifier.height(8.dp))
                            // Stopped on a question: it is waiting for you, and the answer goes at the computer or in the Claude app.
                            ask.isNotEmpty() -> Column {
                                Bubble(Message(false, ask, "Needs your answer"))
                                Note(
                                    when {
                                        codex -> "Answer at the computer"
                                        antigravity -> "Answer in Antigravity"
                                        else -> AnswerQuestions.ELSEWHERE
                                    },
                                )
                            }
                            // The bridge stops a chat it runs; one the Claude app runs is stopped there, through a Watch relay thread.
                            busy -> Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.fillMaxWidth()) {
                                Note(if (stopping) "Stopping…" else if (desktop && queued > 0) "Waiting for desktop" else if (cloud) "Thread is working…" else "$assistant is working…")
                                if (queued > 0) Note(if (desktop) "$queued queued" else "$queued queued. Stop clears the queue.")
                                val id = session
                                if (id != null && !stopping && (!desktop || queued > 0)) {
                                    CompactChip(
                                        onClick = {
                                            prompts = prompts.closed()
                                            val clearOnly = desktop
                                            stopping = true
                                            voiceTurn = false; unprompted = false; watching = false
                                            follow = false
                                            speaker.stop()
                                            scope.launch {
                                                try {
                                                    api.stop(chat.project, id, queueOnly = clearOnly)
                                                    if (clearOnly) {
                                                        pending = null
                                                        queued = 0
                                                        Waiting.stop(context)
                                                        stopping = false
                                                    }
                                                } catch (e: CancellationException) {
                                                    throw e
                                                } catch (e: Exception) {
                                                    error = e.message ?: "Can't reach the bridge"
                                                    stopping = false
                                                }
                                            }
                                        },
                                        label = { Text(if (desktop) "Clear queue" else "Stop") },
                                        colors = ChipDefaults.secondaryChipColors(),
                                    )
                                }
                            }
                            // Room for the last message to clear the Reply button.
                            else -> Spacer(Modifier.height(8.dp))
                        }
                    }
                }
                // Reply stays on screen wherever the thread is scrolled to. While Claude works, a message
                // still goes in: it is queued, and Claude reads it between steps (a cloud thread's too).
                // Only a question waiting on you in the Claude app holds Reply back.
                // The model badge sits at the top edge, over the rings (the root draws it above them).
                val open = session?.let { id -> { go(Screen.Model(chat.project, id, chat.title, chat.helpers)) } }
                // A helper agent's chat shows what the helper ran on, with nothing to open.
                SideEffect { ringRef.badge.value = if (readOnly) (if (model.isNotEmpty()) model to null else null) else if (open != null) model to open else null }
                if (!readOnly) {
                    val wait = busy && !cloud && (ask.isNotEmpty() || (codex && permission != null))
                    val label = if (sending) "Sending…" else if (wait) "Needs you" else if (session == null) "Message" else "Reply"
                    val can = !sending && !wait && (!external || !busy || canQueue) && (cloud || !loading)
                    SideEffect {
                        ringRef.reply.value = EdgeAction(
                            label, can,
                            // In conversation mode Reply opens the microphone straight away.
                            onClick = { voiceTurn = false; unprompted = false; watching = false; follow = false; speaker.stop(); if (Voice.on) listen(false) else reply() },
                            // Long-press switches conversation mode, and says so.
                            onLong = switchConversation,
                            voice = Voice.on,
                        )
                    }
                }
            }
    }, beside = if (!tasksPage) null else ({
        ChatTasksPage(
            api, chat.project, session.orEmpty(), busy, active = pager.currentPage == 1 || pager.targetPage == 1,
            info = taskInfo, onInfo = { taskInfo = it }, error = taskError, onError = { taskError = it }, listState = tasksListState,
            // The same view the Helpers list opens: the helper's own chat, read-only.
            onHelper = { j -> go(Screen.Chat(chat.project, session, j.text, agent = j.agent)) },
        )
    }), updates = {
        ChatUpdatesPage(api, session, updatesListState)
    })
}

/**
 * One turn. Yours sit on the right; Claude's on the left as plain text; labelled ones (the
 * coordinator's notes, what a thread posted to you or reported to the coordinator) on the left
 * in a bubble under their label.
 */
/**
 * A session's message as its chat shows it, like the chat with a coordinator: yours as they are,
 * everyone else's under a line saying when and who ("5m ago · Claude").
 */
fun dated(m: Message, defaultWho: String = "Claude"): Message {
    if (m.fromUser && m.label.isEmpty()) return m
    val who = m.label.ifEmpty { defaultWho }
    return m.copy(label = if (m.time > 0) "${ago(m.time)} · $who" else who)
}

@Composable
fun Bubble(message: Message, maxLines: Int = Int.MAX_VALUE) {
    val labelled = message.label.isNotEmpty()
    val mine = message.fromUser && !labelled
    val shape = RoundedCornerShape(12.dp)
    Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
        if (labelled) {
            Text(
                message.label,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = MaterialTheme.typography.caption2,
                color = MaterialTheme.colors.secondary,
                modifier = Modifier.padding(start = 8.dp, bottom = 2.dp),
            )
        }
        val modifier = when {
            mine -> Modifier.padding(start = 24.dp).background(MaterialTheme.colors.surface, shape).padding(8.dp)
            labelled -> Modifier.padding(end = 12.dp).background(MaterialTheme.colors.surface, shape).padding(8.dp)
            else -> Modifier.padding(horizontal = 4.dp)
        }
        // Claude's messages are Markdown; yours stay as typed, and a preview stays plain.
        if (message.text.isEmpty()) return@Column
        if (mine || maxLines != Int.MAX_VALUE) {
            Text(message.text, maxLines = maxLines, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.body2, modifier = modifier)
        } else {
            Markdown(message.text, modifier)
        }
    }
}

/**
 * Asks before pairing with the bridge an adb command (or another app) named: its address and the start
 * of the pin of its key (as the bridge's setup page shows it under Checks), never the token.
 */
@Composable
fun PairConfirmScreen(ask: Screen.PairConfirm, cancel: () -> Unit) {
    ListScreen {
        item { Header("Pair?") }
        item { Note("Pair with ${ask.link.address.hostPort}?") }
        item { Note("Does the key under Checks start with ${ask.link.pinStart}…?") }
        item { Note("Only pair if you started setup and the keys match.") }
        item { RowChip("Pair", primary = true, onClick = ask.accept) }
        item { RowChip("Cancel", onClick = cancel) }
    }
}

/**
 * Where the watch reaches the bridge. The address, token and pin are never typed here: they come only
 * from pairing (the phone app scans the code on the bridge's setup page, or the adb command it gives),
 * and this screen says which bridge the watch is paired with, or how to pair it.
 */
@Composable
fun SetupScreen(settings: Settings, go: (Screen) -> Unit, done: () -> Unit) {
    var paired by remember { mutableStateOf(settings.configured) }
    var where by remember { mutableStateOf(BridgeUrl.parse(settings.url)?.hostPort.orEmpty()) }
    val viaPhone = settings.viaPhone
    // Not paired yet: the phone app sends the address, token and pin (Paired); leave once they are in.
    val firstRun = remember { !settings.configured }
    LaunchedEffect(Paired.count) {
        if (Paired.count == 0) return@LaunchedEffect
        paired = settings.configured
        where = BridgeUrl.parse(settings.url)?.hostPort.orEmpty()
        if (firstRun && paired) done()
    }
    ListScreen {
        item { Header("Bridge setup") }
        item { Note(if (paired) "Paired with $where" else "Not paired") }
        item {
            Note(
                when {
                    settings.pairedBeforeHttps && !paired -> "Pair again to use HTTPS. In Cuff Code on your phone, scan the code from the bridge setup page."
                    !paired -> "Open Cuff Code on your phone and scan the code from the bridge setup page."
                    else -> "To switch bridges, use your phone to scan the new pairing code."
                }
            )
        }
        item {
            RowChip("Connection", if (viaPhone) "Through phone" else "Watch Wi-Fi / LTE") {
                go(Screen.Choice("Connection", listOf("Through phone" to "Use your phone’s network", "Watch Wi-Fi / LTE" to "Connect directly"), if (viaPhone) 0 else 1) { i ->
                    settings.viaPhone = i == 0
                    null
                })
            }
        }
        item { RowChip("Done", primary = true, enabled = paired, onClick = done) }
    }
}

/**
 * A session's model and effort: pick either and Apply. How a change is made depends on who runs
 * the session ([ModelInfo.how]): the bridge uses it for its own replies, and a session the Claude
 * app holds is switched there, through a Watch relay thread.
 */
@Composable
fun ModelScreen(api: Api, screen: Screen.Model, go: (Screen) -> Unit) {
    // The rings are the chat's: its account's weekly usage and its context, not the Claude app's account.
    val ringRef = LocalChatRef.current
    SideEffect {
        ringRef.project = screen.project
        ringRef.session = screen.session
    }
    val codex = Paths.isCodex(screen.project)
    val antigravity = Paths.isAntigravity(screen.project)
    val workers = if (codex || antigravity) null else rememberWorkerLimits(api, screen.project to screen.session)
    var info by remember { mutableStateOf<ModelInfo?>(null) }
    var model by remember { mutableStateOf("") }
    var effort by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var applying by remember { mutableStateOf(false) }
    // Compact: 0 not asked, 1 waiting for the confirming tap, 2 under way, 3 done.
    var compacting by remember { mutableIntStateOf(0) }
    var looks by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()

    // Read it when opened, and keep looking while a change asked of the app hasn't shown yet.
    LaunchedEffect(looks) {
        while (true) {
            try {
                val got = api.model(screen.project, screen.session)
                if (info == null) { model = got.model; effort = got.effort }
                info = got
                if (got.asked.isEmpty()) break
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = e.message ?: "Can't reach the bridge"
                break
            }
            delay(4000)
        }
    }

    // The figures the rings and the badge's bar show, as numbers.
    var usage by remember { mutableStateOf<Usage?>(null) }
    LaunchedEffect(Unit) {
        try {
            usage = api.usage(screen.project, screen.session, 60).also { Rings.took(ringRef, it) }
        } catch (e: CancellationException) { throw e } catch (_: Exception) {}
    }

    val now = info
    val fixed = now?.how == "app"
    val changed = now != null && (model != now.model || effort != now.effort)
    ListScreen {
        // The chat's name: a tap opens its details, as in the chat itself.
        item {
            val title = Renamed.names[screen.session] ?: screen.title
            Box(Modifier.clickable(onClickLabel = "Details") { go(Screen.Details(screen.project, screen.session, title)) }) { Header(title) }
        }
        usage?.let { u ->
            val parts = listOfNotNull(
                u.weekly.takeIf { it >= 0 }?.let { "Week $it%" },
                u.fiveHour.takeIf { it >= 0 }?.let { "5-hour $it%" },
                u.fable.takeIf { it >= 0 }?.let { "Fable $it%" },
                u.context.takeIf { it >= 0 }?.let { "Context $it%" },
            )
            if (parts.isNotEmpty()) item { Note(parts.joinToString(" · ")) }
        }
        if (now == null) {
            item { if (error == null) CircularProgressIndicator() else Note(error.orEmpty()) }
            return@ListScreen
        }
        item { Note(listOf(now.name, now.effort.ifEmpty { now.reportedEffort.ifEmpty { "default effort" } }).filter { it.isNotEmpty() }.joinToString(" · ").ifEmpty { "Not known yet" }) }
        if (now.asked.isNotEmpty()) item { Note("Asked for ${now.asked}. Waiting for the Claude app…") }
        if (codex && now.watchMode.isNotEmpty()) item {
            WatchPermissions(api, screen, now, !applying) { info = it }
        }
        item { Header("Model") }
        items(now.models, key = { "m:" + it.first }) { (id, name) ->
            RowChip(name, if (id == now.model) "Current" else null, primary = id == model, enabled = !fixed && !applying) {
                model = id
                if (codex || antigravity || now.effortsByModel.isNotEmpty()) effort = now.effortFor(id, effort)
            }
        }
        if (now.levels(model).isNotEmpty()) item { Header("Effort") }
        items(now.levels(model), key = { "e:$it" }) { level ->
            RowChip(level.replaceFirstChar { it.uppercase() }, if (level == now.effort) "Current" else null, primary = level == effort, enabled = !fixed && !applying) { effort = level }
        }
        val failure = error
        if (failure != null) item { Note(failure) }
        if (now.problem.isNotEmpty()) item { Note(now.problem) }
        if (changed && !fixed) {
            item {
                RowChip(if (applying) "Applying…" else "Apply", primary = true, enabled = !applying) {
                    applying = true
                    error = null
                    scope.launch {
                        try {
                            info = api.setModel(screen.project, screen.session, model, effort)
                            looks++
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            error = e.message ?: "Can't reach the bridge"
                        }
                        applying = false
                    }
                }
            }
        }
        // Its background workers' limits, over the defaults (held to them by the bridge, or by the
        // cuff-code plugin in the Claude app and terminals). The chat's helpers come first: the
        // threads and helper agents it started.
        // Compact (Claude Code's /compact): the chat so far is summed up, freeing its context. Only
        // for chats the bridge runs; a second tap confirms.
        if (now.rc || codex) {
            item { Header("Context") }
            item {
                val label = when (compacting) { 1 -> "Tap again to compact"; 2 -> "Compacting…"; 3 -> "Compacting in the chat"; else -> "Compact" }
                RowChip(label, if (compacting == 0) "Summarise to free up space" else null, primary = compacting == 1, enabled = compacting < 2) {
                    if (compacting == 0 || compacting == 3) { compacting = 1; return@RowChip }
                    compacting = 2
                    error = null
                    scope.launch {
                        compacting = try {
                            api.compact(screen.project, screen.session)
                            3
                        } catch (e: CancellationException) {
                            throw e
                        } catch (e: Exception) {
                            error = e.message ?: "Can't reach the bridge"
                            0
                        }
                    }
                }
            }
        }
        // A project's thread keeps Helpers but has no limits: its project sets the rules for helpers.
        if (workers == null) {
            if (screen.helpers > 0) {
                item { Header("Helpers") }
                item { RowChip("Helpers", count(screen.helpers, "helper", "helpers")) { go(Screen.Helpers(screen.project, screen.session, screen.title)) } }
            }
            return@ListScreen
        }
        if (screen.helpers > 0 || !now.thread) item { Header("Background workers") }
        if (screen.helpers > 0) {
            item { RowChip("Helpers", count(screen.helpers, "helper", "helpers")) { go(Screen.Helpers(screen.project, screen.session, screen.title)) } }
        }
        if (!now.thread) workerLimitRows(workers, go)
    }
}


internal fun staleQueueFailure(failedAt: Long, sentAt: Long) = failedAt > 0 && failedAt < sentAt

internal data class CodexPrompt(val text: String, val hash: String, val previous: Long?) {
    fun newer(time: Long) = previous == null || time > previous
}

// Keep the 30 visible rows plus one starting turn and up to ten queued sends.
// Closing ends carry-over, but keeps the boundaries for resuming interrupted speech.
internal data class CodexPrompts(private val active: List<CodexPrompt> = emptyList(), val open: Boolean = false) {
    val latest get() = active.lastOrNull()

    fun add(text: String, all: List<Message>, clipped: ClippedPrompt? = null): CodexPrompts {
        val clean = text.trim()
        val hash = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(
            java.security.MessageDigest.getInstance("SHA-256").digest(clean.toByteArray(Charsets.UTF_8))
        )
        val previous = all.lastOrNull { it.fromUser && it.text.trim() == clean }?.time
            ?: clipped?.takeIf { it.hash == hash }?.time
        val prompt = CodexPrompt(clean, hash, previous)
        return CodexPrompts(if (open) active.takeLast(40) + prompt else listOf(prompt), true)
    }

    fun closed() = copy(open = false)
    fun settled(listening: Boolean) = if (listening) this else closed()

    private fun answerStart(all: List<Message>, clipped: ClippedPrompt?): Int? {
        if (clipped != null && active.any { it.hash == clipped.hash && it.newer(clipped.time) }) return 0
        val index = all.indexOfFirst { row ->
            row.fromUser && active.any { it.text == row.text.trim() && it.newer(row.time) }
        }
        return if (index < 0) null else index + 1
    }

    fun before(all: List<Message>, clipped: ClippedPrompt? = null) = all.take(((answerStart(all, clipped) ?: 0) - 1).coerceAtLeast(0))

    fun answers(all: List<Message>, desktop: Boolean, clipped: ClippedPrompt? = null): List<Message> {
        if (active.isEmpty()) return all
        if (desktop) return emptyList()
        return all.drop(answerStart(all, clipped) ?: return emptyList())
    }
}

internal fun joinProviders(providers: List<ChatProvider>): String? = when (providers.size) {
    0 -> null
    1 -> providers[0].label
    else -> providers.dropLast(1).joinToString(", ") { it.label } + " or " + providers.last().label
}

internal fun badgeName(line: String): String {
    val name = line.substringBefore(" \u00b7 ").substringBefore(" / ").trim()
    val words = name.lowercase().split(Regex("[^a-z0-9]+"))
    val claude = words.firstOrNull { it in setOf("opus", "sonnet", "haiku", "fable") }
    if (claude != null) return "C\u00b7" + claude.take(2).uppercase()
    if ("orchestrator" in words) {
        val tier = words.firstOrNull { it in setOf("neon", "carbon", "helium", "hydrogen") }
        return if (tier != null) "A\u00b7O" + tier.take(1).uppercase() else "A\u00b7OR"
    }
    val gemini = words.firstOrNull { it in setOf("neon", "carbon", "helium", "hydrogen", "flash") }
    if (gemini != null) return "A\u00b7" + gemini.take(2).uppercase()
    if ("gemini" in words) {
        val tier = words.firstOrNull { it != "gemini" && !it.all(Char::isDigit) && it.isNotEmpty() }
        return "A\u00b7" + (tier ?: "ge").take(2).uppercase()
    }
    val gpt = words.firstOrNull { it in setOf("astra", "sol", "luna", "mini", "nano", "codex", "pro") }
    if (gpt != null) return "G\u00b7" + gpt.take(2).uppercase()
    return name.replaceFirst(Regex("(?i)^gpt[- ]?"), "G\u00b7").take(7).ifEmpty { "?" }
}

@Composable
private fun WatchPermissions(api: Api, chat: Screen.Model, now: ModelInfo, enabled: Boolean, update: (ModelInfo) -> Unit) {
    val scope = rememberCoroutineScope()
    var confirm by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    val edit = now.watchMode == "workspace-write"
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Header("Permissions")
        if (confirm) Note("Future watch turns can edit files in\n" + now.watchFolder)
        RowChip(if (saving) "Saving..." else if (edit) "Workspace edits" else if (confirm) "Allow edits?" else "Read only",
            if (edit) "Tap for read only" else if (confirm) "Tap again to confirm" else "Tap to allow edits",
            enabled = enabled && !saving && (edit || now.watchFolder.isNotBlank())) {
            if (!edit && !confirm) confirm = true
            else scope.launch {
                saving = true
                error = ""
                try {
                    update(api.watchMode(chat.project, chat.session, if (edit) "read-only" else "workspace-write"))
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.message ?: "Could not save" }
                finally { saving = false; confirm = false }
            }
        }
        if (error.isNotEmpty()) Note(error)
    }
}

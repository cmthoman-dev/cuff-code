package dev.cuffcode

import android.content.Context
import kotlinx.coroutines.CancellationException
import android.util.Base64
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import java.util.zip.GZIPInputStream

/** A repo folder you can start a thread in (and its sessions). */
data class Project(val id: String, val name: String, val sessions: Int)
data class Session(val id: String, val title: String, val updated: Long, val project: String = "")

/**
 * One message. [label] says who it is when it's not simply you or Claude ("Coordinator",
 * "Posted to you", …); [time] is when it was written, 0 when not known.
 */
data class Message(val fromUser: Boolean, val text: String, val label: String = "", val time: Long = 0, val cards: List<Card> = emptyList())

/** A row of a card: a task ([state] 0 pending, 1 in progress, 2 done), a question with its [options], a file. */
/** A voice of the computer's speech server; [style] is how its sample was spoken. */
class VoiceChoice(val id: String, val name: String, val style: String)

/** [voices] is empty where the bridge has no speech server. */
class VoiceInfo(
    val voices: List<VoiceChoice>,
    val current: String,
    val styles: List<String>,
    val style: String,
    /** The models that can speak: id, name and a note on each. */
    val engines: List<Triple<String, String, String>> = emptyList(),
    val engine: String = "",
    /** off, starting or ready. */
    val state: String = "",
)

/** [frames]: how long the whole reading is, in 20 ms frames, once the bridge knows (0 until then, and from an older bridge). */
class SpeechPart(val chunks: List<String>, val next: Int, val done: Boolean, val error: String = "", val frames: Int = 0)

/**
 * [image] is what to ask the bridge for when the item is a picture, empty otherwise; [v] is its version
 * (the file's change time), so a picture made again under the same name is fetched again.
 */
data class CardItem(val text: String, val state: Int = 0, val options: List<String> = emptyList(), val image: String = "", val v: String = "")

/** What the Claude app shows as a card and not as text; see [CardView] for the kinds. */
data class Card(val kind: String, val text: String, val ask: String, val actions: List<String>, val items: List<CardItem>)

/**
 * A session's model and effort. [how] says how a change is made: "bridge" (on the bridge's own
 * runs of it), "relay" (a Watch relay thread asks the Claude app) or "app" (only in the app).
 * [asked] is a change asked of the app that hasn't shown yet.
 */
data class ModelInfo(
    val model: String,
    val name: String,
    val effort: String,
    val how: String,
    val models: List<Pair<String, String>>,
    val efforts: List<String>,
    val asked: String,
    /** Why the change asked for last didn't happen, empty when there's nothing to say. */
    val problem: String = "",
    /** A Claude Project's thread: its project sets the rules for its helpers, so no worker limits. */
    val thread: Boolean = false,
    /** One of the bridge's background sessions: the watch can compact it. */
    val rc: Boolean = false,
    val effortsByModel: Map<String, List<String>> = emptyMap(),
    val watchMode: String = "",
    val reportedEffort: String = "",
    val watchFolder: String = "",
    val defaultEfforts: Map<String, String> = emptyMap(),
) {
    fun levels(id: String) = effortsByModel[id] ?: efforts
    fun effortFor(id: String, selected: String): String =
        selected.takeIf { it in levels(id) } ?: defaultEfforts[id] ?: levels(id).firstOrNull().orEmpty()
}
data class ClippedPrompt(val hash: String, val time: Long)

/**
 * [cloud] is the session's Remote Control id when the desktop app has it open. [context] is how
 * full its context window is, in percent, or -1 when the bridge can't tell.
 */
data class Thread(
    val messages: List<Message>,
    val busy: Boolean,
    val error: String,
    val cloud: String = "",
    val context: Int = -1,
    /** The question it has stopped on and is waiting for you to answer in the Claude app; empty when none. */
    val ask: String = "",
    /** "Opus 5.5 · medium", empty when not known. */
    val model: String = "",
    /** The question dialog it has stopped on, when the bridge sends it as something to tap (older ones don't). */
    val pending: PendingQuestion? = null,
    /** The permission prompt it is blocked on, to answer here (see [PermissionPrompts]); null when none, or an older bridge. */
    val permission: PermissionPrompt? = null,
    /** The rings' figures as the bridge had them when it gave the chat (its context is in [context]); null from an older bridge. */
    val usage: Usage? = null,
    val queued: Int = 0,
    val canQueue: Boolean = false,
    val desktop: Boolean = false,
    val queueFailed: Boolean = false,
    val queueFailedAt: Long = 0,
    val clippedPrompt: ClippedPrompt? = null,
)

/**
 * A permission prompt a chat is blocked on: [id] answers it (the same one its notification answers), "Allow
 * [tool]?" with the command or file in [text] and the folder in [where]. [options] are the choices the
 * prompt offers besides Allow and Deny ("Always allow …"), in the order the bridge numbers them; [more] says how many
 * more prompts of the chat wait behind this one.
 */
data class PermissionPrompt(val id: String, val tool: String, val text: String, val where: String, val options: List<PermissionOption>, val more: Int = 0)

data class PermissionOption(val label: String, val detail: String)

/**
 * The question dialog (Claude's AskUserQuestion) a session has stopped on: [tool] names the call, so an
 * answer can only reach this one; [answerable] says the bridge can carry an answer back (else it is
 * answered at the computer). Each of the [questions] has options to choose from and, for "Other", words
 * of your own.
 */
data class PendingQuestion(val tool: String, val answerable: Boolean, val questions: List<AskedQuestion>)

data class AskedQuestion(val question: String, val header: String, val multiSelect: Boolean, val options: List<AskedOption>, val allowOther: Boolean = true, val freeText: Boolean = false)

data class AskedOption(val label: String, val description: String)

/**
 * A session you can open. [threads] counts sessions it started, [helpers] its helper agents.
 * [cloud] is its Remote Control id (`cse_…`) when it's a Claude Project thread: messages to it go
 * through that, like the Claude app's, instead of resuming it locally. For a thread, [alt] is the
 * name it gave itself, [resolved] whether it finished, and [status] its one-line status.
 */
data class Item(
    val project: String,
    val id: String,
    val title: String,
    val updated: Long,
    val threads: Int,
    val helpers: Int,
    val busy: Boolean,
    val cloud: String,
    val alt: String = "",
    val resolved: Boolean = false,
    val status: String = "",
    /** Stopped mid-turn on a question for you (then it is not [busy]). */
    val asking: Boolean = false,
    /** Why it can't answer now (the Claude app is on another account), or empty. */
    val paused: String = "",
    /** Blocked on a permission prompt: "Waiting for permission" rather than working (it is [busy] too). */
    val permission: Boolean = false,
)

/** A Claude Project with threads on this computer. Its coordinator runs in the cloud. [permission]: a thread of it waits on a permission prompt. */
data class ClaudeProject(val id: String, val name: String, val threads: Int, val updated: Long, val busy: Boolean, val otherAccount: Boolean, val asking: Boolean = false, val account: String = "", val paused: String = "", val permission: Boolean = false)

/** A claude.ai account the bridge is signed in to; [weekly] as in [Home], -1 when not known. */
data class Account(val id: String, val name: String, val weekly: Int, val email: String = "", val resets: Long = 0, val inApp: Boolean = false, val fable: Int = -1,
    /** The five-hour window (-1: the plan has none) and when it and the Fable-only week reset (0: not known). */
    val fiveHour: Int = -1, val fiveResets: Long = 0, val fableResets: Long = 0,
    /** When the bridge read these figures. */
    val at: Long = 0,
    val plan: String = "", val workspace: String = "",
) {
    val codex get() = Paths.isCodex(id)
    val antigravity get() = Paths.isAntigravity(id)
}

/**
 * One line of a project's chat. SENT: you to the coordinator. REPLY: a Claude app notification from
 * the coordinator. PUSH: a thread notified you. NOTE: the coordinator to a thread. REPORT: a thread
 * to the coordinator. The last three name their thread ([thread], [project], [session], [cloud]).
 */
data class FeedEntry(val kind: Kind, val time: Long, val text: String, val thread: String, val project: String, val session: String, val cloud: String) {
    enum class Kind { NOTE, SENT, REPLY, PUSH, REPORT }
}

/**
 * A question the coordinator put to you as a card: a few options, each with what it leads to
 * ([Option.consequence]), and the one it recommends ([recommended], -1 for none). Several can wait at once.
 */
data class DecisionCard(val id: String, val question: String, val options: List<Option>, val recommended: Int, val time: Long) {
    data class Option(val label: String, val consequence: String)
}

/**
 * [chat] is the project's chat itself (SENT: you; REPLY: the coordinator), read through the
 * project's "Watch relay" thread; empty with [relay] false when the project has no such thread.
 */
data class ProjectDetail(
    val project: ClaudeProject,
    val coordinator: String,
    val threadList: List<Item>,
    val feed: List<FeedEntry>,
    val relay: Boolean = false,
    val chat: List<FeedEntry> = emptyList(),
    /** The bridge is looking at the chat for new messages right now; [relayAt] is when it last had. */
    val checking: Boolean = false,
    val relayAt: Long = 0,
    /** A Watch relay thread exists (model changes and Stop need one); [relayAsked]: when one was asked for. */
    val relayThread: Boolean = true,
    val relayAsked: Long = 0,
    /** The coordinator's question cards waiting on you, oldest first. */
    val cards: List<DecisionCard> = emptyList(),
)

/** A helper agent a thread started (Agent tool). */
data class Helper(val agent: String, val title: String, val kind: String, val updated: Long, val busy: Boolean)

data class Helpers(val sessions: List<Item>, val agents: List<Helper>)

enum class ChatProvider(val label: String) {
    ANTHROPIC("Anthropic"), OPENAI("OpenAI"), GOOGLE("Google");

    fun accounts(home: Home) = home.accounts.filter {
        when (this) {
            ANTHROPIC -> !it.codex && !it.antigravity
            OPENAI -> it.codex
            GOOGLE -> it.antigravity
        }
    }
}

/** [weekly] is the plan's weekly usage as a percentage of its limit, or -1 when not known. */
data class Home(val sessions: List<Item>, val projects: List<ClaudeProject>, val quick: Int, val quickId: String, val weekly: Int = -1, val accounts: List<Account> = emptyList(), val sameLogins: List<String> = emptyList(), val codex: Boolean = false, val antigravity: Boolean = false) {
    val providers get() = ChatProvider.entries.filter { it.accounts(this).isNotEmpty() }

    /** A missing selected account has no figure. Never present another account's usage as its own. */
    fun weeklyFor(account: String): Int = if (account.isEmpty()) weekly else accounts.find { it.id == account }?.weekly ?: -1
}

// The bridge supplies up to 40 sessions and 10 recent updates. These limits only affect display.
val HOME_LIMITS = listOf(5, 10, 15, 20, 30, 40)
val UPDATE_LIMITS = listOf(3, 5, 8, 10)

/** The choices for [Settings.voicePause]. */
val VOICE_PAUSES = listOf(1, 2, 3, 5)

/** The choices for [Settings.voiceAutoSend], in seconds; 0 is off. */
val VOICE_AUTO_SENDS = listOf(0, 5, 8, 10, 15, 20, 30)

class Settings(context: Context) {
    private val prefs = context.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    /*
     * Where the bridge is: its https address, its token and the pin of its key ([BridgeTls]), set
     * together by pairing and in no other way: a pairing link, parsed ([BridgeUrl.Link]), that the
     * phone app sends after scanning the code, or that the adb command the bridge's setup page and
     * pair.ps1 give carries. Nothing is typed on the watch.
     */

    /** The bridge's address, "https://host[:port]"; empty before pairing. */
    val url: String
        get() = prefs.getString("url", null).orEmpty()

    /** The pin of the bridge's https key, from the pairing code: requests to the bridge accept that key and no other. */
    val pin: String
        get() = prefs.getString("pin", null).orEmpty()

    /** The token is kept encrypted (see [SecretPrefs]). */
    private val secrets = SecretPrefs.of(context, "bridge")

    val token: String
        get() = secrets.get("token").orEmpty()

    /**
     * Pairing: the bridge's https address, token and pin, together, from a parsed pairing link (only
     * [BridgeUrl.Link.parse] makes one, and it takes nothing but an https address, a token and a pin).
     */
    /** Paired with exactly what [link] names already: there is nothing to ask or change. */
    fun pairedWith(link: BridgeUrl.Link): Boolean = url == link.url && pin == link.pin && token == link.token

    fun pair(link: BridgeUrl.Link) {
        val edit = prefs.edit()
        if (url != link.url || pin != link.pin) {
            ChatProvider.entries.forEach { edit.remove("newChat." + it.name) }
            edit.remove("weeklyAccount")
        }
        edit.putString("url", link.url).putString("pin", link.pin).apply()
        secrets.put("token", link.token)
    }

    fun selectedAccount(provider: ChatProvider) = prefs.getString("newChat." + provider.name, null).orEmpty()

    fun selectAccount(provider: ChatProvider, id: String) {
        prefs.edit().putString("newChat." + provider.name, id).apply()
    }

    /** Whether a token is set, without opening it: nothing waits for the keystore to find that out. */
    private fun hasToken(): Boolean = !prefs.getString("token", null).isNullOrEmpty()

    /** Seconds of quiet that end a sentence in a voice message (see [VOICE_PAUSES]). */
    var voicePause: Int
        get() = prefs.getInt("voicePause", 2).let { if (it in VOICE_PAUSES) it else 2 }
        set(value) = prefs.edit().putInt("voicePause", value).apply()

    /** Seconds of quiet, once you've said something, that send a voice message by itself; 0 is off (see [VOICE_AUTO_SENDS]). */
    var voiceAutoSend: Int
        get() = prefs.getInt("voiceAutoSend", 0).let { if (it in VOICE_AUTO_SENDS) it else 0 }
        set(value) = prefs.edit().putInt("voiceAutoSend", value).apply()

    /**
     * Conversation mode: seconds the app keeps the screen lit after a touch, a turn of the crown or new activity
     * (see [ScreenKeeper]); 0, the default, leaves it to the system timeout (see [SCREEN_TIMEOUTS]).
     */
    var screenTimeout: Int
        get() = prefs.getInt("screenTimeout", 0).let { if (it in SCREEN_TIMEOUTS) it else 0 }
        set(value) = prefs.edit().putInt("screenTimeout", value).apply()

    /** Conversation mode: replies are read aloud. */
    var speak: Boolean
        get() = prefs.getBoolean("speak", false)
        set(value) = prefs.edit().putBoolean("speak", value).apply()

    /** The reading voice picked in Display options, by the engine's name for it; empty for the best one. */
    var voice: String
        get() = prefs.getString("voice", null).orEmpty()
        set(value) = prefs.edit().putString("voice", value).apply()

    /** The computer's voice reads replies when the bridge has one; off, only the watch's own voice does. */
    /**
     * Where dictation is turned into text: the watch's own dictation (the default: it needs nothing set up), or the
     * speech server on the computer, chosen in Settings. Chosen with the server not running, a dictation still
     * starts it and waits, and uses the watch's if it cannot.
     */
    /** Whether [computerDictation] was ever decided: by you in Settings, or by [DictationUpgrade]. */
    val dictationChosen: Boolean get() = prefs.contains("computerDictation")

    var computerDictation: Boolean
        get() = prefs.getBoolean("computerDictation", false)
        set(value) = prefs.edit().putBoolean("computerDictation", value).apply()

    var computerVoice: Boolean
        get() = prefs.getBoolean("computerVoice", true)
        set(value) = prefs.edit().putBoolean("computerVoice", value).apply()

    /** The computer pushes new replies to the phone, which keeps a request open to the bridge for it. */
    var push: Boolean
        get() = prefs.getBoolean("push", true)
        set(value) = prefs.edit().putBoolean("push", value).apply()

    /** Minutes between the phone's checks for new replies in any chat; 0 is never. */
    var poll: Int
        get() = prefs.getInt("poll", 15)
        set(value) = prefs.edit().putInt("poll", value).apply()

    /** When a project's chat can't be read directly, have its Watch relay thread read it (a Haiku turn each time). */
    var relayFallback: Boolean
        get() = prefs.getBoolean("relayFallback", false)
        set(value) = prefs.edit().putBoolean("relayFallback", value).apply()

    /** Turning conversation mode on has asked for notifications before (see [NoticePermission]). */
    var noticeAsked: Boolean
        get() = prefs.getBoolean("noticeAsked", false)
        set(value) = prefs.edit().putBoolean("noticeAsked", value).apply()

    /** A notification when Claude has answered a message you sent and the chat is no longer open. */
    var notify: Boolean
        get() = prefs.getBoolean("notify", false)
        set(value) = prefs.edit().putBoolean("notify", value).apply()

    /** Route requests through the paired phone (its Wi-Fi or tunnel) instead of the watch's own network. */
    var viaPhone: Boolean
        get() = prefs.getBoolean("viaPhone", true)
        set(value) = prefs.edit().putBoolean("viaPhone", value).apply()

    /** Display: the weekly usage ring (app and tile), the context ring in chats, and chat text width. */
    var weeklyRing: Boolean
        get() = prefs.getBoolean("weeklyRing", true)
        set(value) = prefs.edit().putBoolean("weeklyRing", value).apply()
    var weeklyAccount: String
        get() = prefs.getString("weeklyAccount", null).orEmpty()
        set(value) = prefs.edit().putString("weeklyAccount", value).apply()

    var homeLimit: Int
        get() = prefs.getInt("homeLimit", 40).takeIf { it in HOME_LIMITS } ?: 40
        set(value) = prefs.edit().putInt("homeLimit", value).apply()
    var updatesLimit: Int
        get() = prefs.getInt("updatesLimit", Updates.MAX_ROWS).takeIf { it in UPDATE_LIMITS } ?: Updates.MAX_ROWS
        set(value) = prefs.edit().putInt("updatesLimit", value).apply()

    var contextRing: Boolean
        get() = prefs.getBoolean("contextRing", true)
        set(value) = prefs.edit().putBoolean("contextRing", value).apply()

    /** An index into [TEXT_WIDTHS]. */
    var textWidth: Int
        get() = prefs.getInt("textWidth", 2).coerceIn(0, TEXT_WIDTHS.lastIndex)
        set(value) = prefs.edit().putInt("textWidth", value).apply()

    /**
     * How often the rings' figures are asked for by themselves, in seconds, one of [RING_UPDATES]. A chat's own
     * replies bring them too, so this is for when nothing else does: a screen with no chat, or a chat sitting idle.
     */
    var ringUpdates: Int
        get() = prefs.getInt("ringUpdates", RING_UPDATES[0]).let { if (it in RING_UPDATES) it else RING_UPDATES[0] }
        set(value) = prefs.edit().putInt("ringUpdates", value).apply()

    /** The id of the colour scheme chosen in Settings (see [CuffThemes]); the default when none is saved or the one saved is not known. */
    var theme: String
        get() = CuffThemes.byId(prefs.getString("theme", null)).id
        set(value) = prefs.edit().putString("theme", CuffThemes.byId(value).id).apply()

    /** Paired: an https address, the pin of the bridge's key and a token. */
    val configured get() = BridgeTls.isHttps(url) && BridgeTls.isPin(pin) && hasToken()

    /** Paired before the bridge used https (a plain http address, or no pin): the watch has to be paired again. */
    val pairedBeforeHttps get() = url.isNotEmpty() && !configured
}

/** Choices for the ring update interval, in seconds: 5, 15, 30 and 60 minutes. */
val RING_UPDATES = listOf(300, 900, 1800, 3600)

/** What the rings show: weekly usage and a chat's context use, in percent; -1 when not known. */
/** Percentages, -1 where not known; [fiveHour] is -1 on plans without a five-hour window. */
data class Usage(val weekly: Int, val context: Int, val fiveHour: Int = -1, val account: String = "", val fable: Int = -1)

/** Chat text widths to choose from: a name, and the space left at each side in dp. */
val TEXT_WIDTHS = listOf("Wide" to 10, "Medium" to 14, "Narrow" to 20, "Narrowest" to 26)

object Paths {
    const val HOME = "/api/home"
    const val CODEX = "openai.codex"
    fun isCodex(project: String) = project == CODEX || project.startsWith("$CODEX.")
    const val ANTIGRAVITY = "google.antigravity"
    fun isAntigravity(project: String) = project == ANTIGRAVITY || project.startsWith("$ANTIGRAVITY.")
    fun isExternalProvider(project: String) = isCodex(project) || isAntigravity(project)
    fun assistantName(project: String) = when {
        isCodex(project) -> "Codex"
        isAntigravity(project) -> "Antigravity"
        else -> "Claude"
    }
    const val PROJECTS = "/api/projects"
    /** Chats archived from the watch or in the Claude app. */
    const val ARCHIVED = "/api/archived"
    /** The bridge's group for spawned threads whose Claude Project it can't tell. */
    const val OTHER_PROJECT = "other"
    fun project(id: String) = "/api/project?id=${enc(id)}"
    fun helpers(project: String, session: String) = "/api/helpers?project=${enc(project)}&session=${enc(session)}"
    fun sessions(project: String) = "/api/sessions?project=${enc(project)}"
    fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")
}

/**
 * What the bridge sent isn't in the shape the watch reads (a field missing or of another kind, a list
 * that holds something else). It is the watch's ordinary error: a screen shows [message] with its
 * Retry, as it does when the bridge can't be reached. Not a crash.
 */
class BadReply(cause: Throwable? = null) : Exception("Can’t read the response. Check that the app and bridge versions match.", cause)

/** Reads the bridge's answer with [read]; a field missing or of the wrong kind becomes a [BadReply]. */
inline fun <T> readReply(read: () -> T): T = try {
    read()
} catch (e: org.json.JSONException) {
    throw BadReply(e)
}

object Parse {
    fun clippedPrompt(o: JSONObject): ClippedPrompt? = o.optJSONObject("clippedPrompt")?.let {
        val hash = it.optString("hash")
        if (hash.isEmpty() || !it.has("time")) null else ClippedPrompt(hash, it.optLong("time"))
    }

    private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
    private fun JSONArray?.strings() = if (this == null) emptyList() else List(length()) { optString(it) }

    fun cards(a: JSONArray?): List<Card> = readReply {
        a?.objects().orEmpty().map { c ->
            Card(
                c.optString("kind"), c.optString("text"), c.optString("ask"), c.optJSONArray("actions").strings(),
                c.optJSONArray("items")?.objects().orEmpty().map { CardItem(it.optString("text"), it.optInt("state"), it.optJSONArray("options").strings(), it.optString("image"), it.optString("v")) },
            )
        }
    }

    fun voices(o: JSONObject) = readReply {
        VoiceInfo(
            o.optJSONArray("voices")?.objects().orEmpty().map { VoiceChoice(it.optString("id"), it.optString("name"), it.optString("style")) },
            o.optString("current"), o.optJSONArray("styles").strings(), o.optString("style"),
            o.optJSONArray("engines")?.objects().orEmpty().map { Triple(it.optString("id"), it.optString("name"), it.optString("note")) },
            o.optString("engine"), o.optString("state"),
        )
    }

    fun model(o: JSONObject): ModelInfo = readReply {
        val asked = o.optJSONObject("asked")
        ModelInfo(
            o.optString("model"), o.optString("name"), o.optString("effort"), o.optString("how"),
            o.optJSONArray("models")?.objects().orEmpty().map { it.optString("id") to it.optString("name") },
            o.optJSONArray("efforts").strings(),
            if (asked == null) "" else listOf(asked.optString("name"), asked.optString("effort")).filter { it.isNotEmpty() }.joinToString(" · "),
            o.optString("problem"),
            o.optBoolean("thread"),
            o.optBoolean("rc"),
            o.optJSONArray("models")?.objects().orEmpty().filter { it.has("efforts") }
                .associate { it.getString("id") to it.optJSONArray("efforts").strings() },
            o.optString("watchMode"),
            o.optString("reportedEffort"),
            o.optString("watchFolder"),
            o.optJSONArray("models")?.objects().orEmpty().filter { it.has("defaultEffort") }
                .associate { it.getString("id") to it.optString("defaultEffort") },
        )
    }

    private fun item(o: JSONObject) = Item(
        o.getString("project"), o.getString("id"), o.getString("title"), o.getLong("updated"),
        o.optInt("threads"), o.optInt("helpers"), o.optBoolean("busy"), o.optString("cloud"),
        o.optString("alt"), o.optBoolean("resolved"), o.optString("status"), o.optBoolean("asking"), o.optString("paused"),
        o.optBoolean("permission"),
    )

    private fun project(o: JSONObject) = ClaudeProject(
        o.getString("id"), o.getString("name"), o.optInt("threads"), o.optLong("updated"), o.optBoolean("busy"), o.optBoolean("otherAccount"), o.optBoolean("asking"), o.optString("account"), o.optString("paused"),
        o.optBoolean("permission"),
    )

    /** The permission prompt a chat is blocked on (null when none, or in a shape this app can't answer). */
    fun permission(o: JSONObject?): PermissionPrompt? {
        if (o == null) return null
        val id = o.optString("id")
        if (id.isEmpty()) return null
        return PermissionPrompt(
            id, o.optString("tool").ifEmpty { "this" }, o.optString("text"), o.optString("where"),
            o.optJSONArray("options")?.objects().orEmpty().map { PermissionOption(it.optString("label"), it.optString("detail")) }
                .takeWhile { it.label.isNotEmpty() },
            o.optInt("more"),
        )
    }

    fun home(o: JSONObject): Home = readReply { homeOf(o) }

    private fun homeOf(o: JSONObject) = Home(
        o.getJSONArray("sessions").objects().map(::item),
        o.optJSONArray("projects")?.objects().orEmpty().map(::project),
        o.optInt("quick"),
        o.getString("quickId"),
        o.optJSONObject("usage")?.optInt("weekly", -1) ?: -1,
        o.optJSONArray("accounts")?.objects().orEmpty().map {
            val u = it.optJSONObject("usage")
            // The Fable-only weekly figure (-1 when the plan has none); past its own reset it starts again at 0.
            val fable = u?.optInt("fable", -1) ?: -1
            val fableResets = u?.optLong("fableResets") ?: 0
            val five = u?.optInt("fiveHour", -1) ?: -1
            val fiveResets = u?.optLong("fiveResets") ?: 0
            val now = System.currentTimeMillis()
            Account(it.getString("id"), it.optString("name"), u?.optInt("weekly", -1) ?: -1, it.optString("email"), u?.optLong("resets") ?: 0, it.optBoolean("app"),
                if (fable >= 0 && fableResets in 1 until now) 0 else fable,
                if (five >= 0 && fiveResets in 1 until now) 0 else five, fiveResets, fableResets, u?.optLong("at") ?: 0,
                it.optString("plan"), it.optString("workspace"))
        },
        o.optJSONArray("sameLogins")?.objects().orEmpty().map { it.optString("name") + " is on the same account as " + it.optString("of") },
        o.optBoolean("codex"),
        o.optBoolean("antigravity"),
    )

    private fun entry(o: JSONObject): FeedEntry {
        val kind = when (o.getString("kind")) {
            "sent" -> FeedEntry.Kind.SENT
            "reply" -> FeedEntry.Kind.REPLY
            "push" -> FeedEntry.Kind.PUSH
            "report" -> FeedEntry.Kind.REPORT
            else -> FeedEntry.Kind.NOTE
        }
        return FeedEntry(kind, o.getLong("time"), o.getString("text"), o.optString("thread"), o.optString("project"), o.optString("id"), o.optString("cloud"))
    }

    fun projectDetail(o: JSONObject): ProjectDetail = readReply { projectDetailOf(o) }

    private fun projectDetailOf(o: JSONObject) = ProjectDetail(
        project(o),
        o.optString("coordinator"),
        o.getJSONArray("threadList").objects().map(::item),
        o.getJSONArray("feed").objects().map(::entry),
        o.optBoolean("relay"),
        o.optJSONArray("chat")?.objects().orEmpty().map(::entry),
        o.optBoolean("checking"),
        o.optLong("relayAt"),
        o.optBoolean("relayThread", true),
        o.optLong("relayAsked"),
        decisionCards(o.optJSONArray("cards")),
    )

    fun decisionCards(a: JSONArray?): List<DecisionCard> = readReply {
        a?.objects().orEmpty().map { c ->
            DecisionCard(
                c.getString("id"), c.optString("question"),
                c.optJSONArray("options")?.objects().orEmpty().map { DecisionCard.Option(it.optString("label"), it.optString("consequence")) },
                c.optInt("recommended", -1), c.optLong("time"),
            )
        }.filter { it.options.isNotEmpty() }
    }

    /**
     * The question dialog a chat waits on (null when none, or when it is in a shape this app can't show as
     * buttons: the chat then says to answer elsewhere, as it did before the bridge sent this).
     */
    fun pending(o: JSONObject?): PendingQuestion? {
        if (o == null) return null
        return try {
            val tool = o.getString("tool")
            val questions = o.getJSONArray("questions").objects().map { q ->
                AskedQuestion(
                    q.getString("question"), q.optString("header"), q.optBoolean("multiSelect"),
                    q.getJSONArray("options").objects().map { AskedOption(it.getString("label"), it.optString("description")) },
                    q.optBoolean("allowOther", true), q.optBoolean("freeText"),
                )
            }
            if (tool.isEmpty() || questions.isEmpty() || questions.any { it.options.isEmpty() && !(it.freeText && it.allowOther) }) null
            else PendingQuestion(tool, o.optBoolean("answerable"), questions)
        } catch (e: org.json.JSONException) {
            null
        }
    }

    fun helpers(o: JSONObject): Helpers = readReply {
        Helpers(
            o.getJSONArray("sessions").objects().map(::item),
            o.getJSONArray("agents").objects().map {
                Helper(it.getString("agent"), it.getString("title"), it.optString("kind"), it.optLong("updated"), it.optBoolean("busy"))
            },
        )
    }

    fun projects(o: JSONObject): List<Project> = readReply {
        o.getJSONArray("projects").objects().map { Project(it.getString("id"), it.getString("name"), it.getInt("sessions")) }
    }

    fun sessions(o: JSONObject): List<Session> = readReply {
        o.getJSONArray("sessions").objects().map { Session(it.getString("id"), it.getString("title"), it.getLong("updated"), it.optString("project")) }
    }
}

class Api(private val settings: Settings, private val context: Context) {

    /** Last response per GET path, so screens can show saved data while they refresh. */
    fun cached(path: String): JSONObject? = memory[path] ?: if (path == Paths.HOME) savedHome() else null

    suspend fun get(path: String): JSONObject {
        val json = kept(path)
        if (path == Paths.HOME && json !== homeSaved) {
            homeSaved = json
            store.edit().putString("home", json.toString()).putLong("homeAt", System.currentTimeMillis()).apply()
            runCatching { Rings.took(Parse.home(json)) }
        }
        return json
    }

    /**
     * A GET whose last answer is kept: the bridge is told which version is held ("v") and answers
     * an unchanged one with a few bytes, not the whole of it again. A chat is asked for every few
     * seconds while Claude works, over Bluetooth, and most answers are the one already here.
     * The same object comes back when nothing changed.
     */
    private suspend fun kept(path: String, revalidate: Boolean = false): JSONObject {
        val had = memory[path]
        // A recently visited chat may still be covered as a background path. Check its
        // version on entry even then, without transferring unchanged messages again.
        val checkVersion = revalidate && had != null
        // Kept current by the bridge's pushes (see [Live]): nothing to ask.
        if (!checkVersion && Live.covers(path)) {
            Live.failed[path]?.let { throw Exception(it) }
            if (had != null) return had
        }
        // With the rest of what the screen shows, in one exchange, where the bridge is being told that.
        if (!checkVersion) Live.fetch(path)?.let { return it }
        val json = request(path + (if ('?' in path) "&" else "?") + "v=" + Paths.enc(had?.optString("v").orEmpty()), null)
        if (checkVersion) memory[path]?.let { if (it !== had) return it }
        if (had != null && json.optBoolean("same")) return had
        Live.put(path, json)
        return json
    }

    /** When the saved home list was taken. */
    fun homeSavedAt(): Long = store.getLong("homeAt", 0)

    // ---- What [Live] needs of the bridge ----

    /** A held request that can be dropped from another thread. */
    class Cut {
        @Volatile var on = false
        @Volatile var conn: HttpURLConnection? = null
        fun now() { on = true; runCatching { conn?.disconnect() } }
    }

    private fun base(): String = settings.url

    /** The bridge's address as this watch reaches it itself (a dictation streamed straight to it, see [DictationRoute]). */
    fun directBase(): String = base()

    /** The watch's own network is Wi-Fi now. */
    fun onWatchWifi(): Boolean = onWifi()

    /** Whether the pushes come over this watch's own network (a held request) and not through the phone. */
    fun syncDirect(): Boolean = !settings.viaPhone || (System.currentTimeMillis() < directUntil && onWifi())

    /**
     * A request made now goes through the phone: an answer from the bridge then also shows the phone
     * can reach it (a request that had to fall back to the watch's own Wi-Fi leaves [directUntil] set, so this is false).
     */
    fun viaPhoneNow(): Boolean = settings.viaPhone && !(System.currentTimeMillis() < directUntil && onWifi())

    /** POST /api/sync from the watch itself, held by the bridge until something changed ([hold] seconds at most). */
    suspend fun syncHeld(focus: JSONArray, rest: JSONArray, cut: Cut, hold: Int): JSONObject = withContext(Dispatchers.IO) {
        val conn = BridgeTls.open(base() + "/api/sync", settings.pin)
        cut.conn = conn
        try {
            if (cut.on) throw Exception("Dropped")
            conn.connectTimeout = 6_000
            conn.readTimeout = 40_000
            conn.setRequestProperty("Authorization", "Bearer ${settings.token}")
            sayVersion(conn)
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            val body = JSONObject().put("focus", focus).put("rest", rest).put("every", 45).put("hold", hold).put("active", true)
            conn.outputStream.use { it.write(body.toString().toByteArray()) }
            val code = conn.responseCode
            if (code >= 400) throw Exception("HTTP $code")
            JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } catch (e: Exception) {
            if (!cut.on && settings.viaPhone) directUntil = 0 // back to the phone
            throw e
        } finally {
            conn.disconnect()
        }
    }

    /** Tells the phone what the watch shows; it answers with what already differs and sends the rest as it changes. */
    suspend fun syncPhone(focus: JSONArray, rest: JSONArray): JSONObject = withContext(Dispatchers.IO) {
        val ask = JSONObject().put("url", base()).put("token", settings.token).put("pin", settings.pin).put("front", true).put("focus", focus).put("rest", rest).put("every", 45)
        val reply = phone("/cuff-code/sync", ask.toString().toByteArray())
        val code = reply.optInt("code", -1)
        if (code == 0) {
            // The phone is off the bridge's network: this watch's Wi-Fi, if it is up, for a while.
            if (onWifi()) directUntil = System.currentTimeMillis() + 120_000
            throw Exception("Phone can't reach the bridge: ${reply.optString("error")}")
        }
        if (code != 200) throw Exception("The phone app doesn't keep the watch current") // an older phone app
        JSONObject(reply.optString("body"))
    }

    /** The app left the front: the phone stops sending changes. */
    suspend fun syncAway() {
        if (!settings.viaPhone || !settings.configured) return
        withContext(Dispatchers.IO) { runCatching { phone("/cuff-code/sync", JSONObject().put("front", false).toString().toByteArray()) } }
    }

    /** Returns when a chat should be read again (see [Live.changed]). */
    suspend fun threadChanged(project: String, session: String, agent: String, fallbackMs: Long?) = Live.changed(threadPath(project, session, agent), fallbackMs)

    suspend fun tasksChanged(project: String, session: String, fallbackMs: Long?) = Live.changed(tasksPath(project, session), fallbackMs)

    private fun tasksPath(project: String, session: String) = "/api/tasks?project=${Paths.enc(project)}&session=${Paths.enc(session)}"

    /** The rings' figures as a path the bridge keeps current: weekly usage no older than [maxAge] seconds. */
    fun usagePath(project: String, session: String, maxAge: Int, account: String = ""): String {
        var path = "/api/usage?max=${maxOf(maxAge, 60)}"
        if (session.isNotEmpty() || Paths.isExternalProvider(project)) path += "&project=${Paths.enc(project)}&session=${Paths.enc(session)}"
        else if (account.isNotEmpty()) path += "&account=${Paths.enc(account)}"
        return path
    }

    private fun usageOf(o: JSONObject) = Usage(o.optInt("weekly", -1), o.optInt("context", -1), o.optInt("fiveHour", -1), o.optString("account"), o.optInt("fable", -1))

    /** The rings' figures as the bridge keeps them current while a screen shows them. */
    suspend fun usageLive(project: String, session: String, maxAge: Int, account: String = ""): Usage =
        usageOf(kept(usagePath(project, session, maxAge, account))).also { rememberUsage(project, session, it) }

    suspend fun home(): Home = Parse.home(get(Paths.HOME))

    /** Stops the turn a chat the bridge runs is in. */
    suspend fun stop(project: String, session: String, queueOnly: Boolean = false) {
        request("/api/stop", JSONObject().put("project", project).put("session", session).apply { if (queueOnly) put("queueOnly", true) })
    }

    /** Puts a chat away from the watch's lists, or brings it back. */
    suspend fun archive(project: String, session: String, on: Boolean) {
        request("/api/archive", JSONObject().put("project", project).put("session", session).put("on", on))
    }

    /**
     * The rings' figures: weekly usage no older than [maxAge] seconds (the bridge reads a new one
     * first if it has to), and the context use of [session] when one is given.
     */
    suspend fun usage(project: String, session: String, maxAge: Int): Usage {
        return usageOf(request(usagePath(project, session, maxAge), null)).also { rememberUsage(project, session, it) }
    }

    // Model and usage reads can be newer than the last messages. Update the parsed chat
    // for Back, leaving the bridge's versioned JSON intact for the next live patch.
    private fun rememberUsage(project: String, session: String, usage: Usage) {
        if (session.isEmpty()) return
        threads.computeIfPresent(threadPath(project, session, "")) { _, (source, chat) ->
            source to chat.copy(usage = usage, context = if (usage.context >= 0) usage.context else chat.context)
        }
    }

    private fun rememberModel(project: String, session: String, info: ModelInfo) {
        val label = info.name.ifBlank { info.model }
        if (label.isBlank()) return
        val line = listOf(label, info.effort.ifBlank { info.reportedEffort }).filter { it.isNotBlank() }.joinToString(" · ")
        threads.computeIfPresent(threadPath(project, session, "")) { _, (source, chat) ->
            source to chat.copy(model = line)
        }
    }

    fun savedHome(): JSONObject? = store.getString("home", null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    /** The last messages of a session, or of one of its helper agents when [agent] is set. */
    suspend fun thread(project: String, session: String, agent: String = "", fresh: Boolean = false, revalidate: Boolean = false): Thread {
        val path = threadPath(project, session, agent)
        // Ask for the full reply and its version so later live patches have a base.
        val o = if (fresh) request("$path&v=", null).also { Live.put(path, it) } else kept(path, revalidate)
        threads[path]?.let { (from, thread) -> if (from === o) return thread } // nothing changed since
        return withContext(Dispatchers.Default) { threadOf(o) }.also {
            if (threads.size > 12) threads.keys.firstOrNull { k -> k != path }?.let { k -> threads.remove(k) }
            threads[path] = o to it
        }
    }

    /** The chat as it was last fetched (this run of the app), to show at once while it is fetched again. */
    fun cachedThread(project: String, session: String, agent: String = ""): Thread? {
        val path = threadPath(project, session, agent)
        val parsed = threads[path]
        val latest = memory[path]
        if (latest == null || parsed?.first === latest) return parsed?.second
        return runCatching { threadOf(latest) }.getOrNull() ?: parsed?.second
    }

    private fun threadPath(project: String, session: String, agent: String): String {
        var path = "/api/messages?project=${Paths.enc(project)}&session=${Paths.enc(session)}&n=30"
        if (agent.isNotEmpty()) path += "&agent=${Paths.enc(agent)}"
        return path
    }

    private fun threadOf(o: JSONObject): Thread = readReply {
        val a = o.getJSONArray("messages")
        val messages = List(a.length()) { a.getJSONObject(it) }.map {
            Message(it.getString("role") == "user", it.getString("text"), it.optString("label"), it.optLong("time"), Parse.cards(it.optJSONArray("cards")))
        }
        Thread(messages, o.getBoolean("busy"), o.optString("error"), o.optString("cloud"), o.optInt("context", -1), o.optString("ask"), o.optString("model"), Parse.pending(o.optJSONObject("pending")), Parse.permission(o.optJSONObject("permission")), o.optJSONObject("usage")?.let(::usageOf), o.optInt("queued"), o.optBoolean("canQueue"), o.optBoolean("desktop"), o.optBoolean("queueFailed"), o.optLong("queueFailedAt"), Parse.clippedPrompt(o))
    }

    /** A chat's task list and the background jobs it started (the chat's second page). */
    suspend fun tasks(project: String, session: String): TaskInfo =
        TaskParse.info(kept(tasksPath(project, session)))

    /**
     * A picture in a chat (picture [id] at version [v]), as the bridge's small copy of it or, from a
     * bridge that can't make one, the picture itself made small here ([Pictures]). The last few stay
     * in memory. One that couldn't be had is not asked for again until the chat is opened again
     * ([retryPictures]); the exception says why.
     */
    suspend fun picture(id: String, v: String = ""): ImageBitmap {
        val key = "$id@$v"
        synchronized(pictures) { pictures[key] }?.let { return it }
        synchronized(pictures) { pictureFailures[key] }?.let { throw Exception(it) }
        try {
            val data = request("/api/picture?id=${Paths.enc(id)}", null).let { readReply { it.getString("data") } }
            val bitmap = withContext(Dispatchers.Default) { Pictures.decode(Base64.decode(data, Base64.DEFAULT)).asImageBitmap() }
            synchronized(pictures) {
                pictures[key] = bitmap
                while (pictures.size > 6) pictures.remove(pictures.keys.first())
            }
            return bitmap
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            synchronized(pictures) { pictureFailures[key] = e.message ?: "Couldn't load it" }
            throw e
        }
    }

    /** A chat was opened: pictures that couldn't be had are asked for again, once. */
    fun retryPictures() = synchronized(pictures) { pictureFailures.clear() }

    /** Tells the bridge conversation mode is on, so it gets its voice ready; answers with its state. */
    suspend fun voice(on: Boolean): String = request("/api/voice", JSONObject().put("on", on)).optString("state")

    /** The computer's voices and speaking styles, and the ones in use. */
    suspend fun voices(): VoiceInfo = Parse.voices(request("/api/voices", null))

    /** Voice match at the PC: [on] when only your voice is kept; [enrolled] once a sample is recorded. */
    data class VoiceMatch(val on: Boolean, val enrolled: Boolean, val level: Double = 0.45, val levels: List<Double> = emptyList())

    private fun voiceMatchOf(o: JSONObject) = VoiceMatch(
        o.optBoolean("on"), o.optBoolean("enrolled"), o.optDouble("level", 0.45),
        o.optJSONArray("levels")?.let { a -> List(a.length()) { a.getDouble(it) } } ?: emptyList(),
    )

    /** The bridge's dictation server: {ready, state (off, starting, ready), error}. Asking starts it. */
    /** Compacts a chat the bridge runs (Claude Code's /compact). */
    suspend fun compact(project: String, session: String) { request("/api/compact", JSONObject().put("project", project).put("session", session)) }

    suspend fun speechServer(): JSONObject = request("/api/transcribe/ready", null)

    /** What is set up on the computer; null from a bridge that does not say (an older one), or that is not reachable. */
    /** [voice] is true too when the bridge could not tell in time (it leaves it out): nothing is said then. */
    data class SetupInfo(val dictation: Boolean, val voice: Boolean)

    suspend fun setup(): SetupInfo? = try {
        request("/api/setup", null).let { if (it.has("dictation")) SetupInfo(it.optBoolean("dictation"), it.optBoolean("voice", true)) else null }
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        null
    }

    suspend fun voiceMatch(): VoiceMatch = voiceMatchOf(request("/api/voicematch", null))

    suspend fun setVoiceMatch(on: Boolean): VoiceMatch = voiceMatchOf(request("/api/voicematch", JSONObject().put("on", on)))

    /** How alike speech must be to your voiceprint to count as you: one of [VoiceMatch.levels], strictest first. */
    suspend fun setVoiceMatchLevel(level: Double): VoiceMatch = voiceMatchOf(request("/api/voicematch", JSONObject().put("level", level)))

    /** The next voice message is the sample your voiceprint is made from. */
    suspend fun recordVoiceMatch() { request("/api/voicematch", JSONObject().put("record", true)) }

    /** Picks a voice or a speaking style (an empty one is left as it is). */
    suspend fun setVoice(id: String, style: String = "", engine: String = ""): VoiceInfo =
        Parse.voices(request("/api/voices", JSONObject().put("voice", id).put("style", style).put("engine", engine)))

    /** Starts the bridge reading [text] aloud; throws when its voice isn't up. */
    /** Starts a speech: its id, and how many seconds of sound to wait for before playing (the bridge's setting). */
    suspend fun speechStart(text: String): Pair<String, Double> =
        request("/api/speech", JSONObject().put("text", text)).let { readReply { it.getString("id") } to it.optDouble("lead", 1.5) }

    /** The next pieces of a speech (Opus, base64), waiting a few seconds for them. */
    suspend fun speechRead(id: String, from: Int): SpeechPart {
        val o = request("/api/speech?id=${Paths.enc(id)}&from=$from", null)
        val a = o.optJSONArray("chunks")
        return SpeechPart(if (a == null) emptyList() else List(a.length()) { a.getString(it) }, o.optInt("next", from), o.optBoolean("done"), o.optString("error"), o.optInt("frames", 0))
    }

    suspend fun model(project: String, session: String): ModelInfo =
        Parse.model(request("/api/model?project=${Paths.enc(project)}&session=${Paths.enc(session)}", null))
            .also { rememberModel(project, session, it) }

    /** Changes a session's model and effort (an empty one is left as it is). */
    /** A session's details: name, folder, where it runs, account, model, when it started and was last active. */
    data class Details(
        val title: String, val folder: String, val runs: String, val account: String,
        val model: String, val started: Long, val updated: Long,
    )

    private fun detailsOf(o: JSONObject) = Details(
        o.optString("title"), o.optString("folder"), o.optString("runs"), o.optString("account"),
        o.optString("model"), o.optLong("started"), o.optLong("updated"),
    )

    suspend fun details(project: String, session: String): Details =
        detailsOf(request("/api/details?project=${Paths.enc(project)}&session=${Paths.enc(session)}", null))

    suspend fun rename(project: String, session: String, title: String): Details =
        detailsOf(request("/api/rename", JSONObject().put("project", project).put("session", session).put("title", title)))

    suspend fun setModel(project: String, session: String, model: String, effort: String): ModelInfo =
        Parse.model(request("/api/model", JSONObject().put("project", project).put("session", session).put("model", model).put("effort", effort)))
            .also { rememberModel(project, session, it) }

    suspend fun watchMode(project: String, session: String, mode: String): ModelInfo =
        Parse.model(request("/api/model", JSONObject().put("project", project).put("session", session).put("watchMode", mode)))

    data class Sent(val session: String, val at: Long)
    suspend fun send(project: String, session: String?, text: String, queue: Boolean = false): Sent {
        val body = JSONObject().put("project", project).put("text", text)
        if (queue && Paths.isCodex(project)) body.put("queue", true)
        if (session != null) body.put("session", session)
        else if (!Paths.isExternalProvider(project) && newAccount.isNotEmpty()) body.put("account", newAccount)
        val reply = request("/api/send", body)
        val result = readReply { Sent(reply.getString("session"), reply.optLong("at")) }
        sentAt = result.at
        return result
    }

    /** The account a new chat starts on (its organization id); empty for the bridge's usual one. */
    private val newAccount get() = settings.selectedAccount(ChatProvider.ANTHROPIC)

    /** The bridge's clock when it took the last message sent from here. */
    @Volatile var sentAt = 0L
        private set

    /**
     * Has the phone tell the watch when the turn just started in [session] has ended (the phone asks
     * the bridge; the watch need not stay awake). Only with reply notifications on and the phone as
     * the way to the bridge; a failure here is not worth an error.
     */
    /**
     * Tells the phone how often to check the bridge for new replies (see the phone's Poll): never
     * when notifications are off or the phone isn't the way to the bridge. Sent when the setting
     * changes and when the app opens, so the phone has it after a restart.
     */
    suspend fun syncPoll() {
        if (!settings.viaPhone) return
        withContext(Dispatchers.IO) {
            runCatching {
                val base = settings.url
                val config = JSONObject().put("url", base).put("token", settings.token).put("pin", settings.pin).put("minutes", if (settings.notify) settings.poll else 0)
                    .put("push", settings.notify && settings.push).toString()
                // The same setting again within half an hour (the app coming to the front) is not sent:
                // the phone has it, and each send is a round trip over Bluetooth.
                val now = System.currentTimeMillis()
                if (config == polled && now - polledAt < 30 * 60_000) return@runCatching
                phone("/cuff-code/poll", config.toByteArray())
                polled = config
                polledAt = now
            }
        }
    }

    /** Switches the bridge's Haiku relay fallback. */
    /** Asks the project's coordinator to start a Watch relay thread; returns when it was asked. */
    suspend fun relaySetup(project: String): Long = request("/api/relay/setup", JSONObject().put("project", project)).optLong("at")

    /**
     * Answers a permission prompt a session on the computer is waiting on (from its notification, [PermissionNotice],
     * or its chat). [option]: with [allow], which of the choices the prompt offers besides plain Allow ([PermissionPrompt.options]).
     */
    suspend fun answerPermission(id: String, allow: Boolean, option: Int? = null) {
        val body = JSONObject().put("id", id).put("allow", allow)
        if (allow && option != null) body.put("option", option)
        request("/api/permission/answer", body)
    }

    suspend fun relayFallback(on: Boolean) { request("/api/settings", JSONObject().put("relayFallback", on)) }

    /** Limits on the background workers of chats the bridge runs: how many at once, and the model and effort ceiling. */
    data class Workers(val max: Int = 3, val model: String = "sonnet", val effort: String = "high")

    private fun workersOf(o: JSONObject) = o.optJSONObject("workers")?.let {
        Workers(it.optInt("max", 3), it.optString("model", "sonnet"), it.optString("effort", "high"))
    } ?: Workers()

    suspend fun workers(): Workers = workersOf(request("/api/settings", null))

    /** The version of every part, as the bridge knows them (About, in Settings). */
    suspend fun versions(): Versions = Versions.of(request("/api/settings", null))

    /** A chat's worker limits: in effect, and whether they are its own rather than the defaults. */
    suspend fun chatWorkers(project: String, session: String): Pair<Workers, Boolean> =
        request("/api/workers?project=${Paths.enc(project)}&session=${Paths.enc(session)}", null).let { workersOf(it) to it.optBoolean("own") }

    /** Sets a chat's own worker limits, or (null) goes back to the defaults. */
    suspend fun setChatWorkers(project: String, session: String, w: Workers?): Pair<Workers, Boolean> =
        request("/api/workers", JSONObject().put("project", project).put("session", session).put(
            "workers", if (w == null) JSONObject.NULL else JSONObject().put("max", w.max).put("model", w.model).put("effort", w.effort),
        )).let { workersOf(it) to it.optBoolean("own") }

    suspend fun setWorkers(w: Workers): Workers = workersOf(request("/api/settings", JSONObject().put(
        "workers", JSONObject().put("max", w.max).put("model", w.model).put("effort", w.effort),
    )))

    suspend fun notifyWhenDone(project: String, session: String, title: String) {
        if (!settings.notify || !settings.viaPhone || sentAt == 0L) return
        withContext(Dispatchers.IO) {
            runCatching {
                val base = settings.url
                val wait = JSONObject().put("url", base).put("token", settings.token).put("pin", settings.pin).put("project", project)
                    .put("session", session).put("title", title).put("since", sentAt)
                phone("/cuff-code/notify", wait.toString().toByteArray())
            }
        }
    }

    /**
     * Queues a message in a cloud session: a project's coordinator ([project] = `chan_…`) or a project
     * thread by its Remote Control id ([session] = `cse_…`). The coordinator's reply stays in the cloud
     * (it shows up through the Claude app's notifications); a thread's shows in its transcript.
     */
    suspend fun cloudSend(project: String?, session: String?, text: String) {
        val body = JSONObject().put("text", text)
        if (project != null) body.put("project", project)
        if (session != null) body.put("session", session)
        sentAt = request("/api/cloud/send", body).optLong("at")
    }

    /**
     * Answers a coordinator's question card with its option [option] (an index into [DecisionCard.options]).
     * The bridge sends the coordinator your answer in words, as a message from the watch.
     */
    suspend fun answerCard(project: String, card: String, option: Int) {
        sentAt = request("/api/project/answer", JSONObject().put("project", project).put("card", card).put("option", option)).optLong("at")
    }

    /**
     * Answers the question dialog a session waits on: [tool] names the call (so only that one can be
     * answered), [answers] has one entry for each question, in order (see [AnswerQuestions.given]). The
     * bridge refuses with a reason when it no longer waits (409) or can only be answered at the computer.
     */
    suspend fun answerQuestion(project: String, session: String, tool: String, answers: JSONArray) {
        sentAt = request("/api/session/answer", JSONObject().put("project", project).put("session", session).put("tool", tool).put("answers", answers)).optLong("at")
    }

    private val store = context.getSharedPreferences("cache", Context.MODE_PRIVATE)

    private suspend fun request(path: String, body: JSONObject?): JSONObject = withContext(Dispatchers.IO) {
        val base = settings.url
        // Not paired, or paired before the bridge used https: nothing is asked (it would be refused).
        if (!settings.configured) throw BridgeTls.NotPaired("Pair again. Use your phone to scan the code from the bridge setup page.")
        val (code, text) = when {
            !settings.viaPhone -> direct(base + path, body)
            // The phone couldn't reach the bridge a moment ago and the watch's own Wi-Fi could: stay on that.
            System.currentTimeMillis() < directUntil && onWifi() ->
                try { direct(base + path, body, 4_000) } catch (e: Exception) { directUntil = 0; viaPhone(base + path, body) }
            else ->
                try {
                    viaPhone(base + path, body)
                } catch (e: PhoneCantReach) {
                    // The phone is off the bridge's network. If the watch already has Wi-Fi up, try from here
                    // (Wi-Fi is never turned on for this).
                    if (!onWifi()) throw e
                    try { direct(base + path, body, 4_000).also { directUntil = System.currentTimeMillis() + 120_000 } } catch (x: Exception) { throw e }
                } catch (e: PhoneAway) {
                    // The link to the phone itself is down for the moment (the watch is moving between
                    // Bluetooth and Wi-Fi). The request never left, so nothing is sent twice: with Wi-Fi
                    // already up, the watch asks the bridge itself.
                    if (!onWifi()) throw e
                    try { direct(base + path, body, 4_000).also { directUntil = System.currentTimeMillis() + 120_000 } } catch (x: Exception) { throw e }
                }
        }
        val json = try { JSONObject(text) } catch (e: Exception) { null }
        if (code >= 400) throw Exception(json?.optString("error").orEmpty().ifEmpty { "HTTP $code" })
        // Something else answered at that address (a sign-in page, a tunnel's own page).
        json ?: if (text.isBlank()) JSONObject() else throw Exception("That wasn't the bridge answering")
    }

    private class PhoneCantReach(message: String) : Exception(message)

    /** The phone isn't connected to the watch right now: a request to it was never sent. */
    private class PhoneAway(message: String) : Exception(message)

    private fun onWifi(): Boolean = DictationRoute.onWifi(context)

    /** This app's version, for the bridge to keep ([Versions]); the phone passes it on with what it relays. */
    private fun sayVersion(conn: java.net.HttpURLConnection) {
        AppVersion.of(context).takeIf { AppVersion.wellFormed(it) }?.let { conn.setRequestProperty("X-Cuff-Watch", it) }
    }

    private fun direct(url: String, body: JSONObject?, connect: Int = 10_000): Pair<Int, String> {
        val conn = BridgeTls.open(url, settings.pin)
        try {
            conn.connectTimeout = connect
            conn.readTimeout = 20_000
            conn.setRequestProperty("Authorization", "Bearer ${settings.token}")
            sayVersion(conn)
            if (body != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = conn.responseCode
            return code to ((if (code < 400) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: "")
        } finally {
            conn.disconnect()
        }
    }

    /** Hands the request to RelayService in the phone app over the Wear Data Layer. */
    private fun viaPhone(url: String, body: JSONObject?): Pair<Int, String> {
        val request = JSONObject().put("url", url).put("token", settings.token).put("pin", settings.pin).put("watch", AppVersion.of(context))
        if (body != null) request.put("body", body.toString())
        val reply = phone("/cuff-code/http", request.toString().toByteArray())
        if (reply.getInt("code") == 0) throw PhoneCantReach("Phone can't reach the bridge: ${reply.optString("error")}")
        return reply.getInt("code") to reply.optString("body")
    }

    /** One request to the phone app over the Wear Data Layer; it answers with gzipped JSON. */
    private fun phone(path: String, data: ByteArray): JSONObject = try {
        val bytes = try {
            Tasks.await(Wearable.getMessageClient(context).sendRequest(phoneNode(false), path, data), 45, TimeUnit.SECONDS)
        } catch (e: ExecutionException) {
            // The phone kept from last time is gone (another phone, a re-pairing): look again, once.
            // Only when the request never left (the node isn't connected), so nothing is sent twice.
            val gone = (e.cause as? com.google.android.gms.common.api.ApiException)?.statusCode == 4000 // TARGET_NODE_NOT_CONNECTED
            if (!gone) throw e
            Tasks.await(Wearable.getMessageClient(context).sendRequest(phoneNode(true), path, data), 45, TimeUnit.SECONDS)
        }
        JSONObject(GZIPInputStream(bytes.inputStream()).bufferedReader().use { it.readText() })
    } catch (e: ExecutionException) {
        node = ""
        // Not connected: the request never left, so it can safely be made another way (see [request]).
        val away = (e.cause as? com.google.android.gms.common.api.ApiException)?.statusCode == 4000 // TARGET_NODE_NOT_CONNECTED
        if (away) throw PhoneAway("Can’t reach Cuff Code on your phone")
        throw Exception("Can’t reach Cuff Code on your phone")
    } catch (e: TimeoutException) {
        throw Exception("The phone didn't answer")
    }

    /** The paired phone, kept between requests: asking for it is a call of its own each time. */
    private fun phoneNode(again: Boolean): String {
        if (!again) node.let { if (it.isNotEmpty()) return it }
        node = ""
        val nodes = Tasks.await(Wearable.getNodeClient(context).connectedNodes, 10, TimeUnit.SECONDS)
        val phone = nodes.firstOrNull { it.isNearby } ?: nodes.firstOrNull() ?: throw PhoneAway("Phone not connected")
        return phone.id.also { node = it }
    }

    companion object {
        private val memory get() = Live.memory
        /** The home list last saved to the watch's storage. */
        @Volatile private var homeSaved: JSONObject? = null
        /** Chats as last parsed, with the answer each was parsed from. */
        private val threads = ConcurrentHashMap<String, Pair<JSONObject, Thread>>()
        /** The paired phone's node id, once found. */
        @Volatile private var node = ""
        /** The poll setting last sent to the phone, and when. */
        @Volatile private var polled = ""
        @Volatile private var polledAt = 0L
        /** Pictures by id and version ("id@v"), and why the ones that couldn't be had couldn't. */
        private val pictures = LinkedHashMap<String, ImageBitmap>()
        private val pictureFailures = HashMap<String, String>()

        /** Until when requests go straight to the bridge, after the phone failed to reach it. */
        @Volatile private var directUntil = 0L
    }
}

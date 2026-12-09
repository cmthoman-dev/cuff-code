package dev.cuffcode

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.Locale

/** Conversation mode: replies are read aloud and the input reopens after each. Long-press Reply to switch it. */
object Voice {
    var on by mutableStateOf(false)

    /** Whether the computer's voice may be used; off, the watch's own voice reads and the bridge keeps its voice model unloaded. */
    var computer by mutableStateOf(true)

    private var shared: Speaker? = null

    /** The app's one speaker: its engine takes seconds to start, so it is kept once started. */
    fun speaker(context: Context): Speaker = shared ?: Speaker(context).also { shared = it }

    /** (Compose state: the reading controls draw from the reader once a chat has made it.) */
    private var reading by mutableStateOf<Reader?>(null)

    /** What reads replies: the computer's voice through the bridge, else the watch's own. */
    fun reader(context: Context, api: Api): Reader = reading ?: Reader(api, speaker(context), context.applicationContext).also { reading = it }

    /** The reader, once made: what the reading controls act on. */
    val current: Reader? get() = reading

    /** Something is being read aloud, or is on its way to be: asked of the reader itself, not the screen (which stops redrawing once dimmed). */
    fun busy(): Boolean = reading?.speaking == true || shared?.speaking == true

    /** Claude's writing is being read aloud (not a line the app says, such as "Conversation mode on"). */
    fun readingReply(): Boolean = reading?.readingReply == true

    /** The reading of Claude's writing is paused, to be resumed. */
    fun pausedReply(): Boolean = reading?.pausedReply == true
}

/**
 * Reads text aloud with the watch's own speech engine (no cost). The engine is started by
 * [warm] or the first thing said, and then kept.
 */
class Speaker(context: Context) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var tts: TextToSpeech? = null
    private val waiting = ArrayList<Pair<String, ((Int) -> Unit)?>>()
    private var left = 0
    /** Who wants to know how far the engine has got, by utterance ("reply:<n>:<where the piece starts>"). */
    private val progress = java.util.concurrent.ConcurrentHashMap<String, (Int) -> Unit>()
    private var said = 0

    /** The voice asked for by name (Display options); empty for the best one on the watch. */
    var preferred = Settings(app).voice

    var ready by mutableStateOf(false)
        private set

    /** True while there is something being read or still to read. */
    var speaking by mutableStateOf(false)
        private set

    /** Starts the engine ahead of use, so the first words aren't late. */
    fun warm() {
        engine()
    }

    private fun engine(): TextToSpeech = tts ?: TextToSpeech(app) { status ->
        main.post {
            ready = status == TextToSpeech.SUCCESS
            val queued = waiting.toList()
            waiting.clear()
            if (ready) {
                choose()
                queued.forEach { (text, onProgress) -> say(text, onProgress) }
            } else {
                // The engine didn't start: let go of it, so the next thing to read starts a new one
                // (kept, every later text would wait on it for good, and count as still being read).
                speaking = false
                left = 0
                runCatching { tts?.shutdown() }
                tts = null
            }
        }
    }.also { created ->
        tts = created
        // (Played as the computer's voice is, so the dial's volume is the one it plays at: see ReadingVolume.)
        runCatching { created.setAudioAttributes(READ_ALOUD_AUDIO) }
        created.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(id: String?) = reached(id, 0)
            override fun onRangeStart(id: String?, start: Int, end: Int, frame: Int) = reached(id, start)
            override fun onDone(id: String?) { progress.remove(id); finished() }
            @Deprecated("Deprecated in Java")
            override fun onError(id: String?) { progress.remove(id); finished() }
        })
    }

    /**
     * The voices to pick from, in your language: those on the watch first, best quality first,
     * then the ones that need a connection.
     */
    fun choices(): List<android.speech.tts.Voice> = try {
        val language = Locale.getDefault().language
        tts?.voices.orEmpty()
            .filter { it.locale.language == language && TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features }
            .sortedWith(compareBy({ it.isNetworkConnectionRequired }, { -it.quality }, { it.name }))
    } catch (e: Exception) {
        emptyList()
    }

    val current: String get() = try { tts?.voice?.name.orEmpty() } catch (e: Exception) { "" }

    fun use(name: String) {
        preferred = name
        choose()
    }

    private fun choose() {
        val all = choices()
        val voice = all.firstOrNull { it.name == preferred } ?: all.firstOrNull() ?: return
        try { tts?.voice = voice } catch (e: Exception) {}
    }

    /**
     * Reads [text] after whatever is already being read. [onProgress] is told, as the engine goes, the character
     * of [text] it has got to (each piece's start, and each word where the engine says so). With it, the text goes
     * to the engine a sentence at a time ([spokenPieces]): not every engine says which word it is at, and a pause
     * must still know the sentence.
     */
    fun say(text: String, onProgress: ((Int) -> Unit)? = null) {
        if (text.isBlank()) return
        val engine = engine()
        speaking = true
        if (!ready) {
            waiting.add(text to onProgress)
            return
        }
        // The engine takes only so much at once: a longer text goes in pieces, cut at sentence ends.
        var offset = 0
        val max = TextToSpeech.getMaxSpeechInputLength() - 1
        for (piece in if (onProgress == null) pieces(text, max) else spokenPieces(text, max)) {
            if (piece.isBlank()) { offset += piece.length; continue }
            left++
            val id = if (onProgress == null) "reply" else "reply:${++said}:$offset".also { progress[it] = onProgress }
            offset += piece.length
            // Refused (the engine has gone away): it will never report this one done.
            if (engine.speak(piece, TextToSpeech.QUEUE_ADD, null, id) != TextToSpeech.SUCCESS) { progress.remove(id); finished() }
        }
    }

    private fun reached(id: String?, start: Int) {
        val tell = progress[id ?: return] ?: return
        tell(id.substringAfterLast(':').toIntOrNull()?.plus(start) ?: return)
    }

    private fun finished() {
        main.post {
            if (left > 0) left--
            if (left == 0 && waiting.isEmpty()) speaking = false
        }
    }

    fun stop() {
        waiting.clear()
        progress.clear()
        left = 0
        speaking = false
        tts?.stop()
    }
}

/** [text] in pieces of at most [max] characters, cut at sentence ends where it can be: what the engine takes at once. */
fun pieces(text: String, max: Int): List<String> {
    if (text.length <= max) return listOf(text)
    val out = ArrayList<String>()
    var rest = text
    while (rest.length > max) {
        var cut = rest.lastIndexOfAny(charArrayOf('.', '!', '?', '\n'), max - 1) + 1
        if (cut < max / 2) cut = rest.lastIndexOf(' ', max - 1) + 1
        if (cut <= 0) cut = max
        out.add(rest.substring(0, cut))
        rest = rest.substring(cut)
    }
    if (rest.isNotBlank()) out.add(rest)
    return out
}

/**
 * [text] as the watch's voice is given it when its place matters (a reading that can be paused): a sentence to a
 * piece, each starting on the sentence's first letter, so that the start of a piece, which every engine reports,
 * is a place to resume from. A sentence longer than [Playlist.LONG_SENTENCE] is cut again after its commas,
 * semicolons and colons, and nothing is longer than [max]. The pieces put together are [text], to the character.
 */
fun spokenPieces(text: String, max: Int): List<String> {
    val out = ArrayList<String>()
    var start = 0
    var part = -1 // where the sentence could be cut, if it turns out long
    fun cut(at: Int) { out.addAll(pieces(text.substring(start, at), max)); start = at; part = -1 }
    for (i in 1 until text.length) {
        // (A piece starts on a letter: the space after a stop stays with the piece before.)
        if (!text[i].isWhitespace() && text[i - 1].isWhitespace()) {
            var stop = i
            while (stop > start && text[stop - 1].isWhitespace()) stop--
            if (stop > start && Playlist.endsSentence(text, stop)) cut(i)
            else if (stop > start && Playlist.endsPart(text, stop)) part = i
        }
        if (i - start >= Playlist.LONG_SENTENCE && part > start) cut(part)
    }
    if (start < text.length) out.addAll(pieces(text.substring(start), max))
    return out
}

/** A message as the paragraphs conversation mode reads and remembers; a code block counts as one. */
fun paragraphs(markdown: String): List<String> = markdown
    .replace(CODE_BLOCK, "\n\nCode block.\n\n")
    .split(BLANK_LINE)
    .map { it.trim() }
    .filter { it.isNotEmpty() }

/**
 * The replies heard to their end, oldest first, as they are read aloud: what Previous goes back into when a
 * reading starts (see [Reader.before]). [replies]: Claude's messages in the chat; [read]: the paragraphs heard.
 * A reply cut off, or not read yet, is left out: it is still to be read.
 */
fun heardReplies(replies: List<String>, read: Set<String>): List<String> =
    replies.filter { reply -> paragraphs(reply).let { it.isNotEmpty() && read.containsAll(it) } }
        .takeLast(10).map { speakable(it) }.filter { it.isNotBlank() }

/**
 * Whether a reply invites an answer: its last sentence ends in a question mark (closing quotes,
 * brackets, Markdown marks and emoji after it don't count). Conversation mode opens the microphone by itself
 * after a reply Claude gave out of turn only when this holds, so a status line or an acknowledgement
 * doesn't. A reply ending in a code block doesn't.
 */
fun invitesAnswer(reply: String): Boolean {
    val last = paragraphs(reply).lastOrNull() ?: return false
    val end = last.dropLastWhile { it.isWhitespace() || it in CLOSING_MARKS || isSymbol(it) }
    return end.endsWith('?') || end.endsWith('\uFF1F')
}

/**
 * When dictation reopens after a reply to your own voice turn has been read (see ChatScreen). It is prompt
 * and never late: the reading is over, and either the turn is reported done or the reply asks you something
 * ([invites]; then after a short [GRACE_MS], in case Claude is still adding text). Reading that ended long
 * ago ([STALE_MS]) opens nothing, however late the turn is reported done.
 */
object Reopen {
    const val GRACE_MS = 2_500L
    const val STALE_MS = 10_000L

    /**
     * Milliseconds to wait before opening the microphone, or -1 for not (now). [readEnd]: when the reading
     * of this turn's reply last ended (0: nothing was read); [turnDone]: the turn is reported done;
     * [invites]: the last thing read asks you something; [opened]: the microphone already opened for this
     * turn; [touched]: you touched the chat after the reading ended (you have moved on).
     */
    fun delayFor(now: Long, readEnd: Long, turnDone: Boolean, invites: Boolean, opened: Boolean, touched: Boolean = false): Long {
        if (touched) return -1
        if (readEnd == 0L) return if (turnDone && !opened) 0 else -1
        val age = now - readEnd
        if (age > STALE_MS) return -1
        if (turnDone) return 0
        return if (invites) maxOf(0L, GRACE_MS - age) else -1
    }
}

// Marks that can follow a question: Markdown emphasis, quotes, closing brackets, emoji joiners.
private const val CLOSING_MARKS = "*_~`\"'\u201C\u201D\u2018\u2019)]}>\uFE0F\u200D"
private fun isSymbol(c: Char): Boolean = Character.getType(c).let { it == Character.OTHER_SYMBOL.toInt() || it == Character.SURROGATE.toInt() }

// Made once: these run over every reply each time a chat is read from the bridge.
private val CODE_BLOCK = Regex("""```[\s\S]*?```""")
private val BLANK_LINE = Regex("""\n\s*\n""")
private val CODE_SPAN = Regex("""`([^`]*)`""")
private val LINK = Regex("""!?\[([^\]]*)]\([^)]*\)""")
private val TABLE_ROW = Regex("""(?m)^\s*\|.*\|\s*$""")
private val LINE_MARK = Regex("""(?m)^\s*(#{1,6}|>|[-*+]|\d+\.)\s+""")
private val INLINE_MARK = Regex("""[*_~#|]""")
private val BREAKS = Regex("""\n{2,}""")

/** A reply as it should be read aloud: Markdown marks dropped, code blocks and tables skipped. */
fun speakable(markdown: String): String = markdown
    .replace(CODE_BLOCK, " Code block. ")
    .replace(CODE_SPAN, "\$1")
    .replace(LINK, "\$1")
    .replace(TABLE_ROW, "")
    .replace(LINE_MARK, "")
    .replace(INLINE_MARK, "")
    .replace(BREAKS, ". ")
    .replace('\n', ' ')
    .trim()

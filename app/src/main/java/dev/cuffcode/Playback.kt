package dev.cuffcode

import android.view.KeyEvent

/**
 * Where reading aloud is, the way a media player keeps it: the messages read and still to read, which one is
 * being read (or paused in) and where in it the reading starts again. It has no clock, sound or threads:
 * [Reader] drives it under its lock and does the reading. A message is one text the chat handed the reader
 * ([Reader.say]): a reply, or the new replies read together.
 *
 * - **Pause** keeps the place: resuming starts again at the start of the sentence the sound had got to, so a word
 *   cut off is heard whole; in a long sentence, at the part of it the sound was in, or a few words back ([resumeAt]).
 * - **Next** skips the rest of the message being read and goes on to the one after it (none: the reading ends).
 * - **Previous**, as on a media player: a message heard past its first few seconds ([RESTART_AFTER] characters)
 *   starts again; near its start, or when everything has been read, the message before is read again.
 * - Next and Previous play: a paused reading carries on from the message they go to.
 *
 * The last [history] messages read are kept for Previous. The chat's earlier replies, read before this reading
 * began, can be put before them ([before]), so Previous goes back into the chat and not only over what was read
 * since it was opened.
 */
class Playlist(private val history: Int = 10) {
    /** [reply]: Claude's writing, not a line the app says, such as "Conversation mode on". */
    class Entry(val text: String, val marks: List<String>, val reply: Boolean = true)

    private val entries = ArrayList<Entry>()

    /** How many of the first entries are the chat's earlier replies ([before]), not messages read here. */
    private var earlier = 0

    /** The message being read or paused in; [size] once everything has been read. */
    var at = 0
        private set

    /** Where in it the reading starts (again): 0, or the start of a sentence. */
    var from = 0
        private set

    var paused = false
        private set

    val size: Int get() = entries.size

    /** There is something being read, paused in, or waiting its turn. */
    val reading: Boolean get() = at < entries.size

    val current: Entry? get() = entries.getOrNull(at)

    /** What to read now: null when paused or when everything has been read. */
    val toRead: Entry? get() = if (paused) null else current

    fun add(text: String, marks: List<String> = emptyList(), reply: Boolean = true) {
        entries.add(Entry(text, marks, reply))
        trim()
    }

    /**
     * The chat's replies from before this reading, oldest first (the last [history] are kept): Previous goes back
     * into them. They count as read. Given again, they replace the ones given before; not while one of them is
     * being read or paused in (the place would move under it).
     */
    fun before(texts: List<String>) {
        if (at < earlier) return
        repeat(earlier) { entries.removeAt(0) }
        at -= earlier
        val keep = texts.filter { it.isNotBlank() }.takeLast(history)
        entries.addAll(0, keep.map { Entry(it, emptyList()) })
        earlier = keep.size
        at += earlier
        trim()
    }

    /** The message being read got to its end. */
    fun done() {
        if (!reading) return
        at++
        from = 0
        trim()
    }

    /** Pauses, the sound having got to [heard] (a character of the current message): resuming starts there ([resumeAt]). */
    fun pause(heard: Int) {
        val now = current ?: return
        from = maxOf(from, resumeAt(now.text, maxOf(heard, from)))
        paused = true
    }

    fun resume() {
        if (reading) paused = false
    }

    /** Pause and resume in one, as a headset's single button does. */
    fun toggle(heard: Int) = if (paused) resume() else pause(heard)

    /** Skips the rest of the message being read. */
    fun next() {
        if (!reading) return
        at++
        from = 0
        paused = false
        trim()
    }

    /** See the class: the message being read again, or the one before it. [heard]: where the sound has got to in the current one. */
    fun previous(heard: Int) {
        if (entries.isEmpty()) return
        val into = if (reading) maxOf(heard, from) else 0
        if (!reading || into < RESTART_AFTER) at = maxOf(0, minOf(at, entries.size) - 1)
        // (The first message, near its start, has nothing before it: it starts again.)
        from = 0
        paused = false
    }

    /**
     * Stops reading: what was still to come is dropped, and the marks of every message not read to its end are
     * given back (the one being read among them). That one stays for Previous.
     */
    fun stop(): List<String> {
        val left = entries.drop(at).flatMap { it.marks }
        if (reading) {
            while (entries.size > at + 1) entries.removeAt(entries.lastIndex)
            at = entries.size
            earlier = minOf(earlier, entries.size)
        }
        from = 0
        paused = false
        trim()
        return left
    }

    /** Stops and forgets every message (the chat was left): gives back the marks of those not read to their end. */
    fun clear(): List<String> {
        val left = entries.drop(at).flatMap { it.marks }
        entries.clear()
        earlier = 0
        at = 0
        from = 0
        paused = false
        return left
    }

    /** Claude's writing is being read or is still to be (not only lines the app says). */
    fun replyLeft(): Boolean = entries.drop(at).any { it.reply }

    /** The texts not yet read to their end. */
    fun unread(): List<String> = entries.drop(at).map { it.text }

    private fun trim() {
        while (at > history) { entries.removeAt(0); at--; if (earlier > 0) earlier-- }
    }

    companion object {
        /** About three seconds of speech: heard past this, Previous starts the message again rather than going back one. */
        const val RESTART_AFTER = 40

        /**
         * Where the sentence holding character [at] of [text] starts: just after the last sentence end ('.', '!', '?'
         * or a line break, followed by a space) before it, or 0. Not after a decimal point: "3.5" has no space after the dot.
         */
        fun sentenceStart(text: String, at: Int): Int {
            // (At the very end, the last sentence: else resuming would read nothing.)
            val upTo = at.coerceIn(0, maxOf(0, text.trimEnd().length - 1))
            var i = upTo
            while (i > 0 && !endsSentence(text, i)) i--
            while (i < upTo && text[i].isWhitespace()) i++
            return i
        }

        /** A sentence longer than this (about ten seconds of speech) is not started again from its start. */
        const val LONG_SENTENCE = 160

        /** In a long sentence with nowhere better to start, this far back from where the sound was (about two seconds). */
        const val BACK = 30

        /**
         * Where reading starts again after a pause with the sound at character [heard] of [text]: the start of that
         * sentence ([sentenceStart]). A long sentence (a list read in one breath, say) is not heard again from its
         * start: then the part of it the sound was in (after the last comma, semicolon or colon), or, with none near,
         * a word about [BACK] characters back, so a few words are heard twice rather than a long stretch.
         */
        fun resumeAt(text: String, heard: Int): Int {
            val upTo = heard.coerceIn(0, maxOf(0, text.trimEnd().length - 1))
            val sentence = sentenceStart(text, heard)
            if (upTo - sentence <= LONG_SENTENCE) return sentence
            var i = upTo
            while (i > sentence && !endsPart(text, i)) i--
            if (i > sentence && upTo - i <= LONG_SENTENCE) {
                while (i < upTo && text[i].isWhitespace()) i++
                return i
            }
            i = maxOf(sentence, upTo - BACK)
            while (i > sentence && !text[i - 1].isWhitespace()) i--
            return i
        }

        /** A part of a sentence ends just before [i]: a comma, semicolon or colon with a space after it. */
        fun endsPart(text: String, i: Int): Boolean = i < text.length && text[i - 1] in ",;:" && text[i].isWhitespace()

        /** A sentence ends just before [i]: a line break, or '.', '!' or '?' with a space (or the end) after it. */
        fun endsSentence(text: String, i: Int): Boolean {
            val c = text[i - 1]
            return c == '\n' || (c in ".!?" && (i >= text.length || text[i].isWhitespace()))
        }
    }
}

/** What a media button, or the system's media controls, asks of reading aloud. */
enum class MediaAction { TOGGLE, PLAY, PAUSE, NEXT, PREVIOUS, STOP }

/** The media keys a headset or earbuds send, and what each does here. */
object MediaKeys {
    /**
     * What [event] asks for: acted on when the key goes down (its first press, not the repeats while it is held);
     * null for any other key, or the key coming up. A single-button headset's hook toggles, like play/pause.
     */
    fun action(event: KeyEvent): MediaAction? {
        if (event.action != KeyEvent.ACTION_DOWN || event.repeatCount > 0) return null
        return action(event.keyCode)
    }

    fun action(keyCode: Int): MediaAction? = when (keyCode) {
        KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> MediaAction.TOGGLE
        KeyEvent.KEYCODE_MEDIA_PLAY -> MediaAction.PLAY
        KeyEvent.KEYCODE_MEDIA_PAUSE -> MediaAction.PAUSE
        KeyEvent.KEYCODE_MEDIA_NEXT -> MediaAction.NEXT
        KeyEvent.KEYCODE_MEDIA_PREVIOUS -> MediaAction.PREVIOUS
        KeyEvent.KEYCODE_MEDIA_STOP -> MediaAction.STOP
        else -> null
    }

    /** Whether [keyCode] is one of ours: its key coming up is taken too, so no other app gets half a press. */
    fun ours(keyCode: Int) = action(keyCode) != null
}

/** What the media session and the on-watch buttons act on: the reader. */
interface ReadAloudControls {
    fun act(action: MediaAction)
}

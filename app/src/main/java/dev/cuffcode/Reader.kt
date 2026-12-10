package dev.cuffcode

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack
import android.media.MediaCodec
import android.media.MediaFormat
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Plays Opus speech as it arrives: 20 ms frames go through the system's decoder into an audio
 * track, so the start of a reply is heard while the rest is still on its way.
 */
/** [leadSeconds]: how much sound must be waiting before it plays (the bridge's setting, 1.5 s by default). */
class OpusPlayer(leadSeconds: Double = 1.5) {
    /** Samples that must be waiting before the sound starts (48 kHz); under the track's 4 s, else it would never start. */
    private val LEAD = (leadSeconds.coerceIn(0.2, 3.5) * 48_000).toLong()

    private companion object {
        /** How long the sound may sit still at the end before it counts as over (the track can be slow to start). */
        const val STALL_MS = 2_000L
        /** How long the decoder gets to hand over its last frames once the end is signalled. */
        const val DRAIN_MS = 3_000L
    }

    private val codec = MediaCodec.createDecoderByType("audio/opus")
    private val track: AudioTrack
    private val info = MediaCodec.BufferInfo()
    private var frames = 0L
    private var written = 0L
    @Volatile private var stopped = false
    private var ended = false

    init {
        val rate = 48000
        val preSkip = 312
        val format = MediaFormat.createAudioFormat("audio/opus", rate, 1)
        val head = ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN)
            .put("OpusHead".toByteArray()).put(1).put(1).putShort(preSkip.toShort()).putInt(rate).putShort(0).put(0)
        head.flip()
        fun nanos(value: Long) = ByteBuffer.allocate(8).order(ByteOrder.nativeOrder()).putLong(value).also { it.flip() }
        format.setByteBuffer("csd-0", head)
        format.setByteBuffer("csd-1", nanos(preSkip * 1_000_000_000L / rate))
        format.setByteBuffer("csd-2", nanos(80_000_000L))
        codec.configure(format, null, null, 0)
        codec.start()
        val min = AudioTrack.getMinBufferSize(rate, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        track = try {
            AudioTrack.Builder()
                .setAudioAttributes(
                    READ_ALOUD_AUDIO,
                )
                .setAudioFormat(
                    AudioFormat.Builder().setSampleRate(rate).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).setEncoding(AudioFormat.ENCODING_PCM_16BIT).build(),
                )
                .setBufferSizeInBytes(maxOf(min, rate * 2 * 4)) // four seconds
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
        } catch (e: Exception) {
            // No track to play into: the decoder started above is let go, not left running.
            try { codec.stop() } catch (x: Exception) {}
            try { codec.release() } catch (x: Exception) {}
            throw e
        }
        // Otherwise a streaming track may wait for its buffer to fill before making a sound, and a
        // short reply never fills four seconds. When to start is decided by lead().
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            try { track.setStartThresholdInFrames(rate / 10) } catch (e: Exception) {}
        }
    }

    private var playing = false

    /** Starts (or restarts) the sound once [LEAD] of it is waiting, so a late piece doesn't cut a word. */
    private fun lead(force: Boolean = false) {
        val ahead = written - (track.playbackHeadPosition.toLong() and 0xFFFFFFFFL)
        if (playing && ahead <= 0 && !force) {
            // Ran dry: hold until there is a lead again.
            track.pause()
            playing = false
        }
        if (!playing && (force || ahead >= LEAD) && !stopped) {
            track.play()
            playing = true
        }
    }

    /** One piece from the bridge: a count, then each frame as its length and bytes (little-endian). */
    fun feed(piece: ByteArray) {
        val data = ByteBuffer.wrap(piece).order(ByteOrder.LITTLE_ENDIAN)
        if (data.remaining() < 2) return
        val count = data.short.toInt() and 0xFFFF
        repeat(count) {
            if (stopped || data.remaining() < 2) return
            val length = data.short.toInt() and 0xFFFF
            if (length > data.remaining()) return
            val frame = ByteArray(length)
            data.get(frame)
            var queued = false
            while (!queued && !stopped) {
                val slot = codec.dequeueInputBuffer(10_000)
                if (slot >= 0) {
                    codec.getInputBuffer(slot)?.apply { clear(); put(frame) }
                    codec.queueInputBuffer(slot, 0, length, frames++ * 20_000, 0)
                    queued = true
                }
                drain(0)
            }
        }
    }

    private fun drain(wait: Long) {
        while (!stopped) {
            val slot = codec.dequeueOutputBuffer(info, wait)
            if (slot < 0) return
            val out = codec.getOutputBuffer(slot)
            if (out != null && info.size > 0) {
                val pcm = ByteArray(info.size)
                out.position(info.offset)
                out.get(pcm)
                lead()
                track.write(pcm, 0, pcm.size) // blocks while the track is full
                written += pcm.size / 2
                lead()
            }
            val last = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
            codec.releaseOutputBuffer(slot, false)
            if (last) { ended = true; return }
        }
    }

    /** Frames fed so far, 20 ms each. */
    val fed: Long get() = frames

    /** How much of the sound has been played so far, in milliseconds. */
    val playedMs: Long get() = try { (track.playbackHeadPosition.toLong() and 0xFFFFFFFFL) / 48 } catch (e: Exception) { 0L }

    /** Tells the decoder no more is coming and takes what it still holds, up to its end-of-stream mark. */
    private fun drainToEnd() {
        val until = System.currentTimeMillis() + DRAIN_MS
        var queued = false
        while (!queued && !stopped && System.currentTimeMillis() < until) {
            val slot = codec.dequeueInputBuffer(10_000)
            if (slot >= 0) {
                codec.queueInputBuffer(slot, 0, 0, frames * 20_000, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                queued = true
            }
            drain(0)
        }
        while (queued && !stopped && !ended && System.currentTimeMillis() < until) drain(20_000)
    }

    /** Lets what is buffered play out, then lets go of the decoder and the track. */
    fun finish() {
        if (!stopped) {
            drainToEnd()
            lead(force = true)
            // A short reply (under LEAD) only starts playing here, and the track takes a moment to get
            // going: give up only after the sound hasn't moved for a while, else it's cut before a word.
            var last = -1L
            var stuckSince = System.currentTimeMillis()
            while (!stopped) {
                val at = track.playbackHeadPosition.toLong() and 0xFFFFFFFFL
                if (at >= written) break
                val now = System.currentTimeMillis()
                if (at != last) { last = at; stuckSince = now }
                else if (now - stuckSince > STALL_MS) break
                java.lang.Thread.sleep(60)
            }
        }
        release()
    }

    fun stop() {
        stopped = true
        try { track.pause(); track.flush() } catch (e: Exception) {}
    }

    fun release() {
        stopped = true
        playing = false
        try { codec.stop() } catch (e: Exception) {}
        try { codec.release() } catch (e: Exception) {}
        try { track.release() } catch (e: Exception) {}
    }
}

/**
 * What conversation mode reads with: the computer's neural voice through the bridge when it is up, the
 * watch's own voice otherwise. Texts are read in the order given, one message at a time, and can be paused,
 * resumed, skipped and gone back over like a media player's tracks ([Playlist]): by the buttons on the watch,
 * and by a headset's media keys and the system's media controls through a media session ([ReadAloudSession]).
 */
class Reader(private val api: Api, private val local: Speaker, private val app: android.content.Context) : ReadAloudControls {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    /** The messages read and to read, and where reading is; only touched under [lock]. */
    private val list = Playlist()
    /** Nudges the reading loop: something was asked to be read, or resumed. */
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val lock = Any()
    /** Moved on by every stop, pause and skip: the reading under way ends when it no longer matches. */
    @Volatile private var epoch = 0
    @Volatile private var player: OpusPlayer? = null
    /** Where the sound has got to in the message being read (a character of its text), for a pause or a skip to go by. */
    @Volatile private var heard: () -> Int = { 0 }
    /**
     * How fast the computer voice was found to speak, in characters a second: from the last reading whose whole
     * length was known. Voices differ (Flash is slower than Natural), and until a reading's length is known the
     * place in its text is worked out from this.
     */
    @Volatile private var pace = CHARS_PER_SECOND
    private var busy by mutableStateOf(false)
    private var held by mutableStateOf(false)
    private val media by lazy { ReadAloudSession(app, this) }

    /** Something is being read, paused in, or is still to be read (the watch's voice included, when used directly). */
    val speaking: Boolean get() = busy || local.speaking

    /** A message is being read or paused in: the reading controls show. */
    val reading: Boolean get() = busy

    /** Paused by you: the place is kept, and resuming reads on from the sentence it stopped in. */
    val paused: Boolean get() = held

    /**
     * Claude's writing is being read, or is waiting its turn to be: not only a line the app says, such as
     * "Conversation mode on" (see [Waiting]). Not while paused: then [pausedReply].
     */
    val readingReply: Boolean get() = speaking && synchronized(lock) { !list.paused && list.replyLeft() }

    /** A reading of Claude's writing is paused (see [Waiting]: the notice says so and keeps the app in front). */
    val pausedReply: Boolean get() = synchronized(lock) { list.paused && list.current?.reply == true }

    init {
        scope.launch {
            while (true) {
                val next = synchronized(lock) { list.toRead?.let { Triple(it, list.from, epoch) } }
                if (next == null) { wake.receive(); continue }
                val (entry, from, mine) = next
                // Each reading runs by itself, and the loop goes on as soon as a pause, a skip or a stop moves the
                // place: the old reading may still be waiting on the bridge (a request for the next piece waits up
                // to 8 s, and can't be cut short), and the new place must not wait for it. The old one ends by
                // itself when its request comes back, seeing it was moved on.
                val reading = scope.launch {
                    try {
                        read(entry.text, from, mine)
                    } catch (e: CancellationException) {
                        throw e
                    } catch (e: Exception) {
                        // Nothing to read it with: skip it.
                    }
                    // Only a reading nothing has stopped or moved counts as read to its end.
                    synchronized(lock) {
                        if (mine == epoch) { list.done(); heard = { 0 }; changed() }
                    }
                    wake.trySend(Unit)
                }
                while (reading.isActive && mine == epoch) wake.receive()
            }
        }
    }

    /** Reads [text] from character [from] on: the computer's voice, and the watch's voice for whatever that leaves. */
    private suspend fun read(text: String, from: Int, mine: Int) {
        val part = text.substring(from.coerceIn(0, text.length))
        heard = { from }
        if (part.isBlank()) return
        val rest = remote(part, from, mine)
        if (rest.isBlank() || mine != epoch) return
        val base = from + part.length - rest.length
        val got = java.util.concurrent.atomic.AtomicInteger(base)
        heard = { got.get() }
        withContext(Dispatchers.Main) { if (mine == epoch) local.say(rest) { got.set(base + it) } }
        // The watch's voice reads by itself: the next message waits until this one is through, or it
        // would be queued behind it where it can't be paused or skipped.
        val until = System.currentTimeMillis() + 20_000 + rest.length * 100L
        while (mine == epoch && local.speaking && System.currentTimeMillis() < until) delay(100)
    }

    /** Tells the chat's state, and the media session, where reading is. Under [lock]. */
    private fun changed() {
        busy = list.reading
        held = list.paused
        media.show(list.reading, list.paused, list.current?.text.orEmpty())
    }

    /** Asks the bridge to get its voice ready (it takes a while to load). */
    fun warm() {
        if (!Voice.computer) return
        scope.launch {
            try { api.voice(true) } catch (e: CancellationException) { throw e } catch (e: Exception) {}
        }
    }

    /**
     * [marks]: what the caller counted as read for this text, given back by [pause] if it wasn't read through.
     * [reply]: what Claude wrote (a reply, or a chat read from a message on), not a line the app says, such as
     * "Conversation mode on".
     */
    fun say(text: String, marks: List<String> = emptyList(), reply: Boolean = true) {
        if (text.isBlank()) return
        synchronized(lock) {
            list.add(text, marks, reply)
            changed()
        }
        wake.trySend(Unit)
        // Keeps the app in front while this is read, dimmed (see Waiting). (Once it counts as being read.) A line
        // the app says, such as "Conversation mode on", is over in a moment and needs nothing kept in front for it.
        if (Voice.on && reply) Waiting.reading(app)
    }

    /**
     * The chat's replies from before this reading, oldest first, as they are read aloud: Previous goes back into
     * them (see [Playlist.before]). The chat gives them when it opens and whenever it has stopped the reading.
     */
    fun before(texts: List<String>) {
        synchronized(lock) { list.before(texts) }
    }

    /** The texts asked for and not yet read to their end. */
    fun unread(): List<String> = synchronized(lock) { list.unread() }

    /**
     * Starts the bridge reading [text]. When its voice model is still loading (it unloads after a while
     * unused, and loading takes a minute or more), waits for it rather than falling back to the
     * watch's voice, up to [LOAD_WAIT_MS]. Null when there is no computer voice to be had.
     */
    private suspend fun start(text: String, mine: Int): Pair<String, Double>? {
        val until = System.currentTimeMillis() + LOAD_WAIT_MS
        var readyMisses = 0
        var ask = true // usually it is loaded: the first try goes straight to the reading
        while (mine == epoch) {
            if (ask) try { return api.speechStart(text) } catch (e: CancellationException) { throw e } catch (e: Exception) {}
            val state = try { api.voice(true) } catch (e: CancellationException) { throw e } catch (e: Exception) { return null }
            if (state != "starting" && state != "ready") return null // it failed to load, or isn't set up
            if (state == "ready") {
                if (++readyMisses > 1) return null // loaded, yet it won't read this
                ask = true // loaded now: ask for the reading at once
                continue
            }
            if (System.currentTimeMillis() > until) return null
            // Still loading: only its state is asked for until it is ready, one request each time.
            ask = false
            delay(3_000)
        }
        return null
    }

    /**
     * Reads [text] with the bridge's voice. Returns what is left for the watch's own voice to read:
     * nothing when it was read through, all of it when the bridge has no voice, and the part after
     * where the sound got to when the stream broke off.
     */
    private suspend fun remote(text: String, from: Int, mine: Int): String {
        if (!Voice.computer) return text
        val (id, lead) = start(text, mine) ?: return text
        // No decoder or no sound track on this watch: its own voice reads.
        val out = try { OpusPlayer(lead) } catch (e: Exception) { return text }
        player = out
        var whole = false
        // How long the whole reading is, once the bridge has sent all of it: then where the sound is in the
        // text is a plain share of it, not a guess from a speaking rate.
        val totalMs = java.util.concurrent.atomic.AtomicLong(0)
        if (mine == epoch) heard = { from + heardChars(text.length, out.playedMs, totalMs.get(), pace) }
        try {
            var piece = 0
            val patience = ReadPatience()
            while (mine == epoch) {
                val part = try {
                    api.speechRead(id, piece)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    // The watch's network drops for a few seconds now and then (it moves between the
                    // phone and its own Wi-Fi): the bridge keeps the reading, so it is asked again
                    // from where it was. Only a break that lasts, or a reading the bridge no longer
                    // has, hands the rest to the watch's own voice.
                    val wait = if (e.message == GONE) null else patience.failed(System.currentTimeMillis())
                    if (wait == null) {
                        android.util.Log.i("CuffCode", "reading: the rest goes to the watch's voice after ${patience.tries} failed reads at piece $piece (${e.message.orEmpty().take(60)})")
                        break
                    }
                    delay(wait)
                    continue
                }
                patience.worked()
                // A piece that can't be decoded or played ends the stream like a break in it: the
                // watch's own voice reads the rest, where before the whole text was dropped.
                val played = try {
                    for (piece in part.chunks) if (mine == epoch) out.feed(Base64.decode(piece, Base64.DEFAULT))
                    true
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    false
                }
                if (!played) break
                // The bridge says how long the whole reading is as soon as its voice has made it all, well before
                // the last of it is fetched: from then on a pause knows where in the text the sound is.
                if (part.frames > 0 && totalMs.compareAndSet(0, part.frames * 20L)) pace = paceOf(text.length, part.frames * 20L, pace)
                piece = part.next
                if (part.done) { whole = part.error.isEmpty(); if (whole) totalMs.set(out.fed * 20); break }
            }
            if (mine == epoch) {
                try { out.finish() } catch (e: CancellationException) { throw e } catch (e: Exception) { whole = false }
            } else out.stop()
            if (mine != epoch || whole) return ""
            // Cut off: the rest is read by the watch, from about where the sound got to (a little
            // early, so a word is heard twice rather than not at all).
            val gone = (out.fed * 20 * CHARS_PER_SECOND / 1000).toInt() - 40
            val at = if (gone <= 0) 0 else text.lastIndexOfAny(charArrayOf('.', '!', '?', '\n'), gone) + 1
            return text.substring(at.coerceIn(0, text.length))
        } finally {
            if (player === out) player = null
            out.release()
        }
    }

    /** Stops reading: what was still to come is dropped. The message being read stays for Previous. */
    fun stop() {
        halt { list.stop() }
    }

    /**
     * Stops and forgets what was read (the chat was left); returns the marks of the texts that weren't read
     * through, for the caller to read again later.
     */
    fun pause(): List<String> = halt { list.clear() }

    private fun halt(change: () -> List<String>): List<String> {
        val left = synchronized(lock) {
            epoch++
            change().also { changed() }
        }
        player?.stop()
        local.stop()
        return left
    }

    /** A media key, the system's media controls or a button on the watch. Not while the microphone is open: nothing is read over it. */
    override fun act(action: MediaAction) {
        if (Showing.dictating) return
        when (action) {
            MediaAction.TOGGLE -> control { toggle(it) }
            MediaAction.PLAY -> control { resume() }
            MediaAction.PAUSE -> control { pause(it) }
            MediaAction.NEXT -> control { next() }
            MediaAction.PREVIOUS -> control { previous(it) }
            MediaAction.STOP -> stop()
        }
    }

    fun togglePause() = act(MediaAction.TOGGLE)
    fun next() = act(MediaAction.NEXT)
    fun previous() = act(MediaAction.PREVIOUS)

    /**
     * Applies [change] to where reading is, given where the sound has got to in the message being read. When
     * that moves anything, the reading under way ends and the loop starts on the new place (nothing, when paused).
     */
    private fun control(change: Playlist.(Int) -> Unit) {
        synchronized(lock) {
            val was = listOf(list.at, list.from, list.paused, list.size)
            list.change(if (list.paused) list.from else heard())
            if (listOf(list.at, list.from, list.paused, list.size) == was) return
            epoch++
            changed()
            if (list.paused) endPauseLater(epoch)
        }
        player?.stop()
        local.stop()
        // The notice follows: reading again, or paused (see Waiting).
        if (Voice.on) Waiting.reading(app)
        wake.trySend(Unit)
    }

    /** A pause left for [PAUSE_KEEP_MS] ends the reading, so the app doesn't stay in front for good. */
    private fun endPauseLater(paused: Int) {
        scope.launch {
            delay(PAUSE_KEEP_MS)
            // (On the main thread, where the watch's voice is stopped from.)
            withContext(Dispatchers.Main) { if (epoch == paused) stop() }
        }
    }
}

/**
 * Where the sound has got to in a text of [length] characters read by the computer's voice, [playedMs] into it:
 * a share of the text by time once the whole reading's length ([totalMs]) is known; before that, from the voice's
 * speed ([perSecond] characters a second), a little early (better a few words heard twice than missed).
 */
fun heardChars(length: Int, playedMs: Long, totalMs: Long, perSecond: Int = CHARS_PER_SECOND): Int =
    if (totalMs > 0) (length * minOf(playedMs, totalMs) / totalMs).toInt()
    else ((playedMs * perSecond / 1000).toInt() - perSecond).coerceIn(0, length)

/**
 * The voice's speed, in characters a second, as a reading of [length] characters lasting [totalMs] shows it;
 * [was] when the reading is too short to tell (under five seconds), and kept within what speech can be.
 */
fun paceOf(length: Int, totalMs: Long, was: Int): Int =
    if (totalMs < 5_000) was else (length * 1000L / totalMs).toInt().coerceIn(6, 25)

/** How long a paused reading waits to be resumed before it ends. */
private const val PAUSE_KEEP_MS = 10 * 60_000L

/** What the bridge says of a reading it no longer holds (it was restarted): asking again is no use. */
private const val GONE = "No such speech"

/**
 * How long a reading keeps asking the bridge for its next piece when a request fails. One failed
 * request is usually the network changing under the watch, over in a few seconds; the sound already
 * fetched plays on meanwhile, and the bridge keeps the reading. So: again after a short wait that
 * grows, for as long as [giveUpMs] since the first failure in a row; then the watch's own voice takes
 * over. No clock of its own: the caller passes the time.
 */
class ReadPatience(private val giveUpMs: Long = 12_000) {
    private var since = 0L
    var tries = 0
        private set

    /** A request failed at [now]: how long to wait before the next, or null to give up. */
    fun failed(now: Long): Long? {
        if (tries == 0) since = now
        tries++
        if (now - since >= giveUpMs) return null
        return minOf(300L * tries, 2_000L)
    }

    fun worked() { tries = 0 }
}

/** About how fast the computer voice speaks, to find where a broken-off reading got to. */
private const val CHARS_PER_SECOND = 14

/** How long a reading waits for the computer voice to load before the watch's own voice reads instead. */
private const val LOAD_WAIT_MS = 4 * 60_000L

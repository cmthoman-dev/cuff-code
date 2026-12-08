package dev.cuffcode

import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.view.KeyEvent

/**
 * Reading aloud as a media session (the platform MediaSession, no library): what lets a headset's or earbuds' media
 * buttons, the system's media controls and the watch's media surface pause, resume and skip it without
 * touching the watch. The reader tells it where reading is ([show]); what it is asked goes back to the
 * reader ([ReadAloudControls]).
 *
 * The session is made on first use and kept. It is active while a message is read or paused in, and for
 * [LINGER_MS] after the reading ends, so Previous on the earbuds can still hear the last message again; then
 * it steps aside and the buttons go back to whatever played before.
 */
class ReadAloudSession(context: Context, private val controls: ReadAloudControls) {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private var session: MediaSession? = null
    private var title = ""

    /** Where reading is: called from any thread, applied on the main one (nothing waits for it). */
    fun show(reading: Boolean, paused: Boolean, message: String) {
        main.post { update(reading, paused, message) }
    }

    private val idle = Runnable { runCatching { session?.isActive = false } }

    private fun update(reading: Boolean, paused: Boolean, message: String) {
        val s = session ?: if (reading) create() else null
        if (s == null) return
        runCatching {
            main.removeCallbacks(idle)
            s.setPlaybackState(state(if (!reading) PlaybackState.STATE_STOPPED else if (paused) PlaybackState.STATE_PAUSED else PlaybackState.STATE_PLAYING))
            if (reading) {
                val now = titleOf(message)
                if (now != title) {
                    title = now
                    s.setMetadata(MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, now).putString(MediaMetadata.METADATA_KEY_ARTIST, "Claude").build())
                }
                if (!s.isActive) s.isActive = true
            } else main.postDelayed(idle, LINGER_MS)
        }.onFailure { android.util.Log.e("CuffCode", "media session", it) }
    }

    private fun create(): MediaSession? = runCatching {
        MediaSession(app, "Cuff Code reading").also {
            it.setCallback(ReadAloudCallback(controls), main)
            it.setPlaybackToLocal(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            session = it
        }
    }.onFailure { android.util.Log.e("CuffCode", "media session", it) }.getOrNull()

    private fun state(state: Int) = PlaybackState.Builder()
        .setActions(ACTIONS)
        .setState(state, PlaybackState.PLAYBACK_POSITION_UNKNOWN, if (state == PlaybackState.STATE_PLAYING) 1f else 0f)
        .build()

    companion object {
        const val LINGER_MS = 60_000L

        const val ACTIONS = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or PlaybackState.ACTION_PLAY_PAUSE or
            PlaybackState.ACTION_SKIP_TO_NEXT or PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP

        /** What the media controls name the message by: its opening words, on one line. */
        fun titleOf(message: String): String {
            val line = message.replace(Regex("\\s+"), " ").trim()
            return if (line.length <= 60) line else line.take(59).trimEnd() + "…"
        }
    }
}

/**
 * What the session is asked: a media key from a headset or earbuds ([MediaKeys]), or the system's media
 * controls (play, pause, next, previous, stop). Keys that aren't media keys are left to the system.
 */
class ReadAloudCallback(private val controls: ReadAloudControls) : MediaSession.Callback() {
    override fun onMediaButtonEvent(intent: Intent): Boolean {
        val event = keyOf(intent) ?: return false
        if (!MediaKeys.ours(event.keyCode)) return false
        MediaKeys.action(event)?.let(controls::act)
        return true
    }

    override fun onPlay() = controls.act(MediaAction.PLAY)
    override fun onPause() = controls.act(MediaAction.PAUSE)
    override fun onSkipToNext() = controls.act(MediaAction.NEXT)
    override fun onSkipToPrevious() = controls.act(MediaAction.PREVIOUS)
    override fun onStop() = controls.act(MediaAction.STOP)

    @Suppress("DEPRECATION")
    private fun keyOf(intent: Intent): KeyEvent? =
        if (Intent.ACTION_MEDIA_BUTTON != intent.action) null
        else if (android.os.Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT)
}

package dev.cuffcode

import android.app.Activity
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager

/** The choices for [Settings.screenTimeout], in seconds; 0 is the watch's own timeout (the default). */
val SCREEN_TIMEOUTS = listOf(0, 15, 30, 60, 120)

/** What the Screen timeout row and its answers say for [seconds]. */
fun screenTimeoutLabel(seconds: Int) = when {
    seconds <= 0 -> "Watch's own"
    seconds < 60 -> "$seconds seconds"
    seconds == 60 -> "1 minute"
    else -> "${seconds / 60} minutes"
}

/**
 * Conversation mode: how long the screen is kept lit, as the app counts it. [restart] on a touch, a turn of the
 * crown, or new activity (a reply starting to be read, the microphone opening) starts the count again from
 * [timeoutMs]; [end] (the wrist rolled over) stops it at once. [timeoutMs] 0 is the watch's own timeout: the app
 * holds nothing. [pinned] holds the screen whatever the count (sending by itself paused on the dictation screen,
 * where nothing would send from a dimmed screen). Plain arithmetic on the times it is given, so it is tested as is.
 */
class ScreenTimer(var timeoutMs: Long = 0L) {
    private var until = 0L
    var pinned = false

    /** Touched, the crown turned, or something new began: lit for [timeoutMs] from [now]. */
    fun restart(now: Long) { until = if (timeoutMs > 0) now + timeoutMs else 0L }

    /** The wrist rolled over: the count is over, now. */
    fun end() { until = 0L }

    /** Whether the screen is to be kept lit at [now]. */
    fun keepOn(now: Long) = pinned || now < until

    /** How long from [now] until [keepOn] turns false by itself; -1 when it won't (pinned, or not holding). */
    fun leftMs(now: Long): Long = if (pinned || now >= until) -1L else until - now
}

/**
 * The deliberate dim gesture: the wrist rolled so the screen faces the ground. Fed the gravity the watch feels
 * (its own axes: z points out of the screen, so face up reads about +9.8 on z and face down about -9.8), it says
 * [Turn.ROLLED] once the screen has faced down past [FACE_DOWN] for [HOLD_MS], and [Turn.RAISED] when it faces up
 * past [FACE_UP] again after that. It only fires after the screen has been seen facing up (so a watch that is
 * already face down when this starts, someone lying back with it held overhead, does not dim), and once per roll.
 */
class WristRoll {
    enum class Turn { ROLLED, RAISED }

    private var armed = false
    private var downSince = -1L
    private var rolled = false

    /** One reading of gravity on the watch's axes at [now] (milliseconds); what it amounts to, if anything. */
    fun feed(x: Float, y: Float, z: Float, now: Long): Turn? {
        val g = kotlin.math.sqrt(x * x + y * y + z * z)
        if (g < MIN_GRAVITY) return null // falling, or no reading yet: nothing to tell from it
        val up = z / g
        if (up >= FACE_UP) {
            downSince = -1L
            armed = true
            if (rolled) { rolled = false; return Turn.RAISED }
            return null
        }
        if (up > FACE_DOWN || !armed) { downSince = -1L; return null }
        if (downSince < 0) downSince = now
        if (now - downSince < HOLD_MS) return null
        armed = false
        downSince = -1L
        rolled = true
        return Turn.ROLLED
    }

    /** Stopped listening: starts over, needing the screen seen facing up again before a roll counts. */
    fun reset() { armed = false; downSince = -1L; rolled = false }

    companion object {
        /**
         * Facing down this far, as the share of gravity along the screen's own axis: -0.75 is the screen within
         * about 41 degrees of facing straight down, past what a glance at the watch or a tilt while typing does.
         */
        const val FACE_DOWN = -0.75f
        /** Facing up again this far (within about 73 degrees of straight up) re-arms the gesture and counts as raised. */
        const val FACE_UP = 0.3f
        /** How long it must stay face down: long enough that a wave of the arm passing through doesn't dim. */
        const val HOLD_MS = 400L
        /** Below this (m/s²) the reading says nothing about which way is down. */
        const val MIN_GRAVITY = 4f
    }
}

/**
 * Conversation mode's screen, for one activity's window: keeps it lit (`FLAG_KEEP_SCREEN_ON`) for the Screen
 * timeout setting from the last touch, turn of the crown or new activity, as [ScreenTimer] counts, then lets it
 * dim on the watch's own timeout. Rolling the wrist over ([WristRoll]) dims it at once: the hold ends and the
 * window drops to its lowest brightness until it is raised, touched or goes to ambient. Only while [active]
 * (conversation mode is on and this screen is part of it), and the gravity sensor is listened to only while that is
 * so and the screen is lit, to spare the battery. The activity calls [resume], [pause], [ambient] and [touched].
 */
class ScreenKeeper(private val activity: Activity, private val active: () -> Boolean) {
    val timer = ScreenTimer()
    private val roll = WristRoll()
    private val main = Handler(Looper.getMainLooper())
    private val sensors by lazy { activity.getSystemService(SensorManager::class.java) }
    private val gravity: Sensor? by lazy { sensors?.let { it.getDefaultSensor(Sensor.TYPE_GRAVITY) ?: it.getDefaultSensor(Sensor.TYPE_ACCELEROMETER) } }
    private var resumed = false
    private var inAmbient = false
    private var listening = false
    /** The window was dimmed by the gesture, and is still. */
    var rolledDim = false
        private set

    private val expire = Runnable { apply() }

    private val listener = object : SensorEventListener {
        override fun onSensorChanged(event: SensorEvent) {
            val v = event.values
            if (v.size < 3) return
            when (roll.feed(v[0], v[1], v[2], SystemClock.uptimeMillis())) {
                WristRoll.Turn.ROLLED -> rolled()
                WristRoll.Turn.RAISED -> raised()
                null -> {}
            }
        }
        override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
    }

    /** The app came to the front: counts as new activity. */
    fun resume() {
        resumed = true
        live.add(this)
        touched()
    }

    /** The app left the front: nothing is held, nothing listened to. */
    fun pause() {
        resumed = false
        live.remove(this)
        brighten()
        main.removeCallbacks(expire)
        hold(false)
        listen(false)
    }

    /** The screen went to ambient ([entered]) or came back from it (raised, touched, or woken for a reply). */
    fun ambient(entered: Boolean) {
        inAmbient = entered
        // Dimmed by the watch itself now: its own ambient brightness, not the gesture's.
        brighten()
        if (entered) apply() else touched()
    }

    /** A touch, a turn of the crown, or new activity: the count starts again (and a gesture's dimming is undone). */
    fun touched() {
        brighten()
        timer.timeoutMs = Settings(activity).screenTimeout * 1000L
        timer.restart(SystemClock.uptimeMillis())
        apply()
    }

    /** Held lit whatever the count, or no longer (sending paused on the dictation screen). */
    fun pin(on: Boolean) {
        if (timer.pinned == on) return
        timer.pinned = on
        if (on) brighten()
        apply()
    }

    /** The wrist rolled over: dim now, and the count is over. Not while pinned: that screen must stay usable. */
    fun rolled() {
        if (timer.pinned || !active()) return
        timer.end()
        rolledDim = true
        val lp = activity.window.attributes
        lp.screenBrightness = DIM_BRIGHTNESS
        activity.window.attributes = lp
        apply()
    }

    /** Raised again after a roll: back as it was, as after a touch. */
    fun raised() { if (rolledDim) touched() }

    private fun brighten() {
        if (!rolledDim) return
        rolledDim = false
        val lp = activity.window.attributes
        lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
        activity.window.attributes = lp
    }

    /** Holds or lets go of the screen as the count says, and listens for the gesture only while it can matter. */
    private fun apply() {
        main.removeCallbacks(expire)
        val on = active()
        val now = SystemClock.uptimeMillis()
        // (Pinned holds even dimmed, as before this setting; the count holds only a lit screen.)
        hold(resumed && on && (timer.pinned || (!inAmbient && timer.keepOn(now))))
        val left = timer.leftMs(now)
        if (resumed && on && !inAmbient && left > 0) main.postDelayed(expire, left)
        listen(resumed && on && !inAmbient)
    }

    private fun hold(on: Boolean) {
        if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    private fun listen(on: Boolean) {
        if (on == listening) return
        val s = sensors ?: return
        val sensor = gravity ?: return
        listening = on
        if (on) s.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_UI)
        else { s.unregisterListener(listener); roll.reset() }
    }

    companion object {
        /** The window's brightness after the gesture: the lowest the panel shows, not off. */
        const val DIM_BRIGHTNESS = 0.01f
        private val live = java.util.Collections.newSetFromMap(java.util.WeakHashMap<ScreenKeeper, Boolean>())
        private val ui = Handler(Looper.getMainLooper())

        /** New activity in conversation mode (a reply starting to be read): every screen in front counts again. */
        fun activity() { ui.post { live.toList().forEach { it.touched() } } }
    }
}

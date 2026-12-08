package dev.cuffcode

import android.app.Activity
import android.hardware.Sensor
import android.hardware.SensorManager
import android.os.Looper
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.WindowManager
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode
import org.robolectric.shadows.ShadowSensor
import java.time.Duration

/** A screen of conversation mode, as the chat and the dictation screen wire it: interaction goes to the keeper. */
class KeeperActivity : Activity() {
    var on = true
    val keeper = ScreenKeeper(this) { on }
    override fun onResume() { super.onResume(); keeper.resume() }
    override fun onPause() { keeper.pause(); super.onPause() }
    override fun onUserInteraction() { super.onUserInteraction(); keeper.touched() }
}

/**
 * Conversation mode's screen on a window: held lit (FLAG_KEEP_SCREEN_ON) for the Screen timeout from the last touch,
 * turn of the crown or new activity, let go after it, held while sending is paused, and dimmed at once by the
 * wrist rolled over, which is listened for only while it can matter.
 */
@RunWith(RobolectricTestRunner::class)
@LooperMode(LooperMode.Mode.PAUSED)
@Config(sdk = [34])
class ScreenKeeperTest {
    private lateinit var activity: KeeperActivity
    private lateinit var controller: org.robolectric.android.controller.ActivityController<KeeperActivity>
    private val sensors get() = shadowOf(activity.getSystemService(SensorManager::class.java))

    private fun timeout(seconds: Int) { Settings(org.robolectric.RuntimeEnvironment.getApplication()).screenTimeout = seconds }

    private fun start(seconds: Int) {
        timeout(seconds)
        controller = Robolectric.buildActivity(KeeperActivity::class.java)
        activity = controller.get()
        shadowOf(activity.getSystemService(SensorManager::class.java)).addSensor(ShadowSensor.newInstance(Sensor.TYPE_GRAVITY))
        controller.setup()
    }

    @After fun done() { runCatching { controller.pause().stop().destroy() }; timeout(0) }

    private val lit get() = activity.window.attributes.flags and WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON != 0
    private fun pass(ms: Long) = shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ms))

    private fun tap() {
        val t = SystemClock.uptimeMillis()
        activity.dispatchTouchEvent(MotionEvent.obtain(t, t, MotionEvent.ACTION_DOWN, 50f, 50f, 0))
        activity.dispatchTouchEvent(MotionEvent.obtain(t, t, MotionEvent.ACTION_UP, 50f, 50f, 0))
    }

    private fun crown() {
        val props = MotionEvent.PointerProperties().apply { id = 0 }
        val coords = MotionEvent.PointerCoords().apply { setAxisValue(MotionEvent.AXIS_SCROLL, -1f) }
        val t = SystemClock.uptimeMillis()
        val e = MotionEvent.obtain(t, t, MotionEvent.ACTION_SCROLL, 1, arrayOf(props), arrayOf(coords), 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_ROTARY_ENCODER, 0)
        activity.dispatchGenericMotionEvent(e)
    }

    /** Gravity with the screen facing up (+1) or down (-1), fed for [ms] at the sensor's rate. */
    private fun facing(up: Float, ms: Long) {
        var left = ms
        while (left >= 0) {
            val sensor = activity.getSystemService(SensorManager::class.java).getDefaultSensor(Sensor.TYPE_GRAVITY)!!
            val e = org.robolectric.shadows.SensorEventBuilder.newBuilder()
                .setSensor(sensor).setTimestamp(SystemClock.elapsedRealtimeNanos()).setValues(floatArrayOf(0f, 0f, 9.81f * up)).build()
            sensors.sendSensorEventToListeners(e)
            pass(60); left -= 60
        }
    }

    @Test fun eachSettingHoldsTheScreenThatLongThenLetsGo() {
        for (seconds in SCREEN_TIMEOUTS.filter { it > 0 }) {
            start(seconds)
            assertTrue("$seconds s: held on opening", lit)
            pass(seconds * 1000L - 100)
            assertTrue("$seconds s: still held", lit)
            pass(200)
            assertFalse("$seconds s: let go", lit)
            done()
        }
    }

    @Test fun theWatchsOwnTimeoutHoldsNothing() {
        start(0)
        assertFalse(lit)
        tap()
        assertFalse(lit)
    }

    @Test fun aTouchStartsTheCountAgain() {
        start(15)
        pass(10_000)
        tap()
        pass(10_000)
        assertTrue("held past the first count", lit)
        pass(5_100)
        assertFalse(lit)
    }

    @Test fun theCrownStartsTheCountAgain() {
        start(15)
        pass(10_000)
        crown()
        pass(10_000)
        assertTrue("held past the first count", lit)
        pass(5_100)
        assertFalse(lit)
    }

    @Test fun newActivityStartsTheCountAgain() {
        // A reply starting to be read (Showing.reading), as the chat sets it.
        start(15)
        pass(10_000)
        Showing.reading = true
        pass(10_000)
        assertTrue("held past the first count", lit)
        pass(5_100)
        assertFalse(lit)
        Showing.reading = false
    }

    @Test fun pausedSendingHoldsWhateverTheSetting() {
        for (seconds in listOf(0, 15)) {
            start(seconds)
            activity.keeper.pin(true)
            pass(60_000)
            assertTrue("$seconds s: held while paused", lit)
            facing(1f, 200); facing(-1f, 1_000)
            assertTrue("$seconds s: the gesture doesn't dim it", lit)
            assertFalse(activity.keeper.rolledDim)
            activity.keeper.pin(false)
            assertFalse("$seconds s: let go on resuming", lit)
            done()
        }
    }

    @Test fun rollingTheWristDimsAtOnceAndEndsTheCount() {
        start(120)
        facing(1f, 200)
        assertTrue(lit)
        facing(-1f, WristRoll.HOLD_MS + 120)
        assertFalse("the count is over", lit)
        assertTrue(activity.keeper.rolledDim)
        assertEquals(ScreenKeeper.DIM_BRIGHTNESS, activity.window.attributes.screenBrightness)
        // Raised again: as after a touch.
        facing(1f, 100)
        assertFalse(activity.keeper.rolledDim)
        assertEquals(WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE, activity.window.attributes.screenBrightness)
        assertTrue(lit)
    }

    @Test fun aTouchAfterTheRollBrightensItToo() {
        start(30)
        facing(1f, 200); facing(-1f, 600)
        assertTrue(activity.keeper.rolledDim)
        tap()
        assertFalse(activity.keeper.rolledDim)
        assertTrue(lit)
    }

    @Test fun theGestureWorksWithTheWatchsOwnTimeoutToo() {
        start(0)
        facing(1f, 200); facing(-1f, 600)
        assertTrue(activity.keeper.rolledDim)
    }

    @Test fun theSensorIsListenedToOnlyWhileItCanMatter() {
        start(30)
        assertEquals(1, sensors.listeners.size)
        // Dimmed by the watch (ambient): not listened to.
        activity.keeper.ambient(true)
        assertEquals(0, sensors.listeners.size)
        assertFalse("nothing held dimmed", lit)
        activity.keeper.ambient(false)
        assertEquals(1, sensors.listeners.size)
        assertTrue("woken: counts as a touch", lit)
        // Conversation mode off (or no chat in front): nothing held, nothing listened to.
        activity.on = false
        tap()
        assertEquals(0, sensors.listeners.size)
        assertFalse(lit)
        activity.on = true
        tap()
        assertEquals(1, sensors.listeners.size)
        // Away from the app.
        controller.pause()
        assertEquals(0, sensors.listeners.size)
        assertFalse(lit)
    }

    @Test fun offNothingIsHeld() {
        timeout(60)
        controller = Robolectric.buildActivity(KeeperActivity::class.java)
        activity = controller.get()
        activity.on = false
        shadowOf(activity.getSystemService(SensorManager::class.java)).addSensor(ShadowSensor.newInstance(Sensor.TYPE_GRAVITY))
        controller.setup()
        assertFalse(lit)
        tap()
        assertFalse(lit)
        assertEquals(0, sensors.listeners.size)
    }
}

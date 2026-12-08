package dev.cuffcode

import android.content.Intent
import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** A headset's or earbuds' media keys, and the system's media controls, reach reading aloud (see ReadAloudSession). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MediaKeysTest {
    private val asked = ArrayList<MediaAction>()
    private val callback = ReadAloudCallback(object : ReadAloudControls { override fun act(action: MediaAction) { asked.add(action) } })

    private fun press(keyCode: Int, action: Int = KeyEvent.ACTION_DOWN, repeat: Int = 0): Boolean =
        callback.onMediaButtonEvent(Intent(Intent.ACTION_MEDIA_BUTTON).putExtra(Intent.EXTRA_KEY_EVENT, KeyEvent(0L, 0L, action, keyCode, repeat)))

    @Test fun eachMediaKeyAsksForItsAction() {
        val keys = mapOf(
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE to MediaAction.TOGGLE,
            KeyEvent.KEYCODE_HEADSETHOOK to MediaAction.TOGGLE,
            KeyEvent.KEYCODE_MEDIA_PLAY to MediaAction.PLAY,
            KeyEvent.KEYCODE_MEDIA_PAUSE to MediaAction.PAUSE,
            KeyEvent.KEYCODE_MEDIA_NEXT to MediaAction.NEXT,
            KeyEvent.KEYCODE_MEDIA_PREVIOUS to MediaAction.PREVIOUS,
            KeyEvent.KEYCODE_MEDIA_STOP to MediaAction.STOP,
        )
        for ((key, action) in keys) {
            asked.clear()
            assertTrue("key $key is taken", press(key))
            assertEquals(listOf(action), asked)
        }
    }

    @Test fun aPressActsOnceWhenTheKeyGoesDown() {
        assertTrue(press(KeyEvent.KEYCODE_MEDIA_NEXT))
        // Its coming up and the repeats while held are taken (no other app gets half a press) but do nothing more.
        assertTrue(press(KeyEvent.KEYCODE_MEDIA_NEXT, repeat = 1))
        assertTrue(press(KeyEvent.KEYCODE_MEDIA_NEXT, KeyEvent.ACTION_UP))
        assertEquals(listOf(MediaAction.NEXT), asked)
    }

    @Test fun otherKeysAreLeftAlone() {
        assertFalse(press(KeyEvent.KEYCODE_VOLUME_UP))
        assertFalse(press(KeyEvent.KEYCODE_STEM_1))
        assertFalse(callback.onMediaButtonEvent(Intent(Intent.ACTION_MEDIA_BUTTON)))
        assertTrue(asked.isEmpty())
    }

    @Test fun theSystemsMediaControlsAskTheSame() {
        callback.onPlay(); callback.onPause(); callback.onSkipToNext(); callback.onSkipToPrevious(); callback.onStop()
        assertEquals(listOf(MediaAction.PLAY, MediaAction.PAUSE, MediaAction.NEXT, MediaAction.PREVIOUS, MediaAction.STOP), asked)
    }

    @Test fun theMediaControlsNameAMessageByItsOpeningWords() {
        assertEquals("The trail map works offline.", ReadAloudSession.titleOf("The trail map\nworks   offline."))
        val long = ReadAloudSession.titleOf("word ".repeat(30))
        assertTrue(long, long.length <= 60 && long.endsWith("…"))
    }
}

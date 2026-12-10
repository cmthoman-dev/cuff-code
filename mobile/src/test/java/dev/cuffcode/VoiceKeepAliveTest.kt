package dev.cuffcode

import android.app.Application
import android.app.Notification
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * The phone's foreground notice: up only while a voice message is relayed or the watch's screen is kept up
 * to date without notification access, saying which, and down when neither is.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class VoiceKeepAliveTest {
    private val context: Application get() = RuntimeEnvironment.getApplication()

    @Before fun nothingRunning() {
        repeat(5) { VoiceKeepAlive.end(context) }
        VoiceKeepAlive.sync(context, false)
        val app = shadowOf(context)
        app.clearStartedServices()
        while (app.nextStoppedService != null) Unit
    }

    /** What the notice says once the service has posted it. */
    private fun posted(): String? {
        val service = Robolectric.buildService(VoiceKeepAlive::class.java).create().startCommand(0, 1).get()
        val note: Notification? = shadowOf(service).lastForegroundNotification
        return note?.extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString()
    }

    @Test fun eachReasonSaysWhatItIs() {
        assertNull(VoiceKeepAlive.text(0, false))
        assertEquals("Relaying a voice message from the watch", VoiceKeepAlive.text(1, false))
        assertEquals("Keeping the watch's screen up to date", VoiceKeepAlive.text(0, true))
        // A relay is the more pressing: cut off, the message is lost.
        assertEquals(VoiceKeepAlive.RELAYING, VoiceKeepAlive.text(2, true))
    }

    @Test fun aRelaySaysSoAndStopsWhenItEnds() {
        VoiceKeepAlive.begin(context)
        assertTrue(shadowOf(context).nextStartedService != null)
        assertEquals(VoiceKeepAlive.RELAYING, posted())
        VoiceKeepAlive.end(context)
        assertTrue(shadowOf(context).nextStoppedService != null)
        assertNull(VoiceKeepAlive.now())
    }

    @Test fun keepingTheScreenUpToDateDoesNotSayItRelaysAMessage() {
        // It used to say "Connected to the watch" for both.
        VoiceKeepAlive.sync(context, true)
        assertEquals(VoiceKeepAlive.SYNCING, posted())
        VoiceKeepAlive.sync(context, false)
        assertNull(VoiceKeepAlive.now())
    }

    @Test fun aRelayEndingWhileTheScreenIsKeptUpToDateLeavesThatText() {
        VoiceKeepAlive.sync(context, true)
        VoiceKeepAlive.begin(context)
        assertEquals(VoiceKeepAlive.RELAYING, posted())
        val app = shadowOf(context)
        app.clearStartedServices()
        VoiceKeepAlive.end(context)
        // Not stopped: the text changes, posted anew.
        assertNull(app.nextStoppedService)
        assertTrue(app.nextStartedService != null)
        assertEquals(VoiceKeepAlive.SYNCING, posted())
    }

    @Test fun moreEndsThanBeginsDoNotStopItWhileTheScreenIsKeptUpToDate() {
        VoiceKeepAlive.sync(context, true)
        VoiceKeepAlive.end(context)
        assertEquals(VoiceKeepAlive.SYNCING, VoiceKeepAlive.now())
    }
}

package dev.cuffcode

import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * Turning conversation mode on asks for notifications (the ongoing activity that keeps the chat in front when
 * the screen dims is one), when they are missing and Android would still ask; it turns on whatever the answer.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NoticePermissionTest {
    private val context get() = ApplicationProvider.getApplicationContext<Application>()
    private val settings get() = Settings(context)
    private val asked = ArrayList<String>()
    private val said = ArrayList<String>()
    private var wouldShow = false

    private fun switch(sdk: Int = 34) = NoticePermission.switch(context, settings, { said.add(it) }, {}, { asked.add(it) }, { wouldShow }, sdk)

    private fun notice(): String? =
        shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications
            .firstOrNull { it.channelId == "waiting" }?.extras?.getCharSequence(Notification.EXTRA_TEXT)?.toString()

    @Before fun offAndNeverAsked() {
        Voice.on = false
        settings.noticeAsked = false
        Showing.awaitingVoice = false
        Showing.resumed = true
        Waiting.readingReply = { false }
        shadowOf(context).denyPermissions(NoticePermission.PERMISSION)
    }

    @After fun reset() {
        Voice.on = false
        Showing.awaitingVoice = false
        Showing.resumed = false
        Waiting.readingReply = { Voice.readingReply() }
        Waiting.update(context)
        shadowOf(Looper.getMainLooper()).idle()
    }

    @Test fun turningOnWithoutThePermissionAsksForIt() {
        switch()
        assertTrue(Voice.on)
        assertTrue(settings.speak)
        assertEquals(listOf(NoticePermission.PERMISSION), asked)
        assertEquals(listOf("Conversation mode on"), said)
    }

    @Test fun turningOnWithThePermissionAsksNothing() {
        shadowOf(context).grantPermissions(NoticePermission.PERMISSION)
        switch()
        assertTrue(Voice.on)
        assertTrue(asked.isEmpty())
    }

    @Test fun turningOffAsksNothing() {
        Voice.on = true
        switch()
        assertFalse(Voice.on)
        assertTrue(asked.isEmpty())
    }

    @Test fun beforeAndroid13ThereIsNothingToAsk() {
        switch(sdk = 32)
        assertTrue(Voice.on)
        assertTrue(asked.isEmpty())
    }

    @Test fun refusedOnceItAsksOnTheNextTurningOnRefusedForGoodNever() {
        switch() // asked, refused
        switch() // off
        wouldShow = true // Android would show it once more
        switch()
        assertEquals(2, asked.size)
        switch() // off
        wouldShow = false // refused again: Android shows it no more
        switch()
        assertEquals(2, asked.size)
        assertTrue(Voice.on)
    }

    @Test fun onceAPerTurningOnAtMost() {
        wouldShow = true
        switch()
        assertEquals(1, asked.size)
    }

    @Test fun grantedTheNoticeGoesUpAtOnceForWhatNeedsIt() {
        Voice.on = true
        // A reply awaited while the notice could not be posted.
        Showing.awaitingVoice = true
        shadowOf(context).grantPermissions(NoticePermission.PERMISSION)
        NoticePermission.answered(context, true) { said.add(it) }
        assertEquals("Waiting for the reply", notice())
        assertTrue(said.isEmpty())
    }

    @Test fun refusedItSaysWhatThatMeans() {
        Voice.on = true
        NoticePermission.answered(context, false) { said.add(it) }
        assertEquals(listOf("Without notifications, the watch may leave the chat when the screen dims."), said)
    }

    @Test fun theRule() {
        assertTrue(NoticePermission.shouldAsk(33, granted = false, askedBefore = false, wouldShow = false))
        assertTrue(NoticePermission.shouldAsk(33, granted = false, askedBefore = true, wouldShow = true))
        assertFalse(NoticePermission.shouldAsk(33, granted = false, askedBefore = true, wouldShow = false))
        assertFalse(NoticePermission.shouldAsk(33, granted = true, askedBefore = false, wouldShow = false))
        assertFalse(NoticePermission.shouldAsk(32, granted = false, askedBefore = false, wouldShow = false))
    }
}

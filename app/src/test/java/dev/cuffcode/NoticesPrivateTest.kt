package dev.cuffcode

import android.app.Notification
import android.app.NotificationManager
import android.content.Context
import androidx.test.core.app.ApplicationProvider
import com.google.android.gms.wearable.MessageEvent
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.mockito.Mockito.mock
import org.mockito.Mockito.`when`
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * What a notification says on a locked watch: that a chat needs you or replied, and nothing of the
 * command or the reply (their words show only once the watch is unlocked).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NoticesPrivateTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    private fun posted(): List<Notification> =
        shadowOf(context.getSystemService(NotificationManager::class.java)).allNotifications

    private fun text(n: Notification, key: String) = n.extras.getCharSequence(key)?.toString().orEmpty()

    private fun assertPrivate(n: Notification, says: String) {
        assertEquals(Notification.VISIBILITY_PRIVATE, n.visibility)
        val open = n.publicVersion
        assertNotNull("no public version", open)
        assertEquals(says, text(open, Notification.EXTRA_TEXT))
        // Nothing of the chat or the command is in what shows locked.
        for (key in listOf(Notification.EXTRA_TITLE, Notification.EXTRA_TEXT, Notification.EXTRA_BIG_TEXT, Notification.EXTRA_SUB_TEXT)) {
            val shown = text(open, key)
            assertFalse(key + ": " + shown, shown.contains("rm -rf") || shown.contains("Quarterly") || shown.contains("secret"))
        }
    }

    @Test fun aPermissionRequestShowsOnlyThatAChatNeedsYouWhenLocked() {
        PermissionNotice.show(context, JSONObject().put("id", "p1").put("title", "Bash").put("text", "rm -rf /home/me/secret"))
        val n = posted().single()
        // Unlocked it is the request itself, with its buttons.
        assertTrue(text(n, Notification.EXTRA_BIG_TEXT).contains("rm -rf"))
        assertEquals(2, n.actions.size)
        assertPrivate(n, "A chat needs you")
    }

    @Test fun aReplyShowsOnlyThatAChatRepliedWhenLocked() {
        Settings(context).notify = true
        val service = Robolectric.setupService(DoneListener::class.java)
        val event = mock(MessageEvent::class.java)
        val note = JSONObject().put("session", "s1").put("project", "p").put("title", "Quarterly numbers").put("text", "The secret figure is 42").put("time", 5)
        `when`(event.path).thenReturn(DoneListener.PATH)
        `when`(event.data).thenReturn(note.toString().toByteArray())
        service.onMessageReceived(event)
        val n = posted().single()
        assertTrue(text(n, Notification.EXTRA_BIG_TEXT).contains("secret figure"))
        assertPrivate(n, "A chat replied")
    }
}

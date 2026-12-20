package dev.cuffcode

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * The bridge the phone relays the watch's requests to, and the pin of its key: learnt from the watch's
 * messages and from pairing, kept, and every relayed request held to it.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class BridgeTest {
    @Test fun waitTitlesIdentifyNewCodexChats() {
        val wait = org.json.JSONObject().put("project", "openai.codex")
        assertEquals("Codex", Waits.title(wait))
        assertEquals("Codex", Waits.title(wait.put("project", "openai.codex.work")))
        assertEquals("Antigravity", Waits.title(org.json.JSONObject().put("project", "google.antigravity")))
        assertEquals("Antigravity", Waits.title(org.json.JSONObject().put("project", "google.antigravity.work")))
        assertEquals("Fix the build", Waits.title(wait.put("title", "Fix the build")))
        assertEquals("Claude", Waits.title(org.json.JSONObject()))
    }

    private val context: Context get() = RuntimeEnvironment.getApplication()
    private val home = "https://192.168.1.5:8477"
    // Made-up pins: 43 characters of base64url, as the bridge writes them.
    private val pinA = "qovJFSn8htpqu_HYfKiVwGvIrAkrCGQ4CbwyGakr7JE"
    private val pinB = "9qQDPJG4tIUgkfXkTlrxvirnVt0X8ZglRbVZCgtTEV8"

    private fun prefs() = context.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    @Before fun clear() {
        prefs().edit().clear().commit()
        Bridge.reload()
    }

    /** What a new start of the app sees: only what was saved. */
    private fun restart() = Bridge.reload()

    @Test fun aPinChangeFromTheWatchReplacesTheKeptOne() {
        assertTrue(Bridge.learn(context, home, pinA))
        // The watch paired again (the bridge made a new key): its next message names the new pin.
        assertTrue(Bridge.allows(context, "$home/api/home", pinB))
        assertEquals(pinB, Bridge.pin(context))
        restart()
        assertEquals(pinB, Bridge.pin(context))
        assertEquals(pinB, Bridge.pinFor(context, "$home/api/sync"))
    }

    @Test fun aMessageWithNoPinKeepsTheOneKept() {
        assertTrue(Bridge.learn(context, home, pinA))
        assertTrue(Bridge.learn(context, "$home/api/push", null))
        assertEquals(pinA, Bridge.pin(context))
        assertTrue(Bridge.allows(context, "$home/api/home", null))
        restart()
        assertEquals(pinA, Bridge.pin(context))
        // No pin for a bridge it has none for: not taken.
        assertFalse(Bridge.learn(context, "https://other.example:8477", null))
        assertEquals(home, Bridge.origin(context))
    }

    @Test fun aKeptPlainHttpBridgeIsReplacedByTheFirstHttpsOne() {
        // As an older app saved it: plain http, no pin.
        prefs().edit().putString("origin", "http://192.168.1.5:8477").commit()
        restart()
        assertFalse("plain http is never allowed", Bridge.allows(context, "http://192.168.1.5:8477/api/home", pinA))
        assertNull("no pin for the old address", Bridge.pinFor(context, "$home/api/home"))
        assertTrue(Bridge.allows(context, "$home/api/home", pinA))
        assertEquals(home, Bridge.origin(context))
        assertEquals(pinA, Bridge.pin(context))
    }

    @Test fun aRequestToAnotherPlaceIsRefusedAndChangesNothing() {
        assertTrue(Bridge.learn(context, home, pinA))
        for (other in listOf("https://evil.example/api/home", "https://192.168.1.5:9999/api/home", "https://192.168.1.6:8477/api/home", "http://192.168.1.5:8477/api/home")) {
            assertFalse(other, Bridge.allows(context, other, pinB))
            assertFalse(other, Bridge.allows(context, other, null))
            assertNull(other, Bridge.pinFor(context, other))
        }
        assertEquals(home, Bridge.origin(context))
        assertEquals(pinA, Bridge.pin(context))
        assertEquals(pinA, Bridge.pinFor(context, "$home/api/home"))
    }

    @Test fun pairingTheWatchNamesTheBridge() {
        val link = Pairing.parse("cuffcode://pair?url=https%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456&pin=$pinA")!!
        assertTrue(Bridge.learn(context, link.url, link.pin))
        assertEquals(home, Bridge.origin(context))
        assertEquals(pinA, Bridge.pin(context))
        assertTrue(Pairing.isOld("cuffcode://pair?url=http%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456"))
        assertFalse(Pairing.isOld("https://192.168.1.5:8477"))
    }
}

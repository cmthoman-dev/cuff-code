package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The watch keeps the bridge's https address, token and the pin of its key together, set by a parsed
 * pairing link and in no other way; plain http or no pin is no pairing.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PairPinTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val pin = TestBridgeKey.PIN_A

    @Before fun clear() {
        context.getSharedPreferences("bridge", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test fun pairingKeepsAddressTokenAndPinTogether() {
        Settings(context).pair(TestBridgeKey.link("https://192.168.1.5:8477/", "abcdef123456"))
        val s = Settings(context)
        assertEquals("https://192.168.1.5:8477", s.url)
        assertEquals("abcdef123456", s.token)
        assertEquals(pin, s.pin)
        assertTrue(s.configured)
        assertFalse(s.pairedBeforeHttps)
    }

    @Test fun thePhoneSendsTheLinkAndTheWatchParsesItTheSameWay() {
        val service = Robolectric.setupService(DoneListener::class.java)
        val link = "cuffcode://pair?url=https%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456&pin=$pin"
        val answer = JSONObject(String(service.onRequest("phone", DoneListener.PAIR_PATH, JSONObject().put("link", link).toString().toByteArray())!!.result))
        assertTrue(answer.toString(), answer.getBoolean("ok"))
        val s = Settings(context)
        assertEquals("https://192.168.1.5:8477", s.url)
        assertEquals("abcdef123456", s.token)
        assertEquals(pin, s.pin)
    }

    @Test fun theAddressTokenAndPinOnTheirOwnAreNotAPairing() {
        val service = Robolectric.setupService(DoneListener::class.java)
        Settings(context).pair(TestBridgeKey.link("https://192.168.1.5:8477", "abcdef123456"))
        val requests = listOf(
            // What an older phone app sent: the parts, not the link.
            JSONObject().put("url", "https://evil.example").put("token", "abcdef123456").put("pin", TestBridgeKey.PIN_B),
            JSONObject().put("link", "cuffcode://pair?url=http%3A%2F%2Fevil.example&token=abcdef123456&pin=$pin"),
            JSONObject().put("link", "cuffcode://pair?url=https%3A%2F%2Fevil.example&token=abcdef123456"),
            JSONObject().put("link", "https://evil.example"),
        )
        for (request in requests) {
            val answer = JSONObject(String(service.onRequest("phone", DoneListener.PAIR_PATH, request.toString().toByteArray())!!.result))
            assertFalse(request.toString(), answer.getBoolean("ok"))
        }
        val s = Settings(context)
        assertEquals("https://192.168.1.5:8477", s.url)
        assertEquals(pin, s.pin)
        assertEquals("abcdef123456", s.token)
    }

    @Test fun onlyAPairingLinkMakesAPairing() {
        val good = "cuffcode://pair?url=https%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456&pin=$pin"
        val link = BridgeUrl.Link.parse(good)!!
        assertEquals("https://192.168.1.5:8477", link.url)
        assertEquals(pin.take(12), link.pinStart)
        assertEquals(good, link.text)
        for (bad in listOf(
            "cuffcode://pair?url=http%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456&pin=$pin", // plain http
            "cuffcode://pair?url=https%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456", // no pin
            "cuffcode://pair?url=https%3A%2F%2F192.168.1.5%3A8477&token=abcdef123456&pin=not-a-pin",
            "cuffcode://pair?url=https%3A%2F%2F192.168.1.5%40evil.com&token=abcdef123456&pin=$pin", // a user name
            "cuffcode://pair?url=https%3A%2F%2Fevil.com&url=https%3A%2F%2F192.168.1.5&token=abcdef123456&pin=$pin", // named twice
            "cuffcode://pair?url=https%3A%2F%2F192.168.1.5&token=abc%zzdef123456&pin=$pin", // a bad escape
            "cuffcode://pair?url=https%3A%2F%2F192.168.1.5&token=abcdef 123456&pin=$pin", // a space
            "cuffcode://other?url=https%3A%2F%2F192.168.1.5&token=abcdef123456&pin=$pin",
            "https://192.168.1.5:8477",
            null,
        )) assertNull(bad, BridgeUrl.Link.parse(bad))
    }

    @Test fun aWatchPairedBeforeTheBridgeUsedHttpsHasToPairAgain() {
        // As an older app saved it: a plain http address and a token, no pin.
        context.getSharedPreferences("bridge", Context.MODE_PRIVATE).edit().putString("url", "http://192.168.1.5:8477").putString("token", "x").commit()
        val s = Settings(context)
        assertFalse(s.configured)
        assertTrue(s.pairedBeforeHttps)
        s.pair(TestBridgeKey.link("https://192.168.1.5:8477", "abcdef123456"))
        assertTrue(s.configured)
        assertFalse(s.pairedBeforeHttps)
    }
}

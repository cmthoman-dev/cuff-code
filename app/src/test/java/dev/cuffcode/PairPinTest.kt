package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The watch keeps the bridge's https address, token and the pin of its key together, set by pairing
 * and in no other way; plain http or no pin is no pairing.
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
        Settings(context).pair("https://192.168.1.5:8477/", "abcdef123456", pin)
        val s = Settings(context)
        assertEquals("https://192.168.1.5:8477", s.url)
        assertEquals("abcdef123456", s.token)
        assertEquals(pin, s.pin)
        assertTrue(s.configured)
        assertFalse(s.pairedBeforeHttps)
    }

    @Test fun plainHttpOrNoPinIsRefusedAndWhatWasSavedStays() {
        val s = Settings(context)
        s.pair("https://192.168.1.5:8477", "abcdef123456", pin)
        for ((url, p) in listOf("http://192.168.1.5:8477" to pin, "https://bridge.example.com" to "", "https://bridge.example.com" to "not-a-pin", "bridge.example.com" to pin)) {
            try { s.pair(url, "abcdef123456", p); fail("paired with $url / '$p'") } catch (_: IllegalArgumentException) {}
        }
        assertEquals("https://192.168.1.5:8477", s.url)
        assertEquals(pin, s.pin)
    }

    @Test fun aWatchPairedBeforeTheBridgeUsedHttpsHasToPairAgain() {
        // As an older app saved it: a plain http address and a token, no pin.
        context.getSharedPreferences("bridge", Context.MODE_PRIVATE).edit().putString("url", "http://192.168.1.5:8477").putString("token", "x").commit()
        val s = Settings(context)
        assertFalse(s.configured)
        assertTrue(s.pairedBeforeHttps)
        s.pair("https://192.168.1.5:8477", "abcdef123456", pin)
        assertTrue(s.configured)
        assertFalse(s.pairedBeforeHttps)
    }
}

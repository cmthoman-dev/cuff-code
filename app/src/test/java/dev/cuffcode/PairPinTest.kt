package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** The watch keeps the pin of the bridge's https key with its address, and only with that address. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PairPinTest {
    private val context: Context get() = ApplicationProvider.getApplicationContext()
    private val pin = "qovJFSn8htpqu_HYfKiVwGvIrAkrCGQ4CbwyGakr7JE"

    @Before fun clear() {
        context.getSharedPreferences("bridge", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test fun pairingKeepsAddressTokenAndPinTogether() {
        Settings(context).pair("https://192.168.1.5:8477/", "abcdef123456", pin)
        val s = Settings(context)
        assertEquals("https://192.168.1.5:8477", s.url)
        assertEquals("abcdef123456", s.token)
        assertEquals(pin, s.pin)
    }

    @Test fun anAddressOfAnotherPlaceDropsThePinAndTheSamePlaceKeepsIt() {
        val s = Settings(context)
        s.pair("https://192.168.1.5:8477", "abcdef123456", pin)
        s.url = "https://192.168.1.5:8477/" // the same bridge, typed again
        assertEquals(pin, s.pin)
        s.url = "https://some-words.trycloudflare.com" // a tunnel: its own certificate, checked the usual way
        assertEquals("", s.pin)
    }

    @Test fun aPairingWithoutAPinLeavesNoneBehind() {
        val s = Settings(context)
        s.pair("https://192.168.1.5:8477", "abcdef123456", pin)
        s.pair("https://bridge.example.com", "abcdef123456", "")
        assertEquals("", s.pin)
    }
}

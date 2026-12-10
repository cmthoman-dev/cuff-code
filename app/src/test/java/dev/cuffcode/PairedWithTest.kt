package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * A pairing link the watch is paired with already is not asked about again: the system hands the app the intent it
 * was first started with at every new start, so a pairing sent with adb came up at each launch.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PairedWithTest {
    private val context: Context = ApplicationProvider.getApplicationContext()

    @Test fun onlyTheLinkItIsPairedWithCountsAsPaired() {
        val settings = Settings(context)
        val link = TestBridgeKey.link("https://192.168.1.20:8477", "made-up-token")
        assertFalse(settings.pairedWith(link))
        settings.pair(link)
        assertTrue(settings.pairedWith(link))
        assertFalse(settings.pairedWith(TestBridgeKey.link("https://192.168.1.21:8477", "made-up-token")))
        assertFalse(settings.pairedWith(TestBridgeKey.link("https://192.168.1.20:8477", "another-token")))
    }
}

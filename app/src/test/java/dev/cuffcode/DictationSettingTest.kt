package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Where dictation is turned into text is chosen in Settings, and starts on the watch. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class DictationSettingTest {
    private val context get() = ApplicationProvider.getApplicationContext<Context>()

    @Test fun aNewInstallDictatesOnTheWatch() = assertFalse(Settings(context).computerDictation)

    @Test fun theChoiceIsKept() {
        Settings(context).computerDictation = true
        assertTrue(Settings(context).computerDictation)
        Settings(context).computerDictation = false
        assertFalse(Settings(context).computerDictation)
    }
}

package dev.cuffcode

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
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

    @Test fun aNewInstallHasNotChosen() = assertFalse(Settings(context).dictationChosen)

    @Test fun choosingIsRemembered() {
        Settings(context).computerDictation = false
        assertTrue(Settings(context).dictationChosen)
    }

    /** A watch updated from before the setting keeps the computer's dictation when it is installed there. */
    @Test fun anUpdatedWatchKeepsTheComputerWhenItIsInstalled() {
        assertEquals(true, DictationUpgrade.decide(chosen = false, everPaired = true, installed = true))
        assertEquals(false, DictationUpgrade.decide(chosen = false, everPaired = true, installed = false))
    }

    @Test fun anUpdatedWatchWaitsUntilTheBridgeCanBeAsked() = assertNull(DictationUpgrade.decide(chosen = false, everPaired = true, installed = null))

    @Test fun aNewInstallStartsOnTheWatch() = assertEquals(false, DictationUpgrade.decide(chosen = false, everPaired = false, installed = null))

    @Test fun aChoiceIsNeverChanged() = assertNull(DictationUpgrade.decide(chosen = true, everPaired = true, installed = true))

    @Test fun theChoiceIsKept() {
        Settings(context).computerDictation = true
        assertTrue(Settings(context).computerDictation)
        Settings(context).computerDictation = false
        assertFalse(Settings(context).computerDictation)
    }
}

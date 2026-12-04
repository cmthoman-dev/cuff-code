package dev.cuffcode

import android.content.Context
import android.content.SharedPreferences
import androidx.test.core.app.ApplicationProvider
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.File
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey

/**
 * The token is kept sealed in the preferences file. The Android Keystore isn't there on the PC, so
 * these use an ordinary AES key in its place; the sealing is the same.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class SecretPrefsTest {
    private fun newKey(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    private fun prefs(name: String = "secrets"): SharedPreferences =
        ApplicationProvider.getApplicationContext<Context>().getSharedPreferences(name, Context.MODE_PRIVATE).also { it.edit().clear().commit() }

    @Test fun sealedTextIsOpenedByTheSameKeyOnly() {
        val key = newKey()
        val sealed = SecretPrefs.seal(key, "s3cret-token")!!
        assertTrue(sealed.startsWith("enc1:"))
        assertFalse(sealed.contains("s3cret"))
        assertEquals("s3cret-token", SecretPrefs.open(key, sealed))
        assertNull(SecretPrefs.open(newKey(), sealed))
        // Sealed twice, it is not the same text twice (a fresh IV each time).
        assertNotEquals(sealed, SecretPrefs.seal(key, "s3cret-token"))
        // Damaged or cut short, it is not opened at all.
        assertNull(SecretPrefs.open(key, sealed.dropLast(4)))
        assertNull(SecretPrefs.open(key, sealed.dropLast(8) + "AAAAAAAA"))
        assertNull(SecretPrefs.open(key, "enc1:"))
        assertNull(SecretPrefs.open(key, "enc1:not base64 !"))
    }

    @Test fun whatIsSavedIsSealedAndReadBack() {
        val p = prefs()
        val key = newKey()
        val secrets = SecretPrefs(p) { key }
        secrets.put("token", "abcdef123456")
        val onDisk = p.getString("token", null)!!
        assertTrue(onDisk.startsWith("enc1:"))
        assertFalse(onDisk.contains("abcdef123456"))
        assertEquals("abcdef123456", secrets.get("token"))
        // Another run of the app (nothing in memory) opens it too.
        assertEquals("abcdef123456", SecretPrefs(p) { key }.get("token"))
        assertNull(secrets.get("other"))
    }

    @Test fun anOlderPlainValueIsSealedTheFirstTimeItIsRead() {
        val p = prefs()
        p.edit().putString("token", "plain-token-1").commit()
        val key = newKey()
        val secrets = SecretPrefs(p) { key }
        assertEquals("plain-token-1", secrets.get("token"))
        val onDisk = p.getString("token", null)!!
        assertTrue(onDisk.startsWith("enc1:"))
        assertEquals("plain-token-1", SecretPrefs(p) { key }.get("token"))
    }

    @Test fun opensTheKeystoreOnceNotOnEveryRead() {
        val p = prefs()
        val key = newKey()
        var asked = 0
        val secrets = SecretPrefs(p) { asked++; key }
        secrets.put("token", "abcdef123456")
        val afterSave = asked
        repeat(1000) { assertEquals("abcdef123456", secrets.get("token")) }
        assertEquals(afterSave, asked)
        // A change shows at once, with no stale copy.
        secrets.put("token", "another-token")
        assertEquals("another-token", secrets.get("token"))
        secrets.remove("token")
        assertNull(secrets.get("token"))
    }

    @Test fun withoutAKeystoreTheValueIsKeptPlainAndTheAppGoesOn() {
        val p = prefs()
        val secrets = SecretPrefs(p) { null }
        secrets.put("token", "abcdef123456")
        assertEquals("abcdef123456", p.getString("token", null))
        assertEquals("abcdef123456", secrets.get("token"))
        assertEquals("abcdef123456", SecretPrefs(p) { null }.get("token"))
        p.edit().putString("old", "plain").commit()
        assertEquals("plain", SecretPrefs(p) { null }.get("old"))
    }

    @Test fun aSealedValueWhoseKeyIsGoneReadsAsNotSet() {
        val p = prefs()
        SecretPrefs(p) { newKey() }.put("token", "abcdef123456")
        assertNull(SecretPrefs(p) { newKey() }.get("token"))
        assertNull(SecretPrefs(p) { null }.get("token"))
        // Pairing again replaces it.
        val again = SecretPrefs(p) { null }
        again.put("token", "fresh-token-1")
        assertEquals("fresh-token-1", again.get("token"))
    }

    @Test fun anEmptyValueIsKeptAsItIs() {
        val p = prefs()
        val secrets = SecretPrefs(p) { newKey() }
        secrets.put("token", "")
        assertEquals("", p.getString("token", null))
        assertEquals("", secrets.get("token"))
        assertEquals("", SecretPrefs(p) { newKey() }.get("token"))
    }

    @Test fun theSettingsTokenGoesThroughIt() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        context.getSharedPreferences("bridge", Context.MODE_PRIVATE).edit().clear().commit()
        val settings = Settings(context)
        assertFalse(settings.configured)
        settings.url = "http://192.168.1.5:8477"
        assertFalse(settings.configured)
        settings.token = "  abcdef123456 "
        assertEquals("abcdef123456", settings.token)
        assertTrue(settings.configured)
        assertEquals("abcdef123456", Settings(context).token)
        settings.token = ""
        assertFalse(settings.configured)
    }

    @Test fun bothAppsCarryTheSameCopy() {
        val here = File("src/main/java/dev/cuffcode/SecretPrefs.kt")
        val phone = File("../mobile/src/main/java/dev/cuffcode/SecretPrefs.kt")
        assertTrue(here.absolutePath, here.exists())
        assertTrue(phone.absolutePath, phone.exists())
        assertEquals(here.readText().replace("\r\n", "\n"), phone.readText().replace("\r\n", "\n"))
    }
}

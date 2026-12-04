package dev.cuffcode

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Keeps the bridge's token (and what holds it) in a preferences file encrypted, with an AES-GCM key
 * that lives in the Android Keystore and never leaves it. A copy of the app's storage (a backup, a
 * rooted look at its files, a screenshot of the file system) then holds no usable token.
 *
 * A value is saved as `enc1:` and the Base64 of the 12-byte IV followed by the sealed bytes. What an
 * older version saved plain is read as it is and sealed the first time it is read. Where the
 * keystore can't be used (some devices fail to make or use a key), the value is kept plain, as
 * before, so the app keeps working. A sealed value that can't be opened (the key is gone) reads as
 * not set, and the app asks to be paired again.
 *
 * Opened values are kept in memory, so a request never waits for the keystore after the first read.
 * Each app carries a copy of this file; the two must stay identical (a test checks).
 */
class SecretPrefs(
    private val prefs: SharedPreferences,
    private val keyOf: () -> SecretKey? = { keystoreKey() },
) {
    private val cache = ConcurrentHashMap<String, String>()

    /** The value saved under [name], opened; null when there is none (or it can't be opened). */
    fun get(name: String): String? {
        cache[name]?.let { return it }
        synchronized(this) {
            cache[name]?.let { return it }
            val stored = prefs.getString(name, null) ?: return null
            if (stored.isEmpty()) return stored
            if (stored.startsWith(MARK)) {
                val plain = keyOf()?.let { open(it, stored) } ?: return null
                return plain.also { cache[name] = it }
            }
            // Saved plain by an older version: seal it now, if the keystore allows.
            put(name, stored)
            return stored
        }
    }

    /** Saves [value] sealed, or plain where the keystore can't be used. An empty value is saved as it is. */
    fun put(name: String, value: String) {
        synchronized(this) {
            val sealed = if (value.isEmpty()) null else keyOf()?.let { seal(it, value) }
            prefs.edit().putString(name, sealed ?: value).apply()
            cache[name] = value
        }
    }

    /** Forgets [name]. */
    fun remove(name: String) {
        synchronized(this) {
            prefs.edit().remove(name).apply()
            cache.remove(name)
        }
    }

    companion object {
        private const val MARK = "enc1:"
        private const val ALIAS = "cuff_code_secrets"
        private const val IV_BYTES = 12
        private val files = ConcurrentHashMap<String, SecretPrefs>()

        /** The one [SecretPrefs] of the preferences file [name], so every reader shares what is already opened. */
        @Synchronized
        fun of(context: Context, name: String): SecretPrefs {
            val prefs = context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)
            // (Android hands out the same object for a file every time; a test that starts afresh gets a new one.)
            files[name]?.let { if (it.prefs === prefs) return it }
            return SecretPrefs(prefs).also { files[name] = it }
        }

        /** [plain] as it is saved: [MARK], then the Base64 of the IV and the sealed bytes. Null when [key] can't be used. */
        fun seal(key: SecretKey, plain: String): String? = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            val sealed = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
            MARK + Base64.getEncoder().encodeToString(cipher.iv + sealed)
        } catch (e: Exception) {
            null
        }

        /** What [seal] made [stored] from, or null if [key] doesn't open it (another key, or damage). */
        fun open(key: SecretKey, stored: String): String? = try {
            val bytes = Base64.getDecoder().decode(stored.removePrefix(MARK))
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, IV_BYTES))
            String(cipher.doFinal(bytes, IV_BYTES, bytes.size - IV_BYTES), Charsets.UTF_8)
        } catch (e: Exception) {
            null
        }

        /** This app's key in the Android Keystore, made the first time; null where the keystore can't be used. */
        fun keystoreKey(): SecretKey? = try {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (store.getKey(ALIAS, null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
                init(
                    KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build(),
                )
            }.generateKey()
        } catch (e: Exception) {
            null
        }
    }
}

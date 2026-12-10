package dev.cuffcode

import android.content.Context

/**
 * This app's version (its versionName: the release it came from), said to the bridge with each request so the
 * watch, the phone and the bridge's setup page can list every part's version ([Versions]).
 */
object AppVersion {
    @Volatile private var known: String? = null

    /** "2.2.0", or "" if the system will not say. */
    fun of(context: Context): String = known ?: try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    } catch (e: Exception) {
        ""
    }.also { known = it }

    /** A version as the apps are named, and nothing else: what may be put in a request header. */
    fun wellFormed(text: String?): Boolean = text != null && Regex("""\d{1,4}\.\d{1,4}\.\d{1,4}(-rc\.\d{1,4})?""").matches(text)
}

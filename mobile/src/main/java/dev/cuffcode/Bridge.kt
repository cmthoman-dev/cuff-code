package dev.cuffcode

import android.content.Context
import java.net.HttpURLConnection

/**
 * The bridge this phone makes requests to for the watch: the origin (https, host and port) of the
 * address the watch last named, and the pin of its https key ([BridgeTls]). The phone
 * learns them from the watch's own messages that carry the bridge's address and token (pairing, the
 * check for replies, what the watch shows, a wait for a reply), and from pairing the watch itself.
 *
 * The watch's relayed requests ([RelayService]) name a full address each time. Without a check
 * they would let anything that can send one use this phone as a way into whatever network it is
 * on; they are only made to this bridge. The first request on a phone that has not heard of a
 * bridge yet is taken as naming it, so nothing the watch does legitimately has to wait.
 *
 * Every request to the bridge is opened by [open], which holds an https connection to the pin.
 */
object Bridge {
    private val lock = Any()
    @Volatile private var known: String? = null
    @Volatile private var knownPin: String? = null

    private fun prefs(context: Context) = context.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    /** The remembered bridge as "scheme://host[:port]", empty when there is none. */
    fun origin(context: Context): String = known ?: synchronized(lock) {
        known ?: prefs(context).getString("origin", "").orEmpty().also { known = it }
    }

    /** The pin of the remembered bridge's key, empty before the phone has learnt one. */
    fun pin(context: Context): String = knownPin ?: synchronized(lock) {
        knownPin ?: prefs(context).getString("pin", "").orEmpty().also { knownPin = it }
    }

    /**
     * Remembers the bridge [url] names, and its [pin] (null: the message said nothing about one, so
     * the pin kept for that same bridge stays). False, and nothing remembered, when [url] is not an
     * https address of a bridge or there is no pin for it: plain http, or no pin, is never taken.
     */
    fun learn(context: Context, url: String?, pin: String? = null): Boolean {
        val address = BridgeUrl.parseRequest(url) ?: return false
        if (address.scheme != "https") return false
        val origin = address.origin
        synchronized(lock) {
            val keep = if (pin == null && origin == origin(context)) pin(context) else pin.orEmpty()
            if (!BridgeTls.isPin(keep)) return false
            if (origin != known || keep != knownPin) {
                known = origin
                knownPin = keep
                prefs(context).edit().putString("origin", origin).putString("pin", keep).apply()
            }
        }
        return true
    }

    /**
     * Whether a request to [url] may be made: it is to the bridge. With no bridge known yet, it is taken
     * as the one. The watch's [pin] for it, when its message has one, replaces the one kept.
     */
    fun allows(context: Context, url: String?, pin: String? = null): Boolean {
        if (BridgeUrl.parseRequest(url)?.scheme != "https") return false
        val have = origin(context)
        // None yet, or one from before the bridge used https (plain http, no pin): this one is it.
        if (!BridgeTls.isHttps(have) || !BridgeTls.isPin(pin(context))) return learn(context, url, pin)
        if (!BridgeUrl.sameOrigin(have, url)) return false
        if (pin != null && pin != pin(context)) return learn(context, url, pin)
        return true
    }

    /**
     * A connection to [url], held to the remembered pin; anything but the remembered bridge (no pin)
     * is refused ([BridgeTls.open]).
     */
    fun open(context: Context, url: String): HttpURLConnection = BridgeTls.open(url, pinFor(context, url)).also { sayVersion(context, it) }

    /** This app's version, for the bridge to keep and list beside the watch app's and its own ([Versions]). */
    fun sayVersion(context: Context, conn: HttpURLConnection) {
        AppVersion.of(context).takeIf { AppVersion.wellFormed(it) }?.let { conn.setRequestProperty("X-Cuff-Phone", it) }
    }

    /** Forgets what is kept in memory, so the next call reads the preferences again (for tests). */
    internal fun reload() = synchronized(lock) { known = null; knownPin = null }

    /** The "pin" a message from the watch carries; null when it carries none (an older watch app). */
    fun pinIn(message: org.json.JSONObject): String? = if (message.has("pin")) message.optString("pin") else null

    /** The pin to use for [url]: the remembered one when [url] is the remembered bridge, else none. */
    fun pinFor(context: Context, url: String): String? = if (BridgeUrl.sameOrigin(origin(context), url)) pin(context) else null
}

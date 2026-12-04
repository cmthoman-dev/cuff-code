package dev.cuffcode

import android.content.Context

/**
 * The bridge this phone makes requests to for the watch: the origin (scheme, host and port) of the
 * address the watch last named. The phone learns it from the watch's own messages that carry the
 * bridge's address and token (pairing, the check for replies, what the watch shows, a wait for a
 * reply), and from pairing the watch itself.
 *
 * The watch's relayed requests ([RelayService]) name a full address each time. Without a check
 * they would let anything that can send one use this phone as a way into whatever network it is
 * on; they are only made to this bridge. The first request on a phone that has not heard of a
 * bridge yet is taken as naming it, so nothing the watch does legitimately has to wait.
 */
object Bridge {
    private val lock = Any()
    @Volatile private var known: String? = null

    private fun prefs(context: Context) = context.getSharedPreferences("bridge", Context.MODE_PRIVATE)

    /** The remembered bridge as "scheme://host[:port]", empty when there is none. */
    fun origin(context: Context): String = known ?: synchronized(lock) {
        known ?: prefs(context).getString("origin", "").orEmpty().also { known = it }
    }

    /** Remembers the bridge [url] names. False, and nothing remembered, when it is not an address of a bridge. */
    fun learn(context: Context, url: String?): Boolean {
        val origin = BridgeUrl.parseRequest(url)?.origin ?: return false
        synchronized(lock) {
            if (origin != known) {
                known = origin
                prefs(context).edit().putString("origin", origin).apply()
            }
        }
        return true
    }

    /** Whether a request to [url] may be made: it is to the bridge. With no bridge known yet, it is taken as the one. */
    fun allows(context: Context, url: String?): Boolean {
        if (BridgeUrl.parseRequest(url) == null) return false
        val have = origin(context)
        return if (have.isEmpty()) learn(context, url) else BridgeUrl.sameOrigin(have, url)
    }
}

package dev.cuffcode

/**
 * What counts as a bridge address, and whether sending a token to it in plain http is safe enough
 * to say nothing. Plain Kotlin, no Android classes, so it can be tested on the PC.
 *
 * The watch app and the phone app each carry a copy of this file (they share no code); the two
 * must stay identical, and a test fails when they are not. Change both.
 */
object BridgeUrl {

    /**
     * A bridge address taken apart: [scheme] and [host] in lower case ([host] without the brackets an
     * IPv6 address is written in), [port] as written or -1 when it was left out.
     */
    class Address(val scheme: String, val host: String, val port: Int) {
        /** The port the address means: the one written, else the scheme's own. */
        val effectivePort: Int get() = if (port > 0) port else if (scheme == "https") 443 else 80

        /** "host" or "host:port", as shown to the person who is asked to trust it. */
        val hostPort: String get() = (if (':' in host) "[$host]" else host) + (if (port > 0) ":$port" else "")

        /** What is saved and used: "scheme://host[:port]", with no path. */
        val origin: String get() = "$scheme://$hostPort"
    }

    /** The warning shown beside a plain-http address that leaves the home network. */
    const val WARNING = "Plain http outside your home network: the token would cross the internet unencrypted. Use https, or a VPN."

    /**
     * A bridge address as it is saved: http or https, a host, an optional port, and nothing else (a
     * single trailing slash is let go). No user name or password (`http://192.168.1.5@evil.com` is a
     * request to evil.com), no path, query or fragment; null when [text] is anything else.
     */
    fun parse(text: String?): Address? = parseWith(text, false)

    /**
     * The same, for the address of a request: a path, query and fragment may follow the host. Only
     * the part up to the host and port is looked at.
     */
    fun parseRequest(text: String?): Address? = parseWith(text, true)

    /** Whether both are addresses of the same place: same scheme, host and port (80 and 443 being the defaults). */
    fun sameOrigin(a: String?, b: String?): Boolean {
        val x = parseRequest(a) ?: return false
        val y = parseRequest(b) ?: return false
        return x.scheme == y.scheme && x.host.trimEnd('.') == y.host.trimEnd('.') && x.effectivePort == y.effectivePort
    }

    /**
     * The warning to show for [text], an address as typed or saved, or null when there is nothing to
     * say: https, a private address, or something that is not an address. A missing scheme is read as
     * [defaultScheme], as the watch does.
     */
    fun warningFor(text: String?, defaultScheme: String = "http"): String? {
        val t = text?.trim().orEmpty()
        val address = parseRequest(if ("://" in t) t else "$defaultScheme://$t") ?: return null
        return if (address.scheme == "http" && !isPrivateHost(address.host)) WARNING else null
    }

    /**
     * Whether [host] is a place only the local network (or this device) reaches: 127/8, 10/8,
     * 172.16/12, 192.168/16, 169.254/16, and 100.64/10 (VPN and carrier-internal addresses, such as
     * Tailscale's); IPv6 ::1, fc00::/7 and fe80::/10, and IPv4 addresses written as ::ffff:a.b.c.d;
     * `localhost`, `*.local`, and a bare machine name that starts with a letter (no one outside resolves one). Anything
     * else, including a name this cannot place, counts as public.
     */
    fun isPrivateHost(host: String): Boolean {
        val h = host.trim().removePrefix("[").removeSuffix("]").lowercase().trimEnd('.')
        if (h.isEmpty()) return false
        ipv4(h)?.let { return privateV4(it) }
        if (':' in h) {
            val g = ipv6(h) ?: return false
            if (g.take(5).all { it == 0 } && g[5] == 0xffff) return privateV4(intArrayOf(g[6] shr 8, g[6] and 255, g[7] shr 8, g[7] and 255))
            if (g.take(7).all { it == 0 } && g[7] == 1) return true
            return (g[0] and 0xfe00) == 0xfc00 || (g[0] and 0xffc0) == 0xfe80
        }
        if (h == "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true
        // A bare machine name. Not a number (some systems read 134744072 as 8.8.8.8) or 0x08080808.
        return '.' !in h && h[0] in 'a'..'z'
    }

    private fun privateV4(q: IntArray): Boolean = when (q[0]) {
        10, 127 -> true
        169 -> q[1] == 254
        172 -> q[1] in 16..31
        192 -> q[1] == 168
        100 -> q[1] in 64..127
        else -> false
    }

    private fun parseWith(text: String?, anyPath: Boolean): Address? {
        val s = text?.trim() ?: return null
        // Nothing a parser could read two ways: no spaces, control characters or backslashes anywhere.
        if (s.any { it.isWhitespace() || it.isISOControl() || it == '\\' }) return null
        val schemeEnd = s.indexOf("://")
        if (schemeEnd < 0) return null
        val scheme = s.substring(0, schemeEnd).lowercase()
        if (scheme != "http" && scheme != "https") return null
        val rest = s.substring(schemeEnd + 3)
        val end = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }
        val authority = if (end < 0) rest else rest.substring(0, end)
        if (!anyPath && end >= 0 && rest.substring(end) != "/") return null
        if (authority.isEmpty() || '@' in authority) return null
        val host: String
        val portText: String?
        if (authority.startsWith("[")) {
            val close = authority.indexOf(']')
            if (close < 0) return null
            host = authority.substring(1, close).lowercase()
            val after = authority.substring(close + 1)
            portText = when {
                after.isEmpty() -> null
                after.startsWith(":") -> after.substring(1)
                else -> return null
            }
            if (ipv6(host) == null) return null
        } else {
            val colon = authority.lastIndexOf(':')
            host = (if (colon >= 0) authority.substring(0, colon) else authority).lowercase()
            portText = if (colon >= 0) authority.substring(colon + 1) else null
            if (!validName(host)) return null
        }
        var port = -1
        if (portText != null) {
            if (portText.isEmpty() || portText.length > 5 || !portText.all { it in '0'..'9' }) return null
            port = portText.toInt()
            if (port !in 1..65535) return null
        }
        return Address(scheme, host, port)
    }

    /** A host name or IPv4 address: letters, digits, hyphens and underscores in labels between dots (one dot may end it). */
    private fun validName(host: String): Boolean {
        if (host.isEmpty() || host.length > 253) return false
        val labels = host.removeSuffix(".").split('.')
        return labels.all { l -> l.isNotEmpty() && l.length <= 63 && l.all { it in 'a'..'z' || it in '0'..'9' || it == '-' || it == '_' } }
    }

    /** The four numbers of a dotted IPv4 address, or null. Leading zeros are refused: some parsers read them as octal. */
    private fun ipv4(s: String): IntArray? {
        val parts = s.split('.')
        if (parts.size != 4) return null
        val out = IntArray(4)
        for ((i, p) in parts.withIndex()) {
            if (p.isEmpty() || p.length > 3 || !p.all { it in '0'..'9' } || (p.length > 1 && p[0] == '0')) return null
            out[i] = p.toInt()
            if (out[i] > 255) return null
        }
        return out
    }

    /** The eight 16-bit groups of an IPv6 address (no brackets), or null if [s] is not one. Never looks anything up. */
    private fun ipv6(s: String): IntArray? {
        if (s.length < 2 || s.length > 45) return null
        val gap = s.indexOf("::")
        if (gap >= 0 && s.indexOf("::", gap + 1) >= 0) return null
        fun groups(text: String, last: Boolean): List<Int>? {
            if (text.isEmpty()) return emptyList()
            val parts = text.split(':')
            val out = ArrayList<Int>()
            for ((i, p) in parts.withIndex()) {
                if ('.' in p) {
                    // An IPv4 address may end the whole address, taking the place of its last two groups.
                    val q = (if (last && i == parts.lastIndex) ipv4(p) else null) ?: return null
                    out += (q[0] shl 8) or q[1]
                    out += (q[2] shl 8) or q[3]
                } else {
                    if (p.isEmpty() || p.length > 4 || !p.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
                    out += p.toInt(16)
                }
            }
            return out
        }
        val front = groups(if (gap >= 0) s.substring(0, gap) else s, gap < 0) ?: return null
        val back = if (gap >= 0) groups(s.substring(gap + 2), true) ?: return null else emptyList()
        val total = front.size + back.size
        if (if (gap >= 0) total > 7 else total != 8) return null
        val all = IntArray(8)
        front.forEachIndexed { i, g -> all[i] = g }
        back.forEachIndexed { i, g -> all[8 - back.size + i] = g }
        return all
    }
}

package dev.cuffcode

/**
 * What counts as a bridge address, and as a pairing (an https address with a token and a pin). Plain
 * Kotlin, no Android classes, so it can be tested on the PC.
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
     * The address of a pairing, or null when it is not one: an https bridge address (with no user
     * name, path or query), a token of 8 characters or more, and the pin of the bridge's key
     * ([BridgeTls.isPin]). Plain http, or a missing pin, is no pairing: the apps would refuse it.
     */
    fun pairing(url: String?, token: String?, pin: String?): Address? {
        val address = parse(url) ?: return null
        if (address.scheme != "https") return null
        if (token == null || token.trim().length < 8 || !BridgeTls.isPin(pin?.trim())) return null
        return address
    }

    /** The scheme of a pairing link. */
    const val SCHEME = "cuffcode"

    /**
     * A pairing link, `cuffcode://pair?url=<https address>&token=<token>&pin=<pin>`, as the bridge's
     * setup page (and pair.ps1) make it, taken apart and checked ([pairing]). It is the one way the
     * phone and watch learn a bridge's address, token and pin: only [parse] makes a [Link], so whatever
     * holds one came from a pairing code.
     */
    class Link private constructor(val address: Address, val token: String, val pin: String) {
        /** The bridge's origin, "https://host[:port]". */
        val url: String get() = address.origin

        /** The link again, as the bridge writes it: what the phone hands on to the watch. */
        val text: String get() = "$SCHEME://pair?url=${encode(url)}&token=${encode(token)}&pin=${encode(pin)}"

        /** The start of the pin, as the setup page shows it under Checks: to compare before saying yes. */
        val pinStart: String get() = pin.take(12)

        companion object {
            /**
             * The pairing in [text], or null if it is not a pairing link of an https bridge with a token
             * and a pin. The parts are percent-decoded; a part named twice, or anything a parser could
             * read two ways (spaces, control characters, a bad escape), makes it no pairing.
             */
            fun parse(text: String?): Link? {
                val query = pairQuery(text) ?: return null
                val fields = HashMap<String, String>()
                for (part in query.split('&')) {
                    if (part.isEmpty()) continue
                    val eq = part.indexOf('=')
                    val key = decode(if (eq < 0) part else part.substring(0, eq)) ?: return null
                    val value = decode(if (eq < 0) "" else part.substring(eq + 1)) ?: return null
                    if (key in FIELDS && fields.put(key, value) != null) return null
                }
                val token = fields["token"].orEmpty().trim()
                val pin = fields["pin"].orEmpty().trim()
                val address = pairing(fields["url"], token, pin) ?: return null
                return Link(address, token, pin)
            }

            private val FIELDS = setOf("url", "token", "pin")
        }
    }

    /** Whether [text] is a cuffcode://pair link at all, whether or not [Link.parse] takes it (an old bridge's has no pin). */
    fun isPairingLink(text: String?): Boolean = pairQuery(text) != null

    /** The query of a cuffcode://pair link (without a fragment), or null when [text] is not one. */
    private fun pairQuery(text: String?): String? {
        val s = text?.trim() ?: return null
        if (s.any { it.isWhitespace() || it.isISOControl() || it.code > 126 }) return null
        val start = listOf("$SCHEME://pair?", "$SCHEME://pair/?").firstOrNull { s.startsWith(it, ignoreCase = true) } ?: return null
        return s.substring(start.length).substringBefore('#')
    }

    private const val HEX = "0123456789ABCDEF"

    /** Percent-decodes [s] as UTF-8; null for a bad escape or bytes that are not UTF-8. A '+' stays a '+'. */
    private fun decode(s: String): String? {
        if ('%' !in s) return s
        val bytes = java.io.ByteArrayOutputStream()
        var i = 0
        while (i < s.length) {
            if (s[i] == '%') {
                if (i + 2 >= s.length) return null
                val hi = HEX.indexOf(s[i + 1].uppercaseChar())
                val lo = HEX.indexOf(s[i + 2].uppercaseChar())
                if (hi < 0 || lo < 0) return null
                bytes.write(hi * 16 + lo)
                i += 3
            } else {
                bytes.write(s[i].code)
                i++
            }
        }
        return runCatching { Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes.toByteArray())).toString() }.getOrNull()
    }

    /** Percent-encodes [s] as encodeURIComponent does for the characters a pairing link holds. */
    private fun encode(s: String): String = buildString {
        for (b in s.toByteArray(Charsets.UTF_8)) {
            val c = b.toInt() and 0xff
            if (c in 'A'.code..'Z'.code || c in 'a'.code..'z'.code || c in '0'.code..'9'.code || c == '-'.code || c == '_'.code || c == '.'.code || c == '~'.code) append(c.toChar())
            else append('%').append(HEX[c shr 4]).append(HEX[c and 15])
        }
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

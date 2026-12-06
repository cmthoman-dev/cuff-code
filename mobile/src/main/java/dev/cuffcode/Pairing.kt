package dev.cuffcode

import android.content.Context
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLException

/**
 * Pairs the watch with the bridge, the one way it is set: the bridge's setup page (on the computer)
 * shows a link, `cuffcode://pair?url=<bridge's https address>&token=<token>&pin=<pin>`, as a QR code
 * and as text. This takes that link (scanned, pasted or opened), parses it ([BridgeUrl.Link], the same
 * parser the watch uses) and sends the watch the link itself over the Wear OS link, as a request the
 * watch answers once it has parsed it the same way and saved it.
 *
 * The pin is the SHA-256 of the bridge's https key ([BridgeTls]): with it, the phone and watch talk to
 * that bridge and nothing else, whatever way they reach it. A link without one, or to a plain http
 * address, is not taken.
 *
 * The link holds the token, so it is as secret as the token. It is only ever kept by the watch.
 */
object Pairing {
    const val PATH = "/cuff-code/pair"

    /**
     * The bridge's https address, token and pin in [text], or null if it is not a pairing link (see
     * [BridgeUrl.Link.parse]). The address is taken apart and checked, not matched against a pattern:
     * `https://192.168.1.5@evil.com` is a link to evil.com, whatever its start looks like.
     */
    fun parse(text: String?): BridgeUrl.Link? = BridgeUrl.Link.parse(text)

    /** A cuffcode://pair link that [parse] does not take: from a bridge that did not use https yet (plain http, no pin). */
    fun isOld(text: String?): Boolean = BridgeUrl.isPairingLink(text) && parse(text) == null

    /** Checks the bridge from the phone, then hands the watch the pairing link. Blocks: run it off the main thread. Returns what to tell the user. */
    fun run(context: Context, link: BridgeUrl.Link): String {
        val lines = mutableListOf<String>()
        val checked = check(link)
        when (val code = checked.code) {
            200 -> {
                lines += "The phone reaches the bridge, and it accepts the token."
                // Once, here, and not on any screen the watch waits for: the apps and the bridge are one release.
                VersionNotice.mismatch(appVersion(context), checked.bridgeVersion, checked.channel)?.let { lines += it }
            }
            401 -> return "The bridge refused the token. The code on its setup page may be old: show it again and scan the new one."
            WRONG_KEY -> return "Not paired: whatever answered at ${link.url} is not the bridge in the code (its https key is different). Show the code on the bridge's setup page again and scan it. If you reach the bridge another way (a tunnel or proxy), it must pass https through to the bridge rather than answer it itself."
            else -> lines += if (code == 0) {
                "The phone can't reach ${link.url} right now. Pairing goes ahead anyway; check that the phone is on your home Wi-Fi or its tunnel."
            } else {
                "The bridge at ${link.url} answered with an error ($code). Pairing goes ahead anyway."
            }
        }
        lines += tell(context, link)
        return lines.joinToString("\n\n")
    }

    /** Not an HTTP status: the server's https key is not the one the link pins. */
    private const val WRONG_KEY = -1

    /**
     * The HTTP status of a cheap, authorised request to the bridge (0 if it could not be reached, [WRONG_KEY] if it
     * was not the bridge), the version the bridge says it is, and how it is updated ("git" or "release"; "" when it
     * says none).
     */
    private class Checked(val code: Int, val bridgeVersion: String, val channel: String = "")

    private fun check(link: BridgeUrl.Link): Checked = try {
        val conn = BridgeTls.open(link.url + "/api/settings", link.pin)
        try {
            conn.connectTimeout = 5_000
            conn.readTimeout = 8_000
            conn.setRequestProperty("Authorization", "Bearer ${link.token}")
            val code = conn.responseCode
            val body = if (code == 200) {
                runCatching { JSONObject(conn.inputStream.use { it.readBytes().take(64 * 1024).toByteArray().toString(Charsets.UTF_8) }) }.getOrNull()
            } else {
                null
            }
            Checked(code, body?.optString("version").orEmpty(), body?.optString("channel").orEmpty())
        } finally {
            conn.disconnect()
        }
    } catch (e: SSLException) {
        // The handshake failed: a different key, someone else answering (not a network that is down,
        // which fails before any TLS), or a route that answers https itself instead of passing it
        // through to the bridge. The token was not sent.
        Checked(WRONG_KEY, "")
    } catch (e: Exception) {
        Checked(0, "")
    }

    /** This app's versionName (the release it came from), or "" if the system will not say. */
    private fun appVersion(context: Context): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    } catch (e: Exception) {
        ""
    }

    private fun tell(context: Context, link: BridgeUrl.Link): String {
        val nodes = try {
            Tasks.await(Wearable.getNodeClient(context).connectedNodes, 10, TimeUnit.SECONDS)
        } catch (e: Exception) {
            return "Could not look for the watch: ${e.message ?: e.javaClass.simpleName}"
        }
        if (nodes.isEmpty()) return "No watch is connected to this phone. Check that it is paired and its Bluetooth is on, then try again."
        // The link itself, which the watch parses as this app did: nothing but a pairing link sets its bridge.
        val request = JSONObject().put("link", link.text).toString().toByteArray()
        var failure = ""
        for (node in nodes) {
            try {
                val answer = JSONObject(String(Tasks.await(Wearable.getMessageClient(context).sendRequest(node.id, PATH, request), 15, TimeUnit.SECONDS)))
                if (answer.optBoolean("ok")) {
                    // The bridge the phone now relays the watch's requests to.
                    Bridge.learn(context, link.url, link.pin)
                    return "Paired: ${node.displayName} now uses the bridge at ${link.url}. Open Cuff Code on the watch."
                }
                failure =answer.optString("error", "The watch did not accept it")
            } catch (e: Exception) {
                failure = "${node.displayName} did not answer. Is the Cuff Code app installed on the watch (the same build as this app)? (${e.message ?: e.javaClass.simpleName})"
            }
        }
        return failure
    }
}

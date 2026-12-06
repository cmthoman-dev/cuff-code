package dev.cuffcode

import android.content.Context
import android.net.Uri
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.TimeUnit

/**
 * Pairs the watch with the bridge without adb. The bridge's setup page (on the computer) shows a
 * link, `cuffcode://pair?url=<bridge address>&token=<token>`, as a QR code and as text. This
 * takes that link (scanned, pasted or opened) and sends the address and token to the watch app
 * over the Wear OS link, as a request the watch answers once it has saved them.
 *
 * The link holds the token, so it is as secret as the token. It is only ever kept by the watch.
 */
object Pairing {
    const val PATH = "/cuff-code/pair"
    const val SCHEME = "cuffcode"

    /** The bridge [address] (see [BridgeUrl.parse]: no user name, no path) and the token. */
    class Link(val address: BridgeUrl.Address, val token: String) {
        val url: String get() = address.origin
    }

    /**
     * The bridge address and token in [text], or null if it is not a pairing link. The address is
     * taken apart and checked, not matched against a pattern: `http://192.168.1.5@evil.com` is a link
     * to evil.com, whatever its start looks like.
     */
    fun parse(text: String?): Link? {
        val uri = runCatching { Uri.parse(text.orEmpty().trim()) }.getOrNull() ?: return null
        if (uri.scheme != SCHEME || uri.host != "pair") return null
        val address = BridgeUrl.parse(uri.getQueryParameter("url")) ?: return null
        val token = uri.getQueryParameter("token").orEmpty().trim()
        if (token.length < 8) return null
        return Link(address, token)
    }

    /** Checks the bridge from the phone, then hands the watch the address and token. Blocks: run it off the main thread. Returns what to tell the user. */
    fun run(context: Context, link: Link): String {
        val lines = mutableListOf<String>()
        val checked = check(link)
        when (val code = checked.code) {
            200 -> {
                lines += "The phone reaches the bridge, and it accepts the token."
                // Once, here, and not on any screen the watch waits for: the apps and the bridge are one release.
                VersionNotice.mismatch(appVersion(context), checked.bridgeVersion, checked.channel)?.let { lines += it }
            }
            401 -> return "The bridge refused the token. The code on its setup page may be old: show it again and scan the new one."
            else -> lines += if (code == 0) {
                "The phone can't reach ${link.url} right now. Pairing goes ahead anyway; check that the phone is on your home Wi-Fi or its tunnel."
            } else {
                "The bridge at ${link.url} answered with an error ($code). Pairing goes ahead anyway."
            }
        }
        lines += tell(context, link)
        return lines.joinToString("\n\n")
    }

    /**
     * The HTTP status of a cheap, authorised request to the bridge (0 if it could not be reached), the version the
     * bridge says it is, and how it is updated ("git" or "release"; "" when it says none).
     */
    private class Checked(val code: Int, val bridgeVersion: String, val channel: String = "")

    private fun check(link: Link): Checked = try {
        val conn = URL(link.url + "/api/settings").openConnection() as HttpURLConnection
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
    } catch (e: Exception) {
        Checked(0, "")
    }

    /** This app's versionName (the release it came from), or "" if the system will not say. */
    private fun appVersion(context: Context): String = try {
        context.packageManager.getPackageInfo(context.packageName, 0).versionName.orEmpty()
    } catch (e: Exception) {
        ""
    }

    private fun tell(context: Context, link: Link): String {
        val nodes = try {
            Tasks.await(Wearable.getNodeClient(context).connectedNodes, 10, TimeUnit.SECONDS)
        } catch (e: Exception) {
            return "Could not look for the watch: ${e.message ?: e.javaClass.simpleName}"
        }
        if (nodes.isEmpty()) return "No watch is connected to this phone. Check that it is paired and its Bluetooth is on, then try again."
        val request = JSONObject().put("url", link.url).put("token", link.token).toString().toByteArray()
        var failure = ""
        for (node in nodes) {
            try {
                val answer = JSONObject(String(Tasks.await(Wearable.getMessageClient(context).sendRequest(node.id, PATH, request), 15, TimeUnit.SECONDS)))
                if (answer.optBoolean("ok")) {
                    // The bridge the phone now relays the watch's requests to.
                    Bridge.learn(context, link.url)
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

package dev.cuffcode

import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.TaskCompletionSource
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.ChannelClient
import com.google.android.gms.wearable.Wearable
import com.google.android.gms.wearable.WearableListenerService
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.util.zip.GZIPOutputStream

/**
 * Performs the watch app's HTTP requests from the phone, so they travel over the phone's
 * network (home Wi-Fi, or its tunnel back home). Only the same-signed watch app can reach this.
 *
 * /cuff-code/http
 *   Request:  {"url": "...", "token": "...", "pin": "..."?, "body": "<json>"?}. Every request that names
 *   the bridge also carries the pin of its https key ("" for none, see [BridgeTls]); the phone keeps it with the address ([Bridge]).
 *   Response: gzip of {"code": <http status, 0 if the request failed>, "body": "...", "error": "..."}
 * /cuff-code/notify
 *   Request:  {"url": "<bridge>", "token": "...", "project", "session", "title", "since"}: tell the watch
 *   (a /cuff-code/done message) when that session's turn has ended. See [Waits].
 * /cuff-code/poll
 *   Request:  {"url": "<bridge>", "token": "...", "minutes", "push"}: check the bridge for new replies
 *   that often (0: never), keep a request open for the bridge to push them over ([PushLink]), and tell
 *   the watch of each. See [Poll].
 * /cuff-code/sync
 *   Request:  {"url": "<bridge>", "token", "front", "focus": [{path, v}], "rest": [{path, v}], "every"}: what
 *   the watch shows. Response: gzip of {"code", "body": the bridge's /api/sync answer}; later changes
 *   follow as /cuff-code/changed messages (gzip of the same). See [SyncLink].
 * /cuff-code/transcribe-ready
 *   Request: {"url": "<bridge>", "token"}. Response: gzip of {"ready": <the PC's speech server is up>}.
 * /cuff-code/transcribe (a channel)
 *   The watch writes a line {"url", "token"}, then 16 kHz mono 16-bit audio, and closes its side. The
 *   phone streams it to the bridge's speech server and relays its lines back: {"partial": "..."} as
 *   you speak, then {"text": "..."} or {"error": "..."}. See [BridgeSpeech].
 */
class RelayService : WearableListenerService() {

    override fun onRequest(nodeId: String, path: String, data: ByteArray): Task<ByteArray>? {
        PushLink.ensure(this)
        SyncLink.ensure(this)
        PushLink.wake() // the watch is in use: if the link was waiting to try the bridge again, try now
        // The watch's requests to the bridge are made side by side, each on a thread of its own, and
        // answered as they come back. Made one after another on this service's single thread, a slow
        // one (a held read of speech, a usage figure being fetched, a send through the cloud) kept
        // every request behind it waiting: the chat's refresh, Stop, the next message.
        if (path == "/cuff-code/http") {
            val answer = TaskCompletionSource<ByteArray>()
            pool.execute {
                val reply = try {
                    fetch(JSONObject(String(data)))
                } catch (e: Exception) {
                    JSONObject().put("code", 0).put("error", e.message ?: e.javaClass.simpleName)
                }
                answer.setResult(zipped(reply))
            }
            return answer.task
        }
        // What the watch shows, to be kept current by pushes (see [SyncLink]). It asks the bridge once
        // before answering, so off this service's thread like the requests above.
        if (path == "/cuff-code/sync") {
            val answer = TaskCompletionSource<ByteArray>()
            pool.execute {
                val reply = try {
                    SyncLink.declare(this, nodeId, JSONObject(String(data)))
                } catch (e: Exception) {
                    JSONObject().put("code", 0).put("error", e.message ?: e.javaClass.simpleName)
                }
                answer.setResult(zipped(reply))
            }
            return answer.task
        }
        val reply = when (path) {
            // The watch sent a message and wants to be told when Claude has answered it.
            "/cuff-code/notify" -> try {
                Waits.add(this, nodeId, JSONObject(String(data)))
                JSONObject().put("code", 200)
            } catch (e: Exception) {
                JSONObject().put("code", 0).put("error", e.message ?: e.javaClass.simpleName)
            }
            // The watch's setting for the periodic check for new replies: {url, token, minutes}.
            "/cuff-code/poll" -> try {
                Poll.set(this, nodeId, JSONObject(String(data)))
                JSONObject().put("code", 200)
            } catch (e: Exception) {
                JSONObject().put("code", 0).put("error", e.message ?: e.javaClass.simpleName)
            }
            // Voice messages go to the PC's speech server: is it up? {url, token} of the bridge.
            "/cuff-code/transcribe-ready" -> try {
                val where = JSONObject(String(data))
                JSONObject().put("ready", Bridge.allows(this, where.getString("url"), Bridge.pinIn(where)) && BridgeSpeech.ready(this, where.getString("url"), where.getString("token")))
            } catch (e: Exception) {
                JSONObject().put("ready", false)
            }
            else -> return null
        }
        return Tasks.forResult(zipped(reply))
    }

    private fun zipped(reply: JSONObject): ByteArray {
        val out = ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(reply.toString().toByteArray()) }
        return out.toByteArray()
    }

    private companion object {
        /** Threads for the watch's requests: made as needed, let go after a minute unused. */
        val pool: java.util.concurrent.ExecutorService = java.util.concurrent.Executors.newCachedThreadPool()
    }

    override fun onChannelOpened(channel: ChannelClient.Channel) {
        if (channel.path != "/cuff-code/transcribe") return
        val client = Wearable.getChannelClient(this)
        VoiceKeepAlive.begin(this) // or Android freezes the app partway through the message
        Thread {
            try { relayVoice(client, channel) } finally { VoiceKeepAlive.end(this) }
        }.start()
    }

    private fun relayVoice(client: ChannelClient, channel: ChannelClient.Channel) {
        run {
            val out = try { Tasks.await(client.getOutputStream(channel)) } catch (e: Exception) { client.close(channel); return }
            fun say(line: String) { out.write((line + "\n").toByteArray()); out.flush() }
            try {
                Tasks.await(client.getInputStream(channel)).use { input ->
                    // The first line says where the bridge is; the rest is the audio.
                    val head = StringBuilder()
                    while (true) { val c = input.read(); if (c < 0 || c == '\n'.code) break; head.append(c.toChar()) }
                    val where = JSONObject(head.toString())
                    if (!Bridge.allows(this, where.getString("url"), Bridge.pinIn(where))) throw Exception("That is not the bridge this phone relays for")
                    var last = false
                    // Whether the watch says this is a voice sample (for Voice match) or a message; an older watch doesn't say.
                    BridgeSpeech.stream(this, where.getString("url"), where.getString("token"), where.optDouble("pause", 2.0), input, BridgeSpeech.sampleOf(where)) { line ->
                        say(line)
                        if (!line.contains("\"partial\"")) last = true
                    }
                    if (!last) say(JSONObject().put("error", "The PC stopped answering").toString())
                }
            } catch (e: Throwable) {
                runCatching { say(JSONObject().put("error", e.message ?: e.javaClass.simpleName).toString()) }
            }
            runCatching { out.close() }
            client.close(channel)
        }
    }

    private fun fetch(request: JSONObject): JSONObject {
        val url = request.getString("url")
        // Only the bridge: not a way into whatever else this phone's network holds. The watch is told
        // the phone can't reach it, and tries its own Wi-Fi.
        if (!Bridge.allows(this, url, Bridge.pinIn(request))) return JSONObject().put("code", 0).put("error", "That is not the bridge this phone relays for")
        val conn = Bridge.open(this, url)
        try {
            conn.connectTimeout = 8_000
            conn.readTimeout = 40_000 // a cloud send runs the claude CLI, which can take a while
            conn.setRequestProperty("Authorization", "Bearer ${request.getString("token")}")
            // The watch app's version, passed on (the phone's own is on every request it makes: Bridge.open).
            request.optString("watch").takeIf { AppVersion.wellFormed(it) }?.let { conn.setRequestProperty("X-Cuff-Watch", it) }
            if (request.has("body")) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(request.getString("body").toByteArray()) }
            }
            val code = conn.responseCode
            val text = (if (code < 400) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            return JSONObject().put("code", code).put("body", text)
        } finally {
            conn.disconnect()
        }
    }
}

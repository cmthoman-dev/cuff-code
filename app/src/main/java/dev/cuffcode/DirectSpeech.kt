package dev.cuffcode

import org.json.JSONObject
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock

/**
 * Dictation straight from the watch to the bridge's speech server, over the watch's own Wi-Fi. The
 * same request the phone app makes for it (see BridgeSpeech in the phone app): a chunked
 * POST /api/transcribe with the audio (16 kHz 16-bit mono PCM) going up as it is recorded and lines
 * of JSON coming back as it is recognised, both at once. HttpURLConnection can't read the answer
 * before the upload ends, so this speaks HTTP/1.1 on a socket of its own (TLS, held to the pin). The bridge wants the same
 * "Authorization: Bearer" token as for every other request.
 */
object DirectSpeech {

    /** The bridge's speech server's answer to GET /api/transcribe/ready: {ready, state, error}. Throws if the bridge can't be reached. */
    fun ready(base: String, token: String, pin: String, connectMs: Int): JSONObject {
        val conn = BridgeTls.open("$base/api/transcribe/ready", pin)
        try {
            conn.connectTimeout = connectMs
            conn.readTimeout = 5_000
            conn.setRequestProperty("Authorization", "Bearer $token")
            val code = conn.responseCode
            if (code != 200) throw IOException("HTTP $code")
            return JSONObject(conn.inputStream.bufferedReader().use { it.readText() })
        } finally {
            conn.disconnect()
        }
    }

    /** An open stream: [out] takes the audio (closing it ends the upload, not the connection), [input] gives the answer lines' bytes, [close] drops the connection. */
    class Open(val out: OutputStream, val input: InputStream, val close: () -> Unit)

    /**
     * Opens the stream. Returns once the bridge has answered the request's head with 200 (it does
     * that before any audio is sent), so a bridge that can't be reached, doesn't take the token or
     * has no speech server fails here, before any audio has gone, and the caller still has all of it.
     */
    fun open(base: String, token: String, pin: String, pause: Double, connectMs: Int, sample: Boolean = false): Open {
        // https only: plain http is refused before anything is opened.
        if (!BridgeTls.isHttps(base)) throw BridgeTls.NotPaired("The bridge is reached over https only: pair the watch again")
        val u = URL(path(base, pause, sample))
        val port = if (u.port > 0) u.port else 443
        val raw = Socket()
        var sock: Socket = raw
        try {
            raw.tcpNoDelay = true
            raw.connect(InetSocketAddress(u.host, port), connectMs)
            raw.soTimeout = HEAD_WAIT_MS
            // Held to the bridge's pinned key before the token goes over it.
            sock = BridgeTls.secureSocket(raw, u.host, port, pin)
            val out = sock.getOutputStream()
            out.write(request(u.host, port, u.file, token).toByteArray())
            out.flush()
            val input = sock.getInputStream()
            val status = readLine(input) ?: throw IOException("The PC didn't answer")
            var chunked = false
            while (true) {
                val h = readLine(input) ?: break
                if (h.isEmpty()) break
                if (h.lowercase().startsWith("transfer-encoding:") && "chunked" in h.lowercase()) chunked = true
            }
            if (!status.contains(" 200")) throw IOException("The PC's speech server: ${status.substringAfter(' ')}")
            // A message is five minutes at most and its text follows within a minute: a connection silent
            // for longer than that has died, and waiting on it would hold the screen for good.
            sock.soTimeout = SILENT_MAX_MS
            val s = sock
            val close = { runCatching { s.close() }; Unit }
            return Open(ChunkedOut(out, close), if (chunked) Dechunk(input) else input, close)
        } catch (e: Exception) {
            runCatching { sock.close() }
            runCatching { raw.close() }
            throw e
        }
    }

    /**
     * The upload's address. It says what the audio is: a voice sample for Voice match ("sample=1"), which the
     * bridge only ever saves as a voiceprint, or a message ("sample=0"), which it never takes for a sample.
     */
    internal fun path(base: String, pause: Double, sample: Boolean): String =
        "$base/api/transcribe?pause=$pause&sample=${if (sample) 1 else 0}"

    internal fun request(host: String, port: Int, file: String, token: String): String =
        "POST $file HTTP/1.1\r\nHost: $host:$port\r\nAuthorization: Bearer $token\r\n" +
            "Content-Type: application/octet-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"

    private const val HEAD_WAIT_MS = 5_000
    private const val SILENT_MAX_MS = 7 * 60_000

    /**
     * What is written is sent as one HTTP chunk each; [close] sends the end of the body and leaves the
     * connection open for the answer. If a write is stuck (the network gone) a close doesn't wait on it
     * for long: it drops the connection ([drop]) instead.
     */
    internal class ChunkedOut(private val out: OutputStream, private val drop: () -> Unit) : OutputStream() {
        private val lock = ReentrantLock()
        @Volatile private var ended = false

        override fun write(b: Int) = write(byteArrayOf(b.toByte()), 0, 1)

        override fun write(b: ByteArray, off: Int, len: Int) {
            if (len <= 0) return // a zero-length chunk would end the body
            lock.lock()
            try {
                if (ended) throw IOException("The upload has ended")
                val head = "${Integer.toHexString(len)}\r\n".toByteArray()
                val all = ByteArray(head.size + len + 2) // one write: one packet, not three
                System.arraycopy(head, 0, all, 0, head.size)
                System.arraycopy(b, off, all, head.size, len)
                all[all.size - 2] = '\r'.code.toByte(); all[all.size - 1] = '\n'.code.toByte()
                out.write(all)
                out.flush()
            } finally {
                lock.unlock()
            }
        }

        override fun close() {
            if (ended) return
            if (!lock.tryLock(2, TimeUnit.SECONDS)) { ended = true; drop(); return }
            try {
                ended = true
                out.write("0\r\n\r\n".toByteArray())
                out.flush()
            } finally {
                lock.unlock()
            }
        }
    }

    internal fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) return if (sb.isEmpty()) null else sb.toString()
            if (c == '\n'.code) return sb.toString().trimEnd('\r')
            sb.append(c.toChar())
        }
    }

    /** Reads an HTTP chunked body as a plain stream. */
    internal class Dechunk(private val input: InputStream) : InputStream() {
        private var left = 0
        private var done = false
        override fun read(): Int {
            val b = ByteArray(1)
            return if (read(b, 0, 1) < 0) -1 else b[0].toInt() and 0xff
        }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            while (true) {
                if (done) return -1
                if (left == 0) {
                    val size = readLine(input)?.substringBefore(';')?.trim() ?: run { done = true; return -1 }
                    if (size.isEmpty()) continue // the CRLF after a chunk
                    left = size.toInt(16)
                    if (left == 0) { done = true; return -1 }
                }
                val n = input.read(b, off, minOf(len, left))
                if (n < 0) { done = true; return -1 }
                left -= n
                return n
            }
        }
    }
}

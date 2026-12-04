package dev.cuffcode

import org.json.JSONObject
import java.io.InputStream
import java.io.OutputStream
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/**
 * Voice messages turned into text on the PC (the bridge's speech server: Whisper, on its graphics card or its CPU).
 * The watch's audio goes up as it is recorded and the words come back as they are recognised, both at
 * once over one request. HttpURLConnection can't read the answer before the upload ends, so this
 * speaks HTTP/1.1 on a plain socket: a chunked POST up, lines of JSON down.
 */
object BridgeSpeech {

    /** The bridge's speech server is up (it starts on this call if it wasn't). */
    fun ready(url: String, token: String): Boolean = try {
        val conn = URL("$url/api/transcribe/ready").openConnection() as HttpURLConnection
        conn.connectTimeout = 3000
        conn.readTimeout = 3000
        conn.setRequestProperty("Authorization", "Bearer $token")
        try {
            conn.responseCode == 200 && JSONObject(conn.inputStream.bufferedReader().readText()).optBoolean("ready")
        } finally {
            conn.disconnect()
        }
    } catch (e: Exception) {
        false
    }

    /**
     * Streams [audio] (from the watch, until it ends) to the bridge and each answer line to [line].
     * Returns when the bridge has sent its last line.
     */
    fun stream(url: String, token: String, pause: Double, audio: InputStream, line: (String) -> Unit) {
        val u = URL("$url/api/transcribe?pause=$pause")
        val https = u.protocol == "https"
        val port = if (u.port > 0) u.port else if (https) 443 else 80
        val raw = Socket().apply { tcpNoDelay = true; connect(InetSocketAddress(u.host, port), 5000) }
        val sock = if (https) {
            (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(raw, u.host, port, true).also { s ->
                // A bare TLS socket checks the certificate but not whose it is: have it check the name
                // too, as an https request does, before the token goes over it.
                (s as? SSLSocket)?.let { tls ->
                    tls.sslParameters = tls.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" }
                    tls.startHandshake()
                }
            }
        } else raw
        // A message is five minutes at most and its text follows within a minute: a connection silent
        // for longer than that has died (the computer asleep, the network gone), and waiting on it
        // would keep this app's foreground service up for good.
        sock.soTimeout = SILENT_MAX_MS
        sock.use {
            val out = sock.getOutputStream()
            out.write(("POST ${u.file} HTTP/1.1\r\nHost: ${u.host}:$port\r\nAuthorization: Bearer $token\r\n" +
                "Content-Type: application/octet-stream\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n").toByteArray())
            out.flush()
            val up = Thread {
                try {
                    val buf = ByteArray(6400) // 0.2 s
                    while (true) {
                        val n = audio.read(buf)
                        if (n < 0) break
                        chunk(out, buf, n)
                    }
                    out.write("0\r\n\r\n".toByteArray())
                    out.flush()
                } catch (_: Exception) {
                }
            }.apply { start() }
            val input = sock.getInputStream()
            val status = readLine(input) ?: throw Exception("The PC didn't answer")
            var chunked = false
            while (true) {
                val h = readLine(input) ?: break
                if (h.isEmpty()) break
                if (h.lowercase().startsWith("transfer-encoding:") && "chunked" in h.lowercase()) chunked = true
            }
            if (!status.contains(" 200")) throw Exception("The PC's speech server: ${status.substringAfter(' ')}")
            val body = if (chunked) Dechunk(input) else input
            body.bufferedReader().forEachLine { if (it.isNotBlank()) line(it) }
            up.interrupt()
        }
    }

    private const val SILENT_MAX_MS = 7 * 60_000

    private fun chunk(out: OutputStream, buf: ByteArray, n: Int) {
        out.write("${Integer.toHexString(n)}\r\n".toByteArray())
        out.write(buf, 0, n)
        out.write("\r\n".toByteArray())
        out.flush()
    }

    private fun readLine(input: InputStream): String? {
        val sb = StringBuilder()
        while (true) {
            val c = input.read()
            if (c < 0) return if (sb.isEmpty()) null else sb.toString()
            if (c == '\n'.code) return sb.toString().trimEnd('\r')
            sb.append(c.toChar())
        }
    }

    /** Reads an HTTP chunked body as a plain stream. */
    private class Dechunk(private val input: InputStream) : InputStream() {
        private var left = 0
        private var done = false
        override fun read(): Int {
            val b = ByteArray(1)
            return if (read(b, 0, 1) < 0) -1 else b[0].toInt() and 0xff
        }
        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (done) return -1
            if (left == 0) {
                val size = readLine(input)?.substringBefore(';')?.trim() ?: return -1.also { done = true }
                if (size.isEmpty()) return read(b, off, len) // the CRLF after a chunk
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

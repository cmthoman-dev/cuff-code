package dev.cuffcode

import android.content.Context
import org.json.JSONArray

/**
 * Conversation mode: which paragraphs of Claude's replies in each chat you have heard (or were there when you
 * first opened the chat), kept across visits and restarts. Back in a chat, what isn't in it is read,
 * so the reading picks up where it left off. Paragraphs are kept as hashes, the newest few hundred.
 */
object Heard {
    private const val KEEP = 400
    private const val CHATS = 60

    private fun prefs(context: Context) = context.getSharedPreferences("heard", Context.MODE_PRIVATE)

    fun key(paragraph: String) = paragraph.hashCode().toString(36)

    /**
     * The bridge sends all but the newest few messages shorter, cut off with "…" wherever the limit falls: the
     * paragraph cut through (or a code block left open) looks like words not heard yet. So a cut message that was
     * read when it was whole counts as read: its first paragraph is in [read] (a message is read all in one go),
     * or, cut inside its first paragraph, that is how a paragraph in [read] starts.
     */
    fun markCut(replies: List<String>, read: MutableSet<String>) {
        for (text in replies) {
            if (text.length <= CUT || !text.endsWith('…')) continue
            val parts = paragraphs(text)
            val first = parts.firstOrNull() ?: continue
            if (first in read || (parts.size == 1 && read.any { it.startsWith(first.dropLast(1)) })) read.addAll(parts)
        }
    }

    /** What the bridge cuts older messages to (bridge.js listMessages). */
    private const val CUT = 1500

    /** The paragraphs heard in [session], or null for a chat never opened in conversation mode here. */
    fun of(context: Context, session: String): Set<String>? {
        val raw = prefs(context).getString(session, null) ?: return null
        return try {
            val a = JSONArray(raw)
            HashSet<String>().apply { for (i in 0 until a.length()) add(a.getString(i)) }
        } catch (e: Exception) {
            null
        }
    }

    /** Saves [paragraphs] as what has been heard in [session]. */
    fun save(context: Context, session: String, paragraphs: Collection<String>) {
        if (session.isEmpty()) return
        val keys = paragraphs.map(::key).distinct().takeLast(KEEP)
        val p = prefs(context)
        val edit = p.edit().putString(session, JSONArray(keys).toString()).putLong("at:$session", System.currentTimeMillis())
        // Only the chats used most recently are kept.
        val chats = p.all.keys.filter { it.startsWith("at:") }
        if (chats.size > CHATS) {
            chats.sortedBy { p.getLong(it, 0) }.take(chats.size - CHATS).forEach { edit.remove(it).remove(it.removePrefix("at:")) }
        }
        edit.apply()
    }
}

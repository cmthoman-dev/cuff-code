package dev.cuffcode

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text

/**
 * A permission prompt in the chat it belongs to ([PermissionPrompt], which the bridge sends with the chat's
 * messages): what it asks, then a button for Allow, one for each choice the prompt offers ("Always allow
 * …"), and Deny. An answer goes to the bridge as the notification's does (POST /api/permission/answer, the
 * same prompt id), so whichever is answered first counts, and the bridge then takes the notification off the
 * watch and the prompt off the computer. Plain functions on plain values, and the list items that show them.
 */
object PermissionPrompts {
    /** What a chat (and its row in a list) says while it is blocked on a prompt, instead of "Working". */
    const val WAITING = "Waiting for permission"

    /** The prompt's question, as its notification asks it. */
    fun title(p: PermissionPrompt): String = "Allow ${p.tool}?"

    /** What it asks, in a line or two: for a dimmed screen. */
    fun summary(p: PermissionPrompt): String = listOf(title(p), p.text).filter { it.isNotBlank() }.joinToString("\n")

    /** One answer: allow (with one of the choices the prompt offers, [option], or none) or deny. */
    data class Answer(val allow: Boolean, val option: Int? = null)

    /** The buttons, top to bottom: Allow, each choice the prompt offers, Deny. Each is a label, a line under it, and its answer. */
    fun buttons(p: PermissionPrompt): List<Triple<String, String?, Answer>> =
        listOf(Triple("Allow", "Just this once", Answer(true))) +
            p.options.mapIndexed { n, o -> Triple(o.label, detailLines(o.detail).ifBlank { null }, Answer(true, n)) } +
            listOf(Triple("Deny", "Decline this request", Answer(false)))

    /**
     * A choice's detail as its button shows it: what it allows, then where the rule applies ("this project",
     * "everywhere") on a line by itself, so the scope of a lasting rule is never the part that is cut. The bridge
     * sends them as "what · scope" (a detail with no " · " is shown as it is). The button shows every line.
     */
    fun detailLines(detail: String): String {
        val at = detail.lastIndexOf(" · ")
        return if (at < 0) detail else detail.substring(0, at) + "\n" + detail.substring(at + 3)
    }

    /** What the chat says once an answer is on its way, or in (until the bridge shows the prompt gone). */
    fun sent(answer: Answer, sending: Boolean, assistant: String = "Claude"): String = when {
        sending -> "Sending…"
        answer.allow -> "Allowed · $assistant carries on"
        else -> "Denied · $assistant is told"
    }

    /** Whether an error from the bridge means the prompt no longer waits (answered elsewhere, or it gave up). */
    fun over(message: String?): Boolean = message.orEmpty().startsWith("Already answered")

    /** The note when the prompt was answered somewhere else first. */
    const val ANSWERED_ELSEWHERE = "Already answered"
}

/**
 * The prompt [p] as items of a chat's list: a card with what it asks, then its buttons. [busy]: an answer is
 * on its way, so the buttons wait. [onAnswer] gets the button's answer.
 */
fun ScalingLazyListScope.permissionPrompt(p: PermissionPrompt, busy: Boolean, onAnswer: (PermissionPrompts.Answer) -> Unit) {
    val key = "p:${p.id}"
    item(key = key) {
        Column(
            Modifier.fillMaxWidth().padding(top = 4.dp).background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp),
        ) {
            val where = listOf(PermissionPrompts.WAITING, p.where).filter { it.isNotBlank() }.joinToString(" · ")
            Text(where, style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.secondary)
            Text(PermissionPrompts.title(p), style = MaterialTheme.typography.body2, fontWeight = FontWeight.Bold)
            if (p.text.isNotBlank()) Text(p.text, style = MaterialTheme.typography.caption1, modifier = Modifier.padding(top = 2.dp))
            if (p.more > 0) Text(if (p.more == 1) "1 more after this one" else "${p.more} more after this one", style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.secondary, modifier = Modifier.padding(top = 2.dp))
        }
    }
    PermissionPrompts.buttons(p).forEachIndexed { n, (label, detail, answer) ->
        // (The detail wraps onto as many lines as it needs: what a lasting rule allows, and where, is never cut.)
        item(key = "$key:$n") { RowChip(label, detail, primary = n == 0, enabled = !busy, secondaryLines = Int.MAX_VALUE) { onAnswer(answer) } }
    }
}

package dev.cuffcode

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyListScope
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import org.json.JSONArray
import org.json.JSONObject

/** What has been chosen for one question so far: the options picked (by number) and words of your own ("Other"). */
data class Chosen(val picks: Set<Int> = emptySet(), val other: String = "")

/**
 * Answering the question dialog a session has stopped on ([PendingQuestion]) by tapping, as the bridge
 * offers it (POST /api/session/answer). One question at a time: a tap on an option of one that takes a
 * single choice answers it and goes on; one that takes several toggles options and waits for **Done**.
 * "Other" is dictated (the chat's own voice entry, with its voice match) or typed, and is your answer to
 * a single question, or one more entry to a multiple one's. All of it is plain functions on plain values.
 */
object AnswerQuestions {
    /** "Question 2 of 3" with the question's own short heading after it, or "Question" when only one is asked. */
    fun position(step: Int, size: Int, header: String): String {
        val where = if (size <= 1) "Question" else "Question ${step.coerceIn(0, size - 1) + 1} of $size"
        return if (header.isBlank()) where else "$where · $header"
    }

    /** What a tap on option [option] of [question] does to what was [chosen]: it replaces the choice, or toggles it. */
    fun tap(question: AskedQuestion, chosen: Chosen, option: Int): Chosen {
        if (option !in question.options.indices) return chosen
        // One choice: the option, instead of anything said or picked before.
        if (!question.multiSelect) return Chosen(setOf(option), "")
        return chosen.copy(picks = if (option in chosen.picks) chosen.picks - option else chosen.picks + option)
    }

    /** Words said or typed for "Other": the answer to a single question (replacing a pick), one more entry to a multiple one's. */
    fun said(question: AskedQuestion, chosen: Chosen, text: String): Chosen {
        val words = text.trim()
        return if (question.multiSelect) chosen.copy(other = words) else Chosen(emptySet(), words)
    }

    /** Whether a question has what it needs: an option, or words. */
    fun complete(chosen: Chosen): Boolean = chosen.picks.isNotEmpty() || chosen.other.isNotBlank()

    /** Whether choosing alone settles the question (one that takes a single choice), where the other kind waits for Done. */
    fun settles(question: AskedQuestion): Boolean = !question.multiSelect

    /** Whether every question has its answer. */
    fun ready(chosen: List<Chosen>, size: Int): Boolean = chosen.size == size && chosen.all(::complete)

    /** The answers as the bridge takes them: for each question in order, the options picked and the words. */
    fun given(chosen: List<Chosen>): JSONArray {
        val out = JSONArray()
        for (c in chosen) {
            val o = JSONObject().put("picks", JSONArray(c.picks.sorted()))
            if (c.other.isNotBlank()) o.put("other", c.other)
            out.put(o)
        }
        return out
    }

    /** How a chosen option reads on its button: ticked when picked, for the questions that take several. */
    fun optionLabel(question: AskedQuestion, chosen: Chosen, option: Int): String =
        if (question.multiSelect && option in chosen.picks) "✓ ${question.options[option].label}" else question.options[option].label

    /** What the "Other" button says under its name: the words, or what to do. */
    fun otherHint(chosen: Chosen): String = if (chosen.other.isBlank()) "Say your own answer" else chosen.other

    /** The questions as a status line says them (a dimmed screen, a notification). */
    fun summary(pending: PendingQuestion): String =
        pending.questions.joinToString("\n\n") { q -> (listOf(q.question) + q.options.map { "• ${it.label}" }).joinToString("\n") }

    /** The note when an answer can't be made from here, and where to answer. */
    const val ELSEWHERE = "Answer at the computer or in the Claude app"
}

/** The state of an answer being made: the question shown, and what has been chosen for each. One per dialog. */
class AnswerDraft(val pending: PendingQuestion) {
    var step by mutableIntStateOf(0)
    val chosen = mutableStateListOf<Chosen>().apply { repeat(pending.questions.size) { add(Chosen()) } }
    val question: AskedQuestion get() = pending.questions[step.coerceIn(0, pending.questions.size - 1)]
    val last: Boolean get() = step >= pending.questions.size - 1
    fun current(): Chosen = chosen[step.coerceIn(0, chosen.size - 1)]
    fun set(c: Chosen) { chosen[step.coerceIn(0, chosen.size - 1)] = c }
}

/**
 * The question [step] of [pending] is at: what is asked and what each option says, then a button for each
 * option, "Other" (dictated), Done where several can be chosen, and Back from the second question on.
 * [chosen] is what has been chosen for each question so far; [step] and [chosen] are read by the caller
 * (outside the list's content), so a change redraws the list. [onTap] gets an option's number; [onDone]
 * goes on (or sends, at the last question).
 */
fun ScalingLazyListScope.answerQuestions(
    pending: PendingQuestion,
    step: Int,
    chosenAll: List<Chosen>,
    busy: Boolean,
    onTap: (Int) -> Unit,
    onOther: () -> Unit,
    onDone: () -> Unit,
    onBack: () -> Unit,
) {
    val size = pending.questions.size
    val at = step.coerceIn(0, size - 1)
    val q = pending.questions[at]
    val chosen = chosenAll.getOrElse(at) { Chosen() }
    val last = at >= size - 1
    val key = "a:${pending.tool}:$at"
    item(key = key) {
        val body = MaterialTheme.typography.body2
        Column(
            Modifier.fillMaxWidth().padding(top = 4.dp).background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp),
        ) {
            Text(AnswerQuestions.position(at, size, q.header), style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.secondary)
            Text(q.question, style = body, fontWeight = FontWeight.Bold)
            if (q.multiSelect) Text("Choose any that apply",style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.secondary)
            for (o in q.options) {
                if (o.description.isNotBlank()) Text("• ${o.label}: ${o.description}", style = MaterialTheme.typography.caption1, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }
    q.options.forEachIndexed { n, o ->
        item(key = "$key:$n") {
            RowChip(AnswerQuestions.optionLabel(q, chosen, n), null, primary = n in chosen.picks, enabled = !busy) { onTap(n) }
        }
    }
    if (q.allowOther) item(key = "$key:other") { RowChip(if (q.freeText) "Answer" else "Other…", AnswerQuestions.otherHint(chosen), primary = chosen.other.isNotBlank(), enabled = !busy, onClick = onOther) }
    if (!AnswerQuestions.settles(q) || AnswerQuestions.complete(chosen) && !last) {
        item(key = "$key:done") { RowChip(if (last) "Send answer" else "Next question", null, primary = true, enabled = !busy && AnswerQuestions.complete(chosen), onClick = onDone) }
    }
    if (at > 0) item(key = "$key:back") { RowChip("Back", "Change the one before", enabled = !busy, onClick = onBack) }
}

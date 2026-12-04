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
 * The question cards a project's coordinator has put to you (see [DecisionCard]). Several can wait at
 * once; the chat shows one at a time, each with its options as buttons, and the next after you answer.
 * An answer goes to the coordinator as your words (POST /api/project/answer), which closes the card.
 */
object QuestionCards {
    /** The cards still waiting: those the bridge lists, less the ones you answered here a moment ago. */
    fun open(cards: List<DecisionCard>, answered: Set<String>): List<DecisionCard> = cards.filter { it.id !in answered }

    /** The index of the card shown after [step] (they go round), kept within what is there. */
    fun next(step: Int, size: Int): Int = if (size <= 1) 0 else (step.coerceIn(0, size - 1) + 1) % size

    /** "Question 2 of 6", or "Question" when only one waits. */
    fun position(step: Int, size: Int): String = if (size <= 1) "Question" else "Question ${step.coerceIn(0, size - 1) + 1} of $size"

    /** What your answer says in the chat: the bridge sends the same words (and logs them the same). */
    fun answerLine(card: DecisionCard, option: Int): String = "Answer to your card \"${card.question}\": ${card.options[option].label}"

    /** The card as a status line says it: the question, then its options. */
    fun summary(card: DecisionCard): String = (listOf(card.question) + card.options.map { "• ${it.label}" }).joinToString("\n")

    /** What a dimmed screen shows of the waiting cards: how many, and the first. */
    fun dimmed(cards: List<DecisionCard>): String = when {
        cards.isEmpty() -> ""
        cards.size == 1 -> summary(cards[0])
        else -> "${cards.size} questions\n" + summary(cards[0])
    }
}

/**
 * The card at [step] of [cards]: its question and what each option leads to, then a button for each
 * option (the recommended one first in colour), and, when several wait, a button for the next one.
 */
fun ScalingLazyListScope.questionCards(
    cards: List<DecisionCard>,
    step: Int,
    answering: Boolean,
    onNext: () -> Unit,
    onAnswer: (DecisionCard, Int) -> Unit,
) {
    if (cards.isEmpty()) return
    val at = step.coerceIn(0, cards.size - 1)
    val card = cards[at]
    item(key = "q:${card.id}") {
        val body = MaterialTheme.typography.body2
        Column(
            Modifier.fillMaxWidth().padding(top = 4.dp).background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp),
        ) {
            Text(QuestionCards.position(at, cards.size), style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.secondary)
            Text(card.question, style = body, fontWeight = FontWeight.Bold)
            for (o in card.options) {
                Text(if (o.consequence.isEmpty()) "• ${o.label}" else "• ${o.label}: ${o.consequence}", style = MaterialTheme.typography.caption1, modifier = Modifier.padding(top = 2.dp))
            }
        }
    }
    card.options.forEachIndexed { n, o ->
        item(key = "q:${card.id}:$n") {
            RowChip(o.label, if (n == card.recommended) "Recommended" else null, primary = n == card.recommended, enabled = !answering) { onAnswer(card, n) }
        }
    }
    if (cards.size > 1) item(key = "q:next") { RowChip("Next question", "Answer this one later", enabled = !answering, onClick = onNext) }
}

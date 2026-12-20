package dev.cuffcode

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import kotlinx.coroutines.CancellationException
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.wear.compose.material.ChipDefaults
import androidx.wear.compose.material.CompactChip
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text

/** A piece of a message as Markdown lays it out. */
sealed interface Block {
    data class Para(val text: String) : Block
    data class Heading(val level: Int, val text: String) : Block
    data class Code(val text: String) : Block
    /** A list item: [mark] is its bullet or number, [depth] how far it is nested. */
    data class Bullet(val depth: Int, val mark: String, val text: String) : Block
    data class Quote(val text: String) : Block
    data class Table(val head: List<String>, val rows: List<List<String>>) : Block
    data object Rule : Block
}

private val HEADING = Regex("""^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$""")
private val RULE = Regex("""^\s{0,3}([-*_])(\s*\1){2,}\s*$""")
private val ITEM = Regex("""^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$""")
private val TABLE_RULE = Regex("""^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$""")
private val FENCE = Regex("""^\s{0,3}(```+|~~~+)(.*)$""")

private fun cells(line: String) = line.trim().removePrefix("|").removeSuffix("|").split("|").map { it.trim() }

/** Splits a message into blocks: paragraphs, headings, lists, code, quotes, tables, rules. */
fun parseMarkdown(src: String): List<Block> {
    val out = ArrayList<Block>()
    val lines = src.replace("\r\n", "\n").split('\n')
    val para = StringBuilder()
    fun flush() {
        if (para.isNotBlank()) out.add(Block.Para(para.toString().trim()))
        para.clear()
    }
    var i = 0
    while (i < lines.size) {
        val line = lines[i]
        val fence = FENCE.find(line)
        if (fence != null) {
            flush()
            val mark = fence.groupValues[1]
            val code = ArrayList<String>()
            i++
            while (i < lines.size && !lines[i].trim().startsWith(mark)) code.add(lines[i++])
            i++ // the closing fence; a message cut short has none
            out.add(Block.Code(code.joinToString("\n").trimEnd()))
            continue
        }
        if (line.isBlank()) { flush(); i++; continue }
        val heading = HEADING.find(line)
        if (heading != null) {
            flush()
            out.add(Block.Heading(heading.groupValues[1].length, heading.groupValues[2]))
            i++
            continue
        }
        if (RULE.matches(line)) { flush(); out.add(Block.Rule); i++; continue }
        if (line.contains('|') && i + 1 < lines.size && lines[i + 1].contains('-') && TABLE_RULE.matches(lines[i + 1])) {
            flush()
            val head = cells(line)
            val rows = ArrayList<List<String>>()
            i += 2
            while (i < lines.size && lines[i].contains('|') && lines[i].isNotBlank()) rows.add(cells(lines[i++]))
            out.add(Block.Table(head, rows))
            continue
        }
        val item = ITEM.find(line)
        if (item != null) {
            flush()
            val text = StringBuilder(item.groupValues[3])
            i++
            // Lines of the same item: indented, and not the start of something else.
            while (i < lines.size && lines[i].isNotBlank() && lines[i].startsWith(" ") && ITEM.find(lines[i]) == null && FENCE.find(lines[i]) == null) {
                text.append(' ').append(lines[i++].trim())
            }
            val bullet = item.groupValues[2]
            var body = text.toString()
            var mark = if (bullet[0].isDigit()) bullet.dropLast(1) + "." else "•"
            if (body.startsWith("[ ] ")) { mark = "○"; body = body.drop(4) }
            else if (body.startsWith("[x] ", ignoreCase = true)) { mark = "✓"; body = body.drop(4) }
            out.add(Block.Bullet((item.groupValues[1].replace("\t", "  ").length / 2).coerceAtMost(3), mark, body))
            continue
        }
        if (line.trimStart().startsWith(">")) {
            flush()
            val quote = ArrayList<String>()
            while (i < lines.size && lines[i].trimStart().startsWith(">")) quote.add(lines[i++].trimStart().removePrefix(">").removePrefix(" "))
            out.add(Block.Quote(quote.joinToString("\n")))
            continue
        }
        if (para.isNotEmpty()) para.append('\n')
        para.append(line.trim())
        i++
    }
    flush()
    return out
}

private class Marks(val code: SpanStyle, val link: SpanStyle)

private val BOLD = SpanStyle(fontWeight = FontWeight.Bold)
private val ITALIC = SpanStyle(fontStyle = FontStyle.Italic)
private val STRIKE = SpanStyle(textDecoration = TextDecoration.LineThrough)
private val EMPHASIS = listOf("**" to BOLD, "__" to BOLD, "~~" to STRIKE, "*" to ITALIC, "_" to ITALIC)
private const val ESCAPABLE = "\\`*_{}[]()#+-.!~|>"

/** Bold, italic, struck, `code` and [links](…) within a line; anything unmatched stays as typed. */
private fun AnnotatedString.Builder.inline(s: String, marks: Marks, depth: Int = 0) {
    var i = 0
    while (i < s.length) {
        val c = s[i]
        if (c == '\\' && i + 1 < s.length && s[i + 1] in ESCAPABLE) { append(s[i + 1]); i += 2; continue }
        if (c == '`') {
            val end = s.indexOf('`', i + 1)
            if (end > i + 1) {
                withStyle(marks.code) { append(s.substring(i + 1, end)) }
                i = end + 1
                continue
            }
        }
        if (c == '[' && depth < 4) {
            val close = s.indexOf(']', i + 1)
            if (close > i + 1 && close + 1 < s.length && s[close + 1] == '(') {
                val end = s.indexOf(')', close + 2)
                if (end > 0) {
                    withStyle(marks.link) { inline(s.substring(i + 1, close), marks, depth + 1) }
                    i = end + 1
                    continue
                }
            }
        }
        var matched = false
        if ((c == '*' || c == '_' || c == '~') && depth < 4) {
            for ((mark, style) in EMPHASIS) {
                if (!s.startsWith(mark, i)) continue
                val from = i + mark.length
                if (from >= s.length || s[from].isWhitespace()) continue
                // snake_case and 2*3 are not emphasis.
                if (mark[0] == '_' && i > 0 && s[i - 1].isLetterOrDigit()) continue
                var end = s.indexOf(mark, from + 1)
                while (end > 0 && (s[end - 1].isWhitespace() || (mark[0] == '_' && end + mark.length < s.length && s[end + mark.length].isLetterOrDigit()))) {
                    end = s.indexOf(mark, end + 1)
                }
                if (end < 0 || s.indexOf('\n', from).let { it in 0 until end } && mark.length == 1) continue
                withStyle(style) { inline(s.substring(from, end), marks, depth + 1) }
                i = end + mark.length
                matched = true
                break
            }
        }
        if (matched) continue
        append(c)
        i++
    }
}

@Composable
private fun marks() = Marks(
    code = SpanStyle(fontFamily = FontFamily.Monospace, background = Color.White.copy(alpha = 0.12f)),
    link = SpanStyle(color = MaterialTheme.colors.primary),
)

@Composable
private fun rich(text: String): AnnotatedString {
    val marks = marks()
    return remember(text) { buildAnnotatedString { inline(text, marks) } }
}

/** A message with its Markdown laid out: headings, lists, code, quotes, tables, emphasis. */
@Composable
fun Markdown(text: String, modifier: Modifier = Modifier) {
    val blocks = remember(text) { parseMarkdown(text) }
    val body = MaterialTheme.typography.body2
    val faint = MaterialTheme.colors.onSurface.copy(alpha = 0.25f)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(5.dp)) {
        for (b in blocks) {
            when (b) {
                is Block.Para -> Text(rich(b.text), style = body)
                is Block.Heading -> Text(
                    rich(b.text),
                    style = if (b.level <= 2) MaterialTheme.typography.title3 else MaterialTheme.typography.body1,
                    fontWeight = FontWeight.Bold,
                )
                is Block.Code -> Text(
                    b.text,
                    style = body,
                    fontFamily = FontFamily.Monospace,
                    fontSize = 11.sp,
                    lineHeight = 14.sp,
                    modifier = Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.10f), RoundedCornerShape(6.dp)).padding(6.dp),
                )
                is Block.Bullet -> Row(Modifier.padding(start = (b.depth * 8).dp)) {
                    Text(b.mark, style = body, color = MaterialTheme.colors.secondary, modifier = Modifier.padding(end = 4.dp))
                    Text(rich(b.text), style = body)
                }
                is Block.Quote -> Text(
                    rich(b.text),
                    style = body,
                    color = MaterialTheme.colors.onSurface.copy(alpha = 0.8f),
                    modifier = Modifier.drawBehind { drawRect(faint, size = Size(2.dp.toPx(), size.height)) }.padding(start = 8.dp),
                )
                // Too narrow for columns: each row is its first cell, then the others by their heading.
                is Block.Table -> Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    for (row in b.rows) {
                        Column(Modifier.fillMaxWidth().background(Color.White.copy(alpha = 0.08f), RoundedCornerShape(6.dp)).padding(6.dp)) {
                            Text(rich(row.firstOrNull().orEmpty()), style = body, fontWeight = FontWeight.Bold)
                            for (j in 1 until row.size) {
                                if (row[j].isEmpty()) continue
                                val name = b.head.getOrNull(j).orEmpty()
                                Text(rich(if (name.isEmpty()) row[j] else "$name: ${row[j]}"), style = MaterialTheme.typography.caption1)
                            }
                        }
                    }
                }
                Block.Rule -> Box(Modifier.fillMaxWidth().height(1.dp).background(faint))
            }
        }
    }
}

/**
 * What the Claude app shows as a card: the next-step box a turn ends with ("next"), the task
 * list ("tasks"), a question put to you ("question"), a plan to approve ("plan"), files sent to
 * you ("file"); and, from the bridge, pictures you pasted into a message ("picture") and ones a
 * tool handed Claude ("seen"). [onReply], when set, sends a next-step button's words as your
 * answer; [picture] fetches a picture by id and version.
 */
@Composable
fun CardView(card: Card, onReply: ((String) -> Unit)?, picture: (suspend (String, String) -> ImageBitmap)? = null, assistant: String = "Claude") {
    val title = when (card.kind) {
        "next" -> if (card.ask.isEmpty()) "Recap" else "Next step"
        "tasks" -> "Tasks · ${card.items.count { it.state == 2 }}/${card.items.size}"
        "question" -> "Question"
        "plan" -> "Plan"
        "file" -> if (card.items.size == 1) "File" else "Files"
        "picture" -> if (card.items.size == 1) "Picture" else "Pictures"
        "seen" -> if (card.items.size == 1) "$assistant looked at a picture" else "$assistant looked at pictures"
        else -> return
    }
    val body = MaterialTheme.typography.body2
    Column(
        Modifier.fillMaxWidth().padding(top = 4.dp).background(MaterialTheme.colors.surface, RoundedCornerShape(12.dp)).padding(8.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(title, style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.secondary)
        when (card.kind) {
            "next" -> {
                Text(card.text, style = body)
                if (card.ask.isNotEmpty()) Text(card.ask, style = body, fontWeight = FontWeight.Bold, modifier = Modifier.padding(top = 2.dp))
                card.actions.forEachIndexed { n, label ->
                    CompactChip(
                        onClick = { onReply?.invoke(label) },
                        enabled = onReply != null,
                        label = { Text(label, maxLines = 1) },
                        colors = if (n == 0) ChipDefaults.primaryChipColors() else ChipDefaults.secondaryChipColors(),
                    )
                }
            }
            "tasks" -> for (t in card.items) {
                Row {
                    Text(
                        when (t.state) { 2 -> "✓"; 1 -> "●"; else -> "○" },
                        style = body,
                        color = if (t.state == 1) MaterialTheme.colors.primary else MaterialTheme.colors.secondary,
                        modifier = Modifier.width(16.dp),
                    )
                    Text(
                        t.text,
                        style = body,
                        fontWeight = if (t.state == 1) FontWeight.Bold else null,
                        color = if (t.state == 2) MaterialTheme.colors.onSurface.copy(alpha = 0.6f) else MaterialTheme.colors.onSurface,
                    )
                }
            }
            "question" -> for (q in card.items) {
                Text(q.text, style = body, fontWeight = FontWeight.Bold)
                for (o in q.options) Text("• $o", style = body)
            }
            "plan" -> Markdown(card.text)
            "file", "picture" -> {
                for (f in card.items) {
                    if (f.image.isNotEmpty() && picture != null) PictureView(f, picture)
                    else Text(f.text, style = body, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
                }
                if (card.text.isNotEmpty()) Text(card.text, style = MaterialTheme.typography.caption1)
            }
            "seen" -> {
                // Pictures a tool handed Claude (screenshots, image files it read): fetched only when tapped.
                card.items.forEachIndexed { n, f ->
                    var open by remember(f.image, f.v) { mutableStateOf(false) }
                    if (open && picture != null) {
                        PictureView(f, picture)
                    } else {
                        val name = if (card.items.size == 1) f.text else "${f.text} ${n + 1}"
                        Text(
                            if (picture != null && f.image.isNotEmpty()) "$name · tap to show" else name,
                            style = body,
                            color = MaterialTheme.colors.onSurface.copy(alpha = 0.8f),
                            modifier = Modifier.fillMaxWidth().clickable(enabled = picture != null && f.image.isNotEmpty()) { open = true }.padding(vertical = 2.dp),
                        )
                    }
                }
                if (card.text.isNotEmpty()) Text(card.text, style = MaterialTheme.typography.caption1)
            }
        }
    }
}

/**
 * A picture in a card: a box of its own while it loads, then the picture; or, when it can't be had,
 * its name and why (the bridge's reason, such as a file that is gone or cut short).
 */
@Composable
private fun PictureView(f: CardItem, picture: suspend (String, String) -> ImageBitmap) {
    var shown by remember(f.image, f.v) { mutableStateOf<ImageBitmap?>(null) }
    var failed by remember(f.image, f.v) { mutableStateOf<String?>(null) }
    LaunchedEffect(f.image, f.v) {
        try { shown = picture(f.image, f.v) } catch (e: CancellationException) { throw e } catch (e: Exception) { failed = e.message ?: "Couldn't load it" }
    }
    val bitmap = shown
    val why = failed
    val shape = RoundedCornerShape(8.dp)
    when {
        bitmap != null -> PictureImage(bitmap, f.text)
        why != null -> Column {
            Text(f.text, style = MaterialTheme.typography.body2, fontFamily = FontFamily.Monospace, fontSize = 12.sp)
            Text("Not shown: $why", style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.onSurface.copy(alpha = 0.7f))
        }
        else -> Box(
            Modifier.fillMaxWidth().height(72.dp).clip(shape).background(MaterialTheme.colors.onSurface.copy(alpha = 0.08f)),
            contentAlignment = Alignment.Center,
        ) {
            Text("Loading picture…", style = MaterialTheme.typography.caption2, color = MaterialTheme.colors.onSurface.copy(alpha = 0.7f))
        }
    }
}

/**
 * A picture as wide as the card, its shape kept; a tall one no taller than most of the screen (fitted
 * in), and a long thin one no thinner than [PICTURE_MIN_HEIGHT] (its middle shown).
 */
@Composable
private fun PictureImage(bitmap: ImageBitmap, description: String) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val tallest = LocalConfiguration.current.screenHeightDp.dp * 0.8f
        val natural = maxWidth * (bitmap.height.toFloat() / bitmap.width.coerceAtLeast(1))
        val (height, scale) = when {
            natural > tallest -> tallest to ContentScale.Fit
            natural < PICTURE_MIN_HEIGHT -> PICTURE_MIN_HEIGHT to ContentScale.Crop
            else -> natural to ContentScale.FillWidth
        }
        Image(bitmap, description, Modifier.fillMaxWidth().height(height).clip(RoundedCornerShape(8.dp)), contentScale = scale)
    }
}

private val PICTURE_MIN_HEIGHT = 28.dp

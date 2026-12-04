package dev.cuffcode

import android.content.Context
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material.CircularProgressIndicator
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The open-source licences of the libraries in this app: the project's own Apache-2.0 notice, then
 * one block per library, then the licence text. The file is written at build time from the libraries
 * the APK is made of (gradle/licences.gradle.kts) and bundled as an asset.
 */
object Licences {
    const val ASSET = "open_source_licences.txt"

    fun read(context: Context): String =
        context.assets.open(ASSET).use { it.readBytes().toString(Charsets.UTF_8) }

    /** The text in its blocks (they are separated by blank lines), ready to show one to a list row. */
    fun blocks(text: String): List<String> =
        text.replace("\r\n", "\n").split(Regex("\n\\s*\n")).map { it.trimEnd() }.filter { it.isNotBlank() }
}

/** Settings > Licences: a plain scrolling list of the licences, one block to a row. */
@Composable
fun LicencesScreen() {
    val context = LocalContext.current
    var blocks by remember { mutableStateOf<List<String>?>(null) }
    var failed by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        // A few dozen kilobytes, but read off the main thread all the same.
        val got = withContext(Dispatchers.IO) { runCatching { Licences.blocks(Licences.read(context)) }.getOrNull() }
        if (got == null) failed = true else blocks = got
    }
    ListScreen {
        item { Header("Licences") }
        val shown = blocks
        when {
            failed -> item { Note("The licence list is missing from this build.") }
            shown == null -> item { CircularProgressIndicator() }
            else -> items(shown.size) { i ->
                Text(
                    shown[i],
                    style = MaterialTheme.typography.caption1,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                )
            }
        }
    }
}

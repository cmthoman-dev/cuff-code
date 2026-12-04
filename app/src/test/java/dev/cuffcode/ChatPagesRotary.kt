package dev.cuffcode

import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performRotaryScrollInput
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.ScalingLazyListState
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.material.Text
import androidx.compose.foundation.pager.PagerState
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The crown (rotary input) scrolls the page that is showing: the conversation on the chat page, the
 * tasks on the page beside it, the updates on the last one, and back again. The pages are composed
 * together, and each list asks for focus when it is; [ChatPages] sees to it that only the current
 * page's list has it.
 */
@OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [34], qualifiers = "w240dp-h240dp-round-watch-xhdpi")
class ChatPagesRotary {
    @get:Rule val compose = createComposeRule()

    private lateinit var pager: PagerState
    private lateinit var chat: ScalingLazyListState
    private lateinit var tasks: ScalingLazyListState
    private lateinit var updates: ScalingLazyListState

    private fun show() {
        compose.setContent {
            pager = rememberPagerState { 3 }
            chat = androidx.wear.compose.foundation.lazy.rememberScalingLazyListState()
            tasks = androidx.wear.compose.foundation.lazy.rememberScalingLazyListState()
            updates = androidx.wear.compose.foundation.lazy.rememberScalingLazyListState()
            val scope = rememberCoroutineScope()
            ChatPages(
                pager, scope,
                chat = { Rows("chat", chat) },
                beside = { Rows("tasks", tasks) },
                updates = { Rows("updates", updates) },
            )
        }
        compose.waitForIdle()
    }

    @androidx.compose.runtime.Composable
    private fun Rows(tag: String, state: ScalingLazyListState) {
        ScalingLazyColumn(Modifier.fillMaxSize().testTag(tag), state = state) {
            items((0 until 60).toList()) { Text("$tag row $it") }
        }
    }

    /** Where a list has got to: the index of its first row, with how far into it. */
    private fun at(s: ScalingLazyListState) = s.centerItemIndex * 10_000 + s.centerItemScrollOffset

    /** Turns the crown on the page that is showing; true if its list moved (and the other did not). */
    private fun turn(tag: String, mine: ScalingLazyListState, other: ScalingLazyListState): Boolean {
        val before = at(mine)
        val beforeOther = at(other)
        compose.onNodeWithTag(tag, useUnmergedTree = true).performRotaryScrollInput { rotateToScrollVertically(400f) }
        // The scroll animates over a few frames.
        compose.mainClock.advanceTimeBy(1000)
        compose.waitForIdle()
        return at(mine) != before && at(other) == beforeOther
    }

    private fun goTo(page: Int) {
        compose.runOnIdle { runBlocking { pager.scrollToPage(page) } }
        compose.waitForIdle()
    }

    @Test fun crownScrollsTheChatPage() {
        show()
        assertTrue("the crown moves the conversation on the first page", turn("chat", chat, tasks))
    }

    @Test fun crownScrollsTheTasksPageThenTheChatAgain() {
        show()
        goTo(1)
        assertEquals(1, pager.currentPage)
        assertTrue("the crown moves the tasks on the second page", turn("tasks", tasks, chat))
        goTo(0)
        assertEquals(0, pager.currentPage)
        assertTrue("and the conversation again after coming back", turn("chat", chat, tasks))
    }

    @Test fun crownScrollsTheUpdatesPage() {
        show()
        goTo(2)
        assertEquals(2, pager.currentPage)
        assertTrue("the crown moves the updates on the last page", turn("updates", updates, tasks))
        goTo(1)
        assertTrue("and the tasks again after going back a page", turn("tasks", tasks, updates))
    }
}

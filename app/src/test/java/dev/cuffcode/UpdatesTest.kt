package dev.cuffcode

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Which chats a chat's Updates page lists, and in what order. */
class UpdatesTest {
    private val now = 1_000_000_000L
    private fun u(id: String, minutes: Long, needs: String = "") =
        Update("p", id, id, "", now - minutes * 60_000, needs, "")

    /** Nothing has been seen: everything that changed counts as unread. */
    private val unseen = { _: String -> 0L }

    private fun ids(rows: List<UpdateRow>) = rows.map { it.update.id }

    @Test fun needsYouFirstThenUnreadThenTheRestEachNewestFirst() {
        // 'read' was opened after its last change; 'old' and 'new' were not.
        val seen = { id: String -> if (id == "read") now else 0L }
        val rows = Updates.rows(listOf(u("read", 1), u("old", 60), u("ask", 300, "question"), u("new", 5)), emptySet(), seen)
        assertEquals(listOf("ask", "new", "old", "read"), ids(rows))
        assertEquals(listOf(false, true, true, false), rows.map { it.unread })
    }

    @Test fun needsYouNewestFirstAmongThemselves() {
        val rows = Updates.rows(listOf(u("a", 50, "question"), u("b", 10, "permission"), u("c", 30, "plan")), emptySet(), unseen)
        assertEquals(listOf("b", "c", "a"), ids(rows))
    }

    @Test fun theChatYouAreInIsLeftOut() {
        val rows = Updates.rows(listOf(u("here", 1), u("other", 2)), setOf("here"), unseen)
        assertEquals(listOf("other"), ids(rows))
        assertEquals(listOf("a", "b"), ids(Updates.rows(listOf(u("a", 1), u("b", 2)), emptySet(), unseen)))
    }

    @Test fun keptToEightRows() {
        val rows = Updates.rows(List(20) { u("s$it", it.toLong() + 1) }, emptySet(), unseen)
        assertEquals(8, rows.size)
        assertEquals("s0", rows.first().update.id)
    }

    @Test fun theChosenLimitAppliesAfterFilteringAndPrioritising() {
        val all = List(10) { u("s$it", it.toLong()) } + u("ask", 30, "permission")
        assertEquals(listOf("ask", "s1", "s2"), ids(Updates.rows(all, setOf("s0"), unseen, 3)))
        assertEquals(10, Updates.rows(all, setOf("s0"), unseen, 10).size)
    }

    @Test fun aChatThatNeedsYouIsNotCalledUnread() {
        val row = Updates.rows(listOf(u("ask", 5, "question")), emptySet(), unseen).single()
        assertFalse(row.unread)
        assertTrue(Updates.needsLine(row.update.needs).isNotEmpty())
    }

    @Test fun updatesOpenTheChatsTheHomeListOpens() {
        assertEquals(Screen.Chat("p", "t1", "Sync", cloud = "cse_1", helpers = 3), Update("p", "t1", "Sync", "Trailhead", 0, "", "", "cse_1", 3).screen())
        assertEquals(Screen.Project("chan_x", "Trailhead"), Update("chan_x", "chan_x", "Trailhead", "", 0, "", "", coordinator = true).screen())
    }
}

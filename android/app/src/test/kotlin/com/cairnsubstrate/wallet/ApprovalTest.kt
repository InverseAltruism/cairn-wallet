package com.cairnsubstrate.wallet

import android.app.Activity
import org.junit.Assert.assertEquals
import org.junit.Test

/** What the Worker is told of an approval's end. The windows are Android's empty classes; the real ones: `run.sh approval`. */
class ApprovalTest {
    private val told = ArrayList<String>()
    private fun approval() = Approval(Activity(), { false }, { _, _ -> error("no page") }, { told += "opened $it" }) { told += "closed empty=$it" }

    /** `closed` refuses what waits, and nobody closed a window that never came up. */
    @Test fun leftBeforeItsWindowCameUpNothingIsClosed() {
        approval().giveUp()
        assertEquals(listOf("opened false"), told)
    }

    /** Beside it: left with the window up it stays; Back closes it, and so does its page. */
    @Test fun aWindowThatWasThereIsClosed() {
        approval().apply { opened(ApprovalActivity()); giveUp(); over() }
        approval().apply { opened(ApprovalActivity()); done(); over() }
        assertEquals(listOf("opened true", "closed empty=false", "opened true", "closed empty=true"), told)
    }
}

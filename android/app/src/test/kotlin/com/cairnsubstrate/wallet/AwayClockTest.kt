package com.cairnsubstrate.wallet

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AwayClockTest {
    private var now = 1_000L
    private val clock = AwayClock({ now }, { 60_000 })

    @Test fun locksAfterTheLimitAndNotBefore() {
        assertFalse("never left", clock.back())
        for ((away, locks) in listOf(59_999L to false, 60_000L to true, 86_400_000L to true)) {
            clock.leave()
            now += away
            assertTrue("$away ms", clock.back() == locks)
        }
        assertFalse("back already", clock.back())
    }

    /** Android tells of the leaving more than once: the first counts. */
    @Test fun theFirstLeavingCounts() {
        clock.leave()
        now += 50_000
        clock.leave()
        now += 20_000
        assertTrue(clock.back())
    }
}

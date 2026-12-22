package com.cairnsubstrate.wallet

/**
 * How long the app was away from the front. [now] is `SystemClock.elapsedRealtime`, which runs on while the phone sleeps
 * and which a change of the phone's date does not move.
 */
class AwayClock(private val now: () -> Long, private val limitMs: () -> Long) {
    private var since: Long? = null

    fun leave() { if (since == null) since = now() }

    /** The app is back: whether it was away for longer than the user allows. */
    fun back(): Boolean {
        val left = since ?: return false
        since = null
        return now() - left >= limitMs()
    }
}

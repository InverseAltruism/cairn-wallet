package com.cairnsubstrate.wallet

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.widget.FrameLayout

/**
 * The approval over a site's page: an activity of its own, since a page can open windows (a date or colour picker, an
 * alert) while the approval is there, and paused, hidden or taken off the screen it still can. Android puts them on the
 * page's activity, and so under this one. It holds approve.html, whose rules are the extension's; it tells the page to
 * start its floor again whenever the window may have come under a tap meant for something else.
 */
class ApprovalActivity : Activity() {
    private var approval: Approval? = null
    private var page: WalletView? = null
    private val shade by lazy { View(this).apply { setBackgroundColor(Color.BLACK) } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // None: Android started the app anew with the windows it had, or the app was left before this came up.
        val asked = Approval.waiting ?: return super.finish()
        Approval.waiting = null
        approval = asked
        val page = asked.page(this).also { this.page = it }
        val box = object : FrameLayout(this) {
            override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) { super.onSizeChanged(w, h, oldw, oldh); page.rearm() }
            override fun onWindowFocusChanged(hasFocus: Boolean) {
                super.onWindowFocusChanged(hasFocus)
                if (!hasFocus) return
                // Else the user's first tap gives the page its focus, and the page drops a click that brings the focus back.
                page.web.requestFocus()
                page.rearm()
            }
        }
        box.addView(page.web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        // Android 10 and 11 cannot take other apps' windows off: a tap that came through one is not taken there.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) window.setHideOverlayWindows(true) else box.filterTouchesWhenObscured = true
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
        window.setLayout(MATCH_PARENT, resources.displayMetrics.heightPixels * 9 / 10)
        window.setGravity(Gravity.BOTTOM)
        setFinishOnTouchOutside(false)
        setContentView(box)
        asked.opened(this)
    }

    /** Covers the page, or shows it again. */
    fun cover(on: Boolean) {
        val box = page?.web?.parent as? FrameLayout ?: return
        if (!on) box.removeView(shade) else if (shade.parent == null) box.addView(shade, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    fun raise() { page?.rearm() }

    /** Back, or the page's own close: what still waits is refused. */
    override fun finish() {
        super.finish()
        left()?.over()
    }

    /** Android took the window away and the user did not: the app was opened again by its icon or a link, which clears
     *  what lies over its activity, or the memory was needed. The requests wait on, and the window comes back. */
    override fun onDestroy() {
        left()?.taken(isFinishing)
        super.onDestroy()
    }

    private fun left(): Approval? {
        page?.end()
        page = null
        return approval.also { approval = null }
    }
}

/** One approval, from the Worker's asking for it until the user or its page closes it. [front]: whether [from] is in front;
 *  [answer] is told once whether the window came up, and [closed], if it did, whether the page closed it, having found no
 *  request. */
class Approval(private val from: Activity, private val front: () -> Boolean, private val make: (Activity, Approval) -> WalletView, private var answer: ((Boolean) -> Unit)?, private val closed: (Boolean) -> Unit) {
    private var sheet: ApprovalActivity? = null
    private var empty = false

    /** Opens the window, unless it is there. */
    fun start() {
        if (sheet != null) return
        waiting = this
        from.startActivity(Intent(from, ApprovalActivity::class.java))
    }

    fun raise() { sheet?.raise() }
    fun cover(on: Boolean) { sheet?.cover(on) }

    /** Ends it: the window, or the wait for one. One that never came up was closed by nobody: it is answered as not opened,
     *  and what waits is asked for again at the return; [closed] would refuse it. */
    fun close() {
        sheet?.also { return it.finish() }
        if (waiting === this) waiting = null
        answer?.also { answer = null; return it(false) }
        closed(empty)
    }

    /** Its page asks to be closed. */
    fun done() {
        empty = true
        close()
    }

    /** The app is left: a window that has not been there yet does not come up. */
    fun giveUp() { if (answer != null) close() }

    internal fun page(activity: Activity) = make(activity, this)
    internal fun opened(by: ApprovalActivity) { sheet = by; answer?.also { answer = null }?.invoke(true) }
    internal fun over() { sheet = null; closed(empty) }
    /** [ended]: Android does not make the window again of its own accord. */
    internal fun taken(ended: Boolean) {
        sheet = null
        waiting = this
        if (ended && front()) start()
    }

    companion object { internal var waiting: Approval? = null }
}

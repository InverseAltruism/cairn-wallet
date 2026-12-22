package com.cairnsubstrate.wallet

import android.app.Activity
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.widget.FrameLayout
import java.io.File
import java.util.concurrent.Executors

/**
 * The shell of one activity: the core, the wallet's screens, the browser's page, the approval above it, and the lock when
 * the app is left. It decides nothing about a request: the broker does, in the core's Worker.
 */
class Phone(
    private val activity: Activity,
    private val frame: FrameLayout,
    private val actions: Actions,
    private val seams: Seams = Seams(),
    awayLimitMs: () -> Long = { 60_000L },
) : CoreHost.Host {
    interface Actions : SiteView.Actions {
        /** How many requests wait, for the browser's wallet button. */
        fun queued(n: Int)
        /** A site's address the wallet's own pages open. */
        fun browse(url: Uri)
        /** The wallet's process was ended and started again: its screens are made anew, and it is locked. */
        fun restarted()
    }

    private val main = Handler(Looper.getMainLooper())
    private val files = WalletFiles(activity)
    // Left out of every backup and transfer by the platform.
    private val root = File(activity.noBackupFilesDir, "wallet")
    private val disk = Executors.newSingleThreadExecutor()
    private val away = AwayClock(SystemClock::elapsedRealtime, awayLimitMs)
    private val lockLater = Runnable { core.lock {} }
    private val limit = awayLimitMs
    private val shade = View(activity).apply { setBackgroundColor(Color.BLACK) }
    private val views = ArrayList<WalletView>()
    private var stopped = false
    private var approval: Approval? = null

    var core = newCore()
        private set
    var site: SiteView? = null
        private set

    init {
        // The picture of the app in the list of recent ones, and at its return, is what it showed when it was left.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) activity.setRecentsScreenshotEnabled(false)
    }

    private fun newCore() = CoreHost(activity, files, root, disk, this, seams)

    /** One of the wallet's own pages, in the window of [within]; the caller places its view. */
    fun walletView(page: String, within: Activity = activity, close: () -> Unit): WalletView {
        lateinit var view: WalletView
        view = WalletView(within, files, page, { core }, object : WalletView.Actions {
            override fun close() = close()
            override fun browse(url: Uri) = actions.browse(url)
            override fun ended() { views -= view }
        }, seams)
        views += view
        return view
    }

    /** The browser's page, made when it is first wanted; null where this phone's WebView cannot carry it. */
    fun browser(): SiteView? = site ?: if (!SiteView.possible()) null else SiteView(activity, { core }, object : SiteView.Actions by actions {
        override fun lost() {
            frame.removeView(site?.web)
            site = null
            actions.lost()
        }
    }, seams).also { site = it; frame.addView(it.web, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) }

    // --- the approval

    override fun show(opened: (Boolean) -> Unit) {
        val open = approval
        when {
            stopped -> opened(false)
            open != null -> { open.raise(); opened(true) }
            else -> {
                site?.cover()
                approval = Approval(activity, { !stopped }, { within, it -> walletView("approve.html", within) { it.done() } }, { there ->
                    if (!there) uncover()
                    opened(there)
                }) { empty ->
                    uncover()
                    core.closed(empty)
                }.also { it.start() }
            }
        }
    }

    /** There is no approval any more: the page beneath goes on. */
    private fun uncover() {
        approval = null
        site?.uncover()
    }

    override fun raise() { approval?.raise() }

    // --- what else the core tells

    override fun queued(n: Int) = actions.queued(n)

    override fun locked() = views.forEach { it.locked() }

    override fun lost() {
        val gone = core
        seams.note("the wallet's process is gone")
        core = newCore()
        gone.end()
        approval?.close()
        views.toList().forEach { it.end() }
        site?.again()
        actions.restarted()
    }

    // --- the lock when the app is left

    /** The activity left the front (`onStop`). */
    fun left() {
        if (stopped) return
        stopped = true
        away.leave()
        if (shade.parent == null) frame.addView(shade, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        approval?.apply { giveUp(); cover(true) }
        main.postDelayed(lockLater, limit()) // Android may freeze the app before it runs: the return looks again
    }

    /** The activity is in front again (`onStart`): it stays covered until a lock that is due has been made and drawn. */
    fun back() {
        if (!stopped) return
        stopped = false
        main.removeCallbacks(lockLater)
        core.front(away.back()) {
            var left = views.size
            val seen = { if (--left <= 0 && !stopped) { frame.removeView(shade); approval?.apply { start(); cover(false) } } }
            if (views.isEmpty()) seen() else views.toList().forEach { it.drawn(seen) }
        }
    }

    fun end() {
        approval?.close()
        site?.end()
        core.end()
        disk.shutdown()
    }
}

package com.cairnsubstrate.wallet

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat

/**
 * A WebView with one of the wallet's own pages (`popup.html`, `upgrade.html`, `approve.html`). Its pages alone get the
 * object `cairnApp` (src/phone/page-host.ts), and a call that comes through it is a call of the wallet's own. It moves among
 * the package's pages; a link to a site goes to [Actions.browse], and nothing else is followed.
 */
@SuppressLint("SetJavaScriptEnabled")
class WalletView(context: Context, files: WalletFiles, page: String, private val core: () -> CoreHost, private val actions: Actions, seams: Seams) {
    interface Actions {
        fun close()
        fun browse(url: Uri)
        fun ended()
    }

    val web = WebView(context)
    private val main = Handler(Looper.getMainLooper())
    private var reply: JavaScriptReplyProxy? = null
    private val rearms = ArrayDeque<Runnable>()
    private var locking = false
    private var onLockDrawn = {}

    init {
        web.settings.javaScriptEnabled = true
        web.settings.domStorageEnabled = true // the theme's choice
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        WebViewCompat.addWebMessageListener(web, "cairnApp", setOf(WalletFiles.ORIGIN)) { _, message, _, isMainFrame, from ->
            val m = textOf(message)
            if (isMainFrame && m != null) take(m, from)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = files.answer(request.url)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                if ("${url.scheme}://${url.authority}" == WalletFiles.ORIGIN) return false
                if (url.scheme == "https") actions.browse(url)
                return true
            }
            // The core shares the process and tells of its end (CoreHost.kt); without this the whole app would be ended.
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail) = true
        }
        seams.made(web, page)
        web.loadUrl("${WalletFiles.ORIGIN}/$page")
    }

    private fun take(m: String, from: JavaScriptReplyProxy) {
        reply = from
        when (m[0]) {
            'c' -> core().fromWallet(m.substring(1)) { a -> if (a != null) from.postMessage("a$a") }
            'r' -> rearms.removeFirstOrNull()?.run()
            'l' -> { locking = false; onLockDrawn() }
            'x' -> actions.close()
        }
    }

    /** The wallet was locked: the page draws itself anew. */
    fun locked() { reply?.also { locking = true }?.postMessage("l") }

    /**
     * Runs [then] once what the page draws next is what it shows now, a lock it was told of included: a WebView that was
     * out of sight first draws its old picture. After [DRAWN_WAIT_MS] all the same.
     */
    fun drawn(then: () -> Unit) {
        val once = once(DRAWN_WAIT_MS, then)
        val look = { onLockDrawn = {}; WebViewCompat.postVisualStateCallback(web, 0) { once.run() } }
        if (locking) onLockDrawn = look else look()
    }

    fun end() {
        (web.parent as? ViewGroup)?.removeView(web)
        web.destroy()
        actions.ended()
    }

    /** The page turns its buttons off for its floor (approve.ts), then [then] runs; after [REARM_WAIT_MS] all the same. */
    fun rearm(then: () -> Unit = {}) {
        val page = reply ?: return then()
        rearms.addLast(once(REARM_WAIT_MS, then))
        page.postMessage("r")
    }

    /** [then], run by the first of two: whoever runs it, or [limit] ms. */
    private fun once(limit: Long, then: () -> Unit) = object : Runnable {
        private var ran = false
        override fun run() { if (!ran) { ran = true; main.removeCallbacks(this); then() } }
    }.also { main.postDelayed(it, limit) }

    companion object {
        private const val REARM_WAIT_MS = 250L
        private const val DRAWN_WAIT_MS = 1_000L

        /** A message's text; null for bytes, which no page of ours sends and whose reading as text throws. */
        fun textOf(m: WebMessageCompat): String? = if (m.type == WebMessageCompat.TYPE_STRING) m.data?.ifEmpty { null } else null
    }
}

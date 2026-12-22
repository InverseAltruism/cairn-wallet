package com.cairnsubstrate.wallet

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject

/**
 * The browser's one page, in a profile of its own: its cookies and storage are apart from the wallet's, and so is its
 * renderer process. A page gets window.cairn (src/phone/inpage.ts) and nothing else of the app. Who sent a message, from
 * which origin and whether from the page itself or a frame in it, is WebView's word, never the message's.
 */
@SuppressLint("SetJavaScriptEnabled")
class SiteView(context: Context, private val core: () -> CoreHost, private val actions: Actions, private val seams: Seams) {
    interface Actions {
        /** An address of another scheme than https, which belongs to another app. */
        fun foreign(url: Uri)
        /** The page asks for a file of the user's. */
        fun pick(params: WebChromeClient.FileChooserParams, answer: ValueCallback<Array<Uri>>): Boolean
        /** The sites' renderer process is gone, and this view with it. */
        fun lost()
    }

    /** A page that has spoken: its number for the wallet, and the way back to it, which reaches that page alone. */
    private class Page(val number: Int, val origin: String, val reply: JavaScriptReplyProxy)

    val web = WebView(context)
    private var page: Page? = null
    private var covered = false

    init {
        WebViewCompat.setProfile(web, PROFILE)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setGeolocationEnabled(false)
        }
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_BOUND, true) // Android takes this process before the wallet's
        // Every origin, since a rule for https alone leaves out a site on a port; what is not https is dropped below.
        WebViewCompat.addWebMessageListener(web, "cairnSite", setOf("*")) { _, message, origin, isMainFrame, reply ->
            val m = WalletView.textOf(message)
            if (isMainFrame && origin.scheme == "https" && m != null && m.length <= MAX_MESSAGE) take(m, origin.toString(), reply)
        }
        WebViewCompat.addDocumentStartJavaScript(web, context.assets.open("inpage.js").use { it.readBytes().decodeToString() }, setOf("*"))
        // A page that was left does not come back: its requests are ended then.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.BACK_FORWARD_CACHE)) WebSettingsCompat.setBackForwardCacheEnabled(web.settings, false)
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = seams.site(request)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val scheme = request.url.scheme
                if (scheme == "https") return false
                if (request.isForMainFrame && scheme !in NEVER) actions.foreign(request.url)
                return true
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                end()
                actions.lost()
                return true
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest) = request.deny()
            override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) = callback.invoke(origin, false, false)
            override fun onShowCustomView(view: View, callback: CustomViewCallback) = callback.onCustomViewHidden()
            override fun onShowFileChooser(view: WebView, answer: ValueCallback<Array<Uri>>, params: FileChooserParams) = !covered && actions.pick(params, answer)
        }
        seams.made(web, "site")
    }

    /** While the approval is open, until [uncover]: the page is paused, which leaves its last picture on the screen, and
     *  gets no file picker, which would be another app's window above the approval. Its own windows lie under it. */
    fun cover() {
        covered = true
        web.onPause()
    }

    fun uncover() {
        covered = false
        web.onResume()
    }

    fun end() {
        left("ended")
        web.destroy()
    }

    /** The wallet's process was replaced: it learns of the page that is there. */
    fun again() { page?.let { p -> core().fromPage(p.number, p.origin, "", event(p.reply)) {} } }

    private fun take(m: String, origin: String, reply: JavaScriptReplyProxy) {
        if (m == "b") { if (page?.reply === reply) left("said goodbye"); return }
        val p = page?.takeIf { it.reply === reply } ?: run {
            left("replaced")
            Page(++numbers, origin, reply).also { page = it; seams.note("page ${it.number} $origin") }
        }
        when (m[0]) {
            'h' -> core().fromPage(p.number, origin, "", event(reply)) {}
            'c' -> { val call = m.substring(1); core().fromPage(p.number, origin, call, event(reply)) { a -> reply.postMessage("a${a ?: unavailable(call)}") } }
        }
    }

    private fun event(reply: JavaScriptReplyProxy): (String) -> Unit = { reply.postMessage("e$it") }

    /** The page is there no longer: its open requests end (worker/broker.ts pageGone). */
    private fun left(how: String) {
        val p = page ?: return
        page = null
        core().gone(p.number)
        seams.note("page ${p.number} $how")
    }

    companion object {
        const val PROFILE = "sites"
        // Longer than this is not copied to the wallet, which refuses a quarter of it with its sentence (broker.ts).
        private const val MAX_MESSAGE = 1 shl 20
        private val NEVER = setOf(null, "http", "file", "content", "javascript", "intent", "data", "blob", "about")
        private var numbers = 0

        /** Whether this phone's WebView gives the browser what it stands on; without it the wallet works and the browser asks for an update. */
        fun possible(): Boolean = WebViewCompat.isMultiProcessEnabled() &&
            listOf(WebViewFeature.MULTI_PROFILE, WebViewFeature.WEB_MESSAGE_LISTENER, WebViewFeature.DOCUMENT_START_SCRIPT).all(WebViewFeature::isFeatureSupported)

        private fun unavailable(call: String): String {
            val id = try { JSONObject(call).opt("id") } catch (_: org.json.JSONException) { null }
            val res = JSONObject().put("ok", false).put("code", "WALLET_UNAVAILABLE").put("error", "the wallet is unavailable: it was started again; ask once more")
            return JSONObject().put("id", id).put("res", res).toString()
        }
    }
}

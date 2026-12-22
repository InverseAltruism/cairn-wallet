package com.cairnsubstrate.wallet

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebMessagePortCompat
import androidx.webkit.WebViewCompat
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ExecutorService

/**
 * The core WebView: never attached to a window, it loads one page and never navigates. That page's Worker holds the wallet
 * and the unlocked key (src/phone/shell.ts), and speaks with this object over one port, in order (src/phone/wire.ts, whose
 * envelopes are read here and whose `val`, `body` and `origin` are passed on as they are). Used on the main thread; the
 * files are written on [disk], one thread, in the order asked.
 */
@SuppressLint("SetJavaScriptEnabled")
class CoreHost(context: Context, private val files: WalletFiles, root: File, private val disk: ExecutorService, private val host: Host, private val seams: Seams) {
    /** What the Worker asks of the app, and what the app has to know of it. */
    interface Host {
        /** Brings up the approval; [opened] is told whether it is there. */
        fun show(opened: (Boolean) -> Unit)
        fun raise()
        fun queued(n: Int)
        fun locked()
        /** The wallet's renderer process is gone, and the key with it. This object is of no more use. */
        fun lost()
    }

    val web = WebView(context)
    private val main = Handler(Looper.getMainLooper())
    private val port: WebMessagePortCompat
    private var sent = 0
    // What waits for the Worker, by the number of the message it was asked with; null is given when no answer will come.
    private val answers = LinkedHashMap<Int, (String?) -> Unit>()
    private val done = LinkedHashMap<Int, () -> Unit>()
    private val events = HashMap<Int, (String) -> Unit>()
    private val areas by lazy {
        mapOf("local" to false, "forced" to true).mapValues { (area, forced) -> FileStore(File(root, area), forced) { seams.step(area, it) } }
    }

    init {
        web.settings.javaScriptEnabled = true
        web.settings.allowFileAccess = false
        web.settings.allowContentAccess = false
        val (mine, theirs) = WebViewCompat.createWebMessageChannel(web)
        port = mine
        port.setWebMessageCallback(main, object : WebMessagePortCompat.WebMessageCallbackCompat() {
            override fun onMessage(port: WebMessagePortCompat, message: WebMessageCompat?) = take(JSONObject(message!!.data!!))
        })
        web.webViewClient = object : WebViewClient() {
            private var handed = false
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = files.answer(request.url)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun onPageFinished(view: WebView, url: String) {
                if (handed) return
                handed = true
                WebViewCompat.postWebMessage(web, WebMessageCompat("port", arrayOf(theirs)), Uri.parse(WalletFiles.ORIGIN))
            }
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                host.lost()
                return true
            }
        }
        seams.made(web, "core")
        web.loadUrl("${WalletFiles.ORIGIN}/${seams.corePage}")
    }

    /** A call of one of the wallet's own pages. */
    fun fromWallet(body: String, answer: (String?) -> Unit) = post(JSONObject().put("k", "wallet").put("id", asked(answers, answer)).put("body", body))

    /** A message of page [page] of the site at [origin]; an empty [body] says only that the page is there. */
    fun fromPage(page: Int, origin: String, body: String, event: (String) -> Unit, answer: (String?) -> Unit) {
        events[page] = event
        post(JSONObject().put("k", "page").put("id", if (body.isEmpty()) 0 else asked(answers, answer)).put("page", page).put("origin", origin).put("body", body))
    }

    fun gone(page: Int) {
        events.remove(page)
        post(JSONObject().put("k", "gone").put("page", page))
    }

    /** The approval is closed; [empty]: by its own page, which found no request. */
    fun closed(empty: Boolean) = post(JSONObject().put("k", "closed").put("empty", empty))

    fun lock(then: () -> Unit) = post(JSONObject().put("k", "lock").put("id", asked(done, then)))

    /** The app is in front again; with [lock], after longer than the user allows. [then] runs once the wallet is locked. */
    fun front(lock: Boolean, then: () -> Unit) = post(JSONObject().put("k", "front").put("id", asked(done, then)).put("lock", lock))

    /** Ends this core: what still waits is told that no answer comes. */
    fun end() {
        web.destroy()
        val open = answers.values.toList()
        val waits = done.values.toList()
        answers.clear()
        done.clear()
        open.forEach { it(null) }
        waits.forEach { it() } // a wallet whose process is gone is locked
    }

    private fun <T> asked(into: MutableMap<Int, T>, then: T): Int = (++sent).also { into[it] = then }

    private fun post(m: JSONObject) = port.postMessage(WebMessageCompat(m.toString()))

    private fun take(m: JSONObject) {
        when (m.getString("k")) {
            "store" -> disk.execute { val a = file(m); main.post { post(a) } }
            "show" -> host.show { opened -> post(JSONObject().put("k", "shown").put("id", m.getInt("id")).put("opened", opened)) }
            "raise" -> host.raise()
            "queued" -> host.queued(m.getInt("n"))
            "answer" -> answers.remove(m.getInt("to"))?.invoke(m.getString("body"))
            "event" -> events[m.getInt("page")]?.invoke(m.getString("body"))
            "locked" -> host.locked()
            "done" -> done.remove(m.getInt("id"))?.invoke()
        }
    }

    private fun file(m: JSONObject): JSONObject {
        val a = JSONObject().put("k", "store").put("id", m.getInt("id"))
        try {
            val store = areas.getValue(m.getString("area"))
            val key = m.optString("key")
            val by = m.getLong("by")
            when (val op = m.getString("op")) {
                "get" -> a.put("val", store.get(key) ?: JSONObject.NULL)
                "set" -> store.set(key, m.getString("val"), by)
                "del" -> store.del(key, by)
                "clear" -> store.clear(by)
                "keys" -> a.put("names", JSONArray(store.keys()))
                "bytes" -> a.put("n", store.bytes(key))
                else -> error("no operation $op")
            }
        } catch (e: Exception) { // whatever it is, the Worker has to hear that the file was not read or written
            a.put("err", e.toString())
        }
        return a
    }
}

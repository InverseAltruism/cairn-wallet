package com.cairnsubstrate.wallet.measure

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.util.Base64
import android.util.Log
import android.view.MotionEvent
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.ConsoleMessage
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.cairnsubstrate.wallet.FileStore
import com.cairnsubstrate.wallet.Links
import com.cairnsubstrate.wallet.Phone
import com.cairnsubstrate.wallet.Seams
import com.cairnsubstrate.wallet.WalletFiles
import com.cairnsubstrate.wallet.WalletView
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors

/**
 * The measuring app: the shell's own parts with no screen of the product, driven by `android/measure/run.sh` through
 * broadcasts (`do`, `arg` in base64) and read through logcat, a line `MEASURE <item> <result>` each. The sites it opens are
 * pages of the package under names in `.test`; it has no network permission.
 */
class MeasureActivity : Activity(), Phone.Actions {
    private lateinit var frame: FrameLayout
    private lateinit var phone: Phone
    private val main = Handler(Looper.getMainLooper())
    private val disk = Executors.newSingleThreadExecutor()
    private var item = "0"
    private var core: WebView? = null
    private var approve: WebView? = null
    private var screens: WalletView? = null
    private var limit = 60_000L
    private var floor = emptyList<Long>()

    private fun say(text: String, of: String = item) { Log.i("MEASURE", "MEASURE $of $text") }

    private fun console(name: String) = object : WebChromeClient() {
        override fun onConsoleMessage(m: ConsoleMessage): Boolean {
            val text = m.message()
            if (text.endsWith("approve off") && floor.isNotEmpty()) tapApprove(floor).also { floor = emptyList() }
            if (text.startsWith("MEASURE")) Log.i("MEASURE", text) else Log.i("CONSOLE", "$name: $text (${m.sourceId()}:${m.lineNumber()})")
            return true
        }
    }

    private val seams = object : Seams() {
        override val corePage = "measure/core.html"
        override fun site(request: WebResourceRequest): WebResourceResponse? {
            if (request.url.scheme != "https") return null
            val name = request.url.lastPathSegment?.takeIf { it.endsWith(".js") || it.endsWith(".html") } ?: "page.html"
            val type = if (name.endsWith(".js")) "text/javascript" else "text/html"
            val headers = if (request.url.getQueryParameter("sandbox") != null) mapOf("Content-Security-Policy" to "sandbox allow-scripts") else emptyMap()
            return if (request.url.path == "/204") WebResourceResponse(type, "utf-8", 204, "No Content", headers, null)
            else WebResourceResponse(type, "utf-8", 200, "OK", headers, assets.open("measure/site/$name"))
        }
        override fun made(web: WebView, what: String) {
            when (what) {
                "core" -> { core = web; web.webChromeClient = console(what) }
                "site" -> { watched(web); WebViewCompat.addWebMessageListener(web, "measureSite", setOf("*")) { _, m, origin, top, reply ->
                    val text = if (m.type == androidx.webkit.WebMessageCompat.TYPE_STRING) m.data else "<bytes>"
                    say("message origin=[$origin] main=$top reply=${System.identityHashCode(reply)} text=$text")
                } }
                else -> {
                    web.webChromeClient = console(what)
                    if (what == "approve.html") approve = web
                    WebViewCompat.addDocumentStartJavaScript(web, assets.open("measure/watch.js").use { it.readBytes().decodeToString() }, setOf(WalletFiles.ORIGIN))
                }
            }
        }
        override fun note(what: String) = say("note $what")
    }

    /** The site view's own client, and what WebView says of its navigations beside it. */
    private fun watched(web: WebView) {
        val own = web.webViewClient
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = own.shouldInterceptRequest(v, r)
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest) = own.shouldOverrideUrlLoading(v, r).also { say("override $it main=${r.isForMainFrame} gesture=${r.hasGesture()} ${r.url}") }
            override fun onRenderProcessGone(v: WebView, d: android.webkit.RenderProcessGoneDetail) = own.onRenderProcessGone(v, d).also { say("onRenderProcessGone crashed=${d.didCrash()}") }
            override fun onPageStarted(v: WebView, url: String, icon: android.graphics.Bitmap?) = say("onPageStarted $url")
            override fun onPageFinished(v: WebView, url: String) = say("onPageFinished $url")
            override fun doUpdateVisitedHistory(v: WebView, url: String, reload: Boolean) = say("doUpdateVisitedHistory $url reload=$reload")
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WebView.setWebContentsDebuggingEnabled(true)
        frame = FrameLayout(this)
        setContentView(frame)
        phone = Phone(this, frame, this, seams) { limit }
        val pkg = WebViewCompat.getCurrentWebViewPackage(this)
        say("start pid=${Process.myPid()} webview=${pkg?.versionName} multiProcess=${WebViewCompat.isMultiProcessEnabled()}", "0")
        registerReceiver(object : BroadcastReceiver() { override fun onReceive(c: Context, i: Intent) = run(i) }, IntentFilter("com.cairnsubstrate.wallet.MEASURE"), RECEIVER_EXPORTED)
        run(intent)
    }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); run(intent) }
    override fun onStop() { super.onStop(); say("onStop"); phone.left() }
    override fun onStart() { super.onStart(); say("onStart"); phone.back() }
    override fun onDestroy() { phone.end(); disk.shutdown(); super.onDestroy() }

    override fun queued(n: Int) = say("queued $n")
    override fun browse(url: Uri) = say("browse $url")
    override fun restarted() { screens = null; say("restarted") }
    override fun foreign(url: Uri) = say("foreign $url")
    override fun pick(params: WebChromeClient.FileChooserParams, answer: ValueCallback<Array<Uri>>): Boolean { say("pick"); answer.onReceiveValue(null); return true }
    override fun lost() = say("the sites' process is gone")

    private fun run(intent: Intent) {
        intent.data?.let { say("link [$it] extras=${intent.extras?.keySet()?.size ?: 0} opens [${Links.target(it.toString())}]") }
        val todo = intent.getStringExtra("do") ?: return
        intent.getStringExtra("item")?.let { item = it }
        val arg = intent.getStringExtra("arg")?.let { Base64.decode(it, Base64.DEFAULT).decodeToString() }.orEmpty()
        when (todo) {
            "call" -> { val q = JSONArray(arg); call(q.getString(0), JSONArray().also { a -> for (i in 1 until q.length()) a.put(q.get(i)) }) { say("answer ${q.getString(0)} $it") } }
            "wallet" -> wallet()
            "site" -> phone.browser()?.web?.loadUrl(arg) ?: say("no browser on this WebView")
            "js" -> phone.site?.web?.evaluateJavascript(arg) { say("js $it") }
            "ajs" -> approve?.evaluateJavascript(arg) { say("ajs $it") }
            "cjs" -> core?.evaluateJavascript(arg) { say("cjs $it") }
            "screens" -> { screens?.end(); screens = phone.walletView(arg) { say("close") }.also { frame.addView(it.web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) } }
            "sjs" -> screens?.web?.evaluateJavascript(arg) { say("sjs $it") }
            "procs" -> procs()
            "kill" -> { val w = if (arg == "sites") phone.site?.web else core; say("terminate $arg ${WebViewCompat.getWebViewRenderProcess(w!!)?.terminate()}") }
            "features" -> arg.split(" ").forEach { f -> say("feature $f ${try { WebViewFeature.isFeatureSupported(f) } catch (e: RuntimeException) { e.message }}") }
            "policy" -> policy(arg)
            "store" -> { val a = arg.split(" "); disk.execute { store(a) } }
            "tap" -> { val (x, y, after) = arg.split(" ").map { it.toFloat() }; main.postDelayed({ tap(x, y) }, after.toLong()) }
            "floor" -> floor = arg.split(" ").map { it.toLong() }
            "limit" -> { limit = arg.toLong(); say("limit $limit") }
            "attach" -> frame.addView(core!!, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT)) // the core on the screen, to compare with
            "sign" -> { val (n, tag) = arg.split(" "); sign(n.toInt(), tag) }
            "say" -> say(arg)
        }
    }

    private fun call(method: String, args: JSONArray = JSONArray(), then: (JSONObject) -> Unit) =
        phone.core.fromWallet(JSONObject().put("id", 0).put("method", method).put("args", args).toString()) { then(it?.let { a -> JSONObject(a).getJSONObject("reply") } ?: JSONObject().put("gone", true)) }

    /** A throwaway wallet, made in the app and never funded; opened when there is one already. */
    private fun wallet() = call("status") { s ->
        val has = s.optJSONObject("result")?.optBoolean("hasVault") == true
        call(if (has) "unlock" else "create", JSONArray().put(PASSWORD)) { r -> say("wallet ${if (has) "opened" else "made"} ok=${r.optBoolean("ok")} addr=${r.optJSONObject("result")?.optString("addr")} ${r.optString("error")}") }
    }

    /** Signs [n] sign-ins with the open account's new key, one after another, each through the queue and `resolve`. */
    private fun sign(n: Int, tag: String) {
        if (n == 0) return say("signed $tag")
        val page = 90_000
        phone.core.fromPage(page, "https://sign.test", JSONObject().put("id", n).put("method", "signinWithCsd").put("params", JSONObject().put("nonce", "abcdefgh$n").put("newKey", true)).toString(), {}) {}
        main.postDelayed({
            call("pending") { q ->
                val id = q.getJSONArray("result").getJSONObject(0).getString("id")
                val t = SystemClock.elapsedRealtime()
                call("resolve", JSONArray().put(id).put(true)) { r -> say("sign $tag $n ok=${r.optJSONObject("result")?.optBoolean("ok")} ms=${SystemClock.elapsedRealtime() - t}"); sign(n - 1, tag) }
            }
        }, 1_500)
    }

    private fun procs() {
        val c = core?.let(WebViewCompat::getWebViewRenderProcess)
        val s = phone.site?.web?.let(WebViewCompat::getWebViewRenderProcess)
        val v = screens?.web?.let(WebViewCompat::getWebViewRenderProcess)
        say("procs app=${Process.myPid()} core=${System.identityHashCode(c)} sites=${s?.let(System::identityHashCode)} screens=${v?.let(System::identityHashCode)} apart=${c !== s}")
    }

    /** A page that breaks each rule of the wallet's policy, served by the app's own code: `with` the policy, `without` it on
     *  any file, or with it on all but the page itself (`parent`), which then frames a page that has it. The other site it
     *  asks lets every origin read its answers, but for `/nocors`. */
    private fun policy(how: String) {
        val web = WebView(this)
        web.settings.javaScriptEnabled = true
        web.webChromeClient = console("policy")
        val files = WalletFiles(this)
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val r = files.answer(request.url) ?: return WebResourceResponse("text/javascript", "utf-8", 200, "OK", if (request.url.path == "/nocors") emptyMap() else mapOf("Access-Control-Allow-Origin" to "*"), "globalThis.remoteRan = true;".byteInputStream())
                if (how == "without" || how == "parent" && request.url.path == "/measure/policy.html") r.responseHeaders = r.responseHeaders - "Content-Security-Policy"
                return r
            }
        }
        frame.addView(web, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        web.loadUrl("${WalletFiles.ORIGIN}/measure/policy.html#$how")
    }

    // --- item 7: the wallet's file store on a folder of its own, stopped at a step until the phone is cut off
    private fun store(a: List<String>) {
        val dir = File(noBackupFilesDir, "measure/store")
        val hold = a.getOrNull(3)
        val s = FileStore(dir, true) { step -> if (step == hold?.replace('_', ' ')) { say("held at [$step]"); Thread.sleep(Long.MAX_VALUE) } }
        val by = System.currentTimeMillis() + 4_000
        fun size(t: String) = "${t.length} of [${t.take(3)}] uniform=${t.all { it == t[0] }}"
        try {
            when (a[0]) {
                "set" -> { s.set(a[1], a[2].repeat(100_000), by); say("set ${a[1]} ${a[2]} answered") }
                "get" -> say("get ${a[1]} ${s.get(a[1])?.let(::size) ?: "NOTHING"} names=${s.keys()} files=${dir.list()?.size}")
                // The control: the same bytes written as an app usually writes, with nothing forced.
                "plain" -> { FileOutputStream(File(dir, "plain")).use { it.write(a[2].repeat(100_000).toByteArray()) }; say("plain ${a[2]} written, not forced") }
                "plainget" -> say("plain ${File(dir, "plain").let { if (it.exists()) (if (it.length() == 0L) "EMPTY" else size(it.readText())) else "NOTHING" }}")
                "times" -> repeat(a[1].toInt()) { i ->
                    val t = LongArray(3)
                    val u = FileStore(dir, true) { step -> when (step) { "written" -> t[0] = System.nanoTime(); "forced" -> t[1] = System.nanoTime(); "renamed" -> t[2] = System.nanoTime() } }
                    u.set("time", "$i".padEnd(4_000, 'x'), System.currentTimeMillis() + 60_000)
                    say("time $i fsync_us=${(t[1] - t[0]) / 1000} folder_us=${(System.nanoTime() - t[2]) / 1000}")
                }
            }
        } catch (e: Exception) { say("store failed $e") }
    }

    /** Taps the approval page's Approve at each of the given times after its floor began (`floor`, said beforehand). */
    private fun tapApprove(at: List<Long>) {
        val web = approve ?: return say("no approval")
        val from = SystemClock.uptimeMillis()
        web.evaluateJavascript("(()=>{const r=document.getElementById('btn-approve').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,devicePixelRatio].join(' ')})()") { place ->
            val (x, y, d) = place.trim('"').split(" ").map { it.toFloat() }
            for (t in at) main.postAtTime({ say("tap approve +$t"); touch(web, x * d, y * d) }, from + t)
        }
    }

    private fun tap(x: Float, y: Float) = touch(window.decorView, x, y)
    private fun touch(v: android.view.View, x: Float, y: Float) {
        val t = SystemClock.uptimeMillis()
        for ((i, action) in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).withIndex())
            MotionEvent.obtain(t, t + 40L * i, action, x, y, 0).also { v.dispatchTouchEvent(it); it.recycle() }
    }

    private companion object { const val PASSWORD = "measure-only-1" }
}

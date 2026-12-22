package com.cairnsubstrate.wallet

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream
import java.io.IOException

/**
 * The wallet's pages from the app's own package, under [ORIGIN], which only the wallet's own WebViews are given. A page in
 * a WebView has no content policy but the one its response carries, so each response carries the extension's
 * (`content-policy.txt`, written by the build from the manifest); a package without it serves nothing.
 */
class WalletFiles(context: Context) {
    private val assets = context.applicationContext.assets
    private val policy = assets.open("content-policy.txt").use { it.readBytes().decodeToString().trim() }.also { check(it.isNotEmpty()) }
    private val loader = WebViewAssetLoader.Builder().addPathHandler("/", ::handle).build()

    /** The answer to [url] when it is one of [ORIGIN], else null. */
    fun answer(url: Uri): WebResourceResponse? = loader.shouldInterceptRequest(url)

    private fun handle(path: String): WebResourceResponse {
        val type = TYPES[path.substringAfterLast('.')]
        val body = if (type == null) null else try { assets.open(path) } catch (_: IOException) { null }
        // Never null: the loader would let the request go out to the reserved host.
        if (body == null) return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", HEADERS, ByteArrayInputStream(ByteArray(0)))
        val text = type!!.startsWith("text/") || type.startsWith("image/svg")
        return WebResourceResponse(type, if (text) "utf-8" else null, 200, "OK", HEADERS + ("Content-Security-Policy" to policy), body)
    }

    companion object {
        /** Reserved by Google for this use. The wallet files a claim made in its own pages under it: it never changes. */
        const val ORIGIN = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN
        private val HEADERS = mapOf("X-Content-Type-Options" to "nosniff", "Cache-Control" to "no-store")
        private val TYPES = mapOf(
            "html" to "text/html", "js" to "text/javascript", "css" to "text/css", "txt" to "text/plain", "svg" to "image/svg+xml",
            "png" to "image/png", "jpg" to "image/jpeg", "woff2" to "font/woff2",
        )
    }
}

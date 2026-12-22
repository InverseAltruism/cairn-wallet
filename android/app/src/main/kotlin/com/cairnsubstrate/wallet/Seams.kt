package com.cairnsubstrate.wallet

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView

/** What the measuring app puts into the shell to look at it. The app itself takes this class as it is, which does nothing. */
open class Seams {
    open val corePage: String = "core.html"
    /** An answer to a request of a site's page, in place of the network's. */
    open fun site(request: WebResourceRequest): WebResourceResponse? = null
    /** A WebView was made; [what] names it. Before it loads anything. */
    open fun made(web: WebView, what: String) {}
    /** A step of a write in a folder of the file store (FileStore.kt). */
    open fun step(area: String, step: String) {}
    /** Something the shell did that no answer tells. */
    open fun note(what: String) {}
}

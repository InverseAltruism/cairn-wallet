package com.cairnsubstrate.wallet

import java.net.URLEncoder

/**
 * What a link into the app opens in its browser: an address of Cairn's site, or null for a link that is not one of the
 * two forms. A link opens a page and does nothing else.
 */
object Links {
    private const val SITE = "https://cairn-substrate.com"
    private const val APP = "$SITE/app/"
    private const val NAME = "web+csd:"
    private const val MAX = 297 // a name link's longest (cairn-sdk csdlink.ts)

    fun target(link: String?): String? = when {
        link == null || link.any { it <= ' ' || it == '\\' } -> null
        link.startsWith(APP) -> "$SITE/" + link.removePrefix(APP)
        // Passed on unread: the site has the one parser of a name link.
        link.startsWith(NAME, ignoreCase = true) && link.length <= MAX -> "$SITE/names?open=" + URLEncoder.encode(link, "UTF-8")
        else -> null
    }
}

package com.cairnsubstrate.wallet

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LinksTest {
    @Test fun theTwoForms() {
        assertEquals("https://cairn-substrate.com/trade?x=1", Links.target("https://cairn-substrate.com/app/trade?x=1"))
        assertEquals("https://cairn-substrate.com/names?open=web%2Bcsd%3Aalice%2Fshop", Links.target("web+csd:alice/shop"))
        assertEquals("https://cairn-substrate.com/names?open=web%2Bcsd%3Aa%26b%3Dc%23d", Links.target("web+csd:a&b=c#d"))
    }

    /** Whatever the text, what opens is Cairn's own host, or nothing. */
    @Test fun nothingElseOpens() {
        val none = listOf(
            null, "", "https://cairn-substrate.com/trade", "https://cairn-substrate.com/app", "https://cairn-substrate.com.evil.test/app/x", "https://user@cairn-substrate.com/app/x",
            "http://cairn-substrate.com/app/x", "csd:0xabc", "javascript:alert(1)", "web+csd:a b", "web+csd:a\nb", "https://cairn-substrate.com/app/\\evil.test", "web+csd:" + "a".repeat(290),
        )
        for (link in none) assertNull("$link", Links.target(link))
        for (link in listOf("https://cairn-substrate.com/app//evil.test", "https://cairn-substrate.com/app/@evil.test/", "https://cairn-substrate.com/app/../x"))
            assertEquals("cairn-substrate.com", java.net.URI(Links.target(link)!!).host)
    }
}

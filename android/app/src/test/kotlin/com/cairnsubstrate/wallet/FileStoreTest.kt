package com.cairnsubstrate.wallet

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** What a cut-off phone leaves is measured on the emulator (android/measure, item 7); here, what the store answers. */
class FileStoreTest {
    @get:Rule val tmp = TemporaryFolder()
    private val dir get() = File(tmp.root, "wallet/forced")
    private fun soon() = System.currentTimeMillis() + 4_000

    @Test fun keepsWhatItIsGiven() {
        val s = FileStore(dir, true)
        val key = "walletKeys:00ff/é"
        assertNull(s.get(key))
        s.set(key, "{\"a\":\"ü\"}", soon())
        s.set("vault", "1", soon())
        assertEquals("{\"a\":\"ü\"}", FileStore(dir, true).get(key))
        assertEquals(setOf(key, "vault"), s.keys().toSet())
        assertEquals(10, s.bytes(key))
        s.del(key, soon())
        assertNull(s.get(key))
        s.clear(soon())
        assertEquals(emptyList<String>(), s.keys())
    }

    /** Stopped at any step before the rename, the old text is there; from the rename on, the new one; never neither. */
    @Test fun theOldTextOrTheNewOne() {
        val steps = ArrayList<String>()
        FileStore(dir, true) { steps += it }.set("k", "old", soon())
        assertEquals(listOf("begun", "written", "forced", "read back", "renamed", "folder forced"), steps)
        for (at in steps) {
            FileStore(dir, true).set("k", "old", soon())
            class Cut : Error()
            assertThrows(Cut::class.java) { FileStore(dir, true) { if (it == at) throw Cut() }.set("k", "new", soon()) }
            val next = FileStore(dir, true)
            assertEquals(at, if (at == "renamed" || at == "folder forced") "new" else "old", next.get("k"))
            assertEquals("what a cut write left is gone at the next start", 1, dir.list()!!.size)
        }
    }

    /** The folder's thread held for 5 s: the write its caller gave up on after 4 is not made. */
    @Test fun aWriteGivenUpOnIsNotMade() {
        val s = FileStore(dir, true)
        s.set("k", "old", soon())
        val disk = Executors.newSingleThreadExecutor()
        disk.execute { Thread.sleep(5_000) }
        val by = soon()
        val late = disk.submit { s.set("k", "new", by) }
        assertTrue(assertThrows(Exception::class.java) { late.get(10, TimeUnit.SECONDS) }.cause is IOException)
        assertEquals("old", s.get("k"))
        for (f in listOf<() -> Unit>({ s.del("k", by) }, { s.clear(by) })) assertThrows(IOException::class.java) { f() }
        assertEquals("old", s.get("k"))
    }

    /** Beside it: one that waited 3 s is made. */
    @Test fun aWriteThatWaitedIsMade() {
        val s = FileStore(dir, true)
        val disk = Executors.newSingleThreadExecutor()
        disk.execute { Thread.sleep(3_000) }
        val by = soon()
        disk.submit { s.set("k", "new", by) }.get(10, TimeUnit.SECONDS)
        assertEquals("new", s.get("k"))
    }

    /** What cannot be read is an error, for the store's reader tells it from "nothing there" (keycopies.ts). */
    @Test fun whatCannotBeReadThrows() {
        val s = FileStore(dir, true)
        s.set("k", "x", soon())
        val file = dir.listFiles()!!.single()
        assertTrue(file.delete() && file.mkdir())
        assertThrows(IOException::class.java) { s.get("k") }
        assertTrue(file.delete() && dir.delete())
        assertThrows(IOException::class.java) { s.keys() }
        assertThrows(IOException::class.java) { s.set("k", "y", soon()) }
    }
}

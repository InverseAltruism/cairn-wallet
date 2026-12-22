package com.cairnsubstrate.wallet

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.nio.file.StandardOpenOption.READ

/**
 * One folder of the wallet's files, one file per key, used from one thread. When [set] returns, the new text has been
 * forced to the disk; when it throws, or the phone dies in it, the old one is there whole: the text is written beside the
 * old file, forced, read back and renamed over it, and then the folder is forced, since only that makes the rename last.
 * The steps are Phoenix's `writeFileAtomically` (ACINQ, Apache-2.0); there a folder that cannot be forced is ignored, here
 * only where [forced] is false.
 *
 * A write carries the time at which its caller gives up ([by], of the same clock): one that has not begun by then is not
 * made, since the wallet has been told that it was not. [step] is told of each step, for the tests.
 */
class FileStore(private val dir: File, private val forced: Boolean, private val step: (String) -> Unit = {}) {
    init {
        make(dir)
        names().filter { it.endsWith(TMP) }.forEach { File(dir, it).delete() }
    }

    /** The text at [key], null when there is none. What cannot be read throws; it is not "nothing there". */
    fun get(key: String): String? =
        try { Files.readAllBytes(fileOf(key).toPath()).decodeToString() } catch (_: NoSuchFileException) { null }

    fun set(key: String, text: String, by: Long) {
        begin(by)
        val file = fileOf(key)
        val tmp = File(dir, file.name + TMP)
        val bytes = text.toByteArray()
        try {
            FileOutputStream(tmp).use {
                it.write(bytes)
                step("written")
                it.fd.sync()
            }
            step("forced")
            if (!tmp.readBytes().contentEquals(bytes)) throw IOException("$file was not stored as written")
            step("read back")
            Files.move(tmp.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
        } catch (e: IOException) {
            tmp.delete()
            throw e
        }
        step("renamed")
        forceDir()
        step("folder forced")
    }

    fun del(key: String, by: Long) {
        begin(by)
        Files.deleteIfExists(fileOf(key).toPath())
        forceDir()
    }

    fun clear(by: Long) {
        begin(by)
        names().forEach { Files.deleteIfExists(File(dir, it).toPath()) }
        forceDir()
    }

    fun keys(): List<String> = names().filter { it.endsWith(END) }
        .map { it.removeSuffix(END).chunked(2) { h -> h.toString().toInt(16).toByte() }.toByteArray().decodeToString() }

    fun bytes(key: String): Long = try { Files.size(fileOf(key).toPath()) } catch (_: NoSuchFileException) { 0 }

    private fun names(): Array<String> = dir.list() ?: throw IOException("$dir could not be read")

    // A key holds ':' and a salt; hex needs no rule and reads back.
    private fun fileOf(key: String) = File(dir, key.toByteArray().joinToString("") { "%02x".format(it) } + END)

    private fun begin(by: Long) {
        if (System.currentTimeMillis() > by) throw IOException("given up on before it began")
        step("begun")
    }

    private fun forceDir() {
        try {
            force(dir)
        } catch (e: IOException) {
            if (forced) throw e
        }
    }

    private companion object {
        const val END = ".json"
        const val TMP = ".tmp"

        fun force(dir: File) = FileChannel.open(dir.toPath(), READ).use { it.force(true) }

        /** Makes [dir] and what is missing above it, each new name forced to the disk. */
        fun make(dir: File) {
            if (dir.isDirectory) return
            val parent = dir.parentFile ?: throw IOException("no folder $dir")
            make(parent)
            Files.createDirectory(dir.toPath())
            force(parent)
        }
    }
}

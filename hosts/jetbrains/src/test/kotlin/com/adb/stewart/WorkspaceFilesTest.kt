package com.adb.stewart

import com.adb.stewart.host.WorkspaceFiles
import com.intellij.openapi.fileEditor.FileDocumentManager
import com.intellij.openapi.vfs.LocalFileSystem
import com.intellij.testFramework.fixtures.BasePlatformTestCase
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import java.io.File
import java.io.IOException

class WorkspaceFilesTest : BasePlatformTestCase() {
    private fun files() = WorkspaceFiles(project)

    private fun write(rel: String, content: String): File {
        val f = File(project.basePath, rel)
        f.parentFile?.mkdirs()
        f.writeText(content)
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(f)
        return f
    }

    fun testReadReturnsContentAndVersion() {
        write("read-a.txt", "hello")
        val r = files().read("read-a.txt")
        assertEquals("hello", r["content"]!!.jsonPrimitive.content)
    }

    fun testReadMissingThrows() {
        try {
            files().read("nope.txt")
            fail("expected IOException")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("nope.txt"))
        }
    }

    fun testExistsRelativeAndAbsolute() {
        val f = write("exists-a.txt", "x")
        assertTrue(files().exists("exists-a.txt").jsonPrimitive.boolean)
        assertTrue(files().exists(f.path).jsonPrimitive.boolean)
        assertFalse(files().exists("missing.txt").jsonPrimitive.boolean)
    }

    fun testEditContentReplaceAndReadBack() {
        val f = write("edit-a.txt", "old")
        val doc = FileDocumentManager.getInstance().getDocument(
            LocalFileSystem.getInstance().findFileByIoFile(f)!!,
        )!!
        val before = doc.modificationStamp
        val r = files().edit(
            buildJsonObject {
                put("path", JsonPrimitive("edit-a.txt"))
                put("baseVersion", JsonPrimitive(before))
                put("content", JsonPrimitive("new"))
            },
        )
        assertTrue(r["applied"]!!.jsonPrimitive.boolean)
        assertEquals("new", files().readBack("edit-a.txt").jsonPrimitive.content)
    }

    fun testEditAnchors() {
        write("anchors-a.txt", "one two three")
        files().edit(
            buildJsonObject {
                put("path", JsonPrimitive("anchors-a.txt"))
                put("edits", Json.parseToJsonElement("""[{"oldText":"two","newText":"TWO"}]"""))
            },
        )
        assertEquals("one TWO three", files().readBack("anchors-a.txt").jsonPrimitive.content)
    }

    fun testEditStaleVersionRejected() {
        write("stale-a.txt", "v1")
        try {
            files().edit(
                buildJsonObject {
                    put("path", JsonPrimitive("stale-a.txt"))
                    put("baseVersion", JsonPrimitive(-1))
                    put("content", JsonPrimitive("v2"))
                },
            )
            fail("expected stale-preview failure")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("stale preview"))
        }
    }

    fun testEditMissingAnchorRejected() {
        write("anchor-a.txt", "abc")
        try {
            files().edit(
                buildJsonObject {
                    put("path", JsonPrimitive("anchor-a.txt"))
                    put("edits", Json.parseToJsonElement("""[{"oldText":"zzz","newText":"q"}]"""))
                },
            )
            fail("expected anchor failure")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("anchor not found"))
        }
    }

    fun testListSkipsDotfilesAndNodeModules() {
        write("src/keep.kt", "x")
        write("src/deep/more.kt", "x")
        write("node_modules/pkg/i.js", "x")
        val out = files().list("src").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("src/deep/more.kt", "src/keep.kt"), out.sorted())
    }

    fun testListMissingDirReturnsEmpty() {
        assertTrue(files().list("no-such-dir").jsonArray.isEmpty())
    }

    fun testStatWriteAtomicAppendReadLinesDelete() {
        val files = files()
        files.writeAtomic("state/x.txt", "line1\n")
        assertEquals(6L, files.stat("state/x.txt")["size"]!!.jsonPrimitive.long)
        files.appendLine("state/x.txt", "l2")
        files.appendLine("state/x.txt", "l3")
        val lines = files.readLines("state/x.txt").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("line1", "l2", "l3"), lines)
        files.delete("state/x.txt")
        assertTrue(files.readLines("state/x.txt").jsonArray.isEmpty())
        try {
            files.stat("state/x.txt")
            fail("expected not-a-file")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("not a file"))
        }
    }

    fun testEditWithoutBaseVersion() {
        write("nobase-a.txt", "old")
        val r = files().edit(
            buildJsonObject {
                put("path", JsonPrimitive("nobase-a.txt"))
                put("content", JsonPrimitive("new"))
            },
        )
        assertTrue(r["applied"]!!.jsonPrimitive.boolean)
        assertEquals("new", files().readBack("nobase-a.txt").jsonPrimitive.content)
    }

    fun testEditMissingFileThrows() {
        try {
            files().edit(
                buildJsonObject {
                    put("path", JsonPrimitive("ghost.txt"))
                    put("content", JsonPrimitive("x"))
                },
            )
            fail("expected missing-file failure")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("ghost.txt"))
        }
    }

    fun testListEmptyDirListsRoot() {
        write("rooted.txt", "x")
        val out = files().list("").jsonArray.map { it.jsonPrimitive.content }
        assertTrue(out.any { it.endsWith("rooted.txt") })
    }

    fun testListDotDirReturnsUnprefixedPaths() {
        write("rooted.txt", "x")
        write("src/keep.kt", "x")
        val out = files().list(".").jsonArray.map { it.jsonPrimitive.content }
        assertTrue(out.contains("rooted.txt"))
        assertTrue(out.contains("src/keep.kt"))
        assertTrue(out.none { it.startsWith("./") })
    }

    fun testWriteAtomicOverwrites() {
        val files = files()
        files.writeAtomic("state/y.txt", "one")
        files.writeAtomic("state/y.txt", "two")
        assertEquals("two", File(project.basePath, "state/y.txt").readText())
    }

    fun testReadAfterWriteAtomicSeesNewContent() {
        val f = write("cfg/channels.yaml", "items: [a, b]")
        val vf = LocalFileSystem.getInstance().findFileByIoFile(f)!!
        FileDocumentManager.getInstance().getDocument(vf)!!
        assertEquals("items: [a, b]", files().read("cfg/channels.yaml")["content"]!!.jsonPrimitive.content)
        files().writeAtomic("cfg/channels.yaml", "items: [a]")
        assertEquals("items: [a]", files().read("cfg/channels.yaml")["content"]!!.jsonPrimitive.content)
    }

    fun testReadPrefersUnsavedEditorBuffer() {
        val f = write("unsaved-a.txt", "disk")
        val doc = FileDocumentManager.getInstance().getDocument(LocalFileSystem.getInstance().findFileByIoFile(f)!!)!!
        com.intellij.openapi.command.WriteCommandAction.runWriteCommandAction(project) { doc.setText("buffer") }
        assertEquals("buffer", files().read("unsaved-a.txt")["content"]!!.jsonPrimitive.content)
        assertEquals("disk", f.readText())
    }

    fun testAppendCreatesNestedDirs() {
        files().appendLine("deep/nested/log.txt", "L")
        assertEquals(1, files().readLines("deep/nested/log.txt").jsonArray.size)
    }

    fun testEditWithoutContentOrEditsIsNoop() {
        write("noop-a.txt", "same")
        val r = files().edit(buildJsonObject { put("path", JsonPrimitive("noop-a.txt")) })
        assertTrue(r["applied"]!!.jsonPrimitive.boolean)
        assertEquals("same", files().readBack("noop-a.txt").jsonPrimitive.content)
    }

    fun testEditMissingPathThrows() {
        try {
            files().edit(buildJsonObject { put("content", JsonPrimitive("x")) })
            fail("expected missing-path failure")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("path"))
        }
    }

    fun testReadBinaryWithoutDocument() {
        write("blob.bin", "\u0000\u0001")
        val r = files().read("blob.bin")
        assertNotNull(r["content"])
    }

    fun testDeleteMissingIsNoop() {
        files().delete("never-existed.txt")
    }

    fun testReadVersionPresentForOpenDocument() {
        val f = write("open-doc.txt", "abc")
        val vf = LocalFileSystem.getInstance().findFileByIoFile(f)!!
        com.intellij.openapi.fileEditor.FileEditorManager.getInstance(project).openFile(vf, true)
        val r = files().read("open-doc.txt")
        assertNotNull(r["version"])
    }

    fun testEditMalformedEntryThrows() {
        write("mal-a.txt", "x")
        try {
            files().edit(
                buildJsonObject {
                    put("path", JsonPrimitive("mal-a.txt"))
                    put("edits", Json.parseToJsonElement("""[5]"""))
                },
            )
            fail("expected failure")
        } catch (e: Exception) {
            /* jsonObject on primitive throws */
        }
    }

    fun testEditMissingNewTextDefaultsToEmpty() {
        write("nonew-a.txt", "keep this")
        files().edit(
            buildJsonObject {
                put("path", JsonPrimitive("nonew-a.txt"))
                put("edits", Json.parseToJsonElement("""[{"oldText":"this"}]"""))
            },
        )
        assertEquals("keep", files().readBack("nonew-a.txt").jsonPrimitive.content)
    }

    fun testListExistingEmptyDir() {
        File(project.basePath, "empty-dir").mkdirs()
        assertTrue(files().list("empty-dir").jsonArray.isEmpty())
    }

    fun testResolveAbsoluteVsRelative() {
        val rel = files().resolve("a/b.txt")
        assertTrue(rel.path.startsWith(project.basePath!!))
        val abs = File("/tmp/x")
        assertEquals(abs, files().resolve(abs.path))
    }

    fun testWriteBinaryIsAtomicAndLeavesNoTempFile() {
        val f = files()
        f.writeBinary("bin/z.png", "AQID")
        f.writeBinary("bin/z.png", "BAUG") // replaces whole
        assertEquals("BAUG", f.readBinary("bin/z.png")["base64"]!!.jsonPrimitive.content)
        val leftovers = File(project.basePath, "bin").list()!!.filter { it.contains(".tmp-") }
        assertTrue(leftovers.isEmpty())
    }

    fun testBinaryRoundTripOnDisk() {
        val f = files()
        f.writeBinary("bin/y.png", "AQID")
        val r = f.readBinary("bin/y.png")
        assertEquals("AQID", r["base64"]!!.jsonPrimitive.content)
        assertEquals("3", r["size"]!!.jsonPrimitive.content)
        try {
            f.readBinary("bin/missing.png")
            fail("expected IOException")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("not a file"))
        }
    }


    fun testListWithSubdirPrefixesPaths() {
        write("sub/x.txt", "x")
        write("sub/deep/y.txt", "y")
        val names = files().list("sub").map { it.jsonPrimitive.content }.sorted()
        assertEquals(listOf("sub/deep/y.txt", "sub/x.txt"), names)
    }

    fun testStatDirectoryThrows() {
        File(project.basePath, "statdir").mkdirs()
        try {
            files().stat("statdir")
            fail("expected IOException")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("not a file"))
        }
    }

    fun testReadLinesMissingAndBlankFiltered() {
        assertTrue(files().readLines("gone.log").jsonArray.isEmpty())
        write("lines.log", "a\n\nb\n")
        val lines = files().readLines("lines.log").jsonArray.map { it.jsonPrimitive.content }
        assertEquals(listOf("a", "b"), lines)
    }

    fun testReadBinaryFileHasNoVersion() {
        val f = File(project.basePath, "raw.bin")
        f.writeBytes(byteArrayOf(1, 2, 3, 4, 0))
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(f)
        val r = files().read("raw.bin")
        assertTrue(r.containsKey("content"))
        assertFalse(r.containsKey("version"))
    }

    fun testEditBinaryFileThrowsNoDocument() {
        val f = File(project.basePath, "bin-no-doc.bin")
        f.writeBytes(byteArrayOf(1, 2, 0))
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(f)
        try {
            files().edit(buildJsonObject {
                put("path", JsonPrimitive("bin-no-doc.bin"))
                put("content", JsonPrimitive("x"))
            })
            fail("expected IOException")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("no document"))
        }
    }

    fun testDeleteRemovesFileFromDisk() {
        val f = write("del-me.txt", "x")
        assertTrue(f.exists())
        files().delete("del-me.txt")
        assertFalse(f.exists())
    }


    fun testReadDirectoryFails() {
        val f = File(project.basePath, "somedir")
        f.mkdirs()
        LocalFileSystem.getInstance().refreshAndFindFileByIoFile(f)
        try {
            files().read("somedir")
            fail("expected failure")
        } catch (e: IOException) {
            // loadText on a directory fails
        }
    }

    fun testEditContentMissingEditsReturnsApplied() {
        write("noedits.txt", "x")
        val r = files().edit(buildJsonObject {
            put("path", JsonPrimitive("noedits.txt"))
        })
        assertEquals(true, r["applied"]!!.jsonPrimitive.boolean)
    }

    fun testEditOnDispatchThread() {
        write("edt.txt", "a")
        com.intellij.openapi.application.ApplicationManager.getApplication().invokeAndWait {
            val r = files().edit(buildJsonObject {
                put("path", JsonPrimitive("edt.txt"))
                put("content", JsonPrimitive("b"))
            })
            assertEquals(true, r["applied"]!!.jsonPrimitive.boolean)
        }
        assertEquals("b", files().readBack("edt.txt").jsonPrimitive.content)
    }

    fun testEditNormalisesCrLfContent() {
        val f = write("crlf-a.txt", "a\r\nb\r\n")
        files().edit(buildJsonObject {
            put("path", JsonPrimitive("crlf-a.txt"))
            put("content", JsonPrimitive("x\r\ny\r\n"))
        })
        val disk = f.readText()
        assertFalse(disk.contains("\r\r"))
        assertEquals("x\ny\n", disk.replace("\r\n", "\n"))
        assertEquals("x\ny\n", files().readBack("crlf-a.txt").jsonPrimitive.content.replace("\r\n", "\n"))
    }

    fun testEditNormalisesCrLfAnchors() {
        val f = write("crlf-b.txt", "a\r\nb\r\nc")
        files().edit(buildJsonObject {
            put("path", JsonPrimitive("crlf-b.txt"))
            put("edits", Json.parseToJsonElement("""[{"oldText":"a\r\nb","newText":"A\r\nB"}]"""))
        })
        assertEquals("A\nB\nc", f.readText().replace("\r\n", "\n"))
    }

    fun testEditReachesDiskBeforeReturning() {
        val f = write("disk-a.txt", "old")
        files().edit(buildJsonObject {
            put("path", JsonPrimitive("disk-a.txt"))
            put("content", JsonPrimitive("new"))
        })
        assertEquals("new", f.readText())
    }

    fun testWriteAtomicConcurrent() {
        val files = files()
        val errors = java.util.concurrent.CopyOnWriteArrayList<Throwable>()
        val threads = (1..16).map { i ->
            Thread {
                try {
                    files.writeAtomic("state/conc.txt", "v$i")
                } catch (t: Throwable) {
                    errors.add(t)
                }
            }
        }
        threads.forEach { it.start() }
        threads.forEach { it.join(10_000) }
        assertTrue(errors.isEmpty())
        assertTrue(File(project.basePath, "state/conc.txt").readText().startsWith("v"))
    }

    fun testWriteAtomicLeavesNoTempFiles() {
        val files = files()
        files.writeAtomic("state/tidy.txt", "x")
        val leftovers = File(project.basePath, "state").listFiles()?.filter { it.name.contains(".tmp-") } ?: emptyList()
        assertTrue(leftovers.isEmpty())
    }
}

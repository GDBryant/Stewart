package com.adb.stewart

import com.adb.stewart.sidecar.SidecarStartupSink
import com.adb.stewart.sidecar.runSidecarStartup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

class SidecarStartupTest {
    private class Spy {
        val calls = mutableListOf<Any>()
        val sink = SidecarStartupSink(
            onCancelled = { calls.add("cancelled") },
            onResolveFailed = { calls.add("resolveFailed" to it) },
            onReady = { node, downloaded -> calls.add(listOf("ready", node, downloaded)) },
            onInstallFailed = { calls.add("installFailed" to it) },
        )
    }

    @Test
    fun `resolve failure while cancelled only reports cancelled`() {
        val spy = Spy()
        runSidecarStartup(
            resolve = { throw IOException("download cancelled") },
            canceled = { true },
            sink = spy.sink,
        )
        assertEquals(listOf("cancelled"), spy.calls)
    }

    @Test
    fun `resolve failure passes the original exception to resolveFailed`() {
        val spy = Spy()
        val err = IOException("checksum mismatch")
        runSidecarStartup(
            resolve = { throw err },
            canceled = { false },
            sink = spy.sink,
        )
        assertEquals(1, spy.calls.size)
        val (kind, cause) = spy.calls.first() as Pair<*, *>
        assertEquals("resolveFailed", kind)
        assertSame(err, cause)
    }

    @Test
    fun `cancel flipping inside resolve takes the cancelled path`() {
        val spy = Spy()
        val c = AtomicBoolean(false)
        runSidecarStartup(
            resolve = {
                c.set(true)
                File("/node") to false
            },
            canceled = { c.get() },
            sink = spy.sink,
        )
        assertEquals(listOf("cancelled"), spy.calls)
    }

    @Test
    fun `resolved node reaches ready with exact arguments`() {
        val spy = Spy()
        val node = File("/node22/bin/node")
        runSidecarStartup(
            resolve = { node to true },
            canceled = { false },
            sink = spy.sink,
        )
        assertEquals(listOf(listOf("ready", node, true)), spy.calls)
    }

    @Test
    fun `throwing onReady routes the same exception to installFailed`() {
        val spy = Spy()
        val err = IllegalStateException("edt gone")
        val node = File("/node")
        val sink = SidecarStartupSink(
            onCancelled = { spy.calls.add("cancelled") },
            onResolveFailed = { spy.calls.add("resolveFailed" to it) },
            onReady = { n, d ->
                spy.calls.add(listOf("ready", n, d))
                throw err
            },
            onInstallFailed = { spy.calls.add("installFailed" to it) },
        )
        runSidecarStartup(
            resolve = { node to false },
            canceled = { false },
            sink = sink,
        )
        assertEquals(2, spy.calls.size)
        assertEquals(listOf("ready", node, false), spy.calls[0])
        val (kind, cause) = spy.calls[1] as Pair<*, *>
        assertEquals("installFailed", kind)
        assertSame(err, cause)
    }
}

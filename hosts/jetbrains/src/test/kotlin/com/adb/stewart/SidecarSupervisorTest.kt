package com.adb.stewart

import com.adb.stewart.rpc.Link
import com.adb.stewart.sidecar.SidecarSupervisor
import com.adb.stewart.sidecar.SupervisorState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.io.PipedInputStream
import java.io.PipedOutputStream
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingDeque
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

class SidecarSupervisorTest {
    /** Fake child process: test writes its stdout, reads its stdin, ends it with a code. */
    class FakeProcess : Process() {
        val childStdout = PipedOutputStream()
        private val stdoutIn = PipedInputStream(childStdout)
        val childStdin = PipedInputStream()
        private val stdinOut = PipedOutputStream(childStdin)
        private val exit = LinkedBlockingQueue<Int>()
        @Volatile var destroyed = false
        @Volatile var waitEnter: CountDownLatch? = null
        @Volatile var waitBlocker: CountDownLatch? = null
        @Volatile var waiter: Thread? = null

        fun end(code: Int) {
            exit.add(code)
            childStdout.close()
        }

        override fun getOutputStream() = stdinOut
        override fun getInputStream() = stdoutIn
        override fun getErrorStream() = java.io.ByteArrayInputStream(byteArrayOf())
        override fun waitFor(): Int {
            waiter = Thread.currentThread()
            waitEnter?.countDown()
            waitBlocker?.await()
            return exit.take()
        }
        override fun waitFor(timeout: Long, unit: TimeUnit) = exit.poll(timeout, unit) != null
        override fun exitValue() = exit.peek() ?: throw IllegalThreadStateException()
        override fun destroy() {
            destroyed = true
            exit.offer(0)
        }
        override fun destroyForcibly(): Process {
            destroy()
            return this
        }
        override fun isAlive() = exit.peek() == null
    }

    private open class Rig(maxStartsInWindow: Int = 5, spawn: (Rig) -> Process = { r -> r.newProcess() }) {
        var now = 0L
        val launches = AtomicInteger()
        val procs = LinkedBlockingDeque<FakeProcess>()
        val scheduled = LinkedBlockingDeque<Pair<Long, () -> Unit>>()
        val supervisor = SidecarSupervisor(
            command = listOf("node", "sidecar.cjs"),
            launcher = { _, _ ->
                launches.incrementAndGet()
                spawn(this)
            },
            clock = { now },
            schedule = { d, t -> scheduled.addLast(d to t) },
            maxStartsInWindow = maxStartsInWindow,
        )

        fun newProcess() = FakeProcess().also { procs.addLast(it) }

        fun pumpRestart() {
            val (d, t) = scheduled.pollFirst() ?: error("no restart scheduled")
            now += d
            t()
        }
    }

    private class FailRig : Rig(spawn = { throw IOException("no node") })

    @Test
    fun `starts process and reaches RUNNING`() {
        val rig = Rig()
        rig.supervisor.start()
        assertEquals(SupervisorState.RUNNING, rig.supervisor.state)
        assertNotNull(rig.supervisor.link)
        assertEquals(1, rig.launches.get())
    }

    @Test
    fun `request without sidecar fails fast`() {
        val rig = Rig()
        assertTrue(rig.supervisor.request("hello").isCompletedExceptionally)
    }

    @Test
    fun `launch failure schedules restart with backoff`() {
        val rig = FailRig()
        rig.supervisor.start()
        assertEquals(SupervisorState.STOPPED, rig.supervisor.state)
        assertEquals(1, rig.scheduled.size)
        assertEquals(500L, rig.scheduled.first().first)
        rig.pumpRestart()
        assertEquals(1000L, rig.scheduled.first().first)
    }

    @Test
    fun `crash loop degrades after max starts in window`() {
        val rig = FailRig()
        val sup = rig.supervisor
        repeat(5) { sup.start() }
        sup.start()
        assertEquals(SupervisorState.DEGRADED, sup.state)
        assertNotNull(sup.lastError)
        assertEquals(5, rig.launches.get())
        sup.start() // stays degraded, no further launches
        assertEquals(SupervisorState.DEGRADED, sup.state)
        assertEquals(5, rig.launches.get())
    }

    @Test
    fun `starts outside window do not degrade`() {
        val rig = FailRig()
        val sup = rig.supervisor
        repeat(5) { sup.start() }
        rig.now += 61_000
        sup.start()
        assertEquals(SupervisorState.STOPPED, sup.state) // failed, but counted fresh
        assertEquals(6, rig.launches.get())
    }

    @Test
    fun `restart clears degraded state`() {
        val rig = FailRig()
        val sup = rig.supervisor
        repeat(5) { sup.start() }
        sup.start()
        assertEquals(SupervisorState.DEGRADED, sup.state)
        rig.now += 61_000
        sup.restart()
        assertEquals(SupervisorState.STOPPED, sup.state)
        assertEquals(6, rig.launches.get())
    }

    @Test
    fun `dispose kills process and stops`() {
        val rig = Rig()
        val sup = rig.supervisor
        sup.start()
        val p = rig.procs.first()
        sup.dispose()
        assertEquals(SupervisorState.STOPPED, sup.state)
        assertNull(sup.link)
        assertTrue(p.destroyed)
    }

    @Test
    fun `request reaches live link`() {
        val rig = Rig()
        rig.supervisor.start()
        val f = rig.supervisor.request("ping")
        assertTrue(!f.isCompletedExceptionally)
    }

    @Test
    fun `notify before start is a no op`() {
        val rig = Rig()
        rig.supervisor.notify("x")
        assertNull(rig.supervisor.link)
    }

    @Test
    fun `link ready fires on start`() {
        val rig = Rig()
        var ready = false
        rig.supervisor.onLinkReady = { ready = true }
        rig.supervisor.start()
        assertTrue(ready)
    }

    @Test
    fun `process crash schedules restart and stop does not`() {
        val rig = Rig()
        val sup = rig.supervisor
        val exits = java.util.concurrent.LinkedBlockingQueue<Int>()
        sup.onExit = { exits.add(it) }
        sup.start()
        rig.procs.first().end(1)
        // waiter thread + scheduled task run async
        val deadline = System.currentTimeMillis() + 5_000
        while (rig.scheduled.isEmpty() && System.currentTimeMillis() < deadline) Thread.sleep(20)
        assertEquals(1, exits.poll(2, TimeUnit.SECONDS)!!.toInt())
        assertEquals(1, rig.scheduled.size)
        assertTrue(rig.scheduled.first().first >= 500L)
    }

    @Test
    fun `clean exit does not schedule restart`() {
        val rig = Rig()
        val sup = rig.supervisor
        sup.start()
        rig.procs.first().end(0)
        val deadline = System.currentTimeMillis() + 2_000
        while (sup.state != SupervisorState.STOPPED && System.currentTimeMillis() < deadline) Thread.sleep(20)
        Thread.sleep(100)
        assertTrue(rig.scheduled.isEmpty())
    }

    @Test
    fun `start while running is a no op`() {
        val rig = Rig()
        rig.supervisor.start()
        rig.supervisor.start()
        assertEquals(1, rig.launches.get())
    }

    @Test
    fun `long lived process crash resets backoff`() {
        val rig = Rig()
        val sup = rig.supervisor
        sup.start()
        rig.procs.first().end(1)
        waitFor { rig.scheduled.isNotEmpty() }
        rig.pumpRestart() // attempt=1; next crash would wait 1000ms without reset
        rig.now += 11_000 // second process lives long enough to reset backoff
        rig.procs.last().end(1)
        waitFor { rig.scheduled.isNotEmpty() }
        assertEquals(500L, rig.scheduled.first().first)
    }

    @Test
    fun `restart while running keeps running`() {
        val rig = Rig()
        rig.supervisor.start()
        rig.supervisor.restart()
        assertEquals(SupervisorState.RUNNING, rig.supervisor.state)
        assertEquals(1, rig.launches.get())
    }

    @Test
    fun `exit after dispose schedules nothing`() {
        val rig = Rig()
        val sup = rig.supervisor
        sup.start()
        val p = rig.procs.first()
        sup.dispose()
        p.end(1)
        Thread.sleep(200)
        assertTrue(rig.scheduled.isEmpty())
    }

    @Test
    fun `start after dispose is a no op`() {
        val rig = Rig()
        rig.supervisor.dispose()
        rig.supervisor.start()
        assertEquals(0, rig.launches.get())
        assertEquals(SupervisorState.STOPPED, rig.supervisor.state)
    }

    private fun waitFor(f: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 5_000
        while (!f() && System.currentTimeMillis() < deadline) Thread.sleep(20)
        assertTrue(f())
    }

    @Test
    fun `dispose twice is a no op`() {
        val rig = Rig()
        rig.supervisor.start()
        rig.supervisor.dispose()
        rig.supervisor.dispose()
        assertEquals(SupervisorState.STOPPED, rig.supervisor.state)
    }

    @Test
    fun `notify delegates to live link`() {
        val rig = Rig()
        rig.supervisor.start()
        rig.supervisor.notify("config.dir", kotlinx.serialization.json.buildJsonObject {
            put("dir", kotlinx.serialization.json.JsonPrimitive("/tmp/x"))
        })
        // fake process stdin should carry the line
        val line = rig.procs.first().childStdin.bufferedReader().readLine()
        assertTrue(line.contains("config.dir"))
    }

    @Test
    fun `dispose while launch is blocked kills released process`() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val rig = Rig { r ->
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            r.newProcess()
        }
        val ready = AtomicInteger()
        rig.supervisor.onLinkReady = { ready.incrementAndGet() }
        val starter = thread { rig.supervisor.start() }
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            rig.supervisor.dispose()
        } finally {
            release.countDown()
        }
        starter.join(5_000)
        assertTrue(!starter.isAlive)
        assertEquals(SupervisorState.STOPPED, rig.supervisor.state)
        assertTrue(rig.procs.first().destroyed)
        assertEquals(0, ready.get())
        assertTrue(rig.scheduled.isEmpty())
    }

    @Test
    fun `concurrent start launches once`() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val rig = Rig { r ->
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
            r.newProcess()
        }
        val t1 = thread { rig.supervisor.start() }
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            val secondDone = CountDownLatch(1)
            val t2 = thread {
                rig.supervisor.start()
                secondDone.countDown()
            }
            try {
                assertTrue(secondDone.await(5, TimeUnit.SECONDS))
            } finally {
                t2.join(5_000)
            }
            assertTrue(!t2.isAlive)
        } finally {
            release.countDown()
        }
        t1.join(5_000)
        assertTrue(!t1.isAlive)
        assertEquals(1, rig.launches.get())
        assertEquals(SupervisorState.RUNNING, rig.supervisor.state)
    }

    @Test
    fun `old generation exit after restart leaves new process running`() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val rig = Rig { r ->
            r.newProcess().also {
                it.waitEnter = entered
                it.waitBlocker = release
            }
        }
        val sup = rig.supervisor
        sup.start()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        val l1 = sup.link!!
        var l2: Link? = null
        try {
            l1.close("link down")
            assertEquals(SupervisorState.STOPPED, sup.state)
            sup.restart()
            assertEquals(SupervisorState.RUNNING, sup.state)
            l2 = sup.link!!
            assertTrue(l1 !== l2)
        } finally {
            release.countDown()
        }
        rig.procs.first().waiter!!.join(5_000)
        assertTrue(!rig.procs.first().waiter!!.isAlive)
        assertEquals(SupervisorState.RUNNING, sup.state)
        assertTrue(sup.link === l2)
        assertTrue(rig.scheduled.isEmpty())
        sup.dispose()
    }

    @Test
    fun `stale retry does not launch after restart`() {
        val entered = CountDownLatch(1)
        val failFirst = AtomicBoolean(true)
        val rig = Rig { r ->
            if (failFirst.getAndSet(false)) throw IOException("no node")
            r.newProcess().also { it.waitEnter = entered }
        }
        val sup = rig.supervisor
        sup.start()
        assertEquals(SupervisorState.STOPPED, sup.state)
        assertEquals(1, rig.scheduled.size)
        sup.restart()
        assertEquals(SupervisorState.RUNNING, sup.state)
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        val p2 = rig.procs.last()
        p2.end(0)
        p2.waiter!!.join(5_000)
        assertTrue(!p2.waiter!!.isAlive)
        assertEquals(SupervisorState.STOPPED, sup.state)
        rig.pumpRestart()
        assertEquals(2, rig.launches.get())
        assertTrue(rig.scheduled.isEmpty())
        sup.dispose()
    }

    @Test
    fun `retired link close does not change state`() {
        val first = CountDownLatch(1)
        val second = CountDownLatch(1)
        val release1 = CountDownLatch(1)
        val release2 = CountDownLatch(1)
        val calls = AtomicInteger()
        val rig = Rig { r ->
            if (calls.getAndIncrement() == 0) {
                first.countDown()
                release1.await(10, TimeUnit.SECONDS)
            } else {
                second.countDown()
                release2.await(10, TimeUnit.SECONDS)
            }
            r.newProcess()
        }
        val sup = rig.supervisor
        val events = ConcurrentLinkedQueue<SupervisorState>()
        sup.onStateChanged = { events.add(it) }
        val t1 = thread { sup.start() }
        try {
            assertTrue(first.await(5, TimeUnit.SECONDS))
            val t2 = thread { sup.restart() }
            try {
                assertTrue(second.await(5, TimeUnit.SECONDS))
                release2.countDown()
                t2.join(5_000)
                assertTrue(!t2.isAlive)
                assertEquals(SupervisorState.RUNNING, sup.state)
            } finally {
                release1.countDown()
            }
            t1.join(5_000)
            assertTrue(!t1.isAlive)
            assertEquals(2, rig.launches.get())
            assertEquals(SupervisorState.RUNNING, sup.state)
            assertEquals(1, rig.procs.count { it.destroyed })
            assertEquals(
                listOf(SupervisorState.STARTING, SupervisorState.STOPPED, SupervisorState.STARTING, SupervisorState.RUNNING),
                events.toList(),
            )
        } finally {
            release1.countDown()
            release2.countDown()
        }
        sup.dispose()
    }

    @Test
    fun `blocked onStateChanged does not block dispose`() {
        val rig = Rig()
        val sup = rig.supervisor
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        sup.onStateChanged = { s ->
            if (s == SupervisorState.STARTING) {
                entered.countDown()
                release.await(10, TimeUnit.SECONDS)
            }
        }
        val t = thread { sup.start() }
        try {
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            val disposed = CountDownLatch(1)
            val d = thread {
                sup.dispose()
                disposed.countDown()
            }
            assertTrue(disposed.await(5, TimeUnit.SECONDS))
            release.countDown()
            t.join(5_000)
            d.join(5_000)
            assertTrue(!t.isAlive)
            assertTrue(!d.isAlive)
        } finally {
            release.countDown()
        }
        assertEquals(SupervisorState.STOPPED, sup.state)
        assertTrue(rig.procs.first().destroyed)
    }

    @Test
    fun `blocked onLinkReady does not block dispose`() {
        val rig = Rig()
        val sup = rig.supervisor
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        sup.onLinkReady = {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
        }
        val t = thread { sup.start() }
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        val disposed = CountDownLatch(1)
        val d = thread {
            sup.dispose()
            disposed.countDown()
        }
        try {
            assertTrue(disposed.await(5, TimeUnit.SECONDS))
        } finally {
            release.countDown()
        }
        t.join(5_000)
        d.join(5_000)
        assertTrue(!t.isAlive)
        assertTrue(!d.isAlive)
        assertEquals(SupervisorState.STOPPED, sup.state)
        assertTrue(rig.procs.first().destroyed)
    }

    @Test
    fun `blocked onExit does not block dispose`() {
        val rig = Rig()
        val sup = rig.supervisor
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        sup.onExit = {
            entered.countDown()
            release.await(10, TimeUnit.SECONDS)
        }
        sup.start()
        val p = rig.procs.first()
        p.end(1)
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        val disposed = CountDownLatch(1)
        val d = thread {
            sup.dispose()
            disposed.countDown()
        }
        try {
            assertTrue(disposed.await(5, TimeUnit.SECONDS))
        } finally {
            release.countDown()
        }
        d.join(5_000)
        assertTrue(!d.isAlive)
        p.waiter!!.join(5_000)
        assertTrue(!p.waiter!!.isAlive)
        rig.pumpRestart()
        assertEquals(1, rig.launches.get())
        assertEquals(SupervisorState.STOPPED, sup.state)
    }

    @Test
    fun `onExit restart ends running with one live process`() {
        val entered = CountDownLatch(1)
        val rig = Rig { r -> r.newProcess().also { it.waitEnter = entered } }
        val sup = rig.supervisor
        val seen = ConcurrentLinkedQueue<SupervisorState>()
        sup.onExit = { code ->
            seen.add(sup.state)
            if (code == 1) sup.restart()
        }
        sup.start()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        val p1 = rig.procs.first()
        p1.end(1)
        p1.waiter!!.join(5_000)
        assertTrue(!p1.waiter!!.isAlive)
        assertTrue(rig.scheduled.isNotEmpty())
        rig.pumpRestart()
        assertEquals(2, rig.launches.get())
        assertEquals(SupervisorState.RUNNING, sup.state)
        assertTrue(rig.procs.last().isAlive)
        assertEquals(listOf(SupervisorState.STOPPED), seen.toList())
        sup.dispose()
    }

    @Test
    fun `degraded supervisor does not retry when installed process exits`() {
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        val rig = Rig(maxStartsInWindow = 1) { r ->
            r.newProcess().also {
                it.waitEnter = entered
                it.waitBlocker = release
            }
        }
        val sup = rig.supervisor
        val exits = LinkedBlockingQueue<Int>()
        sup.onExit = { exits.add(it) }
        sup.start()
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        val p1 = rig.procs.first()
        try {
            sup.link!!.close("link down")
            assertEquals(SupervisorState.STOPPED, sup.state)
            sup.start()
            assertEquals(SupervisorState.DEGRADED, sup.state)
            p1.end(1)
        } finally {
            release.countDown()
        }
        p1.waiter!!.join(5_000)
        assertTrue(!p1.waiter!!.isAlive)
        assertEquals(SupervisorState.DEGRADED, sup.state)
        assertEquals(listOf(1), exits.toList())
        assertTrue(rig.scheduled.isEmpty())
        assertNull(sup.link)
        sup.dispose()
    }
}

package com.adb.stewart.sidecar

import com.adb.stewart.rpc.Link
import com.intellij.openapi.Disposable
import com.intellij.openapi.util.Disposer
import kotlinx.serialization.json.JsonElement
import java.io.File
import java.util.concurrent.CompletableFuture

fun interface ProcessLauncher {
    fun launch(command: List<String>, dir: File?): Process
}

enum class SupervisorState { STOPPED, STARTING, RUNNING, DEGRADED }

/**
 * Owns the Node sidecar process and its NDJSON link. Restarts a crashed sidecar
 * with exponential backoff; a crash loop (`maxStartsInWindow` starts inside
 * `windowMs`) degrades to an error state instead of looping forever.
 */
class SidecarSupervisor(
    private val command: List<String>,
    private val workingDir: File? = null,
    private val launcher: ProcessLauncher = ProcessLauncher { cmd, dir -> ProcessBuilder(cmd).directory(dir).start() },
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val schedule: (Long, () -> Unit) -> Unit = { d, t -> kotlin.concurrent.thread(isDaemon = true) { Thread.sleep(d); t() } },
    private val windowMs: Long = 60_000,
    private val maxStartsInWindow: Int = 5,
) : Disposable {

    @Volatile
    var state: SupervisorState = SupervisorState.STOPPED
        private set

    @Volatile
    var link: Link? = null
        private set

    @Volatile
    var onStateChanged: ((SupervisorState) -> Unit)? = null

    @Volatile
    var onLinkReady: ((Link) -> Unit)? = null

    @Volatile
    var onExit: ((Int) -> Unit)? = null

    @Volatile
    var lastError: String? = null
        private set

    private val startTimes = ArrayDeque<Long>()
    private var restartAttempt = 0
    private var spawnedAt = 0L
    private var process: Process? = null
    private var disposed = false
    private var generation = 0L
    private val lock = Any()

    /** The live sidecar link, or null while down / between restarts. */
    fun activeLink(): Link? = link?.takeIf { state == SupervisorState.RUNNING && !it.closed }

    fun request(method: String, params: JsonElement? = null): CompletableFuture<JsonElement?> {
        val l = link ?: return CompletableFuture<JsonElement?>().apply {
            completeExceptionally(IllegalStateException("sidecar not running (state=$state)"))
        }
        return l.request(method, params)
    }

    fun notify(method: String, params: JsonElement? = null) {
        link?.notify(method, params)
    }

    private data class Retired(val process: Process?, val link: Link?)
    private data class Reservation(val generation: Long?, val retired: Retired?)
    private data class Exit(val link: Link?, val delay: Long?, val stopped: Boolean)

    fun start() = start(null)

    private fun start(expected: Long?) {
        val now = clock()
        val start = synchronized(lock) {
            if (disposed || state != SupervisorState.STOPPED || (expected != null && generation != expected)) return
            while (startTimes.isNotEmpty() && now - startTimes.first() > windowMs) startTimes.removeFirst()
            if (startTimes.size >= maxStartsInWindow) {
                lastError = "sidecar crashed $maxStartsInWindow times in ${windowMs / 1000}s"
                state = SupervisorState.DEGRADED
                Reservation(null, null)
            } else {
                startTimes.addLast(now)
                spawnedAt = now
                state = SupervisorState.STARTING
                Reservation(++generation, detach())
            }
        }
        onStateChanged?.invoke(SupervisorState.STARTING)
        val id = start.generation
        if (id == null) {
            onStateChanged?.invoke(SupervisorState.DEGRADED)
            return
        }
        start.retired?.let { retire(it, "replaced") }
        launch(id)
    }

    private fun launch(id: Long) {
        val p = try {
            launcher.launch(command, workingDir)
        } catch (e: Exception) {
            launchFailed(id, e)
            return
        }
        val l = Link(p.inputStream, p.outputStream)
        l.onClose = { onLinkClosed(id) }
        val installed = synchronized(lock) {
            if (disposed || generation != id) false else {
                process = p
                link = l
                state = SupervisorState.RUNNING
                true
            }
        }
        if (!installed) {
            retire(Retired(p, l), "launch retired")
            return
        }
        l.start()
        try {
            onStateChanged?.invoke(SupervisorState.RUNNING)
            onLinkReady?.invoke(l)
        } finally {
            kotlin.concurrent.thread(name = "stewart-sidecar-wait", isDaemon = true) {
                val code = try { p.waitFor() } catch (_: InterruptedException) { -1 }
                onProcessExit(id, code)
            }
        }
    }

    private fun launchFailed(id: Long, e: Exception) {
        val delay = synchronized(lock) {
            if (disposed || generation != id) return
            lastError = "sidecar launch failed: ${e.message}"
            state = SupervisorState.STOPPED
            nextDelay()
        }
        onStateChanged?.invoke(SupervisorState.STOPPED)
        schedule(delay) { start(id) }
    }

    private fun onLinkClosed(id: Long) {
        synchronized(lock) {
            if (disposed || generation != id || state != SupervisorState.RUNNING) return
            state = SupervisorState.STOPPED
        }
        onStateChanged?.invoke(SupervisorState.STOPPED)
    }

    private fun onProcessExit(id: Long, code: Int) {
        val now = clock()
        val exit = synchronized(lock) {
            if (disposed || generation != id || process == null) return
            val old = detach()
            if (state == SupervisorState.DEGRADED) return@synchronized Exit(old.link, null, false)
            if (now - spawnedAt > 10_000) restartAttempt = 0
            state = SupervisorState.STOPPED
            Exit(old.link, if (code != 0) nextDelay() else null, true)
        }
        exit.link?.close("sidecar exited ($code)")
        try {
            if (exit.stopped) onStateChanged?.invoke(SupervisorState.STOPPED)
            onExit?.invoke(code)
        } finally {
            exit.delay?.let { schedule(it) { start(id) } }
        }
    }

    private fun nextDelay(): Long {
        val delay = minOf(500L shl restartAttempt.coerceAtMost(6), 30_000L)
        restartAttempt++
        return delay
    }

    /** Leaves DEGRADED state and starts again (user "Restart" action). */
    fun restart() {
        val (old, changed) = synchronized(lock) {
            if (disposed) return
            startTimes.clear()
            restartAttempt = 0
            if (state == SupervisorState.RUNNING) return
            ++generation
            val changed = state != SupervisorState.STOPPED
            state = SupervisorState.STOPPED
            detach() to changed
        }
        retire(old, "restarted")
        if (changed) onStateChanged?.invoke(SupervisorState.STOPPED)
        start()
    }

    private fun detach(): Retired = Retired(process, link).also {
        process = null
        link = null
    }

    private fun retire(old: Retired, reason: String) {
        old.link?.close(reason)
        old.process?.let { p ->
            try { com.intellij.execution.process.OSProcessUtil.killProcessTree(p) } catch (_: Throwable) { }
            p.destroyForcibly()
        }
    }

    override fun dispose() {
        val old = synchronized(lock) {
            if (disposed) return
            disposed = true
            ++generation
            state = SupervisorState.STOPPED
            detach()
        }
        retire(old, "disposed")
        onStateChanged?.invoke(SupervisorState.STOPPED)
    }
}

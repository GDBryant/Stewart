package com.adb.stewart.host

import com.intellij.execution.process.OSProcessUtil
import com.intellij.openapi.diagnostic.Logger
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

/**
 * Processes started for the sidecar's `host.proc.run`. Output streams are pushed
 * back as `proc.output` notifications and exit as `proc.exit`, keyed by the
 * caller-supplied handle id.
 */
class ProcessRegistry(private val notify: (String, JsonObject) -> Unit) {
    private val handles = ConcurrentHashMap<String, Process>()

    companion object {
        private val LOG = Logger.getInstance(ProcessRegistry::class.java)

        /**
         * `ProcessBuilder` looks a bare command up on the *JVM's* PATH, never on the PATH set in the
         * child's environment, so an IDE launched without the login-shell PATH (nvm, asdf, ...) cannot
         * start `pnpm` even though the sidecar passes the shell env. Resolve a bare name against the
         * child's PATH ourselves; anything with a separator, or not found, is returned unchanged.
         */
        fun resolveCommand(cmd: String, path: String?, isWindows: Boolean = System.getProperty("os.name").startsWith("Windows")): String {
            if (isWindows || cmd.isEmpty() || cmd.contains('/') || path.isNullOrEmpty()) return cmd
            for (dir in path.split(File.pathSeparator)) {
                if (dir.isEmpty()) continue
                val f = File(dir, cmd)
                if (f.isFile && f.canExecute()) return f.path
            }
            return cmd
        }
    }

    fun run(handle: String, argv: List<String>, cwd: String?, env: Map<String, String>?): JsonElement {
        val pb = ProcessBuilder(argv)
        if (!cwd.isNullOrBlank()) pb.directory(File(cwd))
        env?.let { pb.environment().putAll(it) }
        val resolved = if (argv.isEmpty()) "" else resolveCommand(argv[0], pb.environment()["PATH"])
        if (argv.isNotEmpty() && resolved != argv[0]) pb.command(listOf(resolved) + argv.drop(1))
        LOG.info("proc.run handle=$handle argv0=${argv.firstOrNull()} resolved=$resolved cwd=${cwd ?: "(inherit)"} cwdExists=${cwd.isNullOrBlank() || File(cwd).isDirectory} childPath=${pb.environment()["PATH"]?.take(300)} envKeys=${env?.size ?: 0}")
        val nullDevice = if (System.getProperty("os.name").startsWith("Windows")) "NUL" else "/dev/null"
        pb.redirectInput(ProcessBuilder.Redirect.from(File(nullDevice)))
        pb.redirectErrorStream(true)
        val p = try {
            pb.start()
        } catch (e: IOException) {
            LOG.warn("proc.run start failed handle=$handle argv0=${argv.firstOrNull()} resolved=$resolved cwd=$cwd jvmPath=${System.getenv("PATH")?.take(300)}: ${e.message}")
            throw e
        }
        handles[handle] = p
        val reader = thread(name = "stewart-proc-out-$handle", isDaemon = true) {
            try {
                val reader = p.inputStream.bufferedReader(Charsets.UTF_8)
                val buf = CharArray(8192)
                while (true) {
                    val n = reader.read(buf)
                    if (n < 0) break
                    if (n > 0) notify("proc.output", buildJsonObject {
                        put("handle", JsonPrimitive(handle))
                        put("data", JsonPrimitive(String(buf, 0, n)))
                    })
                }
            } catch (_: IOException) {
                /* stream closed on kill */
            }
        }
        thread(name = "stewart-proc-wait-$handle", isDaemon = true) {
            val code = try {
                p.waitFor()
            } catch (_: Throwable) {
                -1
            }
            handles.remove(handle)
            // Drain output first so trailing proc.output never arrives after proc.exit.
            try { reader.join(2000) } catch (_: InterruptedException) { }
            notify("proc.exit", buildJsonObject {
                put("handle", JsonPrimitive(handle))
                put("code", JsonPrimitive(code))
            })
        }
        return JsonObject(mapOf("ok" to JsonPrimitive(true)))
    }

    fun cancel(handle: String) {
        handles[handle]?.destroy()
    }

    fun killTree(handle: String) {
        val p = handles.remove(handle) ?: return
        try {
            OSProcessUtil.killProcessTree(p)
        } catch (_: Throwable) {
            p.destroyForcibly()
        }
    }

    fun killAll() {
        // A process exiting mid-iteration (waiter thread's handles.remove) can make
        // the weakly-consistent key iterator throw NoSuchElementException — retry the snapshot.
        while (handles.isNotEmpty()) {
            val keys = try {
                handles.keys.toList()
            } catch (_: NoSuchElementException) {
                continue
            }
            for (h in keys) killTree(h)
        }
    }

    fun running(): Set<String> {
        while (true) try {
            return handles.keys.toSet()
        } catch (_: NoSuchElementException) {
        }
    }
}

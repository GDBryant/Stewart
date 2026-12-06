package com.adb.stewart.webview

import com.intellij.openapi.diagnostic.Logger
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.ThreadFactory

/** Minimal sidecar connection seam: admitted work binds to the link snapshot taken at admission. */
interface RpcLink {
    val closed: Boolean
    fun request(method: String, params: JsonElement? = null): CompletableFuture<JsonElement?>
}

/**
 * Webview↔sidecar message routing, mirroring hosts/vscode/src/routes.ts.
 * `route()` only parses, snapshots the link and offers work onto one of two
 * bounded single-worker lanes; it never waits for a route or writes to the
 * sidecar. The ordered lane serializes every ordinary message (it alone may
 * `.get()` on RPC futures); controls bypass queued ordinary work on their own
 * lane so an answer is never stuck behind a pending refresh.
 */
class WebviewRouter(
    private val projectId: () -> String,
    private val currentLink: () -> RpcLink?,
    private val send: (JsonObject) -> Unit,
    private val userConfigDir: () -> File,
    private val openInEditor: (File) -> Unit = {},
) {
    companion object {
        /** Webview messages posted on load; dropped silently while the sidecar link is down. */
        private val BOOTSTRAP_TYPES = setOf("ready", "config.get", "permissions.bypass", "slash.list")
        private val CONTROL_TYPES = setOf("chat.cancel", "chat.approve", "chat.answer", "chat.steer")
        private val LOG = Logger.getInstance(WebviewRouter::class.java)
        private fun daemon(name: String) = ThreadFactory { r -> Thread(r, name).apply { isDaemon = true } }
    }

    private data class Work(val link: RpcLink, val type: String, val m: JsonObject)

    private val json = Json { ignoreUnknownKeys = true }
    private val orderedQueue = LinkedBlockingQueue<Work>(64)
    private val controlQueue = LinkedBlockingQueue<Work>(16)
    private val orderedExec = Executors.newSingleThreadExecutor(daemon("stewart-router-ordered"))
    private val controlExec = Executors.newSingleThreadExecutor(daemon("stewart-router-control"))
    @Volatile private var stopped = false

    init {
        orderedExec.execute { runLane(orderedQueue, ::processOrdered) }
        controlExec.execute { runLane(controlQueue, ::processControl) }
    }

    fun route(raw: String) {
        val m = try {
            json.parseToJsonElement(raw) as? JsonObject
        } catch (e: Exception) {
            null
        }
        if (m == null) {
            send(errorMsg("malformed message"))
            return
        }
        val type = (m["type"] as? JsonPrimitive)?.content ?: run {
            send(errorMsg("missing type"))
            return
        }
        if (stopped) return
        val link = currentLink()
        if (link == null || link.closed) {
            if (type in BOOTSTRAP_TYPES) return
            send(errorResult(type, "sidecar not running"))
            return
        }
        enqueue(Work(link, type, m))
    }

    fun shutdown() {
        stopped = true
        orderedQueue.clear()
        controlQueue.clear()
        orderedExec.shutdownNow()
        controlExec.shutdownNow()
    }

    private fun enqueue(w: Work) {
        if (w.type in CONTROL_TYPES) {
            if (!controlQueue.offer(w)) send(errorResult(w.type, "control queue full"))
        } else if (!orderedQueue.offer(w)) {
            send(errorResult(w.type, "ordered queue full"))
        }
    }

    /** Lane worker: drains its queue until interrupted; one bad action cannot kill the lane. */
    private fun runLane(queue: LinkedBlockingQueue<Work>, process: (Work) -> Unit) {
        while (true) {
            val w = try {
                queue.take()
            } catch (e: InterruptedException) {
                return
            }
            try {
                process(w)
            } catch (e: InterruptedException) {
                return
            } catch (t: Throwable) {
                LOG.warn("webview router worker failed", t)
            }
        }
    }

    private fun processOrdered(w: Work) {
        try {
            if (w.link.closed) {
                send(errorResult(w.type, "link closed"))
                return
            }
            routeSync(w.link, w.type, w.m)
        } catch (e: InterruptedException) {
            throw e
        } catch (e: Throwable) {
            send(errorResult(w.type, failure(e)))
        }
    }

    private fun processControl(w: Work) {
        try {
            if (w.link.closed) {
                send(controlError(w.type, "link closed"))
                return
            }
            dispatchControl(w)
        } catch (e: InterruptedException) {
            throw e
        } catch (e: Throwable) {
            send(controlError(w.type, failure(e)))
        }
    }

    /** chat.steer keeps its typed error result; the other controls get a generic error message. */
    private fun controlError(type: String, message: String): JsonObject =
        if (type == "chat.steer") errorResult(type, message) else errorMsg(message)

    private fun dispatchControl(w: Work) {
        when (w.type) {
            "chat.cancel", "chat.approve", "chat.answer" ->
                w.link.request(w.type, withProject(w.m)).exceptionally { e -> send(errorMsg(failure(e))); null }
            "chat.steer" ->
                w.link.request(w.type, withProject(w.m)).thenAccept { r ->
                    send(JsonObject(((r as? JsonObject) ?: JsonObject(emptyMap())) + ("type" to JsonPrimitive("chat.steer.result"))))
                }.exceptionally { e -> send(errorResult(w.type, failure(e))); null }
        }
    }

    private fun failure(e: Throwable): String = e.cause?.message ?: e.message ?: "error"

    private fun call(link: RpcLink, method: String, params: JsonObject): JsonObject =
        link.request(method, params).get()?.jsonObject ?: JsonObject(emptyMap())

    /** Call `method` and send its result tagged `replyType` plus optional extra fields. */
    private fun reply(link: RpcLink, method: String, params: JsonObject, replyType: String, extra: Map<String, JsonElement> = emptyMap()) {
        send(JsonObject(call(link, method, params) + ("type" to JsonPrimitive(replyType)) + extra))
    }

    private fun echo(m: JsonObject, vararg keys: String): Map<String, JsonElement> =
        keys.associateWith { m[it] ?: JsonPrimitive("") }

    private fun routeSync(link: RpcLink, type: String, m: JsonObject) {
        when (type) {
            "ready" -> handleReady(link)
            "config.get" -> handleConfigGet(link)
            "config.set" -> {
                link.request("config.set", withProject(m)).get()
                handleConfigGet(link)
            }
            "setup.recommend" -> reply(link, type, withProject(m), "setup.recommend.result")
            "setup.session.start", "setup.session.get", "setup.session.update", "setup.session.advance", "setup.session.back",
            "setup.session.cancel", "setup.session.addChannel", "setup.session.removeChannel", "setup.review", "setup.approve",
            "setup.undo", "models.refresh" -> reply(link, type, withProject(m), "$type.result")
            "integrations.atlassian.status", "integrations.atlassian.connect", "integrations.atlassian.disconnect", "integrations.atlassian.readEnv" ->
                reply(link, type, withProject(m), "$type.result")
            "setup.probe.start", "setup.probe.status", "setup.probe.cancel", "setup.probe.retry" ->
                reply(link, type, withProject(m), "setup.probe.result")
            "channel.test" -> reply(link, type, withProject(m), "channel.test.result", echo(m, "channelId"))
            "channel.probe" -> reply(link, type, withProject(m), "channel.probe.result", echo(m, "channelId", "model"))
            "permissions.bypass", "chat.resume", "chat.revert" -> reply(link, type, withProject(m), "$type.result")
            "chat.send" -> reply(link, type, withProject(m), "chat.send.result", mapOf("ok" to JsonPrimitive(true)))
            "history.list" -> reply(link, type, withProject(), "history.sessions")
            "slash.list" -> reply(link, type, withProject(), "slash.commands")
            "history.load" -> reply(link, type, withProject(m), "history.messages", echo(m, "sessionId"))
            "history.delete" -> {
                link.request(type, withProject(m)).get()
                reply(link, "history.list", withProject(), "history.sessions")
            }
            "skills.open" -> openSkill(link, m["id"]?.jsonPrimitive?.content ?: throw IllegalArgumentException("missing skill id"))
            else -> link.request(type, withProject(m)).get()
        }
    }

    private fun handleConfigGet(link: RpcLink) = reply(link, "config.get", withProject(), "config")

    /** While the link is down 'ready' is dropped; the host pushes 'sidecar.ready' once up and the webview re-bootstraps. */
    private fun handleReady(link: RpcLink) {
        try {
            link.request("hello", buildJsonObject {
                put("protocol", JsonPrimitive(1))
                put("capabilities", Json.parseToJsonElement("""["stream_events","approvals","diff_preview","diagnostics","images"]"""))
            }).get()
            send(JsonObject(mapOf("type" to JsonPrimitive("ready"))))
        } catch (e: InterruptedException) {
            throw e
        } catch (e: Throwable) {
            send(errorMsg(e.cause?.message ?: e.message ?: "sidecar not ready"))
        }
    }

    private fun errorResult(type: String, message: String): JsonObject = when (type) {
        "models.refresh" -> JsonObject(mapOf("type" to JsonPrimitive("models.refresh.result"), "ok" to JsonPrimitive(false), "error" to JsonPrimitive(message)))
        "chat.send" -> JsonObject(mapOf("type" to JsonPrimitive("chat.send.result"), "ok" to JsonPrimitive(false), "error" to JsonPrimitive(message)))
        "chat.steer" -> JsonObject(mapOf("type" to JsonPrimitive("chat.steer.result"), "ok" to JsonPrimitive(false), "reason" to JsonPrimitive(message)))
        "integrations.atlassian.connect", "integrations.atlassian.disconnect" ->
            JsonObject(mapOf("type" to JsonPrimitive("$type.result"), "ok" to JsonPrimitive(false), "error" to JsonPrimitive(message)))
        else -> errorMsg(message)
    }

    private fun withProject(m: JsonObject = JsonObject(emptyMap())): JsonObject =
        JsonObject(m.filterKeys { it != "type" } + ("projectId" to JsonPrimitive(projectId())))

    private fun errorMsg(message: String) = JsonObject(mapOf("type" to JsonPrimitive("error"), "message" to JsonPrimitive(message)))

    private fun openSkill(link: RpcLink, id: String) {
        val file = File(File(userConfigDir(), "skills"), "$id.md")
        if (!file.exists()) {
            val r = link.request("config.get", withProject()).get()?.jsonObject
            val skills = ((r?.get("summary") as? JsonObject)?.get("skills") as? kotlinx.serialization.json.JsonArray)
            val s = skills?.map { it.jsonObject }?.find { it["id"]?.jsonPrimitive?.content == id }
                ?: throw IllegalArgumentException("unknown skill: $id")
            link.request(
                "skills.save",
                withProject(
                    buildJsonObject {
                        put("id", JsonPrimitive(id))
                        put("body", s["body"] ?: JsonPrimitive(""))
                        put("description", s["description"] ?: JsonPrimitive(""))
                    },
                ),
            ).get()
        }
        openInEditor(file)
    }
}

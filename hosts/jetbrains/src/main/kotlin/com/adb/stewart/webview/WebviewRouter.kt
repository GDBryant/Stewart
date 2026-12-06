package com.adb.stewart.webview

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.File
import java.util.concurrent.CompletableFuture

/**
 * Webview↔sidecar message routing, mirroring hosts/vscode/src/extension.ts
 * `route()`: each outbound `type` maps to a core dispatch, a few get shaped
 * replies (config/test/probe) and `skills.open` opens the file in the editor.
 */
class WebviewRouter(
    private val projectId: () -> String,
    private val request: (String, JsonObject?) -> CompletableFuture<JsonElement?>,
    private val send: (JsonObject) -> Unit,
    private val userConfigDir: () -> File,
    private val openInEditor: (File) -> Unit = {},
    private val linkReady: () -> Boolean = { true },
) {
    companion object {
        /** Webview messages posted on load; dropped silently while the sidecar link is down. */
        private val BOOTSTRAP_TYPES = setOf("ready", "config.get", "permissions.bypass", "slash.list")
    }
    private val json = Json { ignoreUnknownKeys = true }
    private val routeLock = Any()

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
        if (!linkReady() && type in BOOTSTRAP_TYPES) return
        try {
            if (routeAsync(type, m)) return
            synchronized(routeLock) { routeSync(type, m) }
        } catch (e: Throwable) {
            send(errorResult(type, e.cause?.message ?: e.message ?: "error"))
        }
    }

    private fun failure(e: Throwable): String = e.cause?.message ?: e.message ?: "error"

    /** Fire-and-forget control messages that must not wait on the route lock. True when handled. */
    private fun routeAsync(type: String, m: JsonObject): Boolean {
        when (type) {
            "chat.cancel", "chat.approve", "chat.answer" ->
                request(type, withProject(m)).exceptionally { e -> send(errorMsg(failure(e))); null }
            "chat.steer" ->
                request(type, withProject(m)).thenAccept { r ->
                    send(JsonObject(((r as? JsonObject) ?: JsonObject(emptyMap())) + ("type" to JsonPrimitive("chat.steer.result"))))
                }.exceptionally { e -> send(errorResult(type, failure(e))); null }
            else -> return false
        }
        return true
    }

    private fun call(method: String, params: JsonObject): JsonObject =
        request(method, params).get()?.jsonObject ?: JsonObject(emptyMap())

    /** Call `method` and send its result tagged `replyType` plus optional extra fields. */
    private fun reply(method: String, params: JsonObject, replyType: String, extra: Map<String, JsonElement> = emptyMap()) {
        send(JsonObject(call(method, params) + ("type" to JsonPrimitive(replyType)) + extra))
    }

    private fun echo(m: JsonObject, vararg keys: String): Map<String, JsonElement> =
        keys.associateWith { m[it] ?: JsonPrimitive("") }

    private fun routeSync(type: String, m: JsonObject) {
        when (type) {
            "ready" -> handleReady()
            "config.get" -> handleConfigGet()
            "config.set" -> {
                request("config.set", withProject(m)).get()
                handleConfigGet()
            }
            "setup.recommend" -> reply(type, withProject(m), "setup.recommend.result")
            "setup.session.start", "setup.session.get", "setup.session.update", "setup.session.advance", "setup.session.back",
            "setup.session.cancel", "setup.session.addChannel", "setup.session.removeChannel", "setup.review", "setup.approve",
            "setup.undo", "models.refresh" -> reply(type, withProject(m), "$type.result")
            "integrations.atlassian.status", "integrations.atlassian.connect", "integrations.atlassian.disconnect", "integrations.atlassian.readEnv" ->
                reply(type, withProject(m), "$type.result")
            "setup.probe.start", "setup.probe.status", "setup.probe.cancel", "setup.probe.retry" ->
                reply(type, withProject(m), "setup.probe.result")
            "channel.test" -> reply(type, withProject(m), "channel.test.result", echo(m, "channelId"))
            "channel.probe" -> reply(type, withProject(m), "channel.probe.result", echo(m, "channelId", "model"))
            "permissions.bypass", "chat.resume", "chat.revert" -> reply(type, withProject(m), "$type.result")
            "chat.send" -> reply(type, withProject(m), "chat.send.result", mapOf("ok" to JsonPrimitive(true)))
            "history.list" -> reply(type, withProject(), "history.sessions")
            "slash.list" -> reply(type, withProject(), "slash.commands")
            "history.load" -> reply(type, withProject(m), "history.messages", echo(m, "sessionId"))
            "history.delete" -> {
                request(type, withProject(m)).get()
                reply("history.list", withProject(), "history.sessions")
            }
            "skills.open" -> openSkill(m["id"]?.jsonPrimitive?.content ?: throw IllegalArgumentException("missing skill id"))
            else -> request(type, withProject(m)).get()
        }
    }

    private fun handleConfigGet() = reply("config.get", withProject(), "config")

    /** While the link is down 'ready' is dropped; the host pushes 'sidecar.ready' once up and the webview re-bootstraps. */
    private fun handleReady() {
        try {
            request("hello", buildJsonObject {
                put("protocol", JsonPrimitive(1))
                put("capabilities", Json.parseToJsonElement("""["stream_events","approvals","diff_preview","diagnostics","images"]"""))
            }).get()
            send(JsonObject(mapOf("type" to JsonPrimitive("ready"))))
        } catch (e: Throwable) {
            send(errorMsg(e.cause?.message ?: e.message ?: "sidecar not ready"))
        }
    }

    private fun errorResult(type: String, message: String): JsonObject = when (type) {
        "chat.send" -> JsonObject(mapOf("type" to JsonPrimitive("chat.send.result"), "ok" to JsonPrimitive(false), "error" to JsonPrimitive(message)))
        "chat.steer" -> JsonObject(mapOf("type" to JsonPrimitive("chat.steer.result"), "ok" to JsonPrimitive(false), "reason" to JsonPrimitive(message)))
        "integrations.atlassian.connect", "integrations.atlassian.disconnect" ->
            JsonObject(mapOf("type" to JsonPrimitive("$type.result"), "ok" to JsonPrimitive(false), "error" to JsonPrimitive(message)))
        else -> errorMsg(message)
    }

    private fun withProject(m: JsonObject = JsonObject(emptyMap())): JsonObject =
        JsonObject(m.filterKeys { it != "type" } + ("projectId" to JsonPrimitive(projectId())))

    private fun errorMsg(message: String) = JsonObject(mapOf("type" to JsonPrimitive("error"), "message" to JsonPrimitive(message)))

    private fun openSkill(id: String) {
        val file = File(File(userConfigDir(), "skills"), "$id.md")
        if (!file.exists()) {
            val r = request("config.get", withProject()).get()?.jsonObject
            val skills = ((r?.get("summary") as? JsonObject)?.get("skills") as? kotlinx.serialization.json.JsonArray)
            val s = skills?.map { it.jsonObject }?.find { it["id"]?.jsonPrimitive?.content == id }
                ?: throw IllegalArgumentException("unknown skill: $id")
            request(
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

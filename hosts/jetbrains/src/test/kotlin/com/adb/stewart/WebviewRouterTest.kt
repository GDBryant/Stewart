package com.adb.stewart

import com.adb.stewart.webview.RpcLink
import com.adb.stewart.webview.WebviewRouter
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.util.concurrent.CompletableFuture
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

class WebviewRouterTest {
    private class FakeLink(
        private val responder: (String, JsonObject?) -> kotlinx.serialization.json.JsonElement? = { _, _ -> JsonObject(emptyMap()) },
    ) : RpcLink {
        override var closed = false
        val calls = java.util.concurrent.CopyOnWriteArrayList<Pair<String, JsonObject?>>()
        override fun request(method: String, params: JsonElement?): CompletableFuture<JsonElement?> {
            val p = params as? JsonObject
            calls.add(method to p)
            return CompletableFuture.completedFuture(responder(method, p))
        }
    }

    private class Rig(
        up: Boolean = true,
        responder: (String, JsonObject?) -> kotlinx.serialization.json.JsonElement? = { _, _ -> JsonObject(emptyMap()) },
    ) {
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = FakeLink(responder)
        val calls get() = link.calls
        val opened = LinkedBlockingQueue<File>()
        val configDir = File(System.getProperty("java.io.tmpdir"), "stewart-router-test-${System.nanoTime()}")
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { if (up) link else null },
            send = { sent.add(it) },
            userConfigDir = { configDir },
            openInEditor = { opened.add(it) },
        )

        fun awaitCalls(n: Int) {
            val deadline = System.currentTimeMillis() + 5000
            while (calls.size < n && System.currentTimeMillis() < deadline) Thread.sleep(5)
        }
    }

    private fun JsonObject.type() = this["type"]!!.jsonPrimitive.content

    @Test
    fun `ready performs handshake and replies`() {
        val rig = Rig()
        rig.router.route("""{"type":"ready"}""")
        assertEquals("ready", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("hello", rig.calls[0].first)
        assertEquals(1, rig.calls[0].second!!["protocol"]!!.jsonPrimitive.content.toInt())
    }

    @Test
    fun `bootstrap messages are dropped silently while link is down`() {
        val rig = Rig(up = false)
        for (t in listOf("ready", "config.get", "permissions.bypass", "slash.list")) rig.router.route("""{"type":"$t"}""")
        assertTrue(rig.calls.isEmpty())
        assertTrue(rig.sent.isEmpty())
    }

    @Test
    fun `non-bootstrap messages fail immediately while link is down`() {
        val rig = Rig(up = false)
        rig.router.route("""{"type":"history.list"}""")
        val e = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", e.type())
        assertEquals("sidecar not running", e["message"]!!.jsonPrimitive.content)
        rig.router.route("""{"type":"models.refresh"}""")
        val r = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("models.refresh.result", r.type())
        assertEquals("false", r["ok"]!!.jsonPrimitive.content)
        assertEquals("sidecar not running", r["error"]!!.jsonPrimitive.content)
        assertTrue(rig.calls.isEmpty())
    }

    @Test
    fun `config get shaped reply`() {
        val rig = Rig { m, _ ->
            if (m == "config.get") JsonObject(mapOf("summary" to JsonObject(emptyMap()), "errors" to Json.parseToJsonElement("[]")))
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"config.get"}""")
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("p1", rig.calls[0].second!!["projectId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `config set refreshes config and sends a config reply`() {
        val rig = Rig { m, _ ->
            if (m == "config.get") Json.parseToJsonElement("""{"summary":{"channels":[]},"errors":[]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"config.set","file":"channels.yaml","yaml":"version: 1"}""")
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("config.set", rig.calls[0].first)
        assertEquals("channels.yaml", rig.calls[0].second!!["file"]!!.jsonPrimitive.content)
        assertEquals("config.get", rig.calls[1].first)
    }

    @Test
    fun `queued messages are processed in order`() {
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val rig = Rig { m, _ ->
            if (m == "config.set") {
                entered.countDown()
                release.await(5, TimeUnit.SECONDS)
            }
            JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"config.set","file":"f.yaml","yaml":"v: 1"}""")
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        rig.router.route("""{"type":"config.get"}""")
        Thread.sleep(200)
        assertEquals(listOf("config.set"), rig.calls.map { it.first })
        release.countDown()
        rig.awaitCalls(3)
        assertEquals(listOf("config.set", "config.get", "config.get"), rig.calls.map { it.first })
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `setup recommend sends a shaped result`() {
        val rig = Rig { m, _ ->
            if (m == "setup.recommend") Json.parseToJsonElement("""{"ok":true,"assignments":[]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"setup.recommend"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("setup.recommend.result", m.type())
        assertTrue(m.containsKey("assignments"))
        assertEquals("setup.recommend", rig.calls[0].first)
        assertEquals("p1", rig.calls[0].second!!["projectId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `setup recommend forwards mode and evaluator`() {
        val rig = Rig { m, _ ->
            if (m == "setup.recommend") Json.parseToJsonElement("""{"ok":true,"assignments":[]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"setup.recommend","mode":"rules","evaluator":{"channel":"c1","model":"m"}}""")
        rig.sent.poll(2, TimeUnit.SECONDS)!!
        val p = rig.calls[0].second!!
        assertEquals("rules", p["mode"]!!.jsonPrimitive.content)
        assertEquals("c1", p["evaluator"]!!.jsonObject["channel"]!!.jsonPrimitive.content)
        assertTrue(!p.containsKey("type"))
    }

    @Test
    fun `setup session channel routes forward the channel and reply with a result type`() {
        val rig = Rig { m, _ ->
            if (m.startsWith("setup.session.")) Json.parseToJsonElement("""{"ok":true}""") else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"setup.session.addChannel","channel":{"id":"aif","type":"openai-compatible"},"apiKey":"k"}""")
        rig.router.route("""{"type":"setup.session.removeChannel","id":"aif"}""")
        val a = rig.sent.poll(2, TimeUnit.SECONDS)!!
        val r = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("setup.session.addChannel.result", a.type())
        assertEquals("setup.session.removeChannel.result", r.type())
        assertEquals(listOf("setup.session.addChannel", "setup.session.removeChannel"), rig.calls.map { it.first })
        val p = rig.calls[0].second!!
        assertEquals("p1", p["projectId"]!!.jsonPrimitive.content)
        assertEquals("aif", p["channel"]!!.jsonObject["id"]!!.jsonPrimitive.content)
        assertEquals("k", p["apiKey"]!!.jsonPrimitive.content)
        assertEquals("aif", rig.calls[1].second!!["id"]!!.jsonPrimitive.content)
    }

    @Test
    fun `setup probe routes return shaped snapshots`() {
        val rig = Rig { m, _ ->
            if (m.startsWith("setup.probe.")) {
                Json.parseToJsonElement("""{"status":"running","ranking":false,"items":[],"green":[]}""")
            } else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"setup.probe.start","candidates":[{"channel":"c1","model":"m"}]}""")
        rig.router.route("""{"type":"setup.probe.status"}""")
        rig.router.route("""{"type":"setup.probe.cancel"}""")
        rig.router.route("""{"type":"setup.probe.retry"}""")
        repeat(4) {
            val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
            assertEquals("setup.probe.result", m.type())
            assertEquals("running", m["status"]!!.jsonPrimitive.content)
        }
        assertEquals(
            listOf("setup.probe.start", "setup.probe.status", "setup.probe.cancel", "setup.probe.retry"),
            rig.calls.map { it.first },
        )
        val p = rig.calls[0].second!!
        assertEquals("p1", p["projectId"]!!.jsonPrimitive.content)
        assertEquals("c1", p["candidates"]!!.jsonArray[0].jsonObject["channel"]!!.jsonPrimitive.content)
    }

    @Test
    fun `channel test shaped result`() {
        val rig = Rig()
        rig.router.route("""{"type":"channel.test","channelId":"c1"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("channel.test.result", m.type())
        assertEquals("c1", m["channelId"]!!.jsonPrimitive.content)
        assertEquals("c1", rig.calls[0].second!!["channelId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `channel probe shaped result`() {
        val rig = Rig()
        rig.router.route("""{"type":"channel.probe","channelId":"c1","model":"m1","force":true}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("channel.probe.result", m.type())
        assertEquals("c1", m["channelId"]!!.jsonPrimitive.content)
        assertEquals("m1", m["model"]!!.jsonPrimitive.content)
        val p = rig.calls[0].second!!
        assertEquals(true, p["force"]!!.jsonPrimitive.content.toBoolean())
    }

    @Test
    fun `approve and cancel forwarded`() {
        val rig = Rig()
        rig.router.route("""{"type":"chat.approve","approvalId":"a1","grant":"once"}""")
        rig.router.route("""{"type":"chat.cancel","runId":"r1"}""")
        rig.awaitCalls(2)
        assertEquals("chat.approve", rig.calls[0].first)
        assertEquals("a1", rig.calls[0].second!!["approvalId"]!!.jsonPrimitive.content)
        assertEquals("chat.cancel", rig.calls[1].first)
    }

    @Test
    fun `chat cancel bypasses a stuck routed request`() {
        val calls = java.util.concurrent.CopyOnWriteArrayList<String>()
        val cancelDone = java.util.concurrent.CountDownLatch(1)
        val link = object : RpcLink {
            override val closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> {
                calls.add(method)
                if (method == "chat.cancel") cancelDone.countDown()
                return if (method == "history.load") CompletableFuture() else CompletableFuture.completedFuture(JsonObject(emptyMap()))
            }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = {},
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"history.load","sessionId":"s1"}""")
        val deadline = System.currentTimeMillis() + 2000
        while (calls.isEmpty() && System.currentTimeMillis() < deadline) Thread.sleep(5)
        router.route("""{"type":"chat.cancel","runId":"r1"}""")
        assertTrue(cancelDone.await(2, TimeUnit.SECONDS))
        assertEquals("chat.cancel", calls.last())
        router.shutdown()
    }

    @Test
    fun `chat send forwarded with project id`() {
        val rig = Rig()
        rig.router.route("""{"type":"chat.send","text":"hi"}""")
        rig.awaitCalls(1)
        val (m, p) = rig.calls[0]
        assertEquals("chat.send", m)
        assertEquals("p1", p!!["projectId"]!!.jsonPrimitive.content)
        assertEquals("hi", p["text"]!!.jsonPrimitive.content)
        assertTrue(!p.containsKey("type"))
    }

    @Test
    fun `malformed message yields error`() {
        val rig = Rig()
        rig.router.route("not json")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
    }

    @Test
    fun `missing type yields error`() {
        val rig = Rig()
        rig.router.route("""{"x":1}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `request failure yields error message`() {
        val rig = Rig { _, _ -> throw IllegalStateException("sidecar gone") }
        rig.router.route("""{"type":"history.load","sessionId":"s1"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("sidecar gone", m["message"]!!.jsonPrimitive.content)
    }

    @Test
    fun `chat send failure yields a typed result`() {
        val rig = Rig { _, _ -> throw IllegalStateException("sidecar gone") }
        rig.router.route("""{"type":"chat.send","text":"hi"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.send.result", m.type())
        assertEquals("false", m["ok"]!!.jsonPrimitive.content)
        assertEquals("sidecar gone", m["error"]!!.jsonPrimitive.content)
    }

    @Test
    fun `skills open creates user copy and opens editor`() {
        val rig = Rig { m, p ->
            if (m == "config.get") {
                Json.parseToJsonElement("""{"summary":{"skills":[{"id":"s1","body":"BODY","description":"D"}]}}""") as JsonObject
            } else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"skills.open","id":"s1"}""")
        val f = rig.opened.poll(2, TimeUnit.SECONDS)!!
        assertEquals("s1.md", f.name)
        assertTrue(rig.calls.any { it.first == "skills.save" })
    }

    @Test
    fun `skills open existing file skips save`() {
        val rig = Rig()
        val dir = File(rig.configDir, "skills").also { it.mkdirs() }
        File(dir, "s1.md").writeText("x")
        rig.router.route("""{"type":"skills.open","id":"s1"}""")
        assertEquals("s1.md", rig.opened.poll(2, TimeUnit.SECONDS)!!.name)
        assertTrue(rig.calls.none { it.first == "skills.save" })
    }

    @Test
    fun `skills open unknown id errors`() {
        val rig = Rig()
        rig.router.route("""{"type":"skills.open","id":"nope"}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `skills open missing id errors`() {
        val rig = Rig()
        rig.router.route("""{"type":"skills.open"}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `all remaining message types forward with project id`() {
        val rig = Rig()
        for (t in listOf("chat.answer", "secret.set", "secret.delete", "skills.save", "skills.reset", "roles.reset", "roles.assignAgent")) {
            rig.router.route("""{"type":"$t","x":1}""")
        }
        rig.awaitCalls(7)
        assertEquals(7, rig.calls.size)
        rig.calls.forEachIndexed { i, (m, p) ->
            assertEquals(p!!["projectId"]!!.jsonPrimitive.content, "p1")
            assertEquals(1, p["x"]!!.jsonPrimitive.content.toInt())
        }
    }

    @Test
    fun `chat send forwards text images and session id`() {
        val rig = Rig()
        rig.router.route("""{"type":"chat.send","text":"hi","images":["d1"],"sessionId":"s1"}""")
        rig.awaitCalls(1)
        val p = rig.calls[0].second!!
        assertTrue(p.containsKey("images"))
        assertTrue(p.containsKey("sessionId"))
    }

    @Test
    fun `probe without force omits flag`() {
        val rig = Rig()
        rig.router.route("""{"type":"channel.probe","channelId":"c","model":"m"}""")
        rig.awaitCalls(1)
        assertEquals("channel.probe", rig.calls[0].first)
        assertTrue(!rig.calls[0].second!!.containsKey("force"))
    }

    @Test
    fun `non object json errors`() {
        val rig = Rig()
        rig.router.route("[1,2]")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `ready handshake failure yields error`() {
        val rig = Rig { m, _ -> if (m == "hello") throw IllegalStateException("no sidecar") else JsonObject(emptyMap()) }
        rig.router.route("""{"type":"ready"}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `channel test result carries models`() {
        val rig = Rig { m, _ ->
            if (m == "channel.test") kotlinx.serialization.json.Json.parseToJsonElement("""{"ok":true,"models":["a","b"]}""") as JsonObject
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"channel.test","channelId":"c1"}""")
        val r = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertTrue(r["models"].toString().contains("a"))
    }

    @Test
    fun `config get null response still shaped`() {
        val rig = Rig { _, _ -> null }
        rig.router.route("""{"type":"config.get"}""")
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `skills open without description`() {
        val rig = Rig { m, _ ->
            if (m == "config.get") {
                kotlinx.serialization.json.Json.parseToJsonElement("""{"summary":{"skills":[{"id":"s2","body":"B"}]}}""") as JsonObject
            } else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"skills.open","id":"s2"}""")
        rig.awaitCalls(2)
        assertTrue(rig.calls.any { it.first == "skills.save" })
        val save = rig.calls.find { it.first == "skills.save" }!!.second!!
        assertEquals("", save["description"]!!.jsonPrimitive.content)
    }

    @Test
    fun `channel test missing channel id sends empty`() {
        val rig = Rig()
        rig.router.route("""{"type":"channel.test"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("", m["channelId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `channel probe missing ids sends empty`() {
        val rig = Rig()
        rig.router.route("""{"type":"channel.probe"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("", m["channelId"]!!.jsonPrimitive.content)
        assertEquals("", m["model"]!!.jsonPrimitive.content)
    }

    @Test
    fun `skills open config without summary errors`() {
        val rig = Rig { m, _ -> if (m == "config.get") JsonObject(emptyMap()) else JsonObject(emptyMap()) }
        rig.router.route("""{"type":"skills.open","id":"s"}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `non primitive type errors`() {
        val rig = Rig()
        rig.router.route("""{"type":{"x":1}}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `history list shaped reply`() {
        val rig = Rig { m, _ ->
            if (m == "history.list") Json.parseToJsonElement("""{"sessions":[{"sessionId":"s1","title":"t","savedAt":1,"messageCount":2}]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"history.list"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("history.sessions", m.type())
        assertTrue(m.containsKey("sessions"))
        assertEquals("history.list", rig.calls[0].first)
        assertEquals("p1", rig.calls[0].second!!["projectId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `slash list shaped reply`() {
        val rig = Rig { m, _ ->
            if (m == "slash.list") Json.parseToJsonElement("""{"commands":[{"name":"help","argHint":"","description":"d"}]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"slash.list"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("slash.commands", m.type())
        assertTrue(m.containsKey("commands"))
        assertEquals("slash.list", rig.calls[0].first)
        assertEquals("p1", rig.calls[0].second!!["projectId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `history load shaped reply carries session id`() {
        val rig = Rig { m, _ ->
            if (m == "history.load") Json.parseToJsonElement("""{"messages":[{"role":"user","content":"hi"}]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"history.load","sessionId":"s1"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("history.messages", m.type())
        assertEquals("s1", m["sessionId"]!!.jsonPrimitive.content)
        assertEquals("s1", rig.calls[0].second!!["sessionId"]!!.jsonPrimitive.content)
        assertTrue(m.containsKey("messages"))
    }

    @Test
    fun `history delete refreshes the session list`() {
        val rig = Rig { m, _ ->
            if (m == "history.list") Json.parseToJsonElement("""{"sessions":[]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"history.delete","sessionId":"s1"}""")
        assertEquals("history.sessions", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("history.delete", rig.calls[0].first)
        assertEquals("s1", rig.calls[0].second!!["sessionId"]!!.jsonPrimitive.content)
        assertEquals("history.list", rig.calls[1].first)
    }

    @Test
    fun `shaped replies tolerate a null core response`() {
        val rig = Rig { _, _ -> null }
        rig.router.route("""{"type":"config.get"}""")
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"channel.test","channelId":"c"}""")
        assertEquals("channel.test.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"channel.probe","channelId":"c","model":"m"}""")
        assertEquals("channel.probe.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"history.list"}""")
        assertEquals("history.sessions", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"history.load","sessionId":"s"}""")
        val lm = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("history.messages", lm.type())
        assertEquals("s", lm["sessionId"]!!.jsonPrimitive.content)
        rig.router.route("""{"type":"history.delete","sessionId":"s"}""")
        assertEquals("history.sessions", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"config.set","file":"f.yaml","yaml":"v: 1"}""")
        assertEquals("config", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"setup.recommend"}""")
        assertEquals("setup.recommend.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `request failure without message yields generic error`() {
        val rig = Rig { _, _ -> throw RuntimeException() }
        rig.router.route("""{"type":"config.get"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("error", m["message"]!!.jsonPrimitive.content)
    }

    @Test
    fun `config set failure yields error message`() {
        val rig = Rig { m, _ -> if (m == "config.set") throw IllegalStateException("bad yaml") else JsonObject(emptyMap()) }
        rig.router.route("""{"type":"config.set","file":"f.yaml","yaml":"v"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("bad yaml", m["message"]!!.jsonPrimitive.content)
    }

    @Test
    fun `request failure prefers the cause message`() {
        val rig = Rig { _, _ -> throw RuntimeException(java.io.IOException("root cause")) }
        rig.router.route("""{"type":"config.get"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("root cause", m["message"]!!.jsonPrimitive.content)
    }

    @Test
    fun `history load missing session id sends empty`() {
        val rig = Rig()
        rig.router.route("""{"type":"history.load"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("history.messages", m.type())
        assertEquals("", m["sessionId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `skills open skill entry without id is skipped`() {
        val rig = Rig { m, _ ->
            if (m == "config.get") {
                kotlinx.serialization.json.Json.parseToJsonElement("""{"summary":{"skills":[{"body":"B"}]}}""") as JsonObject
            } else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"skills.open","id":"s3"}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }


    @Test
    fun `permissions bypass replies with result and forwards on`() {
        val rig = Rig { m, _ ->
            if (m == "permissions.bypass") kotlinx.serialization.json.Json.parseToJsonElement("""{"on":true}""") as JsonObject
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"permissions.bypass","on":true}""")
        val a = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("permissions.bypass.result", a.type())
        assertEquals("true", a["on"]!!.jsonPrimitive.content)
        assertEquals("permissions.bypass", rig.calls[0].first)
        assertEquals("true", rig.calls[0].second!!["on"]!!.jsonPrimitive.content)
    }

    @Test
    fun `chat resume and revert send shaped results`() {
        val rig = Rig { m, _ ->
            if (m == "chat.resume") kotlinx.serialization.json.Json.parseToJsonElement("""{"runId":"r2","ok":true}""") as JsonObject
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"chat.resume","sessionId":"s1"}""")
        rig.router.route("""{"type":"chat.revert","sessionId":"s1"}""")
        val a = rig.sent.poll(2, TimeUnit.SECONDS)!!
        val b = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.resume.result", a.type())
        assertEquals("r2", a["runId"]!!.jsonPrimitive.content)
        assertEquals("chat.revert.result", b.type())
        assertEquals(listOf("chat.resume", "chat.revert"), rig.calls.map { it.first })
        assertEquals("s1", rig.calls[0].second!!["sessionId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `chat steer bypasses a stuck routed request and replies with shaped result`() {
        val calls = java.util.concurrent.CopyOnWriteArrayList<String>()
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = object : RpcLink {
            override val closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> {
                calls.add(method)
                return if (method == "history.load") CompletableFuture() else CompletableFuture.completedFuture(Json.parseToJsonElement("""{"ok":true}"""))
            }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = { sent.add(it) },
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"history.load","sessionId":"s1"}""")
        val deadline = System.currentTimeMillis() + 2000
        while (calls.isEmpty() && System.currentTimeMillis() < deadline) Thread.sleep(5)
        router.route("""{"type":"chat.steer","runId":"r1","text":"nudge"}""")
        val m = sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.steer.result", m.type())
        assertEquals("true", m["ok"]!!.jsonPrimitive.content)
        assertEquals("chat.steer", calls.last())
        router.shutdown()
    }

    @Test
    fun `chat steer failure yields a typed result`() {
        val rig = Rig { _, _ -> throw IllegalStateException("sidecar gone") }
        rig.router.route("""{"type":"chat.steer","runId":"r1","text":"nudge"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.steer.result", m.type())
        assertEquals("false", m["ok"]!!.jsonPrimitive.content)
        assertEquals("sidecar gone", m["reason"]!!.jsonPrimitive.content)
    }

    @Test
    fun `chat steer non-object reply still yields a shaped result`() {
        val rig = Rig { _, _ -> null }
        rig.router.route("""{"type":"chat.steer","runId":"r1","text":"nudge"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.steer.result", m.type())
    }

    @Test
    fun `chat send null reply still yields a shaped result`() {
        val rig = Rig { _, _ -> null }
        rig.router.route("""{"type":"chat.send","text":"hi"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.send.result", m.type())
        assertEquals("true", m["ok"]!!.jsonPrimitive.content)
    }

    @Test
    fun `chat send replies with the shaped result`() {
        val rig = Rig { m, _ ->
            if (m == "chat.send") Json.parseToJsonElement("""{"runId":"r2","sessionId":"s1"}""") as JsonObject
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"chat.send","text":"hi"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("chat.send.result", m.type())
        assertEquals("true", m["ok"]!!.jsonPrimitive.content)
        assertEquals("r2", m["runId"]!!.jsonPrimitive.content)
        assertEquals("p1", rig.calls[0].second!!["projectId"]!!.jsonPrimitive.content)
    }

    @Test
    fun `setup session routes reply with the per type result`() {
        val rig = Rig { m, _ ->
            if (m.startsWith("setup.session.")) Json.parseToJsonElement("""{"ok":true}""") else JsonObject(emptyMap())
        }
        for (t in listOf("start", "get", "update", "advance", "back", "cancel")) {
            rig.router.route("""{"type":"setup.session.$t"}""")
        }
        for (t in listOf("start", "get", "update", "advance", "back", "cancel")) {
            assertEquals("setup.session.$t.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        }
    }

    @Test
    fun `skills open skill without body saves empty body`() {
        val rig = Rig { m, _ ->
            if (m == "config.get") {
                kotlinx.serialization.json.Json.parseToJsonElement("""{"summary":{"skills":[{"id":"s4","description":"D"}]}}""") as JsonObject
            } else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"skills.open","id":"s4"}""")
        rig.awaitCalls(2)
        val save = rig.calls.find { it.first == "skills.save" }!!.second!!
        assertEquals("", save["body"]!!.jsonPrimitive.content)
        assertEquals("D", save["description"]!!.jsonPrimitive.content)
    }


    @Test
    fun `remaining shaped replies tolerate a null core response`() {
        val rig = Rig { _, _ -> null }
        for ((t, want) in listOf(
            "chat.resume" to "chat.resume.result",
            "chat.revert" to "chat.revert.result",
            "setup.session.get" to "setup.session.get.result",
            "setup.probe.status" to "setup.probe.result",
        )) {
            rig.router.route("""{"type":"$t"}""")
            assertEquals(want, rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        }
    }

    @Test
    fun `atlassian integrations routes reply with shaped result types`() {
        val rig = Rig { m, _ ->
            if (m == "integrations.atlassian.status") Json.parseToJsonElement("""{"sites":[{"ref":"acme.atlassian.net","state":"connected"}]}""")
            else if (m == "integrations.atlassian.connect") Json.parseToJsonElement("""{"ok":true,"sites":[]}""")
            else JsonObject(emptyMap())
        }
        rig.router.route("""{"type":"integrations.atlassian.status"}""")
        rig.router.route("""{"type":"integrations.atlassian.connect","site":"acme.atlassian.net","email":"u@example.com","tokenFrom":"env"}""")
        rig.router.route("""{"type":"integrations.atlassian.disconnect","siteRef":"acme.atlassian.net"}""")
        rig.router.route("""{"type":"integrations.atlassian.readEnv"}""")
        assertEquals("integrations.atlassian.status.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("integrations.atlassian.connect.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("integrations.atlassian.disconnect.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals("integrations.atlassian.readEnv.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        assertEquals(listOf("integrations.atlassian.status", "integrations.atlassian.connect", "integrations.atlassian.disconnect", "integrations.atlassian.readEnv"), rig.calls.map { it.first })
        val p = rig.calls[1].second!!
        assertEquals("p1", p["projectId"]!!.jsonPrimitive.content)
        assertEquals("acme.atlassian.net", p["site"]!!.jsonPrimitive.content)
        assertEquals("env", p["tokenFrom"]!!.jsonPrimitive.content)
    }

    @Test
    fun `atlassian connect and disconnect failures yield typed error results`() {
        val rig = Rig { _, _ -> throw IllegalStateException("token rejected") }
        rig.router.route("""{"type":"integrations.atlassian.connect","site":"acme.atlassian.net","email":"u@example.com"}""")
        val c = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("integrations.atlassian.connect.result", c.type())
        assertEquals("false", c["ok"]!!.jsonPrimitive.content)
        assertEquals("token rejected", c["error"]!!.jsonPrimitive.content)
        rig.router.route("""{"type":"integrations.atlassian.disconnect","siteRef":"acme.atlassian.net"}""")
        val d = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("integrations.atlassian.disconnect.result", d.type())
        assertEquals("false", d["ok"]!!.jsonPrimitive.content)
    }

    @Test
    fun `skills open null config response errors`() {
        val rig = Rig { _, _ -> null }
        rig.router.route("""{"type":"skills.open","id":"x"}""")
        assertEquals("error", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }


    @Test
    fun `more routes tolerate a null core response`() {
        val rig = Rig { _, _ -> null }
        for ((t, want) in listOf(
            "setup.recommend" to "setup.recommend.result",
            "models.refresh" to "models.refresh.result",
            "config.set" to "config",
            "setup.session.update" to "setup.session.update.result",
            "setup.probe.start" to "setup.probe.result",
            "history.delete" to "history.sessions",
        )) {
            rig.router.route("""{"type":"$t"}""")
            assertEquals(want, rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        }
        rig.router.route("""{"type":"channel.test","channelId":"c1"}""")
        assertEquals("channel.test.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
        rig.router.route("""{"type":"channel.probe","channelId":"c1","model":"m1"}""")
        assertEquals("channel.probe.result", rig.sent.poll(2, TimeUnit.SECONDS)!!.type())
    }

    @Test
    fun `ordered queue saturation rejects extras and never blocks controls`() {
        val calls = java.util.concurrent.CopyOnWriteArrayList<String>()
        val entered = java.util.concurrent.CountDownLatch(1)
        val cancelDone = java.util.concurrent.CountDownLatch(1)
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = object : RpcLink {
            override val closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> {
                calls.add(method)
                if (method == "chat.cancel") cancelDone.countDown()
                if (method == "history.load") entered.countDown()
                return if (method == "history.load") CompletableFuture() else CompletableFuture.completedFuture(JsonObject(emptyMap()))
            }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = { sent.add(it) },
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"history.load","sessionId":"s"}""")
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        repeat(64) { router.route("""{"type":"history.list"}""") }
        router.route("""{"type":"history.list"}""")
        router.route("""{"type":"chat.cancel","runId":"r"}""")
        assertTrue(cancelDone.await(2, TimeUnit.SECONDS))
        val rejected = sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", rejected.type())
        assertEquals("ordered queue full", rejected["message"]!!.jsonPrimitive.content)
        router.shutdown()
    }

    @Test
    fun `queued action on a link that closes before drain fails with link closed`() {
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = CompletableFuture<kotlinx.serialization.json.JsonElement?>()
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = object : RpcLink {
            override var closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> {
                if (method == "history.load") {
                    entered.countDown()
                    return release
                }
                return CompletableFuture.completedFuture(JsonObject(emptyMap()))
            }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = { sent.add(it) },
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"history.load","sessionId":"s"}""")
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        router.route("""{"type":"history.list"}""")
        link.closed = true
        release.complete(JsonObject(emptyMap()))
        assertEquals("history.messages", sent.poll(5, TimeUnit.SECONDS)!!.type())
        val stale = sent.poll(5, TimeUnit.SECONDS)!!
        assertEquals("error", stale.type())
        assertEquals("link closed", stale["message"]!!.jsonPrimitive.content)
        router.shutdown()
    }

    @Test
    fun `queued control on a link that closes before drain fails with link closed`() {
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = object : RpcLink {
            override var closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> {
                if (method == "chat.approve") {
                    entered.countDown()
                    release.await(5, TimeUnit.SECONDS)
                }
                return CompletableFuture.completedFuture(JsonObject(emptyMap()))
            }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = { sent.add(it) },
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"chat.approve","approvalId":"a1","grant":"once"}""")
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        router.route("""{"type":"chat.cancel","runId":"r1"}""")
        link.closed = true
        release.countDown()
        val m = sent.poll(5, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("link closed", m["message"]!!.jsonPrimitive.content)
        router.shutdown()
    }

    @Test
    fun `control queue saturation rejects extras`() {
        val entered = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = object : RpcLink {
            override val closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> {
                if (method == "chat.approve") {
                    entered.countDown()
                    release.await(5, TimeUnit.SECONDS)
                }
                return CompletableFuture.completedFuture(JsonObject(emptyMap()))
            }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = { sent.add(it) },
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"chat.approve","approvalId":"a1","grant":"once"}""")
        assertTrue(entered.await(5, TimeUnit.SECONDS))
        repeat(16) { router.route("""{"type":"chat.cancel","runId":"r$it"}""") }
        router.route("""{"type":"chat.cancel","runId":"overflow"}""")
        val rejected = sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", rejected.type())
        assertEquals("control queue full", rejected["message"]!!.jsonPrimitive.content)
        release.countDown()
        router.shutdown()
    }

    @Test
    fun `chat cancel failure publishes an error message`() {
        val rig = Rig { _, _ -> throw IllegalStateException("sidecar gone") }
        rig.router.route("""{"type":"chat.cancel","runId":"r1"}""")
        val m = rig.sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("sidecar gone", m["message"]!!.jsonPrimitive.content)
    }

    @Test
    fun `chat cancel failed future publishes an error message`() {
        val sent = LinkedBlockingQueue<JsonObject>()
        val link = object : RpcLink {
            override val closed = false
            override fun request(method: String, params: kotlinx.serialization.json.JsonElement?): CompletableFuture<kotlinx.serialization.json.JsonElement?> =
                CompletableFuture<kotlinx.serialization.json.JsonElement?>().apply {
                    completeExceptionally(java.io.IOException("link dead"))
                }
        }
        val router = WebviewRouter(
            projectId = { "p1" },
            currentLink = { link },
            send = { sent.add(it) },
            userConfigDir = { File(System.getProperty("java.io.tmpdir")) },
        )
        router.route("""{"type":"chat.cancel","runId":"r1"}""")
        val m = sent.poll(2, TimeUnit.SECONDS)!!
        assertEquals("error", m.type())
        assertEquals("link dead", m["message"]!!.jsonPrimitive.content)
        router.shutdown()
    }
}

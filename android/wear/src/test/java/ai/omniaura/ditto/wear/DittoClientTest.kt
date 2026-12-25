package ai.omniaura.ditto.wear

import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.toList
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okhttp3.mockwebserver.SocketPolicy
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [34])
class DittoClientTest {
    private val server = MockWebServer().apply { start() }
    private val tokens = mutableListOf<Boolean>()
    private val client = DittoClient(
        server.url("/").toString(),
        token = { force -> tokens += force; if (force) "fresh" else "cached" },
        retryDelayMs = 1,
    )

    @After fun stop() = server.shutdown()

    private fun queued() = server.enqueue(MockResponse().setBody("""{"type":"message","messageID":"turn-1"}"""))

    private fun events(vararg frames: Pair<String, String>) = MockResponse()
        .setHeader("Content-Type", "text/event-stream")
        .setBody(frames.joinToString("") { (event, data) -> "event: $event\ndata: $data\n\n" })

    private fun ask(to: Target = Target()) = runBlocking { withTimeout(10_000) { client.ask(to, "hi", "wear-1").toList() } }

    private fun problemOf(block: () -> Unit) = assertThrows(DittoException::class.java) { block() }.problem

    @Test fun `sends to the main thread and streams the reply`() {
        queued()
        server.enqueue(
            events(
                "stream.start" to """{"seq":1}""",
                "reasoning.content" to """{"seq":2,"data":"secret thoughts"}""",
                "chat.content" to """{"seq":3,"data":"Hello"}""",
                "chat.content" to """{"seq":4,"data":" Omar"}""",
                "stream.done" to """{"seq":5,"data":{"pairID":"pair-1"}}""",
            ),
        )
        assertEquals(listOf(Reply("Hello"), Reply("Hello Omar"), Reply("Hello Omar", "pair-1")), ask())
        val send = server.takeRequest()
        assertEquals("POST /api/v5/agents/main/chat/messages", "${send.method} ${send.path}")
        assertEquals("Bearer cached", send.getHeader("Authorization"))
        val body = JSONObject(send.body.readUtf8())
        assertEquals("wear-1", body.getString("clientMessageID"))
        assertEquals("hi", body.getString("content"))
        assertEquals("/api/v5/agents/chat/turns/turn-1/events?afterSeq=0", server.takeRequest().path)
    }

    @Test fun `resumes a cut stream without repeating text`() {
        queued()
        server.enqueue(events("chat.content" to """{"seq":7,"data":"One"}"""))
        server.enqueue(
            events(
                "chat.content" to """{"seq":7,"data":"One"}""",
                "chat.content" to """{"seq":8,"data":" two"}""",
                "stream.done" to """{"seq":9}""",
            ),
        )
        assertEquals("One two", ask().last().text)
        repeat(2) { server.takeRequest() }
        assertEquals("/api/v5/agents/chat/turns/turn-1/events?afterSeq=7", server.takeRequest().path)
    }

    @Test fun `shows only moderated text`() {
        queued()
        server.enqueue(
            events(
                "chat.content.pending" to """{"seq":1,"data":"unchecked"}""",
                "chat.content.approved" to """{"seq":2,"data":"fine"}""",
                "stream.done" to """{"seq":3}""",
            ),
        )
        assertEquals(listOf(Reply("fine")), ask())
    }

    @Test fun `uses the reply on the final event when nothing streamed`() {
        queued()
        server.enqueue(events("stream.done" to """{"seq":1,"data":"All at once"}"""))
        assertEquals(listOf(Reply("All at once")), ask())
    }

    @Test fun `refreshes the sign-in once`() {
        server.enqueue(MockResponse().setResponseCode(401))
        queued()
        server.enqueue(events("stream.done" to """{"seq":1}"""))
        ask()
        server.takeRequest()
        assertEquals("Bearer fresh", server.takeRequest().getHeader("Authorization"))
        assertEquals(listOf(false, true, false), tokens)
    }

    @Test fun `reports an ended session`() {
        repeat(2) { server.enqueue(MockResponse().setResponseCode(401)) }
        assertEquals(Problem.SESSION, problemOf { ask() })
    }

    @Test fun `reports missing credits`() {
        queued()
        server.enqueue(events("stream.error" to """{"seq":1,"code":"payment_required","error":"internal"}"""))
        assertEquals(Problem.CREDITS, problemOf { ask() })
    }

    @Test fun `retries a send with the same id, then reports being offline`() {
        repeat(4) { server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.DISCONNECT_AFTER_REQUEST)) }
        assertEquals(Problem.OFFLINE, problemOf { ask() })
        val ids = List(4) { JSONObject(server.takeRequest().body.readUtf8()).getString("clientMessageID") }
        assertEquals(setOf("wear-1"), ids.toSet())
    }

    @Test fun `gives up when a stream keeps ending without progress`() {
        queued()
        repeat(4) { server.enqueue(events()) }
        assertEquals(Problem.INTERRUPTED, problemOf { ask() })
    }

    @Test fun `closes an open stream when the listener leaves`() {
        queued()
        server.enqueue(
            events("chat.content" to """{"seq":1,"data":"Hi"}""")
                .setSocketPolicy(SocketPolicy.KEEP_OPEN)
                .removeHeader("Content-Length"),
        )
        // Without closing the call, this would wait for the 45 s read timeout.
        assertEquals("Hi", runBlocking { withTimeout(5_000) { client.ask(Target(), "hi", "wear-1").first().text } })
    }

    @Test fun `sends to an agent in a Space`() {
        queued()
        server.enqueue(events("stream.done" to """{"seq":1}"""))
        val agent = Agent("agent-1", "thread-1", "Code", Agent.Main.look)
        ask(Target(Space("app_1_owner", "Team"), agent))
        assertEquals("/api/v5/agents/thread-1/chat/messages?kg=app_1_owner", server.takeRequest().path)
    }

    @Test fun `asks for the agents of one Space`() {
        repeat(2) { server.enqueue(MockResponse().setBody("""{"agents":[]}""")) }
        runBlocking {
            client.agents(Space.Personal)
            assertEquals(listOf(Agent.Main), client.agents(Space("app_1_owner", "Team")))
        }
        assertEquals("/api/v5/chat-agents?ditto_agents_only=true", server.takeRequest().path)
        assertEquals("/api/v5/chat-agents?ditto_agents_only=true&kg=app_1_owner", server.takeRequest().path)
    }

    @Test fun `asks for what is waiting`() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse().setBody(
                when (request.path) {
                    "/api/v5/notifications?limit=50&includePending=true" ->
                        """{"items":[{"id":"n","type":"friend_request","title":"Sam","actionable":true}]}"""
                    "/api/v5/tool-approvals?limit=200" ->
                        """{"approvals":[{"status":"pending","toolName":"send_email","summary":"To Sam"}]}"""
                    else -> error(request.path!!)
                },
            )
        }
        assertEquals(
            Overview(listOf(Waiting("send_email", "To Sam"), Waiting("Sam", null))),
            runBlocking { client.overview() },
        )
    }

    @Test fun `an answer it cannot read is a failed request`() {
        server.enqueue(MockResponse().setBody("<html>"))
        server.enqueue(MockResponse().setBody("<html>"))
        val asked = assertThrows(DittoException::class.java) { runBlocking { client.ask(Target(), "hi", "id").collect() } }
        assertEquals(Problem.GENERIC, asked.problem)
        val listed = assertThrows(DittoException::class.java) { runBlocking { client.agents(Space.Personal) } }
        assertEquals(Problem.GENERIC, listed.problem)
    }

    private fun consent(status: String, notices: String): ConsentGap {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = MockResponse().setBody(
                when (request.path!!.substringBefore('?')) {
                    "/api/v2/terms-of-service" -> """{"id":7,"version":"3","content":""}"""
                    "/api/v2/users/u/tos-status" -> status
                    "/api/v5/user-acknowledgements" -> """{"acknowledgements":[$notices]}"""
                    else -> error(request.path!!)
                },
            )
        }
        return runBlocking { client.consentGap("u") }
    }

    @Test fun `finds what an account has yet to agree to`() {
        assertEquals(ConsentGap(null, ai = false), consent("""{"has_accepted":true,"tos_version":"3"}""", "{}"))
        assertEquals(ConsentGap(7, ai = false), consent("""{"has_accepted":true,"tos_version":"2"}""", "{}"))
        assertEquals(ConsentGap(7, ai = true), consent("""{"has_accepted":false}""", ""))
    }

    @Test fun `records the Terms before the AI notice`() {
        repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
        runBlocking { client.agree("u", ConsentGap(7, ai = true)) }
        val terms = server.takeRequest()
        assertEquals("/api/v2/terms-of-service/accept", terms.path)
        assertEquals(7, JSONObject(terms.body.readUtf8()).getInt("tosID"))
        val notice = server.takeRequest()
        assertEquals("PUT /api/v5/user-acknowledgements", "${notice.method} ${notice.path}")
        // The version the phone app and the backend's consent gate look for.
        val source = java.io.File("../../src/api/aiDataConsentPolicy.ts").readText()
        val version = Regex("AI_DATA_CONSENT_VERSION = \"(.+)\"").find(source)!!.groupValues[1]
        assertEquals(
            "ai-data-sharing-consent:$version",
            JSONObject(notice.body.readUtf8()).getString("acknowledgementKey"),
        )
    }

    @Test fun `files reports`() {
        repeat(2) { server.enqueue(MockResponse().setBody("{}")) }
        val to = Target(Space("app_1_o", "Team"))
        runBlocking {
            client.report("u", Reportable.Answer(to, "p"), ReportReason.HARMFUL)
            client.report("u", Reportable.Call(to, "Something bad"), ReportReason.OTHER)
        }
        val answer = server.takeRequest()
        assertEquals("/api/v4/users/u/pairs/p/feedback?kg=app_1_o", answer.path)
        assertEquals("[FLAG] Reason: harmful", JSONObject(answer.body.readUtf8()).getString("comment"))
        val call = server.takeRequest()
        assertEquals("/api/v4/users/u/feedback-reports", call.path)
        assertEquals(true, "Something bad" in JSONObject(call.body.readUtf8()).getString("summary"))
    }

    @Test fun `reads a saved reply aloud`() {
        server.enqueue(MockResponse().setHeader("Content-Type", "audio/mpeg").setBody("sound"))
        var heard = ""
        runBlocking { client.readAloud("user-1", "pair-1") { heard = it.body!!.string() } }
        assertEquals("sound", heard)
        assertEquals("/api/v3/users/user-1/conversations/pair-1/response/readaloud", server.takeRequest().path)
    }
}

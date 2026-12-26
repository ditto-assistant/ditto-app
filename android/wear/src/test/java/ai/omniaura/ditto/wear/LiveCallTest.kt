package ai.omniaura.ditto.wear

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.Base64
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Calls against a local server that speaks the backend's realtime messages. */
@RunWith(RobolectricTestRunner::class)
@Config(application = android.app.Application::class, sdk = [34])
class LiveCallTest {
    private class FakeAudio : CallAudio {
        override val speaking = MutableStateFlow(false)
        override val level = MutableStateFlow(0f)
        @Volatile override var muted = false
        val played = LinkedBlockingQueue<ByteArray>()
        @Volatile var running = false
        @Volatile var hushes = 0
        lateinit var say: (ByteArray) -> Unit
        lateinit var fail: () -> Unit
        override fun start(onSound: (ByteArray) -> Unit, onLost: () -> Unit, onFailed: () -> Unit) {
            fail = onFailed
            running = true
            say = onSound
        }
        override fun play(sound: ByteArray) { played += sound }
        override fun hush() { hushes++ }
        override fun stop() { running = false }
    }

    private inner class ServerSide : WebSocketListener() {
        val received = LinkedBlockingQueue<JSONObject>()
        val opened = LinkedBlockingQueue<WebSocket>()
        override fun onOpen(webSocket: WebSocket, response: Response) { opened += webSocket }
        override fun onMessage(webSocket: WebSocket, text: String) { received += JSONObject(text) }
        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) { webSocket.close(1000, null) }
        fun socket(): WebSocket = opened.poll(5, TimeUnit.SECONDS)!!
        fun next(): JSONObject = received.poll(5, TimeUnit.SECONDS)!!
    }

    private val server = MockWebServer().apply { start() }
    private val audio = FakeAudio()
    private val main = Executors.newSingleThreadExecutor().asCoroutineDispatcher()
    private val scope = CoroutineScope(main)
    private val gtm = Agent("a1", "thread-1", "GTM", Agent.Main.look)
    private val asked = LinkedBlockingQueue<Triple<Target, String, String>>()
    private val answers = ArrayDeque<Flow<Reply>>()
    private val tokens = mutableListOf<Boolean>()
    private val call = LiveCall(
        server.url("/").toString(),
        token = { force -> tokens += force; "token" },
        audio = audio,
        actions = CallActions(
            agents = { listOf(Agent.Main, gtm) },
            ask = { to, text, id -> asked += Triple(to, text, id); answers.removeFirst() },
            replyCapMs = 200,
        ),
        scope = scope,
        clock = { 42 },
        language = { "en" },
        retryDelayMs = 1,
    )

    @After fun stop() {
        on { if (call.state.value != null) call.hangUp() }
        scope.cancel()
        main.close()
        server.shutdown()
    }

    private fun <T> on(block: () -> T): T = runBlocking { withContext(main) { block() } }

    private fun waitFor(what: (CallState?) -> Boolean): CallState? =
        runBlocking { withTimeout(5_000) { call.state.first(what) } }

    private fun answer() = ServerSide().also { server.enqueue(MockResponse().withWebSocketUpgrade(it)) }

    private fun WebSocket.start(extra: String = "") = send("""{"type":"session_started","resumeToken":"r1"$extra}""")

    private fun connected(to: Target = Target()): Pair<ServerSide, WebSocket> {
        val side = answer()
        on { call.start(to) }
        val socket = side.socket()
        socket.start()
        waitFor { it?.phase == CallPhase.LISTENING }
        val context = side.next()
        assertEquals("client_context", context.getString("type"))
        assertEquals(to.agent.id, context.getString("activeAgentId"))
        return side to socket
    }

    @Test fun `calls the chosen agent in its Space`() {
        val agent = Agent("a1", "thread-1", "Code", Agent.Main.look)
        connected(Target(Space("app_1_o", "Team"), agent))
        val request = server.takeRequest()
        val url = request.requestUrl!!
        assertEquals("/api/v2/realtime/ws", url.encodedPath)
        assertEquals("thread-1", url.queryParameter("session_id"))
        assertEquals("app_1_o", url.queryParameter("kg"))
        assertEquals("en", url.queryParameter("languages"))
        assertEquals("Bearer token", request.getHeader("Authorization"))
        assertEquals(42L, call.state.value?.startedAt)
    }

    @Test fun `carries sound both ways`() {
        val (side, socket) = connected()
        audio.say(byteArrayOf(1, 2, 3, 4))
        val sent = side.next()
        assertEquals("audio", sent.getString("type"))
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), Base64.getDecoder().decode(sent.getString("data")))
        socket.send("""{"type":"audio","data":"${Base64.getEncoder().encodeToString(byteArrayOf(5, 6))}"}""")
        assertArrayEquals(byteArrayOf(5, 6), audio.played.poll(5, TimeUnit.SECONDS))
    }

    @Test fun `follows who is speaking and stops when interrupted`() {
        val (_, socket) = connected()
        audio.speaking.value = true
        waitFor { it?.phase == CallPhase.SPEAKING }
        socket.send("""{"type":"transcript","role":"model","text":"Good"}""")
        socket.send("""{"type":"transcript","role":"model","text":" morning"}""")
        waitFor { it?.caption == "Good morning" && !it.captionIsMine }
        socket.send("""{"type":"interrupt"}""")
        socket.send("""{"type":"transcript","role":"user","text":"Wait"}""")
        waitFor { it?.caption == "Wait" && it.captionIsMine }
        assertEquals(1, audio.hushes)
    }

    @Test fun `shows a step that needs a yes and sends the answer`() {
        val (side, socket) = connected()
        socket.send("""{"type":"user_approval_request","id":"p1","name":"send_email","approvalAction":"Send an email","approvalTarget":"To Sam"}""")
        assertEquals(CallApproval("p1", "Send an email", "To Sam"), waitFor { it?.approval != null }?.approval)
        on { call.answerApproval(true) }
        val sent = side.next()
        assertEquals("user_approval_response", sent.getString("type"))
        assertEquals("p1", sent.getString("id"))
        assertTrue(sent.getBoolean("approved"))
        assertEquals(null, call.state.value?.approval)
    }

    @Test fun `resumes a dropped call`() {
        val (_, socket) = connected()
        server.takeRequest()
        val again = answer()
        socket.close(1011, "restarting")
        waitFor { it?.phase == CallPhase.RECONNECTING }
        again.socket().start(""","resumed":true""")
        waitFor { it?.phase == CallPhase.LISTENING }
        assertEquals("r1", server.takeRequest().requestUrl!!.queryParameter("resume_token"))
        assertTrue(audio.running)
    }

    @Test fun `ends when the server cannot pick the call up again`() {
        val (_, socket) = connected()
        val again = answer()
        socket.close(1011, "restarting")
        again.socket().start(""","resumed":false""")
        waitFor { it == null }
        assertEquals(Problem.INTERRUPTED, call.problem.value)
        assertFalse(audio.running)
    }

    @Test fun `gives up after repeated failures`() {
        repeat(6) { server.enqueue(MockResponse().setResponseCode(503)) }
        on { call.start(Target()) }
        waitFor { it == null }
        assertEquals(Problem.INTERRUPTED, call.problem.value)
        assertEquals(6, server.requestCount)
    }

    @Test fun `a rejected sign-in is refreshed`() {
        repeat(2) { server.enqueue(MockResponse().setResponseCode(401)) }
        val side = answer()
        on { call.start(Target()) }
        side.socket().start()
        waitFor { it?.phase == CallPhase.LISTENING }
        assertTrue(tokens.contains(true))
    }

    @Test fun `reports missing credits`() {
        val (_, socket) = connected()
        socket.send("""{"type":"error","code":"payment_required","message":"internal"}""")
        waitFor { it == null }
        assertEquals(Problem.CREDITS, call.problem.value)
    }

    @Test fun `ends when the watch's sound stops working`() {
        connected()
        audio.fail()
        waitFor { it == null }
        assertFalse(audio.running)
        assertEquals(Problem.GENERIC, call.problem.value)
    }

    @Test fun `skips a message it cannot read`() {
        val (_, socket) = connected()
        socket.send("not json")
        socket.send("""{"type":"error","code":"payment_required"}""")
        waitFor { it == null }
        assertEquals(Problem.CREDITS, call.problem.value)
    }

    @Test fun `hanging up lets the server save the call`() {
        val (side, socket) = connected()
        on { call.hangUp() }
        assertEquals(null, call.state.value)
        assertFalse(audio.running)
        assertEquals("stop_session", side.next().getString("type"))
        // Still open: the server closes it once the call is saved.
        assertTrue(socket.send("""{"type":"session_ended"}"""))
        assertEquals(null, call.problem.value)
    }

    @Test fun `mutes the microphone`() {
        connected()
        on { call.toggleMute() }
        assertTrue(audio.muted && call.state.value!!.muted)
        on { call.toggleMute() }
        assertFalse(audio.muted || call.state.value!!.muted)
    }

    private fun WebSocket.prompt(agentId: String?) = send(
        """{"type":"client_action","id":"c1","action":{"kind":"prompt_agent","agentId":${agentId?.let { "\"$it\"" }},"text":"How are the leads?","awaitReply":true}}""",
    )

    @Test fun `messages another agent and hands back its answer`() {
        val (side, socket) = connected()
        answers += flowOf(Reply("Three"), Reply("Three new leads", "p"))
        socket.prompt("a1")
        val result = side.next()
        assertEquals(Triple(Target(agent = gtm), "How are the leads?", "wear-live-c1"), asked.poll())
        assertEquals("client_action_result", result.getString("type"))
        assertEquals("c1", result.getString("id"))
        assertTrue(result.getBoolean("ok"))
        assertEquals("Three new leads", result.getString("reply"))
    }

    @Test fun `a message without an agent goes to the one on the call`() {
        val (side, socket) = connected(Target(agent = gtm))
        answers += flowOf(Reply("ok"))
        socket.prompt(null)
        side.next()
        assertEquals(gtm, asked.poll()!!.first.agent)
    }

    @Test fun `a slow agent keeps working after the watch stops waiting`() {
        val (side, socket) = connected()
        answers += flow { awaitCancellation() }
        socket.prompt("a1")
        val result = side.next()
        assertTrue(result.getBoolean("ok"))
        assertTrue(result.isNull("reply"))
    }

    @Test fun `says when a message was not sent`() {
        val (side, socket) = connected()
        socket.prompt("gone")
        assertEquals("unknown_agent", side.next().getString("error"))
        answers += flow { throw DittoException(Problem.OFFLINE) }
        socket.prompt("a1")
        val result = side.next()
        assertFalse(result.getBoolean("ok"))
        assertEquals("send_failed", result.getString("error"))
    }

    @Test fun `refuses to open app screens`() {
        val (side, socket) = connected()
        socket.send("""{"type":"client_action","id":"c1","action":{"kind":"navigate","destination":"settings"}}""")
        assertEquals("unsupported", side.next().getString("error"))
    }
}

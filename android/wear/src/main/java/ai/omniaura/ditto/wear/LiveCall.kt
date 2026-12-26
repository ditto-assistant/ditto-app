package ai.omniaura.ditto.wear

import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.random.Random

enum class CallPhase { CONNECTING, LISTENING, SPEAKING, WORKING, RECONNECTING }

/** A step Ditto may only take once the person says yes. */
data class CallApproval(val id: String, val what: String, val detail: String?)

data class CallState(
    val to: Target,
    val phase: CallPhase = CallPhase.CONNECTING,
    val muted: Boolean = false,
    /** The last thing either side said. */
    val caption: String = "",
    val captionIsMine: Boolean = false,
    val approval: CallApproval? = null,
    /** Elapsed-realtime start of the conversation, once connected. */
    val startedAt: Long? = null,
)

/** The microphone and speaker of a call. Sound is 16-bit mono PCM: 16 kHz in, 24 kHz out. */
interface CallAudio {
    /** True while Ditto can be heard. */
    val speaking: StateFlow<Boolean>
    /** Loudness of whoever is talking, 0 to 1. */
    val level: StateFlow<Float>
    var muted: Boolean

    /** [onLost] means another app took the microphone; [onFailed], that sound stopped working. */
    fun start(onSound: (ByteArray) -> Unit, onLost: () -> Unit, onFailed: () -> Unit)
    fun play(sound: ByteArray)
    /** Drops everything not yet heard. */
    fun hush()
    fun stop()
}

/**
 * A Live Mode call: the same `/api/v2/realtime/ws` session the phone app opens
 * (see LiveModeContext.tsx). The server decides when the person has finished
 * speaking and when they interrupted.
 *
 * Runs on one thread: [scope] must use the main dispatcher.
 */
class LiveCall(
    baseUrl: String,
    private val token: suspend (forceRefresh: Boolean) -> String?,
    private val audio: CallAudio,
    private val actions: CallActions,
    private val scope: CoroutineScope,
    private val clock: () -> Long,
    private val language: () -> String = { "" },
    http: OkHttpClient = OkHttpClient(),
    private val retryDelayMs: Long = 250,
) {
    private val base = baseUrl.toHttpUrl()
    private val http = http.newBuilder()
        .readTimeout(0, TimeUnit.SECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private val _state = MutableStateFlow<CallState?>(null)
    /** Null when there is no call. */
    val state: StateFlow<CallState?> = _state.asStateFlow()

    private val _ended = MutableStateFlow<Problem?>(null)
    /** Why the last call failed, until [clearProblem] or the next call. */
    val problem: StateFlow<Problem?> = _ended.asStateFlow()

    private val _over = MutableStateFlow<Reportable.Call?>(null)
    /** The last call, once it has ended, if the agent said anything. Until [clearOver] or the next call. */
    val over: StateFlow<Reportable.Call?> = _over.asStateFlow()

    val level: StateFlow<Float> get() = audio.level

    private var socket: WebSocket? = null
    private var connecting: Job? = null
    private var following: Job? = null
    private var acting = SupervisorJob()
    private var established = false
    private var lastWords = ""
    private var resumeToken = ""
    private var attempts = 0
    private var working = false
    private var recoveryId: String? = null

    /** The microphone permission must already be granted. */
    fun start(to: Target) {
        if (_state.value != null) return
        _ended.value = null
        _over.value = null
        lastWords = ""
        established = false
        resumeToken = ""
        attempts = 0
        working = false
        recoveryId = null
        _state.value = CallState(to)
        audio.muted = false
        try {
            audio.start(
                ::sendSound,
                onLost = { scope.launch { setMuted(true) } },
                onFailed = { scope.launch { if (_state.value != null) finish(Problem.GENERIC) } },
            )
        } catch (e: Exception) {
            Log.w(TAG, "Call audio failed to start: ${e.javaClass.simpleName}")
            finish(Problem.GENERIC)
            return
        }
        following = scope.launch { audio.speaking.collect { refreshPhase() } }
        connect(reconnect = false)
    }

    fun toggleMute() = setMuted(!audio.muted)

    private fun setMuted(muted: Boolean) {
        val now = _state.value ?: return
        val recovery = recoveryId
        if (!muted && recovery != null) {
            // After the voice service restarts, the server waits for the person
            // to speak on purpose instead of hearing half a sentence.
            if (now.phase == CallPhase.RECONNECTING) return
            send(JSONObject().put("type", "recovery_input_ready").put("id", recovery))
            recoveryId = null
        }
        audio.muted = muted
        _state.update { it?.copy(muted = muted) }
    }

    fun answerApproval(approved: Boolean) {
        val approval = _state.value?.approval ?: return
        send(
            JSONObject().put("type", "user_approval_response").put("id", approval.id).put("approved", approved),
        )
        _state.update { it?.copy(approval = null) }
    }

    fun hangUp() {
        val ending = socket
        if (ending != null && established) {
            ending.send("""{"type":"stop_session"}""")
            // The server saves the call before it closes, so give it that long.
            scope.launch {
                delay(STOP_TIMEOUT_MS)
                ending.close(NORMAL_CLOSE, null)
            }
            socket = null
        }
        finish(null)
    }

    fun clearProblem() {
        _ended.value = null
    }

    fun clearOver() {
        _over.value = null
    }

    private fun finish(problem: Problem?) {
        connecting?.cancel()
        following?.cancel()
        // Nothing more is sent for a call that is over.
        acting.cancel()
        acting = SupervisorJob()
        socket?.cancel()
        socket = null
        audio.stop()
        _ended.value = problem
        _over.value = _state.value?.takeIf { lastWords.isNotEmpty() }?.let { Reportable.Call(it.to, lastWords) }
        _state.value = null
    }

    private fun connect(reconnect: Boolean) {
        val to = _state.value?.to ?: return
        connecting?.cancel()
        connecting = scope.launch {
            if (reconnect) {
                if (attempts >= MAX_RECONNECTS) return@launch finish(Problem.INTERRUPTED)
                val wait = retryDelayMs shl attempts++
                delay(wait + Random.nextLong(wait / 2 + 1))
            }
            val bearer = try {
                token(reconnect && attempts > 1)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                return@launch connect(reconnect = true)
            } ?: return@launch finish(Problem.SESSION)
            val url = base.newBuilder()
                .addPathSegments("api/v2/realtime/ws")
                .addQueryParameter("session_id", to.agent.threadId)
                .addQueryParameter("platform", "android")
                .addQueryParameter("app_version", BuildConfig.VERSION_NAME)
                .apply {
                    to.space.kgId?.let { addQueryParameter("kg", it) }
                    language().takeIf { it.isNotEmpty() }?.let { addQueryParameter("languages", it) }
                    if (reconnect && resumeToken.isNotEmpty()) addQueryParameter("resume_token", resumeToken)
                }
                .build()
            val request = Request.Builder().url(url).header("Authorization", "Bearer $bearer").build()
            socket = http.newWebSocket(request, Listener(reconnect))
        }
    }

    private inner class Listener(private val reconnect: Boolean) : WebSocketListener() {
        // Socket callbacks arrive on OkHttp's thread, in order. Posting each one
        // to the scope keeps that order and drops those of a replaced socket.
        private fun onCurrent(webSocket: WebSocket, block: () -> Unit) {
            scope.launch { if (webSocket === socket) block() }
        }

        override fun onMessage(webSocket: WebSocket, text: String) = onCurrent(webSocket) {
            try {
                handle(JSONObject(text), reconnect)
            } catch (e: JSONException) {
                Log.w(TAG, "Unreadable call message")
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            webSocket.close(NORMAL_CLOSE, null)
            onCurrent(webSocket) { dropped(null) }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val status = response?.code
            onCurrent(webSocket) { dropped(status) }
        }
    }

    private fun dropped(status: Int?) {
        socket = null
        when {
            status == 402 -> finish(Problem.CREDITS)
            // A 401 gets a refreshed sign-in on the next try.
            status != null && status in 400..499 && status != 401 -> finish(Problem.GENERIC)
            established && resumeToken.isEmpty() -> finish(Problem.INTERRUPTED)
            else -> {
                audio.hush()
                setPhase(if (established) CallPhase.RECONNECTING else CallPhase.CONNECTING)
                connect(reconnect = true)
            }
        }
    }

    private fun handle(message: JSONObject, reconnect: Boolean) {
        when (message.optString("type")) {
            "session_started" -> {
                if (reconnect && resumeToken.isNotEmpty() && !message.optBoolean("resumed")) {
                    return finish(Problem.INTERRUPTED)
                }
                message.optString("resumeToken").takeIf { it.isNotEmpty() }?.let { resumeToken = it }
                established = true
                attempts = 0
                _state.update { it?.copy(startedAt = it.startedAt ?: clock()) }
                setPhase(CallPhase.LISTENING)
                shareContext()
                message.optString("audioRecoveryId").takeIf { it.isNotEmpty() }?.let {
                    recovering(it, message.optString("recoveryStatus"))
                }
            }
            "session_resumption_ready" ->
                message.optString("resumeToken").takeIf { it.isNotEmpty() }?.let { resumeToken = it }
            "provider_recovery" ->
                if (message.optString("contextMode") == "native_context") {
                    recovering(message.optString("id"), message.optString("status"))
                }
            "audio" -> {
                working = false
                audio.play(android.util.Base64.decode(message.optString("data"), android.util.Base64.DEFAULT))
            }
            "transcript" -> caption(message.optString("role") == "user", message.optString("text"))
            "interrupt" -> {
                working = false
                audio.hush()
                refreshPhase()
            }
            "tool_call" -> {
                working = true
                refreshPhase()
            }
            "tool_result", "user_approval_resolved" -> {
                val id = message.optString("id")
                _state.update { if (it?.approval?.id == id) it.copy(approval = null) else it }
            }
            "user_approval_request" -> {
                val action = message.optString("approvalAction")
                _state.update {
                    it?.copy(
                        approval = CallApproval(
                            id = message.optString("id"),
                            what = action.ifEmpty { message.optString("name").replace('_', ' ') },
                            // Without a server summary, show the exact request
                            // so nobody approves something they can't see.
                            detail = message.optString("approvalTarget").ifEmpty {
                                message.optJSONObject("args")?.takeIf { args -> args.length() > 0 }?.toString(1)
                            },
                        ),
                    )
                }
            }
            // These control a Mac, which a watch can't do.
            "client_tool_call" -> send(
                JSONObject().put("type", "client_tool_result").put("id", message.optString("id"))
                    .put("ok", false).put("error", "Not available on a watch."),
            )
            "client_action" -> {
                val on = _state.value?.to ?: return
                // The result belongs to the connection that asked.
                val asker = socket
                scope.launch(acting) {
                    asker?.send(actions.run(on, message.optString("id"), message.optJSONObject("action")).toString())
                }
            }
            "session_ended" -> finish(null)
            "resume_unavailable" -> finish(Problem.INTERRUPTED)
            "error" -> {
                val code = message.optString("code")
                Log.w(TAG, "Call refused: code=$code ref=${message.optString("ref")}")
                finish(if (code in ReplyReader.CREDIT_CODES) Problem.CREDITS else Problem.GENERIC)
            }
        }
    }

    /** Tells the server who "it" and "this agent" are. */
    private fun shareContext() {
        val agent = _state.value?.to?.agent ?: return
        send(
            JSONObject().put("type", "client_context").put("route", "/watch").put("surface", "watch")
                .put("activeAgentId", agent.id).put("activeThreadId", agent.threadId)
                .put("destinations", JSONArray()),
        )
    }

    private fun recovering(id: String, status: String) {
        if (id.isEmpty()) return
        recoveryId = id
        audio.muted = true
        audio.hush()
        _state.update {
            it?.copy(
                muted = true,
                phase = if (status == "reconnecting") CallPhase.RECONNECTING else CallPhase.LISTENING,
            )
        }
    }

    private fun caption(mine: Boolean, text: String) {
        if (text.isBlank()) return
        _state.update {
            when {
                it == null -> null
                // Speech arrives a few words at a time.
                it.captionIsMine == mine -> it.copy(caption = (it.caption + text).takeLast(MAX_CAPTION))
                else -> it.copy(caption = text.trimStart(), captionIsMine = mine)
            }
        }
        if (!mine) _state.value?.let { lastWords = it.caption.trim() }
    }

    private fun refreshPhase() {
        val phase = _state.value?.phase ?: return
        if (phase == CallPhase.CONNECTING || phase == CallPhase.RECONNECTING) return
        setPhase(
            when {
                audio.speaking.value -> CallPhase.SPEAKING
                working -> CallPhase.WORKING
                else -> CallPhase.LISTENING
            },
        )
    }

    private fun setPhase(phase: CallPhase) = _state.update { it?.copy(phase = phase) }

    private fun send(message: JSONObject) {
        socket?.send(message.toString())
    }

    /** Called on the microphone thread. */
    private fun sendSound(sound: ByteArray) {
        scope.launch {
            val open = socket ?: return@launch
            // Sound from before the link recovered would only add delay.
            if (!established || open.queueSize() > MAX_QUEUED_BYTES) return@launch
            val data = android.util.Base64.encodeToString(sound, android.util.Base64.NO_WRAP)
            open.send("""{"type":"audio","data":"$data"}""")
        }
    }

    private companion object {
        const val TAG = "DittoWear"
        const val MAX_RECONNECTS = 5
        const val NORMAL_CLOSE = 1000
        const val STOP_TIMEOUT_MS = 60_000L
        const val MAX_QUEUED_BYTES = 256 * 1024L
        const val MAX_CAPTION = 400
    }
}

package ai.omniaura.ditto.wear

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.util.concurrent.TimeUnit

enum class Problem { OFFLINE, SESSION, CREDITS, INTERRUPTED, GENERIC }

/** Carries only a [Problem]: raw server text is never shown on the watch. */
class DittoException(val problem: Problem, cause: Throwable? = null) : IOException(problem.name, cause)

/** The reply so far. [pairId] arrives with the end of the turn and names the saved reply. */
data class Reply(val text: String, val pairId: String? = null)

/**
 * Talks to the same threads as the phone and web apps:
 * `POST /api/v5/agents/{thread}/chat/messages` queues the message, then
 * `GET /api/v5/agents/chat/turns/{id}/events` streams the reply.
 */
class DittoClient(
    baseUrl: String,
    private val token: suspend (forceRefresh: Boolean) -> String?,
    private val http: OkHttpClient = OkHttpClient.Builder()
        // The server sends a keepalive every 15 s, so 45 s of silence is a dead link.
        .readTimeout(45, TimeUnit.SECONDS)
        .build(),
    private val retryDelayMs: Long = 1_000,
) {
    private val base = baseUrl.toHttpUrl()

    /** The Spaces this account can chat in, its own first. */
    suspend fun spaces(): List<Space> = withContext(Dispatchers.IO) {
        parsed { parseSpaces(get(base.newBuilder().addPathSegments("api/v5/knowledge-graphs").build())) }
    }

    /** The agents in [space], Main Agent first. */
    suspend fun agents(space: Space): List<Agent> = withContext(Dispatchers.IO) {
        val url = base.newBuilder()
            .addPathSegments("api/v5/chat-agents")
            .addQueryParameter("ditto_agents_only", "true")
            .apply { space.kgId?.let { addQueryParameter("kg", it) } }
            .build()
        parsed { parseAgents(get(url)) }
    }

    /** What is waiting on this account, across its Spaces. */
    suspend fun overview(): Overview = withContext(Dispatchers.IO) {
        val inbox = base.newBuilder()
            .addPathSegments("api/v5/notifications")
            .addQueryParameter("limit", "50")
            .addQueryParameter("includePending", "true")
            .build()
        val approvals = base.newBuilder()
            .addPathSegments("api/v5/tool-approvals")
            .addQueryParameter("limit", "200")
            .build()
        val rows = async { get(inbox) }
        val held = async { get(approvals) }
        parsed { parseOverview(rows.await(), held.await()) }
    }

    private inline fun <T> parsed(parse: () -> T): T = try {
        parse()
    } catch (e: JSONException) {
        throw DittoException(Problem.GENERIC, e)
    }

    /** What this account has yet to agree to, from the record the phone and web apps keep. */
    suspend fun consentGap(userId: String): ConsentGap = withContext(Dispatchers.IO) {
        val terms = async { get(path("api/v2/terms-of-service").build()) }
        val status = async {
            get(path("api/v2/users").addPathSegment(userId).addPathSegment("tos-status").build())
        }
        val notices = async {
            get(path("api/v5/user-acknowledgements").addQueryParameter("key", AI_CONSENT_KEY).build())
        }
        parsed {
            val current = JSONObject(terms.await())
            val accepted = JSONObject(status.await()).let {
                it.optBoolean("has_accepted") && it.text("tos_version") == current.getString("version")
            }
            ConsentGap(
                termsId = if (accepted) null else current.getLong("id"),
                ai = JSONObject(notices.await()).getJSONArray("acknowledgements").length() == 0,
            )
        }
    }

    /** Records the same agreement as recordConsent.ts: the Terms first, then the AI notice. */
    suspend fun agree(userId: String, gap: ConsentGap) = withContext(Dispatchers.IO) {
        if (gap.termsId != null) {
            val body = JSONObject().put("userID", userId).put("tosID", gap.termsId).put("ageAcknowledged", true)
            post(path("api/v2/terms-of-service/accept").build(), body)
        }
        if (gap.ai) {
            val metadata = JSONObject()
                .put("surface", "post_tos").put("passive", false)
                .put("copyVersion", AI_CONSENT_VERSION).put("version", AI_CONSENT_VERSION)
                .put("requirement", "app_store_ai_data_sharing_consent")
                .put("acceptedAt", Instant.now().toString())
                .put("privacyPolicyUrl", "https://heyditto.ai/privacy")
            val body = JSONObject().put("acknowledgementKey", AI_CONSENT_KEY).put("metadata", metadata)
            post(path("api/v5/user-acknowledgements").build(), body, method = "PUT")
        }
    }

    /** Files a report where the phone app's Report files it, so the team sees both together. */
    suspend fun report(userId: String, what: Reportable, reason: ReportReason) = withContext(Dispatchers.IO) {
        val user = path("api/v4/users").addPathSegment(userId)
        when (what) {
            is Reportable.Answer -> post(
                user.addPathSegment("pairs").addPathSegment(what.pairId).addPathSegment("feedback")
                    .addQueryParameter("kg", what.to.space.kgId.orEmpty()).build(),
                JSONObject().put("feedbackType", "dislike").put("comment", "[FLAG] Reason: ${reason.value}"),
            )
            is Reportable.Call -> post(
                user.addPathSegment("feedback-reports").build(),
                JSONObject()
                    .put("category", "other")
                    .put("title", "[FLAG] Live call on a watch: ${reason.value}")
                    .put("summary", "Reported after a live call. The agent's last words: ${what.lastWords}")
                    .put("sessionID", what.to.agent.threadId),
            )
        }
    }

    private fun path(path: String) = base.newBuilder().addPathSegments(path)

    private suspend fun post(url: HttpUrl, body: JSONObject, method: String = "POST") {
        fetch(Request.Builder().url(url).method(method, body.toString().toRequestBody(JSON)))
    }

    private suspend fun get(url: HttpUrl): String = fetch(Request.Builder().url(url))

    private suspend fun fetch(request: Request.Builder): String = try {
        execute(request) { it.body!!.string() }
    } catch (e: DittoException) {
        throw e
    } catch (e: IOException) {
        currentCoroutineContext().ensureActive()
        throw DittoException(Problem.OFFLINE, e)
    }

    /**
     * Opens Ditto's own reading of a saved reply and hands [read] the response:
     * an `audio/mpeg` stream the first time, JSON with a `url` once it is cached.
     */
    suspend fun readAloud(userId: String, pairId: String, read: suspend (Response) -> Unit) =
        withContext(Dispatchers.IO) {
            val url = base.newBuilder()
                .addPathSegments("api/v3/users")
                .addPathSegment(userId)
                .addPathSegment("conversations")
                .addPathSegment(pairId)
                .addPathSegments("response/readaloud")
                .build()
            execute(Request.Builder().url(url), read)
        }

    /**
     * Sends [text] to [to] and emits the reply so far each time it grows.
     * [clientMessageId] makes a retried send safe: the server keeps one message per id.
     */
    fun ask(to: Target, text: String, clientMessageId: String): Flow<Reply> = flow {
        val turnId = send(to, text, clientMessageId)
        val reply = ReplyReader()
        var attemptsLeft = MAX_RECONNECTS
        while (true) {
            val before = reply.lastSeq
            var linkError: IOException? = null
            try {
                stream(turnId, reply.lastSeq) { event, data ->
                    if (reply.accept(event, data)) emit(Reply(reply.text, reply.pairId))
                }
            } catch (e: DittoException) {
                throw e
            } catch (e: IOException) {
                currentCoroutineContext().ensureActive()
                linkError = e
            }
            if (reply.done) return@flow
            // The server may close the stream mid-answer during a deploy. Resume
            // after the last event we have, and give up only without progress.
            if (reply.lastSeq > before) attemptsLeft = MAX_RECONNECTS
            if (attemptsLeft-- == 0) throw DittoException(Problem.INTERRUPTED, linkError)
            delay(retryDelayMs)
        }
    }.catch { throw if (it is JSONException) DittoException(Problem.GENERIC, it) else it }.flowOn(Dispatchers.IO)

    private suspend fun send(to: Target, text: String, clientMessageId: String): String {
        val url = base.newBuilder()
            .addPathSegments("api/v5/agents")
            .addPathSegment(to.agent.threadId)
            .addPathSegments("chat/messages")
            .apply { to.space.kgId?.let { addQueryParameter("kg", it) } }
            .build()
        val body = JSONObject()
            .put("clientMessageID", clientMessageId)
            .put("content", text)
            .toString()
            .toRequestBody(JSON)
        var attemptsLeft = MAX_RECONNECTS
        while (true) {
            try {
                return execute(Request.Builder().url(url).post(body)) {
                    JSONObject(it.body!!.string()).getString("messageID")
                }
            } catch (e: DittoException) {
                throw e
            } catch (e: IOException) {
                currentCoroutineContext().ensureActive()
                if (attemptsLeft-- == 0) throw DittoException(Problem.OFFLINE, e)
                delay(retryDelayMs)
            }
        }
    }

    private suspend fun stream(turnId: String, afterSeq: Long, onEvent: suspend (String, String) -> Unit) {
        val url = base.newBuilder()
            .addPathSegments("api/v5/agents/chat/turns")
            .addPathSegment(turnId)
            .addPathSegment("events")
            .addQueryParameter("afterSeq", afterSeq.toString())
            .build()
        execute(Request.Builder().url(url).header("Accept", "text/event-stream")) { response ->
            val source = response.body!!.source()
            var event = ""
            val data = StringBuilder()
            while (true) {
                val line = source.readUtf8Line() ?: break
                when {
                    line.isEmpty() -> {
                        if (data.isNotEmpty()) onEvent(event, data.toString())
                        event = ""
                        data.clear()
                    }
                    line.startsWith("event:") -> event = line.substring(6).trim()
                    line.startsWith("data:") -> data.append(line.substring(5).trim())
                }
            }
        }
    }

    /** Runs the request, refreshing the sign-in once if the server rejects it. */
    private suspend fun <T> execute(request: Request.Builder, read: suspend (Response) -> T): T {
        val stale = token(false) ?: throw DittoException(Problem.SESSION)
        return attempt(request, stale, read) {
            val fresh = token(true) ?: throw DittoException(Problem.SESSION)
            attempt(request, fresh, read) { throw DittoException(Problem.SESSION) }
        }
    }

    private suspend fun <T> attempt(
        request: Request.Builder,
        bearer: String,
        read: suspend (Response) -> T,
        onUnauthorized: suspend () -> T,
    ): T {
        val call = http.newCall(
            request
                .header("Authorization", "Bearer $bearer")
                .header("X-Platform", "android")
                .header("X-App-Version", BuildConfig.VERSION_NAME)
                .build(),
        )
        val unauthorized = Any()
        val result: Any? = coroutineScope {
            // OkHttp blocks its thread, so coroutine cancellation alone would
            // leave the stream open until the server next writes.
            val canceller = launch {
                try {
                    awaitCancellation()
                } finally {
                    call.cancel()
                }
            }
            try {
                call.execute().use { response ->
                    when {
                        response.isSuccessful -> read(response)
                        response.code == 401 -> unauthorized
                        response.code == 402 -> throw DittoException(Problem.CREDITS)
                        response.code >= 500 -> throw IOException("HTTP ${response.code}")
                        else -> throw DittoException(Problem.GENERIC)
                    }
                }
            } finally {
                canceller.cancel()
            }
        }
        @Suppress("UNCHECKED_CAST")
        return if (result === unauthorized) onUnauthorized() else result as T
    }

    private companion object {
        const val MAX_RECONNECTS = 3
        val JSON = "application/json".toMediaType()

        /** Must match AI_DATA_CONSENT_VERSION in src/api/aiDataConsentPolicy.ts. */
        const val AI_CONSENT_VERSION = "2026-05-apple-ai-data-sharing"
        const val AI_CONSENT_KEY = "ai-data-sharing-consent:$AI_CONSENT_VERSION"
    }
}

/** Folds one turn's stream events into the reply text. */
class ReplyReader {
    private val approved = StringBuilder()

    var lastSeq = 0L
        private set
    var done = false
        private set
    var pairId: String? = null
        private set
    val text: String get() = approved.toString()

    /** Returns true when [text] or [pairId] changed. */
    fun accept(event: String, json: String): Boolean {
        val frame = JSONObject(json)
        val seq = frame.optLong("seq")
        if (seq != 0L) {
            if (seq <= lastSeq) return false
            lastSeq = seq
        }
        when (event) {
            // `chat.content.pending` is text still being moderated on Android, so
            // it is left out here: the approved copy follows.
            "chat.content", "chat.content.approved" -> {
                val delta = textOf(frame)
                approved.append(delta)
                return delta.isNotEmpty()
            }
            "chat.content.reveal_all" -> {
                approved.setLength(0)
                approved.append(textOf(frame))
                return true
            }
            "stream.done", "stream.chat.done" -> {
                done = true
                // A turn that never streamed carries its whole reply here.
                val whole = textOf(frame)
                if (approved.isEmpty() && whole.isNotEmpty()) {
                    approved.append(whole)
                }
                pairId = (frame.opt("data") as? JSONObject)?.optString("pairID")?.ifEmpty { null }
                return whole.isNotEmpty() || pairId != null
            }
            "stream.error" -> throw DittoException(
                if (frame.optString("code") in CREDIT_CODES) Problem.CREDITS else Problem.GENERIC,
            )
        }
        return false
    }

    // Same places the web app looks (frameText in liveClientActions.ts).
    private fun textOf(frame: JSONObject): String {
        (frame.opt("content") as? String)?.takeIf { it.isNotEmpty() }?.let { return it }
        return when (val data = frame.opt("data")) {
            is String -> data
            is JSONObject -> listOf("data", "content", "text").firstNotNullOfOrNull { data.opt(it) as? String }.orEmpty()
            else -> ""
        }
    }

    companion object {
        val CREDIT_CODES = setOf(
            "payment_required",
            "wallet_funds_exhausted",
            "wallet_funds_reserved",
            "resource_funds_exhausted",
            "provider_insufficient_credits",
        )
    }
}

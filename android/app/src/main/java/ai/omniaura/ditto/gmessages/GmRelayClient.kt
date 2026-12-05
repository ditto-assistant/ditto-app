package ai.omniaura.ditto.gmessages

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.URI
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.Collections
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.min
import kotlin.random.Random

data class GmRelayStatus(
    val connected: Boolean,
    val leaseID: String,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("connected", connected)
        .put("leaseID", leaseID)
}

/**
 * Clean-room OkHttp WebSocket client for Ditto's Outbound Channel Relay
 * (`WSS /api/v5/desktop/channels/ws`).
 *
 * Pure JVM (no Android SDK imports), testable against OkHttp MockWebServer.
 *
 * Security & reliability invariants:
 * - Connects ONLY to trusted Ditto API hosts (plus localhost/127.0.0.1 when debug flag enabled)
 * - Sends `Authorization: Bearer <token>` and NO `Origin` header
 * - Waits up to 10 s for `{ type: "ready", leaseID }` before broadcasting `presence`
 * - Relies on OkHttp's RFC 6455 control-frame `pingInterval(20s)` for liveness without killing
 *   healthy idle connections or sending unrecognized JSON `"ping"` frames
 * - Automatically reconnects with exponential backoff when a live socket drops while linked
 * - UUID dedupe (`maxPending = 8`, `maxSeen = 4096`, `maxFrameBytes = 256 KiB`)
 * - Staged attachment download from `/api/v5/desktop/channels/attachments/{transferId}`
 *   with `followRedirects = false`, max 5 files / 10 MiB each / 25 MiB total
 */
class GmRelayClient(
    private val engine: GmSyncEngine,
    baseHttpClient: OkHttpClient = defaultHttpClient(),
    private val allowLocalhostDebug: Boolean = false,
    private val readyTimeoutMs: Long = 10_000L,
    private val pingIntervalSeconds: Long = 20L,
    @Suppress("UNUSED_PARAMETER")
    private val pongWatchdogMs: Long = 60_000L,
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val reconnectInitialDelayMs: Long = 2_000L,
    private val reconnectMaxDelayMs: Long = 60_000L,
) {
    private val wsClient: OkHttpClient = baseHttpClient.newBuilder()
        .pingInterval(pingIntervalSeconds, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val attachmentClient: OkHttpClient = baseHttpClient.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val socketLock = Any()

    @Volatile
    private var activeSocket: WebSocket? = null

    @Volatile
    private var activeUid: String = ""

    @Volatile
    private var activeToken: String = ""

    @Volatile
    private var activeApiBase: String = ""

    @Volatile
    private var leaseId: String = ""

    private val connectedFlag = AtomicBoolean(false)
    private val desiredLinked = AtomicBoolean(false)
    private val reconnectAttempt = AtomicInteger(0)
    private var reconnectJob: Job? = null

    private val pendingIds = ConcurrentHashMap.newKeySet<String>()
    private val seenIdsLock = Any()
    private val seenIds = object : LinkedHashMap<String, Boolean>(256, 0.75f, false) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Boolean>?): Boolean =
            size > MAX_SEEN
    }

    fun status(): GmRelayStatus = GmRelayStatus(
        connected = connectedFlag.get() && leaseId.isNotEmpty(),
        leaseID = if (connectedFlag.get()) leaseId else "",
    )

    suspend fun link(uid: String, token: String, apiBase: String): GmRelayStatus {
        require(uid.isNotBlank()) { "Relay uid is required" }
        require(token.isNotBlank()) { "Relay bearer token is required" }
        require(isTrustedDittoApiBase(apiBase, allowLocalhostDebug)) {
            "Untrusted Ditto API host: $apiBase"
        }

        // Reuse live socket if already linked for the same uid & host, refreshing token and presence.
        val existingSocket = synchronized(socketLock) {
            if (connectedFlag.get() && activeUid == uid && activeApiBase == apiBase && activeSocket != null) {
                activeToken = token
                desiredLinked.set(true)
                activeSocket
            } else {
                null
            }
        }
        if (existingSocket != null) {
            sendPresence(existingSocket)
            return status()
        }

        closeActiveSocket(clearDesired = false)
        synchronized(socketLock) {
            activeUid = uid
            activeToken = token
            activeApiBase = apiBase
            desiredLinked.set(true)
            reconnectAttempt.set(0)
        }

        return try {
            openAndAwaitReady(uid, token, apiBase)
            status()
        } catch (e: Exception) {
            unlink()
            throw e
        }
    }

    fun unlink(): GmRelayStatus {
        closeActiveSocket(clearDesired = true)
        pendingIds.clear()
        return status()
    }

    fun broadcastPresence() {
        val sock = synchronized(socketLock) { if (connectedFlag.get()) activeSocket else null }
        if (sock != null) {
            sendPresence(sock)
        }
    }

    private fun closeActiveSocket(clearDesired: Boolean) {
        val sockToClose: WebSocket?
        synchronized(socketLock) {
            if (clearDesired) {
                desiredLinked.set(false)
            }
            reconnectJob?.cancel()
            reconnectJob = null
            sockToClose = activeSocket
            activeSocket = null
            connectedFlag.set(false)
            leaseId = ""
        }
        runCatching { sockToClose?.close(1000, if (clearDesired) "unlink" else "relink") }
    }

    private class AuthRejectedException(message: String) : IllegalStateException(message)

    private suspend fun openAndAwaitReady(uid: String, token: String, apiBase: String): String {
        val wsUrl = buildRelayWsUrl(apiBase)
        val readyDeferred = CompletableDeferred<String>()
        val req = Request.Builder()
            .url(wsUrl)
            .header("Authorization", "Bearer $token")
            .removeHeader("Origin")
            .build()

        val listener = object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                // OkHttp handles RFC 6455 control-frame PING/PONG liveness internally.
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (text.toByteArray(StandardCharsets.UTF_8).size > MAX_FRAME_BYTES) {
                    return
                }
                val obj = runCatching { JSONObject(text) }.getOrNull() ?: return
                val type = obj.optString("type", "")
                if (type == "ready") {
                    val lid = obj.optString("leaseID", "")
                    if (lid.isNotEmpty()) {
                        val accepted = synchronized(socketLock) {
                            if (activeSocket === webSocket) {
                                leaseId = lid
                                connectedFlag.set(true)
                                reconnectAttempt.set(0)
                                true
                            } else {
                                false
                            }
                        }
                        if (accepted) {
                            readyDeferred.complete(lid)
                            sendPresence(webSocket)
                        }
                    }
                    return
                }
                if (type == "pong" || type == "ping") {
                    if (type == "ping") {
                        webSocket.send(JSONObject().put("type", "pong").toString())
                    }
                    return
                }
                // Incoming RPC request frame: { id, service, action, params, deadline }
                val rpcId = obj.optString("id", "")
                val action = obj.optString("action", "")
                if (rpcId.isNotEmpty() && action.isNotEmpty()) {
                    handleIncomingRpcFrame(webSocket, obj)
                }
            }

            override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                webSocket.close(1000, null)
                markDisconnected(
                    socket = webSocket,
                    readyDeferred = readyDeferred,
                    reason = "Relay closing ($code): $reason",
                    authRejected = false,
                )
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                markDisconnected(
                    socket = webSocket,
                    readyDeferred = readyDeferred,
                    reason = "Relay closed ($code): $reason",
                    authRejected = false,
                )
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                val code = response?.code
                markDisconnected(
                    socket = webSocket,
                    readyDeferred = readyDeferred,
                    reason = t.message ?: "Relay WebSocket failure",
                    authRejected = (code == 401 || code == 403),
                )
            }
        }

        // Hold socketLock across newWebSocket + activeSocket assignment so fast loopback
        // callbacks cannot fire onMessage("ready") before activeSocket is published.
        synchronized(socketLock) {
            if (!desiredLinked.get() || activeUid != uid || activeApiBase != apiBase) {
                throw CancellationException("Relay link superseded or unlinked")
            }
            activeSocket = wsClient.newWebSocket(req, listener)
        }

        return withTimeout(readyTimeoutMs) {
            readyDeferred.await()
        }
    }

    private fun markDisconnected(
        socket: WebSocket,
        readyDeferred: CompletableDeferred<String>?,
        reason: String,
        authRejected: Boolean,
    ) {
        val failure = if (authRejected) AuthRejectedException(reason) else IllegalStateException(reason)
        val wasEstablishedAndActive: Boolean
        synchronized(socketLock) {
            if (activeSocket !== socket) {
                readyDeferred?.completeExceptionally(failure)
                return
            }
            wasEstablishedAndActive = connectedFlag.get()
            activeSocket = null
            connectedFlag.set(false)
            leaseId = ""
        }
        readyDeferred?.completeExceptionally(failure)
        if (wasEstablishedAndActive && desiredLinked.get() && !authRejected) {
            scheduleReconnect()
        }
    }

    private fun scheduleReconnect() {
        synchronized(socketLock) {
            if (!desiredLinked.get()) return
            if (reconnectJob?.isActive == true) return
            reconnectJob = scope.launch {
                while (isActive && desiredLinked.get()) {
                    val attempt = reconnectAttempt.getAndIncrement()
                    val delayMs = computeReconnectDelayMs(attempt)
                    delay(delayMs)
                    if (!isActive || !desiredLinked.get()) break
                    val target = synchronized(socketLock) {
                        if (connectedFlag.get() && activeSocket != null) {
                            null
                        } else {
                            Triple(activeUid, activeToken, activeApiBase)
                        }
                    } ?: break
                    val (uid, token, apiBase) = target
                    if (uid.isBlank() || token.isBlank() || apiBase.isBlank()) break
                    try {
                        openAndAwaitReady(uid, token, apiBase)
                        // Connected and ready!
                        break
                    } catch (e: CancellationException) {
                        throw e
                    } catch (_: AuthRejectedException) {
                        // Stop auto-reconnecting with a rejected/expired bearer token;
                        // the frontend relay controller will refresh the Firebase ID token and relink.
                        break
                    } catch (_: Exception) {
                        // Loop continues with next exponential backoff attempt while desiredLinked stays true.
                        val staleSocket = synchronized(socketLock) {
                            val s = activeSocket
                            activeSocket = null
                            connectedFlag.set(false)
                            leaseId = ""
                            s
                        }
                        runCatching { staleSocket?.close(1000, "reconnect-retry") }
                    }
                }
            }
        }
    }

    internal fun computeReconnectDelayMs(attempt: Int): Long {
        val shift = min(attempt.coerceAtLeast(0), 10)
        val base = min(reconnectInitialDelayMs * (1L shl shift), reconnectMaxDelayMs)
        val jitterBound = min(1_000L, (base / 4L).coerceAtLeast(1L))
        return base + Random.nextLong(0L, jitterBound)
    }

    private fun sendPresence(webSocket: WebSocket?) {
        if (webSocket == null) return
        val accounts = JSONArray()
        val acctId = engine.currentAccountId()
        if (engine.isPaired() && acctId.isNotEmpty()) {
            val s = engine.protocol.currentSession()
            accounts.put(
                JSONObject()
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("displayName", s.accountDisplayName)
                    .put("handle", s.phoneNumber.ifEmpty { s.email })
                    .put("connected", true)
            )
        }
        val frame = JSONObject()
            .put("type", "presence")
            .put("accounts", accounts)
            .put("capabilities", JSONArray().put("send_attachments"))
        webSocket.send(frame.toString())
    }

    private fun handleIncomingRpcFrame(webSocket: WebSocket, frame: JSONObject) {
        val id = frame.optString("id", "").trim()
        val service = frame.optString("service", "").trim()
        val action = frame.optString("action", "").trim()
        val params = frame.optJSONObject("params") ?: JSONObject()

        if (id.isEmpty() || id.length > 128) return

        // Reject expired or out-of-window deadlines
        val deadlineMs = parseDeadlineMs(frame.opt("deadline"))
        if (deadlineMs != null) {
            val now = nowMs()
            if (deadlineMs < now || deadlineMs > now + MAX_DEADLINE_WINDOW_MS) {
                sendRpcError(webSocket, id, "RPC deadline expired or out of window")
                return
            }
        }

        // Dedupe + concurrency cap
        synchronized(seenIdsLock) {
            if (seenIds.containsKey(id) || pendingIds.contains(id)) {
                return
            }
            if (pendingIds.size >= MAX_PENDING) {
                sendRpcError(webSocket, id, "Relay concurrency limit reached")
                return
            }
            seenIds[id] = true
            pendingIds.add(id)
        }

        scope.launch {
            try {
                if (service.isNotEmpty() && service != "googlemessages") {
                    sendRpcError(webSocket, id, "Unsupported service: $service")
                    return@launch
                }
                val result = dispatchAction(action, params, id)
                sendRpcResult(webSocket, id, result)
            } catch (e: CancellationException) {
                sendRpcError(webSocket, id, "Cancelled")
            } catch (e: Exception) {
                sendRpcError(webSocket, id, e.message ?: "Relay action $action failed")
            } finally {
                pendingIds.remove(id)
            }
        }
    }

    private fun resolveChannelId(params: JSONObject): String =
        params.optString("channelId", "")
            .ifBlank { params.optString("conversationId", "") }
            .ifBlank { params.optString("id", "") }
            .trim()

    private suspend fun dispatchAction(action: String, params: JSONObject, frameId: String): Any {
        val acctId = engine.currentAccountId()
        return when (action) {
            "list_accounts" -> {
                val arr = JSONArray()
                if (engine.isPaired() && acctId.isNotEmpty()) {
                    val s = engine.protocol.currentSession()
                    arr.put(
                        JSONObject()
                            .put("service", "googlemessages")
                            .put("accountId", acctId)
                            .put("displayName", s.accountDisplayName)
                            .put("handle", s.phoneNumber.ifEmpty { s.email })
                            .put("connected", true)
                    )
                }
                JSONObject()
                    .put("service", "googlemessages")
                    .put("accounts", arr)
                    .put("requiresExplicitAccountId", false)
            }
            "list_conversations" -> {
                val query = params.optString("query", "").trim().lowercase()
                val limit = params.optInt("limit", 40).coerceIn(1, 100)
                val all = engine.listConversations()
                val filtered = if (query.isEmpty()) {
                    all
                } else {
                    all.filter { c -> "${c.title} ${c.handle}".lowercase().contains(query) }
                }
                val arr = JSONArray()
                for (c in filtered.take(limit)) {
                    arr.put(
                        JSONObject()
                            .put("id", c.id)
                            .put("title", c.title)
                            .put("kind", c.kind)
                            .put("guildId", "")
                            .put("guildName", "")
                            .put("hasUnread", c.hasUnread)
                            .put("latestMessageAt", c.latestMessageAt)
                    )
                }
                JSONObject()
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("conversations", arr)
                    .put("total", filtered.size)
            }
            "read_messages" -> {
                val convId = resolveChannelId(params)
                require(convId.isNotEmpty()) { "channelId is required." }
                val forCloudSync = params.optBoolean("forCloudSync", false)
                if (forCloudSync && engine.isThreadExcludedFromCloudSync(activeUid, convId)) {
                    throw IllegalStateException("This chat is excluded from cloud sync on Ditto.")
                }
                val limit = params.optInt("limit", 30).coerceIn(1, 100)
                val beforeId = params.optString("beforeId", "").takeIf { it.isNotBlank() }
                val msgs = engine.fetchThreadMessages(convId, limit, beforeId)
                val arr = JSONArray()
                for (m in msgs) {
                    val atts = JSONArray()
                    for (att in m.attachments.take(10)) {
                        val safeUrl = GmSyncEngine.sanitizeCloudUrl(att.url)
                        atts.put(
                            JSONObject().apply {
                                put("type", GmSyncEngine.inferAttachmentType(att.contentType, att.filename))
                                put("name", att.filename.ifEmpty { "Attachment" })
                                if (safeUrl.isNotEmpty()) put("url", safeUrl)
                                if (att.id.isNotEmpty()) put("sourceId", att.id)
                                if (att.contentType.isNotEmpty()) put("contentType", att.contentType)
                                if (att.size > 0L) put("size", att.size)
                                if (att.width > 0L) put("width", att.width)
                                if (att.height > 0L) put("height", att.height)
                            }
                        )
                    }
                    arr.put(
                        JSONObject().apply {
                            put("id", m.id)
                            put("channelId", m.conversationId.ifEmpty { convId })
                            put("content", m.content)
                            put("timestamp", m.timestampIso)
                            if (m.editedAt.isNotEmpty()) put("editedAt", m.editedAt)
                            put("replyToId", m.replyToId)
                            m.author?.let { a ->
                                put(
                                    "author",
                                    JSONObject().apply {
                                        put("id", a.id)
                                        put("displayName", a.displayName)
                                        put("handle", a.handle)
                                        val safeAvatar = GmSyncEngine.sanitizeCloudUrl(a.avatarUrl)
                                        if (safeAvatar.isNotEmpty()) put("avatarUrl", safeAvatar)
                                        put("isSelf", a.isSelf)
                                    }
                                )
                            }
                            put("attachments", atts)
                            if (m.reactions.isNotEmpty()) {
                                val rArr = JSONArray()
                                for (r in m.reactions.filter { it.count > 0 }.take(30)) {
                                    rArr.put(r.toJson())
                                }
                                put("reactions", rArr)
                            }
                        }
                    )
                }
                JSONObject()
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("channelId", convId)
                    .put("messages", arr)
            }
            "send_message" -> {
                val convId = resolveChannelId(params)
                require(convId.isNotEmpty()) { "channelId is required." }
                val text = params.optString("content", "").ifBlank { params.optString("text", "") }.trim()
                val actionId = params.optString("actionId", "").takeIf { it.isNotBlank() } ?: frameId
                val replyToId = params.optString("replyToId", "").takeIf { it.isNotBlank() }
                val stagedAttachments = downloadStagedAttachments(params.optJSONArray("attachments"))
                val sent = engine.sendMessage(
                    conversationId = convId,
                    text = text,
                    actionId = actionId,
                    replyToId = replyToId,
                    attachments = stagedAttachments,
                )
                JSONObject()
                    .put("sent", true)
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("channelId", convId)
                    .put("message", sent.toPublicJson())
            }
            "react_message" -> {
                val convId = resolveChannelId(params)
                val msgId = params.optString("messageId", "").trim()
                val emoji = params.optString("emoji", "").trim()
                val remove = params.optBoolean("remove", false)
                require(msgId.isNotEmpty() && emoji.isNotEmpty()) { "messageId and emoji are required." }
                val ok = engine.reactMessage(convId, msgId, emoji, remove)
                JSONObject()
                    .put("ok", ok)
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("channelId", convId)
                    .put("messageId", msgId)
                    .put("emoji", emoji)
                    .put("removed", remove)
            }
            "delete_message" -> {
                val convId = resolveChannelId(params)
                val msgId = params.optString("messageId", "").trim()
                require(msgId.isNotEmpty()) { "messageId is required." }
                val ok = engine.deleteMessage(convId, msgId)
                JSONObject()
                    .put("deleted", ok)
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("channelId", convId)
                    .put("messageId", msgId)
            }
            "send_typing" -> {
                val convId = resolveChannelId(params)
                require(convId.isNotEmpty()) { "channelId is required." }
                engine.sendTyping(convId)
                JSONObject()
                    .put("ok", true)
                    .put("service", "googlemessages")
                    .put("accountId", acctId)
                    .put("channelId", convId)
            }
            else -> throw IllegalArgumentException("Unsupported relay action: $action")
        }
    }

    internal suspend fun downloadStagedAttachments(arr: JSONArray?): List<GmSendAttachmentInput> =
        withContext(Dispatchers.IO) {
            if (arr == null || arr.length() == 0) return@withContext emptyList()
            if (arr.length() > MAX_STAGED_ATTACHMENTS) {
                throw IllegalArgumentException("Too many staged attachments (max $MAX_STAGED_ATTACHMENTS)")
            }
            val base = activeApiBase.trimEnd('/')
            var totalBytes = 0L
            val out = mutableListOf<GmSendAttachmentInput>()

            for (i in 0 until arr.length()) {
                val item = arr.optJSONObject(i) ?: continue
                val transferId = item.optString("transferId", "").ifBlank { item.optString("id", "") }.trim()
                require(SAFE_TRANSFER_ID.matches(transferId) && transferId != "." && !transferId.contains("..")) {
                    "Invalid attachment transferId"
                }
                val rawName = item.optString("filename", "").ifBlank { item.optString("name", "attachment") }
                val fileName = rawName
                    .replace(Regex("[\\u0000-\\u001F\\u007F/\\\\]+"), "_")
                    .trim()
                    .take(120)
                    .ifEmpty { "attachment" }
                val declaredContentType = item.optString("contentType", "application/octet-stream")
                val url = "$base/api/v5/desktop/channels/attachments/$transferId"
                val req = Request.Builder()
                    .url(url)
                    .get()
                    .header("Authorization", "Bearer $activeToken")
                    .removeHeader("Origin")
                    .build()

                attachmentClient.newCall(req).execute().use { resp ->
                    if (resp.isRedirect) {
                        throw SecurityException("Staged attachment redirects are forbidden")
                    }
                    if (!resp.isSuccessful) {
                        throw IllegalStateException("Failed to fetch staged attachment ($transferId): HTTP ${resp.code}")
                    }
                    val stream = resp.body?.byteStream()
                        ?: throw IllegalStateException("Empty staged attachment body")
                    val baos = ByteArrayOutputStream()
                    val buf = ByteArray(16 * 1024)
                    var fileBytes = 0L
                    while (true) {
                        val n = stream.read(buf)
                        if (n == -1) break
                        fileBytes += n
                        totalBytes += n
                        if (fileBytes > MAX_SINGLE_ATTACHMENT_BYTES) {
                            throw IllegalArgumentException("Staged attachment exceeds 10 MiB limit")
                        }
                        if (totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
                            throw IllegalArgumentException("Total staged attachments exceed 25 MiB limit")
                        }
                        baos.write(buf, 0, n)
                    }
                    val ct = resp.header("Content-Type")?.substringBefore(';')?.trim()
                        ?.takeIf { it.isNotEmpty() } ?: declaredContentType
                    out.add(GmSendAttachmentInput(name = fileName, bytes = baos.toByteArray(), contentType = ct))
                }
            }
            out
        }

    private fun sendRpcResult(webSocket: WebSocket, id: String, result: Any) {
        val frame = JSONObject().put("id", id).put("result", result).toString()
        if (frame.toByteArray(StandardCharsets.UTF_8).size > MAX_FRAME_BYTES) {
            sendRpcError(webSocket, id, "Relay response exceeds 256 KiB frame limit")
            return
        }
        webSocket.send(frame)
    }

    private fun sendRpcError(webSocket: WebSocket, id: String, message: String) {
        val bounded = message.take(512)
        val frame = JSONObject().put("id", id).put("error", bounded).toString()
        webSocket.send(frame)
    }

    companion object {
        const val MAX_PENDING = 8
        const val MAX_SEEN = 4096
        const val MAX_FRAME_BYTES = 256 * 1024
        const val MAX_STAGED_ATTACHMENTS = 5
        const val MAX_SINGLE_ATTACHMENT_BYTES = 10L * 1024L * 1024L
        const val MAX_TOTAL_ATTACHMENT_BYTES = 25L * 1024L * 1024L
        private const val MAX_DEADLINE_WINDOW_MS = 10L * 60L * 1000L

        private val TRUSTED_HOST_REGEX =
            Regex("^(api|staging-api|(pr|be|br)-\\d+-api)\\.heyditto\\.ai$", RegexOption.IGNORE_CASE)
        private val SAFE_TRANSFER_ID = Regex("^[A-Za-z0-9._-]{1,128}$")

        fun defaultHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .build()

        fun isTrustedDittoApiBase(apiBase: String, allowLocalhostDebug: Boolean = false): Boolean {
            val trimmed = apiBase.trim()
            if (trimmed.isEmpty()) return false
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return false
            if (uri.rawUserInfo != null || uri.rawAuthority?.contains('@') == true) return false
            val scheme = uri.scheme?.lowercase() ?: return false
            val host = uri.host?.lowercase() ?: return false
            if (TRUSTED_HOST_REGEX.matches(host)) {
                return scheme == "https" || scheme == "wss"
            }
            if (allowLocalhostDebug && (host == "127.0.0.1" || host == "localhost")) {
                return scheme == "http" || scheme == "https" || scheme == "ws" || scheme == "wss"
            }
            return false
        }

        fun buildRelayWsUrl(apiBase: String): String {
            val trimmed = apiBase.trim().trimEnd('/')
            val wsBase = when {
                trimmed.startsWith("https://", ignoreCase = true) ->
                    "wss://" + trimmed.substring("https://".length)
                trimmed.startsWith("http://", ignoreCase = true) ->
                    "ws://" + trimmed.substring("http://".length)
                else -> trimmed
            }
            return "$wsBase/api/v5/desktop/channels/ws"
        }

        internal fun parseDeadlineMs(raw: Any?): Long? = when (raw) {
            is Number -> {
                val v = raw.toLong()
                if (v < 10_000_000_000L) v * 1000L else v
            }
            is String -> {
                val t = raw.trim()
                t.toLongOrNull()?.let { if (it < 10_000_000_000L) it * 1000L else it }
                    ?: runCatching { Instant.parse(t).toEpochMilli() }.getOrNull()
            }
            else -> null
        }
    }
}

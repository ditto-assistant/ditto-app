package ai.omniaura.ditto.gmessages

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

data class GmChannelEvent(
    val service: String = "googlemessages",
    val event: String,
    val accountId: String = "",
    val data: JSONObject? = null,
)

data class GmSendAttachmentInput(
    val name: String,
    val bytes: ByteArray,
    val contentType: String = "application/octet-stream",
)

data class GmFetchedAttachment(
    val bytes: ByteArray,
    val contentType: String,
    val filename: String,
    val url: String,
    val refreshed: Boolean = false,
)

/**
 * Clean-room strategic sync & cloud-sync engine for Android Google Messages.
 *
 * Pure JVM (no Android SDK imports):
 * - Strategic `catalog` sync on initial connect (INBOX + ARCHIVE metadata, 14-day / 25-thread active window)
 * - Live real-time long-poll updates (`ConversationEvent`, `MessageEvent`, reaction diffs)
 * - On-demand `fetchThreadMessages` with 5 s min per-thread cooldown & HTTP 429 backoff
 * - Exact `deriveAccountId` formula matching Ditto Desktop
 * - Full `DesktopSyncBridge` work state machine (`register` -> `catalog` -> `ingest` -> `pause`)
 * - Background delta drain (`runBackgroundDeltaDrain`) for WorkManager
 */
class GmSyncEngine(
    val protocol: GmProtocolClient,
    val store: GmStore,
    val vault: GmVault,
    private val deviceId: String = "android-${UUID.randomUUID()}",
    private val nowMs: () -> Long = { System.currentTimeMillis() },
    private val onEvent: (GmChannelEvent) -> Unit = {},
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    @Volatile
    private var connected: Boolean = false

    @Volatile
    private var loginPending: Boolean = false

    @Volatile
    private var activePairingMethod: String = ""

    @Volatile
    private var pairingEmoji: String = ""

    @Volatile
    private var qrDataUrl: String = ""

    @Volatile
    private var qrExpiresAt: String = ""

    @Volatile
    private var rateLimitWarning: String = ""

    @Volatile
    private var detailMessage: String = ""

    @Volatile
    private var activeGaiaChallenge: GaiaPairingChallenge? = null

    @Volatile
    private var pairingJob: Job? = null

    private val rateLimitUntilMs = AtomicLong(0L)
    private val catalogRunning = AtomicBoolean(false)
    private val lastThreadFetchMs = ConcurrentHashMap<String, Long>()
    private val pendingIngestBatches = ConcurrentHashMap<String, List<Pair<String, String>>>()

    init {
        protocol.onUpdateEvents = { events, isOld ->
            handleUpdateEvents(events, isOld)
        }
        protocol.onPaired = { _ ->
            handleQrPairingCompleted()
        }
        protocol.onUnpaired = { reason ->
            connected = false
            loginPending = false
            pairingEmoji = ""
            qrDataUrl = ""
            qrExpiresAt = ""
            detailMessage = reason
            vault.clear()
            emitEvent(
                "connection.status",
                JSONObject().put("connected", false).put("reason", reason)
            )
        }
        protocol.onConnectionStateChanged = { isConn, detail ->
            val session = protocol.currentSession()
            val effectiveConnected = isConn && session.isUsable
            val changed = connected != effectiveConnected || detailMessage != detail
            connected = effectiveConnected
            detailMessage = detail
            if (changed) {
                emitEvent(
                    "connection.status",
                    JSONObject().put("connected", effectiveConnected).put("message", detail)
                )
            }
        }
        protocol.onRateLimited = { retryAfterSec ->
            val waitSec = retryAfterSec ?: 60L
            rateLimitUntilMs.set(nowMs() + waitSec * 1000L)
            rateLimitWarning = "Google Messages rate limited; retrying in ${waitSec}s."
            emitEvent(
                "connection.status",
                JSONObject()
                    .put("connected", connected)
                    .put("reason", "rate_limited")
                    .put("message", rateLimitWarning)
            )
        }
    }

    fun currentAccountId(): String {
        val s = protocol.currentSession()
        if (!s.paired && s.mobile == null && s.email.isEmpty() && s.phoneId.isEmpty()) return ""
        val display = s.accountDisplayName
        val sessionKey = s.phoneId.ifEmpty { s.mobile?.sourceID.orEmpty() }
        return deriveAccountId(display, sessionKey)
    }

    fun isPaired(): Boolean = protocol.currentSession().isUsable

    fun restoreAndStartForeground() {
        val saved = vault.load() ?: return
        if (!saved.isUsable) return
        protocol.restoreSession(saved)
        connected = true
        detailMessage = "Connected"
        protocol.startLongPoll(sendInitialSetActive = true)
        if (store.listConversations().isEmpty()) {
            scope.launch {
                runCatching { runCatalogSync() }
            }
        }
    }

    fun onForegroundPause() {
        if (!loginPending) {
            protocol.stopLongPoll()
        }
    }

    fun onForegroundResume() {
        val s = protocol.currentSession()
        if (s.isUsable) {
            protocol.startLongPoll(sendInitialSetActive = true)
        } else if (!loginPending) {
            restoreAndStartForeground()
        }
    }

    // --- Status ---

    fun statusJson(): JSONObject {
        val s = protocol.currentSession()
        val acctId = currentAccountId()
        val now = nowMs()
        if (rateLimitUntilMs.get() in 1..now) {
            rateLimitUntilMs.set(0L)
            rateLimitWarning = ""
        }
        val isConn = connected && s.isUsable
        val effectiveDetail = detailMessage.ifEmpty {
            if (isConn) "Connected" else "Sign in with Google to connect Google Messages locally."
        }
        val obj = JSONObject()
            .put("connected", isConn)
            .put("configured", true)
            .put("loginPending", loginPending)
            .put("detail", effectiveDetail)
        val method = activePairingMethod.ifEmpty { if (s.paired) s.pairingMethod else "" }
        if (method.isNotEmpty()) obj.put("pairingMethod", method)
        if (pairingEmoji.isNotEmpty()) obj.put("pairingEmoji", pairingEmoji)
        if (qrDataUrl.isNotEmpty()) obj.put("qrDataUrl", qrDataUrl)
        if (qrExpiresAt.isNotEmpty()) obj.put("qrExpiresAt", qrExpiresAt)
        if (rateLimitWarning.isNotEmpty()) obj.put("rateLimitWarning", rateLimitWarning)

        if (s.isUsable && acctId.isNotEmpty()) {
            val userObj = JSONObject()
                .put("id", acctId)
                .put("displayName", s.accountDisplayName)
            val handle = s.phoneNumber.ifEmpty { s.email }
            if (handle.isNotEmpty()) userObj.put("handle", handle)
            obj.put("user", userObj)

            val accounts = JSONArray().put(
                JSONObject()
                    .put("accountId", acctId)
                    .put("connected", isConn)
                    .put("user", userObj)
                    .apply { if (detailMessage.isNotEmpty()) put("detail", detailMessage) }
            )
            obj.put("accounts", accounts)
        }
        return obj
    }

    // --- Login / Pairing / Logout ---

    suspend fun startGoogleLogin(cookies: Map<String, String>): JSONObject {
        cancelLogin()
        loginPending = true
        activePairingMethod = "google"
        pairingEmoji = ""
        qrDataUrl = ""
        qrExpiresAt = ""
        detailMessage = "Starting Google Messages pairing..."

        return try {
            val challenge = protocol.startGaiaPairing(cookies)
            activeGaiaChallenge = challenge
            pairingEmoji = challenge.emoji
            detailMessage = "Tap ${challenge.emoji} in Google Messages on this device to finish pairing."
            emitEvent(
                "connection.status",
                JSONObject()
                    .put("connected", false)
                    .put("message", detailMessage)
            )
            // Wait for user emoji confirmation in the background so channelLogin returns immediately with pairingEmoji.
            pairingJob = scope.launch {
                try {
                    val pairedSession = protocol.finishGaiaPairing(challenge)
                    vault.save(pairedSession)
                    activeGaiaChallenge = null
                    loginPending = false
                    pairingEmoji = ""
                    connected = true
                    detailMessage = "Connected"
                    runCatching { protocol.setActiveSession() }
                    emitEvent("login.completed", JSONObject().put("accountId", currentAccountId()))
                    emitEvent("connection.status", JSONObject().put("connected", true))
                    runCatching { runCatalogSync() }
                } catch (e: CancellationException) {
                    // Cancelled explicitly
                } catch (e: Exception) {
                    activeGaiaChallenge = null
                    loginPending = false
                    pairingEmoji = ""
                    detailMessage = e.message ?: "Google Messages pairing failed"
                    emitEvent(
                        "connection.status",
                        JSONObject()
                            .put("connected", false)
                            .put("reason", (e as? GmProtocolException)?.code ?: "pairing_failed")
                            .put("message", detailMessage)
                    )
                }
            }
            statusJson()
        } catch (e: Exception) {
            loginPending = false
            pairingEmoji = ""
            detailMessage = e.message ?: "Google Messages sign-in failed"
            throw e
        }
    }

    suspend fun startQrLogin(): JSONObject {
        cancelLogin()
        loginPending = true
        activePairingMethod = "qr"
        pairingEmoji = ""
        detailMessage = "Scan this QR code with Google Messages on your phone."
        return try {
            val challenge = protocol.registerPhoneRelay()
            qrDataUrl = challenge.qrDataUrl
            qrExpiresAt = challenge.expiresAtIso
            statusJson().put("expiresInSeconds", challenge.validForSeconds)
        } catch (e: Exception) {
            loginPending = false
            qrDataUrl = ""
            qrExpiresAt = ""
            detailMessage = e.message ?: "QR pairing failed"
            throw e
        }
    }

    private fun handleQrPairingCompleted() {
        val s = protocol.currentSession()
        if (!s.isUsable) return
        vault.save(s)
        loginPending = false
        qrDataUrl = ""
        qrExpiresAt = ""
        connected = true
        detailMessage = "Connected"
        scope.launch {
            runCatching { protocol.setActiveSession() }
            emitEvent("login.completed", JSONObject().put("accountId", currentAccountId()))
            emitEvent("connection.status", JSONObject().put("connected", true))
            runCatching { runCatalogSync() }
        }
    }

    suspend fun cancelLogin(): JSONObject {
        pairingJob?.cancel()
        pairingJob = null
        val gaia = activeGaiaChallenge
        activeGaiaChallenge = null
        if (gaia != null) {
            protocol.cancelGaiaPairing(gaia.pairingAttemptId)
        }
        if (loginPending && !protocol.currentSession().isUsable) {
            protocol.stopLongPoll()
        }
        loginPending = false
        pairingEmoji = ""
        qrDataUrl = ""
        qrExpiresAt = ""
        if (!connected) detailMessage = ""
        return statusJson()
    }

    suspend fun logout(): JSONObject {
        cancelLogin()
        protocol.unpair()
        vault.clear()
        store.clearAll()
        connected = false
        activePairingMethod = ""
        rateLimitWarning = ""
        rateLimitUntilMs.set(0L)
        detailMessage = ""
        pendingIngestBatches.clear()
        emitEvent("connection.status", JSONObject().put("connected", false))
        return statusJson()
    }

    // --- Strategic Sync (Catalog + Live + On-Demand) ---

    suspend fun runCatalogSync() {
        if (!protocol.currentSession().isUsable) return
        if (!catalogRunning.compareAndSet(false, true)) return
        var completedConversations = false
        try {
            val acctId = currentAccountId()
            val allConversations = mutableListOf<GmConversationDto>()
            for (folder in listOf(GmConversationFolder.INBOX, GmConversationFolder.ARCHIVE)) {
                var cursor: Cursor? = null
                var page = 0
                while (page < MAX_CATALOG_PAGES_PER_FOLDER) {
                    val resp = protocol.listConversations(
                        count = 50L,
                        folder = folder,
                        cursor = cursor,
                    )
                    val mapped = resp.conversations.mapNotNull { conv ->
                        mapConversation(conv, acctId, archivedOverride = (folder == GmConversationFolder.ARCHIVE))
                    }
                    if (mapped.isNotEmpty()) {
                        store.upsertConversations(mapped)
                        allConversations.addAll(mapped)
                    }
                    val nextCursor = resp.cursor
                    if (nextCursor == null || nextCursor.lastItemID.isEmpty() || resp.conversations.isEmpty()) {
                        break
                    }
                    cursor = nextCursor
                    page++
                }
            }
            completedConversations = allConversations.isNotEmpty()
            emitEvent("conversations.updated", JSONObject().put("accountId", acctId))

            // Fetch newest page only for active threads within the 14-day window (up to 25 threads)
            val cutoffMs = nowMs() - ACTIVE_THREAD_WINDOW_MS
            val activeThreads = allConversations
                .filter { !it.archived && it.rawUpdatedAt >= cutoffMs }
                .sortedByDescending { it.rawUpdatedAt }
                .take(MAX_INITIAL_ACTIVE_THREADS)
            for (conv in activeThreads) {
                if (nowMs() < rateLimitUntilMs.get()) break
                runCatching {
                    fetchRemoteThreadPage(conv.id, count = 30L, cursor = null)
                }
            }
        } finally {
            catalogRunning.set(false)
            if (completedConversations) {
                emitEvent("directory.changed", JSONObject().put("accountId", currentAccountId()))
            }
        }
    }

    suspend fun listConversations(): List<GmConversationDto> {
        val existing = store.listConversations()
        if (existing.isEmpty() && protocol.currentSession().isUsable && nowMs() >= rateLimitUntilMs.get()) {
            runCatching { runCatalogSync() }
            return store.listConversations()
        }
        return existing
    }

    suspend fun fetchThreadMessages(
        conversationId: String,
        limit: Int = 50,
        beforeId: String? = null,
    ): List<GmMessageDto> {
        val safeLimit = limit.coerceIn(1, 200)
        val cached = store.listMessages(conversationId, safeLimit, beforeId)
        val now = nowMs()
        val syncState = store.getThreadSync(conversationId)
        val lastFetch = lastThreadFetchMs[conversationId] ?: 0L
        val cooldownElapsed = (now - lastFetch) >= THREAD_FETCH_COOLDOWN_MS
        val notRateLimited = now >= rateLimitUntilMs.get()

        val needsRemote = protocol.currentSession().isUsable &&
            notRateLimited &&
            cooldownElapsed &&
            (cached.size < safeLimit) &&
            (syncState == null || !syncState.complete)

        if (needsRemote) {
            val cursor = if (!beforeId.isNullOrBlank() && syncState != null && syncState.cursorId.isNotEmpty()) {
                Cursor(syncState.cursorId, syncState.cursorTs)
            } else {
                null
            }
            runCatching {
                fetchRemoteThreadPage(conversationId, count = safeLimit.toLong(), cursor = cursor)
            }
            return store.listMessages(conversationId, safeLimit, beforeId)
        }
        return cached
    }

    private suspend fun fetchRemoteThreadPage(
        conversationId: String,
        count: Long,
        cursor: Cursor?,
    ) {
        val now = nowMs()
        lastThreadFetchMs[conversationId] = now
        val acctId = currentAccountId()
        val conv = store.getConversation(conversationId)
        val resp = protocol.fetchMessages(conversationId, count, cursor)
        val mapped = resp.messages.mapNotNull { m -> mapMessage(m, conv, acctId) }
        if (mapped.isNotEmpty()) {
            store.upsertMessages(mapped)
        }
        val nextCursor = resp.cursor
        val complete = nextCursor == null || nextCursor.lastItemID.isEmpty() || resp.messages.isEmpty()
        store.upsertThreadSync(
            GmThreadSyncState(
                conversationId = conversationId,
                cursorId = nextCursor?.lastItemID.orEmpty(),
                cursorTs = nextCursor?.lastItemTimestamp ?: 0L,
                fetchedAtMs = now,
                complete = complete,
            )
        )
    }

    // --- Messaging Actions ---

    suspend fun sendMessage(
        conversationId: String,
        text: String,
        actionId: String? = null,
        replyToId: String? = null,
        attachments: List<GmSendAttachmentInput> = emptyList(),
    ): GmMessageDto {
        val trimmed = text.trim()
        require(trimmed.isNotEmpty() || attachments.isNotEmpty()) {
            "Message must include text or at least one attachment"
        }
        val claimId = actionId?.trim().orEmpty()
        if (claimId.isNotEmpty()) {
            val existingClaim = store.tryAcquireSendClaim(claimId, conversationId, nowMs = nowMs())
            if (existingClaim != null) {
                if (existingClaim.status == "completed" && existingClaim.messageJson.isNotBlank()) {
                    return GmMessageDto.fromJson(JSONObject(existingClaim.messageJson), conversationId)
                }
                throw IllegalStateException("Send action $claimId is already in progress")
            }
        }

        try {
            val conv = store.getConversation(conversationId)
            val simPayload = conv?.simNumber?.takeIf { it > 0 }?.let { SIMPayload(2, it) }
            val uploaded = mutableListOf<UploadedMediaResult>()
            for (att in attachments) {
                uploaded.add(protocol.uploadMedia(att.bytes, att.contentType, att.name))
            }
            val tmpId = claimId.ifEmpty { UUID.randomUUID().toString() }
            val resp = protocol.sendTextOrMediaMessage(
                conversationId = conversationId,
                text = trimmed,
                tmpId = tmpId,
                simPayload = simPayload,
                replyToId = replyToId,
                uploadedMedia = uploaded,
            )
            if (resp.status != 0 && resp.status != GmSendMessageStatus.SUCCESS) {
                throw GmProtocolException("send_failed", "Google Messages rejected send (status=${resp.status})")
            }

            val tsMs = nowMs()
            val acctId = currentAccountId()
            val msgId = tmpId
            val mappedAtts = uploaded.map { u ->
                val url = "local-media://googlemessages/$conversationId/$msgId/${u.mediaId}"
                GmAttachmentDto(
                    id = u.mediaId,
                    filename = u.fileName,
                    contentType = u.mimeType,
                    size = u.size,
                    url = url,
                    mediaId = u.mediaId,
                    decryptionKeyBase64 = Base64.getEncoder().encodeToString(u.decryptionKey),
                )
            }
            val localMsg = GmMessageDto(
                id = msgId,
                conversationId = conversationId,
                accountId = acctId,
                content = trimmed,
                timestampMs = tsMs,
                timestampIso = Instant.ofEpochMilli(tsMs).toString(),
                author = GmParticipantDto(
                    id = acctId,
                    displayName = protocol.currentSession().accountDisplayName,
                    isSelf = true,
                ),
                attachments = mappedAtts,
                replyToId = replyToId.orEmpty(),
                rawOrder = tsMs,
            )
            store.upsertMessages(listOf(localMsg))
            if (conv != null) {
                store.upsertConversations(
                    listOf(
                        conv.copy(
                            lastMessageId = msgId,
                            latestMessageAt = localMsg.timestampIso,
                            rawUpdatedAt = tsMs,
                        )
                    )
                )
            }
            if (claimId.isNotEmpty()) {
                store.completeSendClaim(claimId, conversationId, localMsg.toPublicJson().put("timestampMs", tsMs).toString())
            }
            emitEvent("message.created", localMsg.toPublicJson())
            return localMsg
        } catch (e: Exception) {
            if (claimId.isNotEmpty()) {
                store.releaseSendClaim(claimId)
            }
            throw e
        }
    }

    suspend fun reactMessage(conversationId: String, messageId: String, emoji: String, remove: Boolean): Boolean {
        val conv = store.getConversation(conversationId)
        val simPayload = conv?.simNumber?.takeIf { it > 0 }?.let { SIMPayload(2, it) }
        val resp = protocol.sendReaction(messageId, emoji, remove, simPayload)
        if (resp.success) {
            val evtName = if (remove) "message.reaction.removed" else "message.reaction.added"
            emitEvent(
                evtName,
                JSONObject()
                    .put("channelId", conversationId)
                    .put("messageId", messageId)
                    .put("emoji", emoji)
                    .put("isSelf", true)
            )
        }
        return resp.success
    }

    suspend fun deleteMessage(conversationId: String, messageId: String): Boolean {
        val resp = protocol.deleteMessage(messageId)
        if (resp.success) {
            store.deleteMessage(conversationId, messageId)
        }
        return resp.success
    }

    suspend fun markRead(conversationId: String, messageId: String) {
        protocol.markRead(conversationId, messageId)
        store.markConversationRead(conversationId)
    }

    suspend fun sendTyping(conversationId: String) {
        val conv = store.getConversation(conversationId)
        val simPayload = conv?.simNumber?.takeIf { it > 0 }?.let { SIMPayload(2, it) }
        protocol.setTyping(conversationId, typing = true, simPayload = simPayload)
    }

    suspend fun fetchAttachment(
        url: String,
        channelId: String? = null,
        messageId: String? = null,
    ): GmFetchedAttachment {
        val att = store.findAttachmentByUrl(url, channelId, messageId)
            ?: throw IllegalArgumentException("Attachment metadata not found for $url")
        val mediaId = att.mediaId.ifEmpty { att.thumbnailMediaId }
        val keyB64 = if (att.mediaId.isNotEmpty()) att.decryptionKeyBase64 else att.thumbnailDecryptionKeyBase64
        require(mediaId.isNotEmpty() && keyB64.isNotEmpty()) {
            "Attachment $url is missing decryption metadata"
        }
        val cacheKey = "gm:$mediaId"
        val cached = store.getCachedMedia(cacheKey)
        if (cached != null) {
            return GmFetchedAttachment(
                bytes = cached,
                contentType = att.contentType.ifEmpty { "application/octet-stream" },
                filename = att.filename.ifEmpty { "attachment" },
                url = url,
                refreshed = false,
            )
        }
        val key = Base64.getDecoder().decode(keyB64)
        val bytes = protocol.downloadMediaBytes(mediaId, key)
        store.putCachedMedia(cacheKey, bytes)
        return GmFetchedAttachment(
            bytes = bytes,
            contentType = att.contentType.ifEmpty { "application/octet-stream" },
            filename = att.filename.ifEmpty { "attachment" },
            url = url,
            refreshed = false,
        )
    }

    // --- Live Event Handling ---

    internal fun handleUpdateEvents(events: UpdateEvents, isOld: Boolean) {
        if (isOld) return
        val acctId = currentAccountId()
        events.conversationEvent?.let { ce ->
            val mapped = ce.data.mapNotNull { mapConversation(it, acctId) }
            if (mapped.isNotEmpty()) {
                store.upsertConversations(mapped)
                emitEvent("conversations.updated", JSONObject().put("accountId", acctId))
            }
        }
        events.messageEvent?.let { me ->
            for (raw in me.data) {
                val convId = raw.resolvedConversationID
                val msgId = raw.resolvedMessageID
                if (convId.isEmpty() || msgId.isEmpty()) continue
                if (raw.messageStatus?.isDeleted == true) {
                    store.deleteMessage(convId, msgId)
                    continue
                }
                val conv = store.getConversation(convId)
                val prev = store.getMessage(convId, msgId)
                val mapped = mapMessage(raw, conv, acctId) ?: continue
                store.upsertMessages(listOf(mapped))
                if (conv != null && mapped.timestampMs >= conv.rawUpdatedAt) {
                    store.upsertConversations(
                        listOf(
                            conv.copy(
                                lastMessageId = mapped.id,
                                latestMessageAt = mapped.timestampIso,
                                rawUpdatedAt = mapped.timestampMs,
                                hasUnread = if (mapped.author?.isSelf == true) conv.hasUnread else true,
                            )
                        )
                    )
                }
                if (prev == null) {
                    emitEvent("message.created", mapped.toPublicJson())
                } else {
                    emitEvent("message.updated", mapped.toPublicJson())
                    emitReactionDiffs(convId, msgId, prev.reactions, mapped.reactions)
                }
            }
        }
    }

    private fun emitReactionDiffs(
        convId: String,
        msgId: String,
        oldReactions: List<GmReactionDto>,
        newReactions: List<GmReactionDto>,
    ) {
        val oldMap = oldReactions.associateBy { it.emoji }
        val newMap = newReactions.associateBy { it.emoji }
        for ((emoji, nr) in newMap) {
            val oldCount = oldMap[emoji]?.count ?: 0
            if (nr.count > oldCount) {
                emitEvent(
                    "message.reaction.added",
                    JSONObject()
                        .put("channelId", convId)
                        .put("messageId", msgId)
                        .put("emoji", emoji)
                        .put("isSelf", nr.byMe)
                )
            }
        }
        for ((emoji, or) in oldMap) {
            val newCount = newMap[emoji]?.count ?: 0
            if (newCount < or.count) {
                emitEvent(
                    "message.reaction.removed",
                    JSONObject()
                        .put("channelId", convId)
                        .put("messageId", msgId)
                        .put("emoji", emoji)
                        .put("isSelf", or.byMe)
                )
            }
        }
    }

    // --- Background Delta Drain (WorkManager) ---

    suspend fun runBackgroundDeltaDrain(): Int {
        if (!protocol.currentSession().isUsable) {
            val saved = vault.load() ?: return 0
            if (!saved.isUsable) return 0
            protocol.restoreSession(saved)
        }
        return protocol.drainLongPoll()
    }

    // --- DesktopSyncBridge State Machine ---

    private fun accountSyncKey(uid: String, accountId: String): String =
        "$uid:googlemessages:$accountId"

    private fun getOrCreateSyncState(uid: String, accountId: String): GmCloudSyncState {
        val key = accountSyncKey(uid, accountId)
        return store.getCloudSyncState(key) ?: GmCloudSyncState(accountKey = key, uid = uid)
    }

    fun chatSyncStatus(uid: String): JSONArray {
        val out = JSONArray()
        val acctId = currentAccountId()
        if (uid.isBlank() || acctId.isEmpty() || !protocol.currentSession().isUsable) {
            return out
        }
        val s = protocol.currentSession()
        val state = getOrCreateSyncState(uid, acctId)
        val convs = store.listConversations()
        val chatsArr = JSONArray()
        for (c in convs) {
            val sync = store.getThreadSync(c.id)
            chatsArr.put(
                JSONObject()
                    .put("id", c.id)
                    .put("enabled", state.accountEnabled && c.id !in state.excludedChatIds)
                    .put("complete", sync?.complete == true)
            )
        }
        val exclArr = JSONArray()
        for (id in state.excludedChatIds.sorted()) exclArr.put(id)

        val queued = state.accountEnabled && (
            state.sourceId.isEmpty() ||
                computeCatalogDigest(convs, state.excludedChatIds) != state.catalogDigest ||
                hasUndeliveredMessages(state, convs)
            )
        out.put(
            JSONObject()
                .put("key", state.accountKey)
                .put("provider", "googlemessages")
                .put("accountId", acctId)
                .put("displayName", s.accountDisplayName)
                .put("handle", s.phoneNumber.ifEmpty { s.email })
                .put("syncMode", "account")
                .put("accountEnabled", state.accountEnabled)
                .put("hasConsented", state.hasConsented)
                .put("excludedChatIds", exclArr)
                .put("catalogCount", convs.size)
                .put("chats", chatsArr)
                .put("error", state.lastError)
                .put("lastSynced", state.lastSynced)
                .put("queued", queued)
        )
        return out
    }

    fun chatSyncAccount(uid: String, accountId: String, enabled: Boolean): JSONArray {
        val targetAcct = accountId.ifBlank { currentAccountId() }
        if (uid.isBlank() || targetAcct.isBlank()) return chatSyncStatus(uid)
        val prev = getOrCreateSyncState(uid, targetAcct)
        val next = prev.copy(
            accountEnabled = enabled,
            hasConsented = prev.hasConsented || enabled,
            lastError = "",
            backoffUntilMs = 0L,
        )
        store.upsertCloudSyncState(next)
        return chatSyncStatus(uid)
    }

    fun chatSyncSelect(uid: String, threadId: String, enabled: Boolean, accountId: String? = null): JSONArray {
        val targetAcct = accountId?.takeIf { it.isNotBlank() } ?: currentAccountId()
        if (uid.isBlank() || targetAcct.isBlank() || threadId.isBlank()) return chatSyncStatus(uid)
        val prev = getOrCreateSyncState(uid, targetAcct)
        val nextExcluded = LinkedHashSet(prev.excludedChatIds)
        if (enabled) nextExcluded.remove(threadId) else nextExcluded.add(threadId)
        store.upsertCloudSyncState(
            prev.copy(
                excludedChatIds = nextExcluded,
                catalogDigest = "", // trigger catalog refresh on exclusion change
                lastError = "",
                backoffUntilMs = 0L,
            )
        )
        return chatSyncStatus(uid)
    }

    fun chatSyncTouch(
        uid: String,
        threadId: String,
        accountId: String? = null,
        refreshCatalog: Boolean = false,
        force: Boolean = false,
    ) {
        val targetAcct = accountId?.takeIf { it.isNotBlank() } ?: currentAccountId()
        if (uid.isBlank() || targetAcct.isBlank()) return
        val state = getOrCreateSyncState(uid, targetAcct)
        if (threadId.isNotBlank()) {
            store.enqueuePriorityThread(state.accountKey, threadId, nowMs())
        }
        if (refreshCatalog || force) {
            store.upsertCloudSyncState(
                state.copy(
                    catalogDigest = if (refreshCatalog) "" else state.catalogDigest,
                    backoffUntilMs = if (force) 0L else state.backoffUntilMs,
                )
            )
        }
    }

    fun chatSyncPrepare(uid: String): JSONObject? {
        val acctId = currentAccountId()
        if (uid.isBlank() || acctId.isEmpty() || !protocol.currentSession().isUsable) return null
        val state = getOrCreateSyncState(uid, acctId)
        val now = nowMs()
        if (state.backoffUntilMs > now) return null

        // 1. Pause if disabled while still registered
        if (!state.accountEnabled) {
            if (state.sourceId.isNotEmpty()) {
                return JSONObject()
                    .put("kind", "pause")
                    .put("key", state.accountKey)
                    .put("provider", "googlemessages")
                    .put("sourceId", state.sourceId)
            }
            return null
        }

        val session = protocol.currentSession()

        // 2. Register if no sourceId yet
        if (state.sourceId.isEmpty()) {
            val registration = JSONObject()
                .put("accountId", acctId)
                .put("deviceId", deviceId)
                .put("displayName", session.accountDisplayName)
                .put("consentVersion", CONSENT_VERSION)
            return JSONObject()
                .put("kind", "register")
                .put("key", state.accountKey)
                .put("provider", "googlemessages")
                .put("registration", registration)
        }

        // 3. Catalog if digest differs (skip while initial/full catalog sync is still paging conversations)
        val allConvs = store.listConversations()
        val includedConvs = allConvs.filterNot { it.id in state.excludedChatIds }
        val digest = computeCatalogDigest(allConvs, state.excludedChatIds)
        if (!catalogRunning.get() && includedConvs.isNotEmpty() && digest != state.catalogDigest) {
            val convsArr = JSONArray()
            for (c in includedConvs.take(MAX_CATALOG_BATCH_SIZE)) {
                convsArr.put(
                    JSONObject().apply {
                        put("threadId", c.id)
                        put("threadName", utf8Truncate(c.title, MAX_THREAD_NAME_BYTES))
                        put("threadKind", normalizeCloudThreadKind(c.kind))
                        if (c.handle.isNotEmpty()) put("handle", c.handle.take(64))
                        val safeAvatar = sanitizeCloudUrl(c.avatarUrl)
                        if (safeAvatar.isNotEmpty()) put("avatarUrl", safeAvatar)
                        if (c.latestMessageAt.isNotEmpty()) put("latestMessageAt", c.latestMessageAt)
                        if (c.archived) put("archived", true)
                    }
                )
            }
            val batch = JSONObject()
                .put("accountDisplayName", session.accountDisplayName)
                .put("accountHandle", session.phoneNumber.ifEmpty { session.email })
                .put("conversations", convsArr)
            return JSONObject()
                .put("kind", "catalog")
                .put("key", state.accountKey)
                .put("provider", "googlemessages")
                .put("sourceId", state.sourceId)
                .put("catalogDigest", digest)
                .put("batch", batch)
        }

        // 4. Ingest undelivered messages (priority threads first, then active threads; max 25)
        val orderedThreads = LinkedHashSet<String>()
        for (p in store.listPriorityThreads(state.accountKey)) {
            if (p !in state.excludedChatIds) orderedThreads.add(p)
        }
        val cutoffMs = now - ACTIVE_THREAD_WINDOW_MS
        for (c in includedConvs) {
            if (c.rawUpdatedAt >= cutoffMs || orderedThreads.size < MAX_INITIAL_ACTIVE_THREADS) {
                orderedThreads.add(c.id)
            }
        }

        val batchMessages = JSONArray()
        val batchPairs = mutableListOf<Pair<String, String>>()
        val nonPersistablePairs = mutableListOf<Pair<String, String>>()
        var maxTs = 0L
        var lastId = ""
        for (threadId in orderedThreads) {
            val remaining = MAX_INGEST_BATCH_SIZE - batchPairs.size
            if (remaining <= 0) break
            val msgs = store.listUndeliveredMessages(state.accountKey, threadId, limit = remaining)
            val conv = store.getConversation(threadId)
            for (m in msgs) {
                if (batchPairs.size >= MAX_INGEST_BATCH_SIZE) break
                val normalized = normalizeCloudSyncMessage(m, conv)
                if (normalized == null) {
                    nonPersistablePairs.add(threadId to m.id)
                    continue
                }
                batchMessages.put(normalized)
                batchPairs.add(threadId to m.id)
                if (m.timestampMs >= maxTs) {
                    maxTs = m.timestampMs
                    lastId = m.id
                }
            }
        }
        if (nonPersistablePairs.isNotEmpty()) {
            store.markMessagesDelivered(state.accountKey, nonPersistablePairs)
        }
        if (batchPairs.isEmpty()) return null

        val candidateCursor = "$maxTs:$lastId"
        val nextCursor = if (candidateCursor == state.cursor) {
            "$candidateCursor:$now"
        } else {
            candidateCursor
        }
        pendingIngestBatches[state.accountKey] = batchPairs
        val batch = JSONObject()
            .put("previousCursor", state.cursor)
            .put("cursor", nextCursor)
            .put("messages", batchMessages)
        return JSONObject()
            .put("kind", "ingest")
            .put("key", state.accountKey)
            .put("provider", "googlemessages")
            .put("sourceId", state.sourceId)
            .put("batch", batch)
    }

    fun chatSyncRegistered(uid: String, key: String, sourceId: String, cursor: String) {
        val prev = store.getCloudSyncState(key) ?: GmCloudSyncState(key, uid)
        store.upsertCloudSyncState(
            prev.copy(
                sourceId = sourceId,
                cursor = cursor,
                hasConsented = true,
                lastError = "",
                backoffUntilMs = 0L,
            )
        )
    }

    fun chatSyncCatalogAck(uid: String, key: String, catalogDigest: String) {
        val prev = store.getCloudSyncState(key) ?: GmCloudSyncState(key, uid)
        store.upsertCloudSyncState(
            prev.copy(
                catalogDigest = catalogDigest,
                lastError = "",
                backoffUntilMs = 0L,
            )
        )
    }

    fun chatSyncAck(uid: String, key: String, sourceId: String, cursor: String) {
        val deliveredPairs = pendingIngestBatches.remove(key).orEmpty()
        if (deliveredPairs.isNotEmpty()) {
            store.markMessagesDelivered(key, deliveredPairs)
            for (threadId in deliveredPairs.map { it.first }.distinct()) {
                store.removePriorityThread(key, threadId)
            }
        }
        val prev = store.getCloudSyncState(key) ?: GmCloudSyncState(key, uid)
        store.upsertCloudSyncState(
            prev.copy(
                sourceId = sourceId.ifEmpty { prev.sourceId },
                cursor = cursor,
                lastSynced = Instant.ofEpochMilli(nowMs()).toString(),
                lastError = "",
                backoffUntilMs = 0L,
            )
        )
    }

    fun chatSyncPaused(uid: String, key: String) {
        pendingIngestBatches.remove(key)
        val prev = store.getCloudSyncState(key) ?: GmCloudSyncState(key, uid)
        store.upsertCloudSyncState(
            prev.copy(
                sourceId = "",
                catalogDigest = "",
                accountEnabled = false,
                lastError = "",
                backoffUntilMs = 0L,
            )
        )
    }

    fun chatSyncFailed(uid: String, key: String, reason: String?, code: String?, status: Int?) {
        pendingIngestBatches.remove(key)
        val prev = store.getCloudSyncState(key) ?: GmCloudSyncState(key, uid)
        val checkpointConflict = code == "desktop_chat_checkpoint_conflict" || status == 409
        val backoffMs = if (checkpointConflict) 5_000L else 60_000L
        store.upsertCloudSyncState(
            prev.copy(
                sourceId = if (checkpointConflict) "" else prev.sourceId,
                cursor = if (checkpointConflict) "" else prev.cursor,
                lastError = reason?.trim().orEmpty().take(280),
                backoffUntilMs = nowMs() + backoffMs,
            )
        )
    }

    fun isThreadExcludedFromCloudSync(uid: String, threadId: String): Boolean {
        val acctId = currentAccountId()
        if (uid.isBlank() || acctId.isEmpty()) return false
        val state = store.getCloudSyncState(accountSyncKey(uid, acctId)) ?: return false
        return threadId in state.excludedChatIds
    }

    private fun hasUndeliveredMessages(state: GmCloudSyncState, convs: List<GmConversationDto>): Boolean {
        for (c in convs) {
            if (c.id in state.excludedChatIds) continue
            if (store.hasAnyUndeliveredMessages(state.accountKey, c.id)) return true
        }
        return false
    }

    internal fun setCatalogRunningForTest(running: Boolean) {
        catalogRunning.set(running)
    }

    internal fun computeCatalogDigest(
        convs: List<GmConversationDto>,
        excludedChatIds: Set<String>,
    ): String {
        val canonical = convs
            .filterNot { it.id in excludedChatIds }
            .sortedBy { it.id }
            .joinToString("\n") { c ->
                // Intentionally excludes volatile `hasUnread` because backend SyncDesktopCatalog
                // does not store unread state, preventing redundant /catalog storms on read flips.
                "${c.id}|${c.title}|${c.kind}|${c.handle}|${c.latestMessageAt}|${c.archived}"
            }
        return GmCrypto.sha256Hex(canonical.toByteArray(StandardCharsets.UTF_8))
    }

    // --- Mapping & Normalization ---

    internal fun mapConversation(
        raw: Conversation,
        accountId: String,
        archivedOverride: Boolean? = null,
    ): GmConversationDto? {
        val id = raw.resolvedConversationID
        if (id.isEmpty()) return null
        val participants = raw.participants.map { p ->
            val pid = p.id?.participantID?.ifEmpty { p.id.number }.orEmpty()
            val name = p.fullName.ifEmpty { p.firstName.ifEmpty { p.formattedNumber.ifEmpty { p.id?.number.orEmpty() } } }
            val handle = p.formattedNumber.ifEmpty { p.id?.number.orEmpty() }
            GmParticipantDto(
                id = pid,
                displayName = name,
                handle = handle,
                isSelf = p.isMe,
            )
        }
        val other = participants.firstOrNull { !it.isSelf }
        val title = raw.name.ifEmpty { other?.displayName?.ifEmpty { other.handle } ?: id }
        val handle = other?.handle.orEmpty()
        val tsMs = if (raw.lastMessageTimestamp > 1_000_000_000_000_000L) {
            raw.lastMessageTimestamp / 1000L
        } else {
            raw.lastMessageTimestamp
        }
        val latestIso = if (tsMs > 0L) Instant.ofEpochMilli(tsMs).toString() else ""
        val archived = archivedOverride
            ?: (raw.status == GmConversationStatus.ARCHIVED || raw.status == GmConversationStatus.KEEP_ARCHIVED)
        val simNumber = raw.simCard?.simData?.simPayload?.simNumber ?: 0
        return GmConversationDto(
            id = id,
            accountId = accountId,
            title = title,
            kind = if (raw.isGroupChat) "group" else "direct",
            handle = handle,
            avatarUrl = sanitizeCloudUrl(raw.groupAvatarURL),
            participants = participants,
            lastMessageId = raw.resolvedLatestMessageID,
            latestMessageAt = latestIso,
            hasUnread = raw.unread,
            archived = archived,
            rawUpdatedAt = tsMs,
            simNumber = simNumber,
        )
    }

    internal fun mapMessage(
        raw: Message,
        conv: GmConversationDto?,
        accountId: String,
    ): GmMessageDto? {
        val id = raw.resolvedMessageID
        val convId = raw.resolvedConversationID.ifEmpty { conv?.id.orEmpty() }
        if (id.isEmpty() || convId.isEmpty()) return null
        if (raw.messageStatus?.isDeleted == true) return null

        val tsMs = if (raw.timestamp > 1_000_000_000_000_000L) raw.timestamp / 1000L else raw.timestamp
        val tsIso = if (tsMs > 0L) Instant.ofEpochMilli(tsMs).toString() else Instant.EPOCH.toString()

        val textParts = mutableListOf<String>()
        if (raw.subject.isNotBlank()) textParts.add(raw.subject)
        val attachments = mutableListOf<GmAttachmentDto>()
        val enc = Base64.getEncoder()

        for ((idx, info) in raw.messageInfo.withIndex()) {
            info.messageContent?.content?.takeIf { it.isNotEmpty() }?.let { textParts.add(it) }
            info.mediaContent?.let { mc ->
                val mediaId = mc.mediaID.ifEmpty { mc.thumbnailMediaID }
                val attId = mediaId.ifEmpty { "att-$idx" }
                val localUrl = if (mediaId.isNotEmpty()) {
                    "local-media://googlemessages/$convId/$id/$mediaId"
                } else ""
                attachments.add(
                    GmAttachmentDto(
                        id = attId,
                        filename = mc.mediaName.ifEmpty { inferDefaultFilename(mc.mimeType, idx) },
                        contentType = mc.mimeType.ifEmpty { "application/octet-stream" },
                        size = mc.size,
                        url = localUrl,
                        width = mc.dimensions?.width ?: 0L,
                        height = mc.dimensions?.height ?: 0L,
                        mediaId = mc.mediaID,
                        decryptionKeyBase64 = if (mc.decryptionKey.isNotEmpty()) enc.encodeToString(mc.decryptionKey) else "",
                        thumbnailMediaId = mc.thumbnailMediaID,
                        thumbnailDecryptionKeyBase64 = if (mc.thumbnailDecryptionKey.isNotEmpty()) enc.encodeToString(mc.thumbnailDecryptionKey) else "",
                    )
                )
            }
            info.locationContent?.messageContent?.content?.takeIf { it.isNotEmpty() }?.let { textParts.add(it) }
        }

        val isOutgoing = raw.messageStatus?.isOutgoing == true || raw.senderParticipant?.isMe == true
        val senderP = raw.senderParticipant
        val matchedParticipant = conv?.participants?.firstOrNull {
            it.id == raw.participantID || (isOutgoing && it.isSelf)
        }
        val author = when {
            senderP != null -> GmParticipantDto(
                id = senderP.id?.participantID?.ifEmpty { senderP.id.number } ?: raw.participantID,
                displayName = senderP.fullName.ifEmpty { senderP.firstName.ifEmpty { senderP.formattedNumber } },
                handle = senderP.formattedNumber.ifEmpty { senderP.id?.number.orEmpty() },
                isSelf = senderP.isMe || isOutgoing,
            )
            matchedParticipant != null -> matchedParticipant.copy(isSelf = matchedParticipant.isSelf || isOutgoing)
            else -> GmParticipantDto(
                id = raw.participantID.ifEmpty { if (isOutgoing) accountId else convId },
                displayName = if (isOutgoing) protocol.currentSession().accountDisplayName else (conv?.title ?: ""),
                handle = if (isOutgoing) protocol.currentSession().phoneNumber else (conv?.handle ?: ""),
                isSelf = isOutgoing,
            )
        }

        val myIds = conv?.participants?.filter { it.isSelf }?.map { it.id }?.toSet().orEmpty()
        val reactions = raw.reactions.mapNotNull { rx ->
            val emoji = rx.data?.unicode.orEmpty()
            if (emoji.isEmpty()) return@mapNotNull null
            GmReactionDto(
                emoji = emoji,
                count = maxOf(1, rx.participantIDs.size),
                byMe = rx.participantIDs.any { it in myIds },
            )
        }

        return GmMessageDto(
            id = id,
            conversationId = convId,
            accountId = accountId,
            content = textParts.joinToString("\n"),
            timestampMs = tsMs,
            timestampIso = tsIso,
            author = author,
            attachments = attachments,
            reactions = reactions,
            replyToId = raw.replyMessage?.messageID.orEmpty(),
            rawOrder = tsMs,
        )
    }

    private fun inferDefaultFilename(mimeType: String, index: Int): String {
        val ext = when (mimeType.lowercase()) {
            "image/jpeg" -> "jpg"
            "image/png" -> "png"
            "image/gif" -> "gif"
            "image/webp" -> "webp"
            "video/mp4" -> "mp4"
            "audio/mpeg" -> "mp3"
            "audio/ogg" -> "ogg"
            else -> "bin"
        }
        return "media-${index + 1}.$ext"
    }

    private fun emitEvent(name: String, data: JSONObject? = null) {
        onEvent(
            GmChannelEvent(
                service = "googlemessages",
                event = name,
                accountId = currentAccountId(),
                data = data,
            )
        )
    }

    companion object {
        const val CONSENT_VERSION = "2026-11-desktop-chat-account-v1"
        private const val ACTIVE_THREAD_WINDOW_MS = 14L * 24L * 3600L * 1000L
        private const val MAX_INITIAL_ACTIVE_THREADS = 25
        private const val MAX_CATALOG_PAGES_PER_FOLDER = 20
        private const val THREAD_FETCH_COOLDOWN_MS = 5_000L
        private const val MAX_CATALOG_BATCH_SIZE = 200
        internal const val MAX_INGEST_BATCH_SIZE = 25
        private const val MAX_CLOUD_URL_BYTES = 2048
        private const val MAX_TEXT_BYTES = 32 * 1024
        private const val MAX_THREAD_NAME_BYTES = 1024
        private const val MAX_SENDER_NAME_BYTES = 1024
        private const val MAX_ATTACHMENT_NAME_BYTES = 256
        private val SUPPORTED_CLOUD_THREAD_KINDS = setOf("dm", "group", "group-dm", "channel", "supergroup")

        fun normalizeCloudThreadKind(kind: String): String {
            if (kind == "direct") return "dm"
            if (kind in SUPPORTED_CLOUD_THREAD_KINDS) return kind
            return "dm"
        }

        fun utf8Truncate(value: String, maxBytes: Int): String {
            if (value.toByteArray(StandardCharsets.UTF_8).size <= maxBytes) return value
            var end = value.length
            while (end > 0 && value.substring(0, end).toByteArray(StandardCharsets.UTF_8).size > maxBytes) {
                end--
            }
            if (end > 0 && Character.isHighSurrogate(value[end - 1])) {
                end--
            }
            return value.substring(0, end)
        }

        /**
         * Shared accountId formula (Section 4.1) — MUST match Ditto Desktop verbatim so
         * pairing Desktop and Android to the same phone merges into the same cloud threads.
         */
        fun deriveAccountId(displayName: String, sessionKey: String = ""): String {
            val cleaned = displayName.trim()
                .replace(Regex("[^A-Za-z0-9._-]+"), "-")
                .trim('-')
                .take(32)
            val seed = displayName.ifEmpty { sessionKey.ifEmpty { "googlemessages" } }
            val suffix = GmCrypto.sha256Hex(seed.toByteArray(StandardCharsets.UTF_8)).take(12)
            return if (cleaned.isNotEmpty()) "gm-$cleaned-$suffix" else "gm-$suffix"
        }

        fun inferAttachmentType(contentType: String, filename: String): String {
            val lower = contentType.lowercase()
            return when {
                lower.startsWith("image/") || filename.matches(Regex(".*\\.(png|jpe?g|gif|webp|avif|bmp)$", RegexOption.IGNORE_CASE)) -> "image"
                lower.startsWith("video/") || filename.matches(Regex(".*\\.(mp4|mov|webm|m4v|mkv)$", RegexOption.IGNORE_CASE)) -> "video"
                lower.startsWith("audio/") || filename.matches(Regex(".*\\.(mp3|wav|ogg|opus|m4a|aac)$", RegexOption.IGNORE_CASE)) -> "audio"
                else -> "file"
            }
        }

        /**
         * Validates non-empty cloud URLs: MUST be `https://`, NO userinfo, and <= 2048 UTF-8 bytes.
         */
        fun sanitizeCloudUrl(rawUrl: String): String {
            val trimmed = rawUrl.trim()
            if (trimmed.isEmpty()) return ""
            if (!trimmed.startsWith("https://", ignoreCase = true)) return ""
            if (trimmed.toByteArray(StandardCharsets.UTF_8).size > MAX_CLOUD_URL_BYTES) return ""
            val uri = runCatching { URI(trimmed) }.getOrNull() ?: return ""
            if (!uri.scheme.equals("https", ignoreCase = true)) return ""
            if (uri.host.isNullOrBlank()) return ""
            if (uri.rawUserInfo != null || uri.rawAuthority?.contains('@') == true) return ""
            return trimmed
        }

        /**
         * Normalizes a local attachment for cloud ingest (Section 4.2):
         * - `local-media://googlemessages/...` -> `url: ""` (preserved, NEVER rejected)
         * - Non-empty remote URL -> MUST pass `sanitizeCloudUrl`, otherwise attachment is rejected (`null`)
         */
        fun normalizeCloudAttachment(att: GmAttachmentDto): JSONObject? {
            val rawUrl = att.url.trim()
            val normalizedUrl = when {
                rawUrl.isEmpty() -> ""
                rawUrl.startsWith("local-media://googlemessages/") -> ""
                else -> {
                    val safe = sanitizeCloudUrl(rawUrl)
                    if (safe.isEmpty()) return null
                    safe
                }
            }
            return JSONObject().apply {
                put("url", normalizedUrl)
                put("type", inferAttachmentType(att.contentType, att.filename))
                put("name", utf8Truncate(att.filename.ifEmpty { "Attachment" }, MAX_ATTACHMENT_NAME_BYTES).ifEmpty { "Attachment" })
                if (att.id.isNotEmpty()) put("sourceId", utf8Truncate(att.id, 256))
                if (att.contentType.isNotEmpty()) put("contentType", att.contentType.trim().take(128))
                if (att.size > 0L) put("size", att.size)
                if (att.width > 0L) put("width", att.width)
                if (att.height > 0L) put("height", att.height)
            }
        }

        /**
         * Normalizes a message into Ditto backend's exact `chatconnect.RawMessage` JSON schema
         * (matching `desktop/runtime/src/chat-sync.cjs` and backend `DisallowUnknownFields()`).
         * Returns `null` for non-persistable messages (empty text and no attachments).
         */
        fun normalizeCloudSyncMessage(m: GmMessageDto, conv: GmConversationDto?): JSONObject? {
            val attArr = JSONArray()
            for (att in m.attachments.take(10)) {
                normalizeCloudAttachment(att)?.let { attArr.put(it) }
            }
            val text = utf8Truncate(m.content, MAX_TEXT_BYTES)
            if (text.isBlank() && attArr.length() == 0) {
                return null
            }
            val timestamp = m.timestampIso.ifBlank {
                if (m.timestampMs > 0L) Instant.ofEpochMilli(m.timestampMs).toString() else ""
            }
            if (m.id.isBlank() || m.conversationId.isBlank() || timestamp.isBlank()) {
                return null
            }
            val reactionsArr = JSONArray()
            for (r in m.reactions.filter { it.count > 0 && it.emoji.isNotEmpty() }.take(30)) {
                reactionsArr.put(
                    JSONObject()
                        .put("emoji", r.emoji.take(64))
                        .put("count", r.count)
                        .put("byMe", r.byMe)
                )
            }
            val author = m.author
            val handle = author?.handle?.trim().orEmpty()
            val safeAvatar = sanitizeCloudUrl(author?.avatarUrl.orEmpty())
            return JSONObject().apply {
                put("threadId", m.conversationId.take(512))
                put("threadName", utf8Truncate(conv?.title.orEmpty(), MAX_THREAD_NAME_BYTES))
                put("threadKind", normalizeCloudThreadKind(conv?.kind ?: "direct"))
                put("messageId", m.id.take(512))
                put("timestamp", timestamp)
                if (m.editedAt.isNotBlank()) put("editedAt", m.editedAt)
                put("text", text)
                put("senderId", (author?.id ?: "").take(512))
                put("senderName", utf8Truncate(author?.displayName.orEmpty(), MAX_SENDER_NAME_BYTES))
                if (handle.isNotEmpty() && handle.codePointCount(0, handle.length) <= 64) {
                    put("senderHandle", handle)
                }
                if (safeAvatar.isNotEmpty()) put("senderAvatarUrl", safeAvatar)
                put("isFromSelf", author?.isSelf == true)
                if (m.replyToId.isNotBlank()) put("replyToMessageId", m.replyToId.take(512))
                put("attachments", attArr)
                if (reactionsArr.length() > 0) put("reactions", reactionsArr)
            }
        }
    }
}

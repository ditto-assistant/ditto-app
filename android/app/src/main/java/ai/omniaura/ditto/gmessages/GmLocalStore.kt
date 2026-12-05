package ai.omniaura.ditto.gmessages

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap

// --- Local Domain Models ---

data class GmParticipantDto(
    val id: String = "",
    val displayName: String = "",
    val handle: String = "",
    val avatarUrl: String = "",
    val isSelf: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        if (id.isNotEmpty()) put("id", id)
        if (displayName.isNotEmpty()) put("displayName", displayName)
        if (handle.isNotEmpty()) put("handle", handle)
        if (avatarUrl.isNotEmpty()) put("avatarUrl", avatarUrl)
        if (isSelf) put("isSelf", true)
    }

    companion object {
        fun fromJson(obj: JSONObject): GmParticipantDto = GmParticipantDto(
            id = obj.optString("id", ""),
            displayName = obj.optString("displayName", ""),
            handle = obj.optString("handle", ""),
            avatarUrl = obj.optString("avatarUrl", ""),
            isSelf = obj.optBoolean("isSelf", false),
        )
    }
}

data class GmAttachmentDto(
    val id: String = "",
    val filename: String = "",
    val contentType: String = "",
    val size: Long = 0L,
    val url: String = "",
    val width: Long = 0L,
    val height: Long = 0L,
    // Internal encrypted download metadata (never exposed to WebView or cloud)
    val mediaId: String = "",
    val decryptionKeyBase64: String = "",
    val thumbnailMediaId: String = "",
    val thumbnailDecryptionKeyBase64: String = "",
) {
    fun toPublicJson(): JSONObject = JSONObject().apply {
        if (id.isNotEmpty()) put("id", id)
        if (filename.isNotEmpty()) put("filename", filename)
        if (contentType.isNotEmpty()) put("contentType", contentType)
        if (size > 0L) put("size", size)
        if (url.isNotEmpty()) put("url", url)
        if (width > 0L) put("width", width)
        if (height > 0L) put("height", height)
    }

    fun toStorageJson(protector: GmFieldProtector = PassThroughFieldProtector): JSONObject = toPublicJson().apply {
        if (mediaId.isNotEmpty()) put("_mediaId", mediaId)
        if (decryptionKeyBase64.isNotEmpty()) put("_decryptionKey", protector.encryptString(decryptionKeyBase64))
        if (thumbnailMediaId.isNotEmpty()) put("_thumbnailMediaId", thumbnailMediaId)
        if (thumbnailDecryptionKeyBase64.isNotEmpty()) {
            put("_thumbnailDecryptionKey", protector.encryptString(thumbnailDecryptionKeyBase64))
        }
    }

    companion object {
        fun fromJson(obj: JSONObject, protector: GmFieldProtector = PassThroughFieldProtector): GmAttachmentDto = GmAttachmentDto(
            id = obj.optString("id", ""),
            filename = obj.optString("filename", ""),
            contentType = obj.optString("contentType", ""),
            size = obj.optLong("size", 0L),
            url = obj.optString("url", ""),
            width = obj.optLong("width", 0L),
            height = obj.optLong("height", 0L),
            mediaId = obj.optString("_mediaId", ""),
            decryptionKeyBase64 = protector.decryptString(obj.optString("_decryptionKey", "")),
            thumbnailMediaId = obj.optString("_thumbnailMediaId", ""),
            thumbnailDecryptionKeyBase64 = protector.decryptString(obj.optString("_thumbnailDecryptionKey", "")),
        )
    }
}

data class GmReactionDto(
    val emoji: String = "",
    val count: Int = 0,
    val byMe: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("emoji", emoji)
        put("count", count)
        put("byMe", byMe)
    }

    companion object {
        fun fromJson(obj: JSONObject): GmReactionDto = GmReactionDto(
            emoji = obj.optString("emoji", ""),
            count = obj.optInt("count", 0),
            byMe = obj.optBoolean("byMe", false),
        )
    }
}

data class GmConversationDto(
    val id: String,
    val accountId: String = "",
    val title: String,
    val kind: String = "direct", // "direct" | "group"
    val handle: String = "",
    val avatarUrl: String = "",
    val participants: List<GmParticipantDto> = emptyList(),
    val lastMessageId: String = "",
    val latestMessageAt: String = "",
    val hasUnread: Boolean = false,
    val archived: Boolean = false,
    val rawUpdatedAt: Long = 0L,
    val simNumber: Int = 0,
) {
    fun toPublicJson(): JSONObject = JSONObject().apply {
        put("id", id)
        if (accountId.isNotEmpty()) put("accountId", accountId)
        put("title", title)
        put("kind", kind)
        if (handle.isNotEmpty()) put("handle", handle)
        if (avatarUrl.isNotEmpty()) put("avatarUrl", avatarUrl)
        if (lastMessageId.isNotEmpty()) put("lastMessageId", lastMessageId)
        if (latestMessageAt.isNotEmpty()) put("latestMessageAt", latestMessageAt)
        put("hasUnread", hasUnread)
        put("archived", archived)
        if (participants.isNotEmpty()) {
            val arr = JSONArray()
            for (p in participants) arr.put(p.toJson())
            put("participants", arr)
        }
    }
}

data class GmMessageDto(
    val id: String,
    val conversationId: String,
    val accountId: String = "",
    val content: String = "",
    val timestampMs: Long = 0L,
    val timestampIso: String = "",
    val editedAt: String = "",
    val author: GmParticipantDto? = null,
    val attachments: List<GmAttachmentDto> = emptyList(),
    val reactions: List<GmReactionDto> = emptyList(),
    val replyToId: String = "",
    val rawOrder: Long = 0L,
) {
    fun toPublicJson(): JSONObject = JSONObject().apply {
        put("id", id)
        if (accountId.isNotEmpty()) put("accountId", accountId)
        put("channelId", conversationId)
        put("content", content)
        put("timestamp", timestampIso)
        if (editedAt.isNotEmpty()) put("editedAt", editedAt)
        if (replyToId.isNotEmpty()) put("replyToId", replyToId)
        author?.let { put("author", it.toJson()) }
        if (attachments.isNotEmpty()) {
            val arr = JSONArray()
            for (a in attachments) arr.put(a.toPublicJson())
            put("attachments", arr)
        }
        if (reactions.isNotEmpty()) {
            val arr = JSONArray()
            for (r in reactions) arr.put(r.toJson())
            put("reactions", arr)
        }
    }

    companion object {
        fun fromJson(obj: JSONObject, fallbackConvId: String = ""): GmMessageDto {
            val atts = mutableListOf<GmAttachmentDto>()
            obj.optJSONArray("attachments")?.let { arr ->
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { atts.add(GmAttachmentDto.fromJson(it)) }
                }
            }
            val reacts = mutableListOf<GmReactionDto>()
            obj.optJSONArray("reactions")?.let { arr ->
                for (i in 0 until arr.length()) {
                    arr.optJSONObject(i)?.let { reacts.add(GmReactionDto.fromJson(it)) }
                }
            }
            return GmMessageDto(
                id = obj.optString("id", ""),
                conversationId = obj.optString("channelId", fallbackConvId),
                accountId = obj.optString("accountId", ""),
                content = obj.optString("content", ""),
                timestampMs = obj.optLong("timestampMs", 0L),
                timestampIso = obj.optString("timestamp", ""),
                editedAt = obj.optString("editedAt", ""),
                author = obj.optJSONObject("author")?.let { GmParticipantDto.fromJson(it) },
                attachments = atts,
                reactions = reacts,
                replyToId = obj.optString("replyToId", ""),
                rawOrder = obj.optLong("rawOrder", 0L),
            )
        }
    }
}

data class GmThreadSyncState(
    val conversationId: String,
    val cursorId: String = "",
    val cursorTs: Long = 0L,
    val fetchedAtMs: Long = 0L,
    val complete: Boolean = false,
)

data class GmSendClaim(
    val actionId: String,
    val status: String, // "pending" | "completed"
    val conversationId: String,
    val messageJson: String = "",
    val createdAtMs: Long = System.currentTimeMillis(),
)

data class GmCloudSyncState(
    val accountKey: String,
    val uid: String,
    val sourceId: String = "",
    val cursor: String = "",
    val accountEnabled: Boolean = false,
    val hasConsented: Boolean = false,
    val excludedChatIds: Set<String> = emptySet(),
    val catalogDigest: String = "",
    val lastSynced: String = "",
    val lastError: String = "",
    val backoffUntilMs: Long = 0L,
)

// --- Bounded LRU Media Cache ---

class BoundedMediaCache(
    private val cacheDir: File,
    private val maxBytes: Long = DEFAULT_MAX_BYTES,
    private val maxFiles: Int = DEFAULT_MAX_FILES,
) {
    private val lock = Any()

    fun get(cacheKey: String): ByteArray? = synchronized(lock) {
        val file = fileForKey(cacheKey)
        if (!file.exists() || !file.isFile) return null
        file.setLastModified(System.currentTimeMillis())
        file.readBytes()
    }

    fun put(cacheKey: String, data: ByteArray) = synchronized(lock) {
        if (data.size.toLong() > maxBytes) return
        if (!cacheDir.exists() && !cacheDir.mkdirs()) return
        val target = fileForKey(cacheKey)
        val tmp = File(cacheDir, "${target.name}.tmp")
        try {
            tmp.writeBytes(data)
            if (!tmp.renameTo(target)) {
                target.delete()
                if (!tmp.renameTo(target)) {
                    tmp.delete()
                    return
                }
            }
        } catch (e: Exception) {
            tmp.delete()
            throw e
        }
        target.setLastModified(System.currentTimeMillis())
        evictIfNeeded()
    }

    fun clear() = synchronized(lock) {
        cacheDir.listFiles()?.forEach { it.delete() }
    }

    private fun fileForKey(cacheKey: String): File {
        val digest = GmCrypto.sha256Hex(cacheKey.toByteArray(StandardCharsets.UTF_8))
        return File(cacheDir, "$digest.bin")
    }

    private fun evictIfNeeded() {
        val files = cacheDir.listFiles()?.filter { it.isFile && !it.name.endsWith(".tmp") } ?: return
        var totalBytes = files.sumOf { it.length() }
        var count = files.size
        if (totalBytes <= maxBytes && count <= maxFiles) return
        val sortedOldestFirst = files.sortedBy { it.lastModified() }
        for (f in sortedOldestFirst) {
            if (totalBytes <= maxBytes && count <= maxFiles) break
            val len = f.length()
            if (f.delete()) {
                totalBytes -= len
                count--
            }
        }
    }

    companion object {
        const val DEFAULT_MAX_BYTES = 32L * 1024L * 1024L // 32 MiB mobile cap
        const val DEFAULT_MAX_FILES = 200
    }
}

// --- Storage Interface ---

interface GmStore {
    fun upsertConversations(conversations: List<GmConversationDto>)
    fun listConversations(): List<GmConversationDto>
    fun getConversation(conversationId: String): GmConversationDto?
    fun markConversationRead(conversationId: String)

    fun upsertMessages(messages: List<GmMessageDto>)
    fun listMessages(conversationId: String, limit: Int = 50, beforeId: String? = null): List<GmMessageDto>
    fun getMessage(conversationId: String, messageId: String): GmMessageDto?
    fun deleteMessage(conversationId: String, messageId: String)
    fun findAttachmentByUrl(url: String, conversationId: String? = null, messageId: String? = null): GmAttachmentDto?

    fun getThreadSync(conversationId: String): GmThreadSyncState?
    fun upsertThreadSync(state: GmThreadSyncState)

    fun tryAcquireSendClaim(
        actionId: String,
        conversationId: String,
        nowMs: Long = System.currentTimeMillis(),
        staleAfterMs: Long = DEFAULT_PENDING_CLAIM_TTL_MS,
    ): GmSendClaim?
    fun completeSendClaim(actionId: String, conversationId: String, messageJson: String)
    fun releaseSendClaim(actionId: String)

    fun getCloudSyncState(accountKey: String): GmCloudSyncState?
    fun listCloudSyncStates(uid: String): List<GmCloudSyncState>
    fun upsertCloudSyncState(state: GmCloudSyncState)

    fun isMessageDelivered(accountKey: String, threadId: String, messageId: String): Boolean
    fun getDeliveredMessageIds(accountKey: String, threadId: String): Set<String>
    fun listUndeliveredMessages(accountKey: String, conversationId: String, limit: Int): List<GmMessageDto>
    fun hasAnyUndeliveredMessages(accountKey: String, conversationId: String): Boolean
    fun markMessagesDelivered(accountKey: String, pairs: List<Pair<String, String>>)

    companion object {
        const val DEFAULT_PENDING_CLAIM_TTL_MS = 120_000L
    }

    fun enqueuePriorityThread(accountKey: String, threadId: String, requestedAtMs: Long = System.currentTimeMillis())
    fun listPriorityThreads(accountKey: String): List<String>
    fun removePriorityThread(accountKey: String, threadId: String)

    fun getCachedMedia(cacheKey: String): ByteArray?
    fun putCachedMedia(cacheKey: String, bytes: ByteArray)

    fun clearAll()
}

// --- Pure-JVM In-Memory Store (for unit tests) ---

class InMemoryGmStore(private val mediaCacheDir: File? = null) : GmStore {
    private val conversations = ConcurrentHashMap<String, GmConversationDto>()
    private val messages = ConcurrentHashMap<String, MutableMap<String, GmMessageDto>>()
    private val threadSync = ConcurrentHashMap<String, GmThreadSyncState>()
    private val sendClaims = ConcurrentHashMap<String, GmSendClaim>()
    private val cloudSyncStates = ConcurrentHashMap<String, GmCloudSyncState>()
    private val delivered = ConcurrentHashMap<String, MutableSet<String>>() // accountKey -> "threadId::msgId"
    private val priority = ConcurrentHashMap<String, MutableMap<String, Long>>() // accountKey -> (threadId -> ts)
    private val inMemMedia = ConcurrentHashMap<String, ByteArray>()
    private val diskMediaCache: BoundedMediaCache? = mediaCacheDir?.let { BoundedMediaCache(it) }

    override fun upsertConversations(conversations: List<GmConversationDto>) {
        for (c in conversations) {
            this.conversations[c.id] = c
        }
    }

    override fun listConversations(): List<GmConversationDto> =
        conversations.values.sortedWith(
            compareByDescending<GmConversationDto> { it.rawUpdatedAt }
                .thenByDescending { it.latestMessageAt }
                .thenBy { it.title.lowercase() }
        )

    override fun getConversation(conversationId: String): GmConversationDto? =
        conversations[conversationId]

    override fun markConversationRead(conversationId: String) {
        val existing = conversations[conversationId] ?: return
        conversations[conversationId] = existing.copy(hasUnread = false)
    }

    override fun upsertMessages(messages: List<GmMessageDto>) {
        for (m in messages) {
            val map = this.messages.computeIfAbsent(m.conversationId) { ConcurrentHashMap() }
            map[m.id] = m
        }
    }

    override fun listMessages(conversationId: String, limit: Int, beforeId: String?): List<GmMessageDto> {
        val map = messages[conversationId] ?: return emptyList()
        val sortedDesc = map.values.sortedWith(
            compareByDescending<GmMessageDto> { it.timestampMs }
                .thenByDescending { it.rawOrder }
                .thenByDescending { it.id }
        )
        val filtered = if (!beforeId.isNullOrBlank()) {
            val idx = sortedDesc.indexOfFirst { it.id == beforeId }
            if (idx >= 0) sortedDesc.drop(idx + 1) else sortedDesc
        } else {
            sortedDesc
        }
        return filtered.take(maxOf(1, limit)).reversed()
    }

    override fun getMessage(conversationId: String, messageId: String): GmMessageDto? =
        messages[conversationId]?.get(messageId)

    override fun deleteMessage(conversationId: String, messageId: String) {
        messages[conversationId]?.remove(messageId)
    }

    override fun findAttachmentByUrl(
        url: String,
        conversationId: String?,
        messageId: String?,
    ): GmAttachmentDto? {
        if (!conversationId.isNullOrEmpty() && !messageId.isNullOrEmpty()) {
            getMessage(conversationId, messageId)?.attachments?.firstOrNull { it.url == url }?.let { return it }
        }
        for (convMap in messages.values) {
            for (m in convMap.values) {
                m.attachments.firstOrNull { it.url == url }?.let { return it }
            }
        }
        return null
    }

    override fun getThreadSync(conversationId: String): GmThreadSyncState? = threadSync[conversationId]

    override fun upsertThreadSync(state: GmThreadSyncState) {
        threadSync[state.conversationId] = state
    }

    override fun tryAcquireSendClaim(
        actionId: String,
        conversationId: String,
        nowMs: Long,
        staleAfterMs: Long,
    ): GmSendClaim? {
        synchronized(sendClaims) {
            val existing = sendClaims[actionId]
            if (existing != null) {
                val isStalePending = existing.status == "pending" && (nowMs - existing.createdAtMs) >= staleAfterMs
                if (!isStalePending) return existing
            }
            sendClaims[actionId] = GmSendClaim(actionId, "pending", conversationId, "", nowMs)
            return null
        }
    }

    override fun completeSendClaim(actionId: String, conversationId: String, messageJson: String) {
        sendClaims[actionId] = GmSendClaim(actionId, "completed", conversationId, messageJson)
    }

    override fun releaseSendClaim(actionId: String) {
        sendClaims.remove(actionId)
    }

    override fun getCloudSyncState(accountKey: String): GmCloudSyncState? = cloudSyncStates[accountKey]

    override fun listCloudSyncStates(uid: String): List<GmCloudSyncState> =
        cloudSyncStates.values.filter { it.uid == uid }

    override fun upsertCloudSyncState(state: GmCloudSyncState) {
        cloudSyncStates[state.accountKey] = state
    }

    override fun isMessageDelivered(accountKey: String, threadId: String, messageId: String): Boolean =
        delivered[accountKey]?.contains("$threadId::$messageId") == true

    override fun getDeliveredMessageIds(accountKey: String, threadId: String): Set<String> {
        val prefix = "$threadId::"
        return delivered[accountKey]
            ?.filter { it.startsWith(prefix) }
            ?.map { it.removePrefix(prefix) }
            ?.toSet()
            ?: emptySet()
    }

    override fun listUndeliveredMessages(accountKey: String, conversationId: String, limit: Int): List<GmMessageDto> {
        val map = messages[conversationId] ?: return emptyList()
        val deliveredSet = getDeliveredMessageIds(accountKey, conversationId)
        return map.values
            .asSequence()
            .filter { it.id !in deliveredSet }
            .sortedWith(
                compareBy<GmMessageDto> { it.timestampMs }
                    .thenBy { it.rawOrder }
                    .thenBy { it.id }
            )
            .take(maxOf(1, limit))
            .toList()
    }

    override fun hasAnyUndeliveredMessages(accountKey: String, conversationId: String): Boolean {
        val map = messages[conversationId] ?: return false
        val deliveredSet = getDeliveredMessageIds(accountKey, conversationId)
        return map.keys.any { it !in deliveredSet }
    }

    override fun markMessagesDelivered(accountKey: String, pairs: List<Pair<String, String>>) {
        val set = delivered.computeIfAbsent(accountKey) { ConcurrentHashMap.newKeySet() }
        for ((t, m) in pairs) set.add("$t::$m")
    }

    override fun enqueuePriorityThread(accountKey: String, threadId: String, requestedAtMs: Long) {
        val map = priority.computeIfAbsent(accountKey) { ConcurrentHashMap() }
        map[threadId] = requestedAtMs
    }

    override fun listPriorityThreads(accountKey: String): List<String> =
        priority[accountKey]?.entries?.sortedBy { it.value }?.map { it.key } ?: emptyList()

    override fun removePriorityThread(accountKey: String, threadId: String) {
        priority[accountKey]?.remove(threadId)
    }

    override fun getCachedMedia(cacheKey: String): ByteArray? =
        diskMediaCache?.get(cacheKey) ?: inMemMedia[cacheKey]

    override fun putCachedMedia(cacheKey: String, bytes: ByteArray) {
        if (diskMediaCache != null) {
            diskMediaCache.put(cacheKey, bytes)
        } else {
            inMemMedia[cacheKey] = bytes
        }
    }

    override fun clearAll() {
        conversations.clear()
        messages.clear()
        threadSync.clear()
        sendClaims.clear()
        cloudSyncStates.clear()
        delivered.clear()
        priority.clear()
        inMemMedia.clear()
        diskMediaCache?.clear()
    }
}

// --- Android SQLite WAL Store ---

class SqliteGmStore(
    context: Context,
    private val fieldProtector: GmFieldProtector = PassThroughFieldProtector,
    private val maxMessagesPerConversation: Int = DEFAULT_MAX_MESSAGES_PER_CONVERSATION,
    private val maxTotalMessages: Int = DEFAULT_MAX_TOTAL_MESSAGES,
    private val maxSendClaims: Int = DEFAULT_MAX_SEND_CLAIMS,
    private val maxDeliveredRecords: Int = DEFAULT_MAX_DELIVERED_RECORDS,
    maxMediaCacheBytes: Long = BoundedMediaCache.DEFAULT_MAX_BYTES,
    maxMediaCacheFiles: Int = BoundedMediaCache.DEFAULT_MAX_FILES,
) : GmStore {
    private val dbDir = File(context.noBackupFilesDir, "gmessages").apply { mkdirs() }
    private val dbPath = File(dbDir, "cache.db").absolutePath
    private val helper = DbHelper(context.applicationContext, dbPath)
    private val mediaCache = BoundedMediaCache(
        cacheDir = File(context.cacheDir, "gmessages-media"),
        maxBytes = maxMediaCacheBytes,
        maxFiles = maxMediaCacheFiles,
    )

    fun close() {
        helper.close()
    }

    private class DbHelper(context: Context, path: String) :
        SQLiteOpenHelper(context, path, null, DB_VERSION) {

        init {
            setWriteAheadLoggingEnabled(true)
        }

        override fun onConfigure(db: SQLiteDatabase) {
            super.onConfigure(db)
            db.enableWriteAheadLogging()
        }

        override fun onCreate(db: SQLiteDatabase) {
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS conversations (
                    id TEXT PRIMARY KEY,
                    account_id TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    handle TEXT NOT NULL DEFAULT '',
                    avatar_url TEXT NOT NULL DEFAULT '',
                    participants_json TEXT NOT NULL DEFAULT '[]',
                    last_message_id TEXT NOT NULL DEFAULT '',
                    latest_message_at TEXT NOT NULL DEFAULT '',
                    has_unread INTEGER NOT NULL DEFAULT 0,
                    archived INTEGER NOT NULL DEFAULT 0,
                    raw_updated_at INTEGER NOT NULL DEFAULT 0,
                    sim_number INTEGER NOT NULL DEFAULT 0
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS messages (
                    conversation_id TEXT NOT NULL,
                    id TEXT NOT NULL,
                    account_id TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    timestamp_ms INTEGER NOT NULL DEFAULT 0,
                    timestamp_iso TEXT NOT NULL DEFAULT '',
                    edited_at TEXT NOT NULL DEFAULT '',
                    author_json TEXT NOT NULL DEFAULT '',
                    attachments_json TEXT NOT NULL DEFAULT '[]',
                    reactions_json TEXT NOT NULL DEFAULT '[]',
                    reply_to_id TEXT NOT NULL DEFAULT '',
                    raw_order INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (conversation_id, id)
                )
                """.trimIndent()
            )
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS idx_messages_conv_ts ON messages(conversation_id, timestamp_ms DESC, raw_order DESC)"
            )
            db.execSQL(
                "CREATE INDEX IF NOT EXISTS idx_messages_global_ts ON messages(timestamp_ms DESC, raw_order DESC, id DESC)"
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS thread_sync (
                    conversation_id TEXT PRIMARY KEY,
                    cursor_id TEXT NOT NULL DEFAULT '',
                    cursor_ts INTEGER NOT NULL DEFAULT 0,
                    fetched_at INTEGER NOT NULL DEFAULT 0,
                    complete INTEGER NOT NULL DEFAULT 0
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS send_claims (
                    action_id TEXT PRIMARY KEY,
                    status TEXT NOT NULL,
                    conversation_id TEXT NOT NULL,
                    message_json TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS cloud_sync_state (
                    account_key TEXT PRIMARY KEY,
                    uid TEXT NOT NULL,
                    source_id TEXT NOT NULL DEFAULT '',
                    cursor TEXT NOT NULL DEFAULT '',
                    account_enabled INTEGER NOT NULL DEFAULT 0,
                    has_consented INTEGER NOT NULL DEFAULT 0,
                    excluded_chat_ids_json TEXT NOT NULL DEFAULT '[]',
                    catalog_digest TEXT NOT NULL DEFAULT '',
                    last_synced TEXT NOT NULL DEFAULT '',
                    last_error TEXT NOT NULL DEFAULT '',
                    backoff_until_ms INTEGER NOT NULL DEFAULT 0
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS cloud_sync_delivered (
                    account_key TEXT NOT NULL,
                    thread_id TEXT NOT NULL,
                    message_id TEXT NOT NULL,
                    PRIMARY KEY (account_key, thread_id, message_id)
                )
                """.trimIndent()
            )
            db.execSQL(
                """
                CREATE TABLE IF NOT EXISTS cloud_sync_priority (
                    account_key TEXT NOT NULL,
                    thread_id TEXT NOT NULL,
                    requested_at_ms INTEGER NOT NULL,
                    PRIMARY KEY (account_key, thread_id)
                )
                """.trimIndent()
            )
        }

        override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
            onCreate(db)
        }
    }

    override fun upsertConversations(conversations: List<GmConversationDto>) {
        if (conversations.isEmpty()) return
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            for (c in conversations) {
                val partArr = JSONArray()
                for (p in c.participants) partArr.put(p.toJson())
                val cv = ContentValues().apply {
                    put("id", c.id)
                    put("account_id", c.accountId)
                    put("title", c.title)
                    put("kind", c.kind)
                    put("handle", c.handle)
                    put("avatar_url", c.avatarUrl)
                    put("participants_json", partArr.toString())
                    put("last_message_id", c.lastMessageId)
                    put("latest_message_at", c.latestMessageAt)
                    put("has_unread", if (c.hasUnread) 1 else 0)
                    put("archived", if (c.archived) 1 else 0)
                    put("raw_updated_at", c.rawUpdatedAt)
                    put("sim_number", c.simNumber)
                }
                db.insertWithOnConflict("conversations", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun listConversations(): List<GmConversationDto> {
        val db = helper.readableDatabase
        val out = mutableListOf<GmConversationDto>()
        db.rawQuery(
            "SELECT id, account_id, title, kind, handle, avatar_url, participants_json, last_message_id, latest_message_at, has_unread, archived, raw_updated_at, sim_number FROM conversations ORDER BY raw_updated_at DESC, latest_message_at DESC",
            null
        ).use { cur ->
            while (cur.moveToNext()) {
                out.add(readConversationRow(cur))
            }
        }
        return out
    }

    override fun getConversation(conversationId: String): GmConversationDto? {
        val db = helper.readableDatabase
        db.rawQuery(
            "SELECT id, account_id, title, kind, handle, avatar_url, participants_json, last_message_id, latest_message_at, has_unread, archived, raw_updated_at, sim_number FROM conversations WHERE id = ? LIMIT 1",
            arrayOf(conversationId)
        ).use { cur ->
            return if (cur.moveToFirst()) readConversationRow(cur) else null
        }
    }

    override fun markConversationRead(conversationId: String) {
        val cv = ContentValues().apply { put("has_unread", 0) }
        helper.writableDatabase.update("conversations", cv, "id = ?", arrayOf(conversationId))
    }

    override fun upsertMessages(messages: List<GmMessageDto>) {
        if (messages.isEmpty()) return
        val db = helper.writableDatabase
        val touchedConvs = LinkedHashSet<String>()
        db.beginTransaction()
        try {
            for (m in messages) {
                touchedConvs.add(m.conversationId)
                val atts = JSONArray()
                for (a in m.attachments) atts.put(a.toStorageJson(fieldProtector))
                val reacts = JSONArray()
                for (r in m.reactions) reacts.put(r.toJson())
                val cv = ContentValues().apply {
                    put("conversation_id", m.conversationId)
                    put("id", m.id)
                    put("account_id", m.accountId)
                    put("content", m.content)
                    put("timestamp_ms", m.timestampMs)
                    put("timestamp_iso", m.timestampIso)
                    put("edited_at", m.editedAt)
                    put("author_json", m.author?.toJson()?.toString() ?: "")
                    put("attachments_json", atts.toString())
                    put("reactions_json", reacts.toString())
                    put("reply_to_id", m.replyToId)
                    put("raw_order", m.rawOrder)
                }
                db.insertWithOnConflict("messages", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            pruneMessagesLocked(db, touchedConvs)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun pruneMessagesLocked(db: SQLiteDatabase, touchedConversationIds: Set<String>) {
        if (maxMessagesPerConversation > 0) {
            for (convId in touchedConversationIds) {
                db.execSQL(
                    """
                    DELETE FROM messages
                    WHERE rowid IN (
                        SELECT rowid FROM messages
                        WHERE conversation_id = ?
                        ORDER BY timestamp_ms DESC, raw_order DESC, id DESC
                        LIMIT -1 OFFSET ?
                    )
                    """.trimIndent(),
                    arrayOf(convId, maxMessagesPerConversation.toString()),
                )
            }
        }
        if (maxTotalMessages > 0) {
            db.execSQL(
                """
                DELETE FROM messages
                WHERE rowid IN (
                    SELECT rowid FROM messages
                    ORDER BY timestamp_ms DESC, raw_order DESC, id DESC
                    LIMIT -1 OFFSET ?
                )
                """.trimIndent(),
                arrayOf(maxTotalMessages.toString()),
            )
        }
    }

    override fun listMessages(conversationId: String, limit: Int, beforeId: String?): List<GmMessageDto> {
        val db = helper.readableDatabase
        val safeLimit = maxOf(1, limit)
        val rows = mutableListOf<GmMessageDto>()
        if (!beforeId.isNullOrBlank()) {
            val anchor = getMessage(conversationId, beforeId)
            if (anchor != null) {
                db.rawQuery(
                    """
                    SELECT conversation_id, id, account_id, content, timestamp_ms, timestamp_iso, edited_at, author_json, attachments_json, reactions_json, reply_to_id, raw_order
                    FROM messages
                    WHERE conversation_id = ?
                      AND (timestamp_ms < ? OR (timestamp_ms = ? AND raw_order < ?) OR (timestamp_ms = ? AND raw_order = ? AND id < ?))
                    ORDER BY timestamp_ms DESC, raw_order DESC, id DESC
                    LIMIT ?
                    """.trimIndent(),
                    arrayOf(
                        conversationId,
                        anchor.timestampMs.toString(),
                        anchor.timestampMs.toString(),
                        anchor.rawOrder.toString(),
                        anchor.timestampMs.toString(),
                        anchor.rawOrder.toString(),
                        anchor.id,
                        safeLimit.toString(),
                    )
                ).use { cur ->
                    while (cur.moveToNext()) rows.add(readMessageRow(cur))
                }
                return rows.reversed()
            }
        }
        db.rawQuery(
            """
            SELECT conversation_id, id, account_id, content, timestamp_ms, timestamp_iso, edited_at, author_json, attachments_json, reactions_json, reply_to_id, raw_order
            FROM messages
            WHERE conversation_id = ?
            ORDER BY timestamp_ms DESC, raw_order DESC, id DESC
            LIMIT ?
            """.trimIndent(),
            arrayOf(conversationId, safeLimit.toString())
        ).use { cur ->
            while (cur.moveToNext()) rows.add(readMessageRow(cur))
        }
        return rows.reversed()
    }

    override fun getMessage(conversationId: String, messageId: String): GmMessageDto? {
        val db = helper.readableDatabase
        db.rawQuery(
            """
            SELECT conversation_id, id, account_id, content, timestamp_ms, timestamp_iso, edited_at, author_json, attachments_json, reactions_json, reply_to_id, raw_order
            FROM messages
            WHERE conversation_id = ? AND id = ?
            LIMIT 1
            """.trimIndent(),
            arrayOf(conversationId, messageId)
        ).use { cur ->
            return if (cur.moveToFirst()) readMessageRow(cur) else null
        }
    }

    override fun deleteMessage(conversationId: String, messageId: String) {
        helper.writableDatabase.delete(
            "messages",
            "conversation_id = ? AND id = ?",
            arrayOf(conversationId, messageId)
        )
    }

    override fun findAttachmentByUrl(
        url: String,
        conversationId: String?,
        messageId: String?,
    ): GmAttachmentDto? {
        if (!conversationId.isNullOrEmpty() && !messageId.isNullOrEmpty()) {
            getMessage(conversationId, messageId)?.attachments?.firstOrNull { it.url == url }?.let { return it }
        }
        val db = helper.readableDatabase
        fun escapeLike(s: String): String = s
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        // Android's org.json.JSONObject escapes '/' as '\/'; match both the exact
        // JSON-quoted representation and the unescaped URL safely with ESCAPE '\'.
        val quotedUrl = escapeLike(JSONObject.quote(url))
        val rawUrl = escapeLike(url)
        db.rawQuery(
            "SELECT attachments_json FROM messages WHERE attachments_json LIKE ? ESCAPE '\\' OR attachments_json LIKE ? ESCAPE '\\' LIMIT 20",
            arrayOf("%$quotedUrl%", "%$rawUrl%")
        ).use { cur ->
            while (cur.moveToNext()) {
                val arr = runCatching { JSONArray(cur.getString(0)) }.getOrNull() ?: continue
                for (i in 0 until arr.length()) {
                    val att = arr.optJSONObject(i)?.let { GmAttachmentDto.fromJson(it, fieldProtector) } ?: continue
                    if (att.url == url) return att
                }
            }
        }
        return null
    }

    override fun getThreadSync(conversationId: String): GmThreadSyncState? {
        val db = helper.readableDatabase
        db.rawQuery(
            "SELECT conversation_id, cursor_id, cursor_ts, fetched_at, complete FROM thread_sync WHERE conversation_id = ? LIMIT 1",
            arrayOf(conversationId)
        ).use { cur ->
            if (!cur.moveToFirst()) return null
            return GmThreadSyncState(
                conversationId = cur.getString(0),
                cursorId = cur.getString(1),
                cursorTs = cur.getLong(2),
                fetchedAtMs = cur.getLong(3),
                complete = cur.getInt(4) != 0,
            )
        }
    }

    override fun upsertThreadSync(state: GmThreadSyncState) {
        val cv = ContentValues().apply {
            put("conversation_id", state.conversationId)
            put("cursor_id", state.cursorId)
            put("cursor_ts", state.cursorTs)
            put("fetched_at", state.fetchedAtMs)
            put("complete", if (state.complete) 1 else 0)
        }
        helper.writableDatabase.insertWithOnConflict("thread_sync", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    override fun tryAcquireSendClaim(
        actionId: String,
        conversationId: String,
        nowMs: Long,
        staleAfterMs: Long,
    ): GmSendClaim? {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.rawQuery(
                "SELECT action_id, status, conversation_id, message_json, created_at FROM send_claims WHERE action_id = ? LIMIT 1",
                arrayOf(actionId)
            ).use { cur ->
                if (cur.moveToFirst()) {
                    val existing = GmSendClaim(
                        actionId = cur.getString(0),
                        status = cur.getString(1),
                        conversationId = cur.getString(2),
                        messageJson = cur.getString(3),
                        createdAtMs = cur.getLong(4),
                    )
                    val isStalePending = existing.status == "pending" && (nowMs - existing.createdAtMs) >= staleAfterMs
                    if (!isStalePending) {
                        db.setTransactionSuccessful()
                        return existing
                    }
                }
            }
            val cv = ContentValues().apply {
                put("action_id", actionId)
                put("status", "pending")
                put("conversation_id", conversationId)
                put("message_json", "")
                put("created_at", nowMs)
            }
            db.insertWithOnConflict("send_claims", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            db.setTransactionSuccessful()
            return null
        } finally {
            db.endTransaction()
        }
    }

    override fun completeSendClaim(actionId: String, conversationId: String, messageJson: String) {
        val db = helper.writableDatabase
        val cv = ContentValues().apply {
            put("action_id", actionId)
            put("status", "completed")
            put("conversation_id", conversationId)
            put("message_json", messageJson)
            put("created_at", System.currentTimeMillis())
        }
        db.beginTransaction()
        try {
            db.insertWithOnConflict("send_claims", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            if (maxSendClaims > 0) {
                db.execSQL(
                    """
                    DELETE FROM send_claims
                    WHERE rowid IN (
                        SELECT rowid FROM send_claims
                        ORDER BY created_at DESC, rowid DESC
                        LIMIT -1 OFFSET ?
                    )
                    """.trimIndent(),
                    arrayOf(maxSendClaims.toString()),
                )
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    override fun releaseSendClaim(actionId: String) {
        helper.writableDatabase.delete("send_claims", "action_id = ?", arrayOf(actionId))
    }

    override fun getCloudSyncState(accountKey: String): GmCloudSyncState? {
        val db = helper.readableDatabase
        db.rawQuery(
            "SELECT account_key, uid, source_id, cursor, account_enabled, has_consented, excluded_chat_ids_json, catalog_digest, last_synced, last_error, backoff_until_ms FROM cloud_sync_state WHERE account_key = ? LIMIT 1",
            arrayOf(accountKey)
        ).use { cur ->
            return if (cur.moveToFirst()) readCloudSyncRow(cur) else null
        }
    }

    override fun listCloudSyncStates(uid: String): List<GmCloudSyncState> {
        val db = helper.readableDatabase
        val out = mutableListOf<GmCloudSyncState>()
        db.rawQuery(
            "SELECT account_key, uid, source_id, cursor, account_enabled, has_consented, excluded_chat_ids_json, catalog_digest, last_synced, last_error, backoff_until_ms FROM cloud_sync_state WHERE uid = ?",
            arrayOf(uid)
        ).use { cur ->
            while (cur.moveToNext()) out.add(readCloudSyncRow(cur))
        }
        return out
    }

    override fun upsertCloudSyncState(state: GmCloudSyncState) {
        val excl = JSONArray()
        for (id in state.excludedChatIds) excl.put(id)
        val cv = ContentValues().apply {
            put("account_key", state.accountKey)
            put("uid", state.uid)
            put("source_id", state.sourceId)
            put("cursor", state.cursor)
            put("account_enabled", if (state.accountEnabled) 1 else 0)
            put("has_consented", if (state.hasConsented) 1 else 0)
            put("excluded_chat_ids_json", excl.toString())
            put("catalog_digest", state.catalogDigest)
            put("last_synced", state.lastSynced)
            put("last_error", state.lastError)
            put("backoff_until_ms", state.backoffUntilMs)
        }
        helper.writableDatabase.insertWithOnConflict("cloud_sync_state", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    override fun isMessageDelivered(accountKey: String, threadId: String, messageId: String): Boolean {
        val db = helper.readableDatabase
        db.rawQuery(
            "SELECT 1 FROM cloud_sync_delivered WHERE account_key = ? AND thread_id = ? AND message_id = ? LIMIT 1",
            arrayOf(accountKey, threadId, messageId)
        ).use { cur ->
            return cur.moveToFirst()
        }
    }

    override fun getDeliveredMessageIds(accountKey: String, threadId: String): Set<String> {
        val db = helper.readableDatabase
        val set = hashSetOf<String>()
        db.rawQuery(
            "SELECT message_id FROM cloud_sync_delivered WHERE account_key = ? AND thread_id = ?",
            arrayOf(accountKey, threadId)
        ).use { cur ->
            while (cur.moveToNext()) set.add(cur.getString(0))
        }
        return set
    }

    override fun listUndeliveredMessages(accountKey: String, conversationId: String, limit: Int): List<GmMessageDto> {
        val db = helper.readableDatabase
        val safeLimit = maxOf(1, limit)
        val out = mutableListOf<GmMessageDto>()
        db.rawQuery(
            """
            SELECT m.conversation_id, m.id, m.account_id, m.content, m.timestamp_ms, m.timestamp_iso,
                   m.edited_at, m.author_json, m.attachments_json, m.reactions_json, m.reply_to_id, m.raw_order
            FROM messages m
            WHERE m.conversation_id = ?
              AND NOT EXISTS (
                  SELECT 1 FROM cloud_sync_delivered d
                  WHERE d.account_key = ? AND d.thread_id = m.conversation_id AND d.message_id = m.id
              )
            ORDER BY m.timestamp_ms ASC, m.raw_order ASC, m.id ASC
            LIMIT ?
            """.trimIndent(),
            arrayOf(conversationId, accountKey, safeLimit.toString())
        ).use { cur ->
            while (cur.moveToNext()) out.add(readMessageRow(cur))
        }
        return out
    }

    override fun hasAnyUndeliveredMessages(accountKey: String, conversationId: String): Boolean {
        val db = helper.readableDatabase
        db.rawQuery(
            """
            SELECT 1
            FROM messages m
            WHERE m.conversation_id = ?
              AND NOT EXISTS (
                  SELECT 1 FROM cloud_sync_delivered d
                  WHERE d.account_key = ? AND d.thread_id = m.conversation_id AND d.message_id = m.id
              )
            LIMIT 1
            """.trimIndent(),
            arrayOf(conversationId, accountKey)
        ).use { cur ->
            return cur.moveToFirst()
        }
    }

    override fun markMessagesDelivered(accountKey: String, pairs: List<Pair<String, String>>) {
        if (pairs.isEmpty()) return
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            for ((threadId, msgId) in pairs) {
                val cv = ContentValues().apply {
                    put("account_key", accountKey)
                    put("thread_id", threadId)
                    put("message_id", msgId)
                }
                db.insertWithOnConflict("cloud_sync_delivered", null, cv, SQLiteDatabase.CONFLICT_IGNORE)
            }
            pruneDeliveredRecordsLocked(db)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun pruneDeliveredRecordsLocked(db: SQLiteDatabase) {
        if (maxDeliveredRecords <= 0) return
        val total = db.rawQuery("SELECT COUNT(*) FROM cloud_sync_delivered", null).use { cur ->
            if (cur.moveToFirst()) cur.getInt(0) else 0
        }
        if (total <= maxDeliveredRecords) return
        // First drop delivered tombstones for messages already pruned from local cache.
        db.execSQL(
            """
            DELETE FROM cloud_sync_delivered
            WHERE NOT EXISTS (
                SELECT 1 FROM messages m
                WHERE m.conversation_id = cloud_sync_delivered.thread_id
                  AND m.id = cloud_sync_delivered.message_id
            )
            """.trimIndent()
        )
        // Enforce hard cap if still above limit.
        db.execSQL(
            """
            DELETE FROM cloud_sync_delivered
            WHERE rowid IN (
                SELECT rowid FROM cloud_sync_delivered
                ORDER BY rowid DESC
                LIMIT -1 OFFSET ?
            )
            """.trimIndent(),
            arrayOf(maxDeliveredRecords.toString()),
        )
    }

    override fun enqueuePriorityThread(accountKey: String, threadId: String, requestedAtMs: Long) {
        val cv = ContentValues().apply {
            put("account_key", accountKey)
            put("thread_id", threadId)
            put("requested_at_ms", requestedAtMs)
        }
        helper.writableDatabase.insertWithOnConflict("cloud_sync_priority", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    override fun listPriorityThreads(accountKey: String): List<String> {
        val db = helper.readableDatabase
        val out = mutableListOf<String>()
        db.rawQuery(
            "SELECT thread_id FROM cloud_sync_priority WHERE account_key = ? ORDER BY requested_at_ms ASC",
            arrayOf(accountKey)
        ).use { cur ->
            while (cur.moveToNext()) out.add(cur.getString(0))
        }
        return out
    }

    override fun removePriorityThread(accountKey: String, threadId: String) {
        helper.writableDatabase.delete(
            "cloud_sync_priority",
            "account_key = ? AND thread_id = ?",
            arrayOf(accountKey, threadId)
        )
    }

    override fun getCachedMedia(cacheKey: String): ByteArray? = mediaCache.get(cacheKey)

    override fun putCachedMedia(cacheKey: String, bytes: ByteArray) = mediaCache.put(cacheKey, bytes)

    override fun clearAll() {
        val db = helper.writableDatabase
        db.beginTransaction()
        try {
            db.delete("conversations", null, null)
            db.delete("messages", null, null)
            db.delete("thread_sync", null, null)
            db.delete("send_claims", null, null)
            db.delete("cloud_sync_state", null, null)
            db.delete("cloud_sync_delivered", null, null)
            db.delete("cloud_sync_priority", null, null)
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
        mediaCache.clear()
    }

    private fun readConversationRow(cur: android.database.Cursor): GmConversationDto {
        val parts = mutableListOf<GmParticipantDto>()
        runCatching { JSONArray(cur.getString(6)) }.getOrNull()?.let { arr ->
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { parts.add(GmParticipantDto.fromJson(it)) }
            }
        }
        return GmConversationDto(
            id = cur.getString(0),
            accountId = cur.getString(1),
            title = cur.getString(2),
            kind = cur.getString(3),
            handle = cur.getString(4),
            avatarUrl = cur.getString(5),
            participants = parts,
            lastMessageId = cur.getString(7),
            latestMessageAt = cur.getString(8),
            hasUnread = cur.getInt(9) != 0,
            archived = cur.getInt(10) != 0,
            rawUpdatedAt = cur.getLong(11),
            simNumber = cur.getInt(12),
        )
    }

    private fun readMessageRow(cur: android.database.Cursor): GmMessageDto {
        val authorStr = cur.getString(7)
        val author = if (authorStr.isNotBlank()) {
            runCatching { GmParticipantDto.fromJson(JSONObject(authorStr)) }.getOrNull()
        } else null
        val atts = mutableListOf<GmAttachmentDto>()
        runCatching { JSONArray(cur.getString(8)) }.getOrNull()?.let { arr ->
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { atts.add(GmAttachmentDto.fromJson(it, fieldProtector)) }
            }
        }
        val reacts = mutableListOf<GmReactionDto>()
        runCatching { JSONArray(cur.getString(9)) }.getOrNull()?.let { arr ->
            for (i in 0 until arr.length()) {
                arr.optJSONObject(i)?.let { reacts.add(GmReactionDto.fromJson(it)) }
            }
        }
        return GmMessageDto(
            conversationId = cur.getString(0),
            id = cur.getString(1),
            accountId = cur.getString(2),
            content = cur.getString(3),
            timestampMs = cur.getLong(4),
            timestampIso = cur.getString(5),
            editedAt = cur.getString(6),
            author = author,
            attachments = atts,
            reactions = reacts,
            replyToId = cur.getString(10),
            rawOrder = cur.getLong(11),
        )
    }

    private fun readCloudSyncRow(cur: android.database.Cursor): GmCloudSyncState {
        val excl = linkedSetOf<String>()
        runCatching { JSONArray(cur.getString(6)) }.getOrNull()?.let { arr ->
            for (i in 0 until arr.length()) {
                val s = arr.optString(i, "")
                if (s.isNotEmpty()) excl.add(s)
            }
        }
        return GmCloudSyncState(
            accountKey = cur.getString(0),
            uid = cur.getString(1),
            sourceId = cur.getString(2),
            cursor = cur.getString(3),
            accountEnabled = cur.getInt(4) != 0,
            hasConsented = cur.getInt(5) != 0,
            excludedChatIds = excl,
            catalogDigest = cur.getString(7),
            lastSynced = cur.getString(8),
            lastError = cur.getString(9),
            backoffUntilMs = cur.getLong(10),
        )
    }

    companion object {
        private const val DB_VERSION = 2
        const val DEFAULT_MAX_MESSAGES_PER_CONVERSATION = 250
        const val DEFAULT_MAX_TOTAL_MESSAGES = 5_000
        const val DEFAULT_MAX_SEND_CLAIMS = 500
        const val DEFAULT_MAX_DELIVERED_RECORDS = 10_000
    }
}

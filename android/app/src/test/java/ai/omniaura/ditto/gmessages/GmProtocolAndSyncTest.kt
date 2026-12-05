package ai.omniaura.ditto.gmessages

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import okio.Buffer
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.charset.StandardCharsets
import java.nio.file.Files
import java.util.Base64
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class GmProtocolAndSyncTest {

    @Test
    fun signInGaiaSetsSapisidHashMergesSetCookieAndExtractsPhoneId() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val respProto = SignInGaiaResponse(
                maybeBrowserUUID = "browser-1",
                deviceData = DeviceData(
                    deviceWrapper = DeviceWrapper(Device(1L, "SRC-UPPER", "GDitto")),
                    unknownItems2 = listOf(PrimaryItem("dest-reg-uuid-1", 1, "en-US", 111L)),
                    unknownItems3 = listOf(
                        DeviceMetaItem(
                            destOrSourceUUID = "dest-reg-uuid-1",
                            item8 = DeviceMetaItem8(phoneTimestampId = 987654321L),
                        )
                    ),
                ),
                tokenData = TokenData(byteArrayOf(10, 20, 30), 86_400_000_000L),
            )
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", GmProtocolClient.CONTENT_TYPE_PBLITE)
                    .addHeader("Set-Cookie", "OSID=updated-osid; Path=/; Secure")
                    .setBody(PbLiteCodec.encodeSignInGaiaResponse(respProto).toString())
            )

            val client = GmProtocolClient(
                endpoints = GmEndpoints(
                    webConfigUrl = "$baseUrl/web/config",
                    gaiaHost = baseUrl,
                    bugleHost = baseUrl,
                    uploadUrl = "$baseUrl/upload",
                ),
                retryBaseDelayMs = 10L,
            )
            client.signInGaia(mapOf("SAPISID" to "secret-sapisid", "OSID" to "old-osid"))

            val req = server.takeRequest(5, TimeUnit.SECONDS)!!
            assertTrue(req.getHeader("Authorization").orEmpty().startsWith("SAPISIDHASH "))
            assertTrue(req.getHeader("Cookie").orEmpty().contains("SAPISID=secret-sapisid"))
            val session = client.currentSession()
            assertEquals("SRC-UPPER", session.browser?.sourceID)
            assertEquals("src-upper", session.mobile?.sourceID)
            assertEquals("dest-reg-uuid-1", session.destRegId)
            assertEquals("src-upper/987654321", session.phoneId)
            assertEquals("updated-osid", session.cookies["OSID"])
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun registerPhoneRelayBuildsQrUrlAndSvgDataUrl() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val relayResp = RegisterPhoneRelayResponse(
                browser = Device(1L, "qr-browser", "Bugle"),
                pairingKey = byteArrayOf(1, 2, 3, 4),
                validFor = 120_000_000L,
                authKeyData = TokenData(byteArrayOf(5, 6, 7), 86_400_000_000L),
                responseID = "qr-resp-1",
            )
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", GmProtocolClient.CONTENT_TYPE_PROTOBUF)
                    .setBody(Buffer().write(relayResp.encode()))
            )
            // Enqueue closed empty stream for background ReceiveMessages call
            server.enqueue(
                MockResponse()
                    .setResponseCode(200)
                    .setHeader("Content-Type", GmProtocolClient.CONTENT_TYPE_PBLITE)
                    .setBody("[[]]")
            )

            val client = GmProtocolClient(
                endpoints = GmEndpoints(gaiaHost = baseUrl, bugleHost = baseUrl, uploadUrl = "$baseUrl/upload"),
                retryBaseDelayMs = 10L,
            )
            val qr = client.registerPhoneRelay()
            client.stopLongPoll()

            assertTrue(qr.qrUrl.startsWith("https://support.google.com/messages/?p=web_computer#?c="))
            assertTrue(qr.qrDataUrl.startsWith("data:image/svg+xml;base64,"))
            val svg = String(Base64.getDecoder().decode(qr.qrDataUrl.removePrefix("data:image/svg+xml;base64,")), StandardCharsets.UTF_8)
            assertTrue(svg.contains("<svg"))
            assertEquals(120L, qr.validForSeconds)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun rpcCorrelationMediaUploadDownloadAnd429Classification() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val aesKey = GmCrypto.randomBytes(32)
            val hmacKey = GmCrypto.randomBytes(32)

            val client = GmProtocolClient(
                endpoints = GmEndpoints(gaiaHost = baseUrl, bugleHost = baseUrl, uploadUrl = "$baseUrl/upload"),
                retryBaseDelayMs = 10L,
                rpcTimeoutMs = 5_000L,
            )
            client.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    authToken = byteArrayOf(1, 2, 3),
                    authTokenExpiresAtMs = System.currentTimeMillis() + 7_200_000L,
                    aesKey = aesKey,
                    hmacKey = hmacKey,
                    mobile = Device(1L, "mob", "GDitto"),
                    browser = Device(1L, "MOB", "GDitto"),
                    destRegId = "dest-1",
                    sessionId = "sess-1",
                    paired = true,
                )
            )

            // 1. Test SendMessage + async CompletableDeferred correlation via handleLongPollPayload
            server.enqueue(MockResponse().setResponseCode(200).setBody("[]"))
            val deferredResp = async(Dispatchers.IO) {
                client.listConversations(count = 10L, folder = GmConversationFolder.INBOX)
            }
            val sendReq = server.takeRequest(5, TimeUnit.SECONDS)!!
            val outRpc = PbLiteCodec.decodeOutgoingRPCMessage(PbLiteCodec.parseArray(sendReq.body.readUtf8()))
            val reqId = outRpc.data!!.requestID
            assertEquals(GmMessageType.BUGLE_ANNOTATION, outRpc.data!!.type!!.messageType)

            val listResp = ListConversationsResponse(
                conversations = listOf(Conversation(conversationID = "c-1", name = "Bob", lastMessageTimestamp = 1_733_000_000_000_000L))
            )
            val incomingRpc = RPCMessageData(
                sessionID = reqId,
                action = GmActionType.LIST_CONVERSATIONS,
                encryptedData = GmCrypto.rpcEncrypt(listResp.encode(), aesKey, hmacKey),
            )
            client.handleLongPollPayload(
                LongPollingPayload(
                    data = IncomingRPCMessage(
                        responseID = "ack-id-1",
                        bugleRoute = GmBugleRoute.DATA_EVENT,
                        messageData = incomingRpc.encode(),
                    )
                )
            )
            val got = deferredResp.await()
            assertEquals(1, got.conversations.size)
            assertEquals("Bob", got.conversations.first().name)

            // 2. Test two-step encrypted media upload + streaming encrypted download
            val mediaPlain = "hello encrypted attachment bytes".toByteArray(StandardCharsets.UTF_8)
            var capturedEncryptedUpload: ByteArray = ByteArray(0)
            server.dispatcher = object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    return when {
                        request.path == "/upload" && request.method == "POST" && request.getHeader("x-goog-upload-command") == "start" ->
                            MockResponse().setResponseCode(200).setHeader("x-goog-upload-url", "$baseUrl/upload-session/1")
                        request.path == "/upload-session/1" && request.method == "POST" -> {
                            capturedEncryptedUpload = request.body.readByteArray()
                            val resp = UploadMediaResponse(UploadedMedia("media-42", 7L)).encode()
                            MockResponse().setResponseCode(200).setBody(Buffer().write(resp))
                        }
                        request.path == "/upload" && request.method == "GET" ->
                            MockResponse().setResponseCode(200).setBody(Buffer().write(capturedEncryptedUpload))
                        else -> MockResponse().setResponseCode(429).setHeader("Retry-After", "45")
                    }
                }
            }

            val uploaded = client.uploadMedia(mediaPlain, "text/plain", "note.txt")
            assertEquals("media-42", uploaded.mediaId)
            val downloaded = client.downloadMediaBytes("media-42", uploaded.decryptionKey)
            assertArrayEquals(mediaPlain, downloaded)

            // 3. Test HTTP 429 Retry-After classification
            var caught429: GmProtocolException? = null
            try {
                client.notifyDittoActivity()
            } catch (e: GmProtocolException) {
                caught429 = e
            }
            assertNotNull(caught429)
            assertEquals("rate_limited", caught429!!.code)
            assertEquals(429, caught429.httpStatus)
            assertEquals(45L, caught429.retryAfterSeconds)

            // 4. Test GaiaLoggedOut sentinel unpair detection
            var unpairedReason = ""
            client.onUnpaired = { unpairedReason = it }
            client.handleLongPollPayload(
                LongPollingPayload(
                    data = IncomingRPCMessage(
                        responseID = "logout-1",
                        bugleRoute = GmBugleRoute.DATA_EVENT,
                        messageData = RPCMessageData(
                            action = GmActionType.GET_UPDATES,
                            unencryptedData = byteArrayOf(0x72, 0x00),
                        ).encode(),
                    )
                )
            )
            assertFalse(client.currentSession().paired)
            assertTrue(unpairedReason.isNotEmpty())
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun deriveAccountIdAttachmentNormalizationAndCloudSyncStateMachine() {
        // Exact Desktop formula check (Section 4.1)
        val acct = GmSyncEngine.deriveAccountId("+1 (555) 123-4567")
        val expectedSuffix = GmCrypto.sha256Hex("+1 (555) 123-4567".toByteArray(StandardCharsets.UTF_8)).take(12)
        assertEquals("gm-1-555-123-4567-$expectedSuffix", acct)

        val emptyAcct = GmSyncEngine.deriveAccountId("", "sess-key")
        val emptySuffix = GmCrypto.sha256Hex("sess-key".toByteArray(StandardCharsets.UTF_8)).take(12)
        assertEquals("gm-$emptySuffix", emptyAcct)

        // Attachment normalization rules (Section 4.2)
        val localMediaAtt = GmAttachmentDto(
            id = "m-1",
            filename = "photo.jpg",
            contentType = "image/jpeg",
            size = 12345L,
            url = "local-media://googlemessages/c-1/msg-1/m-1",
            width = 800,
            height = 600,
        )
        val normLocal = GmSyncEngine.normalizeCloudAttachment(localMediaAtt)
        assertNotNull(normLocal)
        assertEquals("", normLocal!!.getString("url"))
        assertEquals("image", normLocal.getString("type"))
        assertEquals("photo.jpg", normLocal.getString("name"))
        assertEquals("m-1", normLocal.getString("sourceId"))

        // Unsafe URLs must be rejected
        assertNull(GmSyncEngine.normalizeCloudAttachment(GmAttachmentDto(url = "http://insecure.example/a.png")))
        assertNull(GmSyncEngine.normalizeCloudAttachment(GmAttachmentDto(url = "https://user:pass@example.com/a.png")))
        assertNull(GmSyncEngine.normalizeCloudAttachment(GmAttachmentDto(url = "javascript:alert(1)")))
        assertNull(GmSyncEngine.normalizeCloudAttachment(GmAttachmentDto(url = "https://example.com/" + "a".repeat(2100))))

        // Valid HTTPS URL preserved
        val safeAtt = GmSyncEngine.normalizeCloudAttachment(GmAttachmentDto(url = "https://cdn.example.com/pic.png", contentType = "image/png"))
        assertNotNull(safeAtt)
        assertEquals("https://cdn.example.com/pic.png", safeAtt!!.getString("url"))

        // Full DesktopSyncBridge state machine: register -> catalog -> ingest -> ack -> pause
        var clock = 1_733_000_000_000L
        val store = InMemoryGmStore()
        val vault = InMemoryGmVault()
        val protocol = GmProtocolClient()
        protocol.restoreSession(
            GmSessionState(
                pairingMethod = "google",
                authToken = byteArrayOf(1, 2, 3),
                authTokenExpiresAtMs = clock + 86_400_000L,
                aesKey = ByteArray(32) { 1 },
                hmacKey = ByteArray(32) { 2 },
                mobile = Device(1L, "phone-src", "GDitto"),
                browser = Device(1L, "PHONE-SRC", "GDitto"),
                phoneNumber = "+15551234567",
                paired = true,
            )
        )
        val engine = GmSyncEngine(protocol, store, vault, deviceId = "android-test", nowMs = { clock })
        val accountId = engine.currentAccountId()
        store.upsertConversations(
            listOf(
                GmConversationDto("c-1", accountId, "Alice", "direct", "+15550001111", latestMessageAt = "2026-12-03T12:00:00Z", rawUpdatedAt = clock - 1000L),
                GmConversationDto("c-2", accountId, "Excluded Chat", "direct", "+15550002222", latestMessageAt = "2026-12-03T12:00:00Z", rawUpdatedAt = clock - 1000L),
            )
        )
        store.upsertMessages(
            listOf(
                GmMessageDto(
                    id = "m-1",
                    conversationId = "c-1",
                    accountId = accountId,
                    content = "Hi!",
                    timestampMs = clock - 1000L,
                    timestampIso = "2026-12-03T12:00:00Z",
                    author = GmParticipantDto(
                        id = "p-alice",
                        displayName = "Alice",
                        handle = "+15550001111",
                        isSelf = false,
                    ),
                    attachments = listOf(localMediaAtt),
                    replyToId = "m-0",
                ),
                GmMessageDto("m-2", "c-2", accountId, "Secret", clock - 1000L, "2026-12-03T12:00:00Z"),
            )
        )

        val uid = "user-123"
        assertNull(engine.chatSyncPrepare(uid)) // disabled initially

        engine.chatSyncAccount(uid, accountId, enabled = true)
        engine.chatSyncSelect(uid, "c-2", enabled = false, accountId = accountId)

        // Step 1: register
        val w1 = engine.chatSyncPrepare(uid)!!
        assertEquals("register", w1.getString("kind"))
        assertEquals(GmSyncEngine.CONSENT_VERSION, w1.getJSONObject("registration").getString("consentVersion"))
        val key = w1.getString("key")
        engine.chatSyncRegistered(uid, key, "src-uuid-1", "cur-0")

        // Step 2: catalog (c-2 excluded; strict backend DisallowUnknownFields contract)
        val w2 = engine.chatSyncPrepare(uid)!!
        assertEquals("catalog", w2.getString("kind"))
        val catalogConvs = w2.getJSONObject("batch").getJSONArray("conversations")
        assertEquals(1, catalogConvs.length())
        val catItem = catalogConvs.getJSONObject(0)
        assertEquals("c-1", catItem.getString("threadId"))
        assertEquals("Alice", catItem.getString("threadName"))
        assertEquals("dm", catItem.getString("threadKind"))
        assertFalse("Catalog item must not include unknown hasUnread field", catItem.has("hasUnread"))
        engine.chatSyncCatalogAck(uid, key, w2.getString("catalogDigest"))

        // Step 3: ingest (only c-1's m-1; strict backend RawMessage contract)
        val w3 = engine.chatSyncPrepare(uid)!!
        assertEquals("ingest", w3.getString("kind"))
        val ingestBatch = w3.getJSONObject("batch")
        assertTrue("cursor must advance from previousCursor", ingestBatch.getString("cursor") != ingestBatch.getString("previousCursor"))
        val batchMsgs = ingestBatch.getJSONArray("messages")
        assertEquals(1, batchMsgs.length())
        val msgObj = batchMsgs.getJSONObject(0)
        assertEquals("m-1", msgObj.getString("messageId"))
        assertEquals("c-1", msgObj.getString("threadId"))
        assertEquals("dm", msgObj.getString("threadKind"))
        assertEquals("Hi!", msgObj.getString("text"))
        assertEquals("p-alice", msgObj.getString("senderId"))
        assertEquals("Alice", msgObj.getString("senderName"))
        assertEquals("+15550001111", msgObj.getString("senderHandle"))
        assertEquals(false, msgObj.getBoolean("isFromSelf"))
        assertEquals("m-0", msgObj.getString("replyToMessageId"))
        assertFalse("RawMessage must use text, not content", msgObj.has("content"))
        assertFalse("RawMessage must use flat sender fields, not nested author", msgObj.has("author"))
        assertFalse("RawMessage must use replyToMessageId, not replyToId", msgObj.has("replyToId"))
        val msgAtts = msgObj.getJSONArray("attachments")
        assertEquals(1, msgAtts.length())
        assertEquals("", msgAtts.getJSONObject(0).getString("url"))
        assertEquals("m-1", msgAtts.getJSONObject(0).getString("sourceId"))
        engine.chatSyncAck(uid, key, "src-uuid-1", ingestBatch.getString("cursor"))

        // Nothing left to ingest
        assertNull(engine.chatSyncPrepare(uid))

        // Step 4: disable -> pause
        engine.chatSyncAccount(uid, accountId, enabled = false)
        val w4 = engine.chatSyncPrepare(uid)!!
        assertEquals("pause", w4.getString("kind"))
        engine.chatSyncPaused(uid, key)
        assertNull(engine.chatSyncPrepare(uid))
    }

    @Test
    fun boundedMediaCacheEvictsOldestFilesByCountAndBytes() {
        val tmpDir: File = Files.createTempDirectory("gm-media-cache-test").toFile()
        try {
            val cache = BoundedMediaCache(tmpDir, maxBytes = 100L, maxFiles = 2)
            cache.put("k1", ByteArray(40) { 1 })
            val k1File = File(tmpDir, "${GmCrypto.sha256Hex("k1".toByteArray(StandardCharsets.UTF_8))}.bin")
            assertTrue(k1File.setLastModified(1_700_000_001_000L))

            cache.put("k2", ByteArray(40) { 2 })
            val k2File = File(tmpDir, "${GmCrypto.sha256Hex("k2".toByteArray(StandardCharsets.UTF_8))}.bin")
            assertTrue(k2File.setLastModified(1_700_000_002_000L))

            cache.put("k3", ByteArray(40) { 3 })
            // k1 should be evicted due to both maxFiles=2 and maxBytes=100
            assertNull(cache.get("k1"))
            assertNotNull(cache.get("k2"))
            assertNotNull(cache.get("k3"))
            assertTrue(tmpDir.listFiles()?.none { it.name.endsWith(".tmp") } == true)
        } finally {
            tmpDir.deleteRecursively()
        }
    }

    @Test
    fun deriveAccountIdMatchesDesktopNodeGoldenVectorsByteForByte() {
        assertEquals("gm-1-555-123-4567-f39a67bb4bdf", GmSyncEngine.deriveAccountId("+1 (555) 123-4567", ""))
        assertEquals("gm-alice-example.com-ff8d9819fc0e", GmSyncEngine.deriveAccountId("alice@example.com", "sess-1"))
        assertEquals("gm-0aad7da77d2e", GmSyncEngine.deriveAccountId("   ", "session-fallback-99"))
        assertEquals("gm-1de8418304d4", GmSyncEngine.deriveAccountId("", ""))
        assertEquals(
            "gm-Very-Long-Display-Name-With-Spac-e033109cc0df",
            GmSyncEngine.deriveAccountId("Very Long Display Name With Spaces & Symbols 1234567890", ""),
        )
    }

    @Test
    fun cookieMaxAgeZeroDeletesCookieConcurrentMergePreservesAllAndFlushAcksRequeues() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val client = GmProtocolClient(
                endpoints = GmEndpoints(gaiaHost = baseUrl, bugleHost = baseUrl, uploadUrl = "$baseUrl/upload"),
                retryBaseDelayMs = 10L,
            )
            client.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    cookies = mapOf("SID" to "val-1", "OSID" to "keep-me"),
                )
            )

            // Max-Age=0 must delete SID instead of retaining SID=
            client.mergeSetCookies(listOf("SID=; Path=/; Domain=.google.com; Max-Age=0"))
            assertFalse(client.currentSession().cookies.containsKey("SID"))
            assertEquals("keep-me", client.currentSession().cookies["OSID"])

            // Concurrent cookie merges must preserve every cookie atomically
            val jobs = (1..20).map { idx ->
                async(Dispatchers.IO) {
                    client.mergeSetCookies(listOf("C_$idx=v$idx; Path=/"))
                }
            }
            jobs.forEach { it.await() }
            for (idx in 1..20) {
                assertEquals("v$idx", client.currentSession().cookies["C_$idx"])
            }

            // flushAcks with missing credentials must preserve queued ack IDs
            client.queueAck("ack-1")
            client.queueAck("ack-2")
            client.flushAcks()
            assertEquals(listOf("ack-1", "ack-2"), client.pendingAckSnapshot())

            // flushAcks on HTTP 429 must requeue ack IDs in original order
            client.updateSession {
                it.copy(
                    browser = Device(1L, "b-1", "GDitto"),
                    authToken = byteArrayOf(1, 2, 3),
                )
            }
            server.enqueue(MockResponse().setResponseCode(429).setHeader("Retry-After", "10"))
            client.flushAcks()
            assertEquals(listOf("ack-1", "ack-2"), client.pendingAckSnapshot())

            // Subsequent HTTP 200 clears the queue
            server.enqueue(MockResponse().setResponseCode(200).setBody("[]"))
            client.flushAcks()
            assertTrue(client.pendingAckSnapshot().isEmpty())
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun backgroundDrain401UnpairsAndReplayedOldUpdatesDoNotOverwriteLocalState() = runBlocking {
        val server = MockWebServer()
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            server.enqueue(MockResponse().setResponseCode(401).setBody("[]"))
            val client = GmProtocolClient(
                endpoints = GmEndpoints(gaiaHost = baseUrl, bugleHost = baseUrl, uploadUrl = "$baseUrl/upload"),
                retryBaseDelayMs = 10L,
            )
            client.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    authToken = byteArrayOf(1, 2, 3),
                    authTokenExpiresAtMs = System.currentTimeMillis() + 86_400_000L,
                    aesKey = ByteArray(32) { 1 },
                    hmacKey = ByteArray(32) { 2 },
                    mobile = Device(1L, "mob", "GDitto"),
                    browser = Device(1L, "MOB", "GDitto"),
                    paired = true,
                )
            )
            var unpairedFired = false
            client.onUnpaired = { unpairedFired = true }
            client.drainLongPoll(initialTimeoutMs = 1000L)
            assertFalse("401 during background drain must clear paired state", client.currentSession().paired)
            assertTrue("401 during background drain must fire onUnpaired", unpairedFired)

            // Replayed old update events must NOT overwrite or delete newer local messages
            val store = InMemoryGmStore()
            val engine = GmSyncEngine(client, store, InMemoryGmVault())
            store.upsertConversations(listOf(GmConversationDto("c-1", "gm-a", "Alice", "direct", rawUpdatedAt = 5_000L)))
            store.upsertMessages(
                listOf(
                    GmMessageDto(
                        id = "m-1",
                        conversationId = "c-1",
                        accountId = "gm-a",
                        content = "newer local text",
                        timestampMs = 5_000L,
                        timestampIso = "2026-12-03T12:00:00Z",
                    )
                )
            )
            val staleDelete = UpdateEvents(
                messageEvent = MessageEvent(
                    data = listOf(
                        Message(
                            messageID = "m-1",
                            conversationID = "c-1",
                            messageStatus = MessageStatus(status = 300),
                        )
                    )
                )
            )
            engine.handleUpdateEvents(staleDelete, isOld = true)
            assertEquals("newer local text", store.getMessage("c-1", "m-1")?.content)
        } finally {
            server.shutdown()
        }
    }

    @Test
    fun relayClientValidatesHostsHandshakePresenceAndRpcDispatch() = runBlocking<Unit> {
        // Host allowlist checks (Section 4.3)
        assertTrue(GmRelayClient.isTrustedDittoApiBase("https://api.heyditto.ai"))
        assertTrue(GmRelayClient.isTrustedDittoApiBase("https://staging-api.heyditto.ai"))
        assertTrue(GmRelayClient.isTrustedDittoApiBase("https://pr-42-api.heyditto.ai"))
        assertTrue(GmRelayClient.isTrustedDittoApiBase("https://be-99-api.heyditto.ai"))
        assertTrue(GmRelayClient.isTrustedDittoApiBase("https://br-12-api.heyditto.ai"))
        assertFalse(GmRelayClient.isTrustedDittoApiBase("http://api.heyditto.ai"))
        assertFalse(GmRelayClient.isTrustedDittoApiBase("https://evil.heyditto.ai"))
        assertFalse(GmRelayClient.isTrustedDittoApiBase("https://user:pass@api.heyditto.ai"))
        assertFalse(GmRelayClient.isTrustedDittoApiBase("http://127.0.0.1:8080", allowLocalhostDebug = false))
        assertTrue(GmRelayClient.isTrustedDittoApiBase("http://127.0.0.1:8080", allowLocalhostDebug = true))

        val server = MockWebServer()
        val receivedFromClient = CopyOnWriteArrayList<JSONObject>()
        val rpcResponsesLatch = CountDownLatch(3)
        var capturedOrigin: String? = "UNSET"
        var capturedAuth: String? = null

        var serverWs: WebSocket? = null
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == "/api/v5/desktop/channels/ws") {
                    capturedOrigin = request.getHeader("Origin")
                    capturedAuth = request.getHeader("Authorization")
                    return MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            serverWs = webSocket
                            webSocket.send(JSONObject().put("type", "ready").put("leaseID", "lease-uuid-1").toString())
                        }

                        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                            webSocket.close(1000, null)
                        }

                        override fun onMessage(webSocket: WebSocket, text: String) {
                            val msg = JSONObject(text)
                            receivedFromClient.add(msg)
                            if (msg.optString("type") == "presence") {
                                // Send list_conversations RPC + duplicate id + excluded read_messages
                                webSocket.send(
                                    JSONObject()
                                        .put("id", "rpc-1")
                                        .put("service", "googlemessages")
                                        .put("action", "list_conversations")
                                        .put("params", JSONObject())
                                        .put("deadline", System.currentTimeMillis() + 30_000L)
                                        .toString()
                                )
                                // Duplicate rpc-1 must be ignored
                                webSocket.send(
                                    JSONObject()
                                        .put("id", "rpc-1")
                                        .put("service", "googlemessages")
                                        .put("action", "list_conversations")
                                        .put("params", JSONObject())
                                        .toString()
                                )
                                // Excluded chat with forCloudSync=true must return error
                                webSocket.send(
                                    JSONObject()
                                        .put("id", "rpc-2")
                                        .put("service", "googlemessages")
                                        .put("action", "read_messages")
                                        .put("params", JSONObject().put("conversationId", "c-excluded").put("forCloudSync", true))
                                        .toString()
                                )
                                // Expired deadline must return error
                                webSocket.send(
                                    JSONObject()
                                        .put("id", "rpc-3")
                                        .put("service", "googlemessages")
                                        .put("action", "list_accounts")
                                        .put("deadline", System.currentTimeMillis() - 5_000L)
                                        .toString()
                                )
                            } else if (msg.has("id")) {
                                rpcResponsesLatch.countDown()
                            }
                        }
                    })
                }
                return MockResponse().setResponseCode(404)
            }
        }
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val store = InMemoryGmStore()
            val protocol = GmProtocolClient()
            protocol.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    authToken = byteArrayOf(1),
                    authTokenExpiresAtMs = System.currentTimeMillis() + 86_400_000L,
                    aesKey = ByteArray(32) { 1 },
                    hmacKey = ByteArray(32) { 2 },
                    mobile = Device(1L, "mob", "GDitto"),
                    browser = Device(1L, "MOB", "GDitto"),
                    phoneNumber = "+15559998888",
                    paired = true,
                )
            )
            val engine = GmSyncEngine(protocol, store, InMemoryGmVault())
            val acctId = engine.currentAccountId()
            store.upsertConversations(listOf(GmConversationDto("c-1", acctId, "Mom", "direct")))
            engine.chatSyncAccount("u-1", acctId, enabled = true)
            engine.chatSyncSelect("u-1", "c-excluded", enabled = false, accountId = acctId)

            val relay = GmRelayClient(engine = engine, allowLocalhostDebug = true)
            val status = relay.link("u-1", "firebase-jwt-token", baseUrl)
            assertTrue(status.connected)
            assertEquals("lease-uuid-1", status.leaseID)
            assertNull("Relay WebSocket MUST NOT send Origin header", capturedOrigin)
            assertEquals("Bearer firebase-jwt-token", capturedAuth)

            assertTrue("Expected 3 RPC responses", rpcResponsesLatch.await(5, TimeUnit.SECONDS))
            delay(100)

            val presence = receivedFromClient.first { it.optString("type") == "presence" }
            assertEquals("send_attachments", presence.getJSONArray("capabilities").getString(0))

            val rpc1Responses = receivedFromClient.filter { it.optString("id") == "rpc-1" }
            assertEquals("Duplicate rpc-1 must be suppressed", 1, rpc1Responses.size)
            assertEquals(1, rpc1Responses.first().getJSONObject("result").getJSONArray("conversations").length())

            val rpc2 = receivedFromClient.first { it.optString("id") == "rpc-2" }
            assertTrue(rpc2.optString("error").contains("excluded", ignoreCase = true))

            val rpc3 = receivedFromClient.first { it.optString("id") == "rpc-3" }
            assertTrue(rpc3.optString("error").contains("deadline", ignoreCase = true))

            relay.unlink()
            assertFalse(relay.status().connected)
            serverWs?.close(1000, null)
        } finally {
            runCatching { serverWs?.close(1000, null) }
            runCatching { server.shutdown() }
        }
    }

    @Test
    fun relayClientContractCoversAccountsReadMessagesAndStagedAttachmentSecurity() = runBlocking<Unit> {
        var capturedStageAuth: String? = null
        var capturedStageOrigin: String? = "UNSET"
        val rpcResponses = CopyOnWriteArrayList<JSONObject>()
        val rpcLatch = CountDownLatch(2)
        var serverWs: WebSocket? = null

        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                return when (request.path) {
                    "/api/v5/desktop/channels/ws" -> MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            serverWs = webSocket
                            webSocket.send(JSONObject().put("type", "ready").put("leaseID", "lease-2").toString())
                        }

                        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                            webSocket.close(1000, null)
                        }

                        override fun onMessage(webSocket: WebSocket, text: String) {
                            val msg = JSONObject(text)
                            if (msg.optString("type") == "presence") {
                                webSocket.send(
                                    JSONObject()
                                        .put("id", "acct-1")
                                        .put("service", "googlemessages")
                                        .put("action", "list_accounts")
                                        .toString()
                                )
                                webSocket.send(
                                    JSONObject()
                                        .put("id", "read-1")
                                        .put("service", "googlemessages")
                                        .put("action", "read_messages")
                                        .put("params", JSONObject().put("channelId", "c-1").put("limit", 10))
                                        .toString()
                                )
                            } else if (msg.has("id")) {
                                rpcResponses.add(msg)
                                rpcLatch.countDown()
                            }
                        }
                    })
                    "/api/v5/desktop/channels/attachments/stage-uuid-1" -> {
                        capturedStageAuth = request.getHeader("Authorization")
                        capturedStageOrigin = request.getHeader("Origin")
                        MockResponse()
                            .setResponseCode(200)
                            .setHeader("Content-Type", "text/plain; charset=utf-8")
                            .setBody("hello-staged-bytes")
                    }
                    "/api/v5/desktop/channels/attachments/stage-redir" -> {
                        MockResponse()
                            .setResponseCode(302)
                            .setHeader("Location", "https://evil.example/leak")
                    }
                    else -> MockResponse().setResponseCode(404)
                }
            }
        }
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val store = InMemoryGmStore()
            val protocol = GmProtocolClient()
            protocol.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    authToken = byteArrayOf(1),
                    authTokenExpiresAtMs = System.currentTimeMillis() + 86_400_000L,
                    aesKey = ByteArray(32) { 1 },
                    hmacKey = ByteArray(32) { 2 },
                    mobile = Device(1L, "mob", "GDitto"),
                    browser = Device(1L, "MOB", "GDitto"),
                    phoneNumber = "+15559998888",
                    paired = true,
                )
            )
            val engine = GmSyncEngine(protocol, store, InMemoryGmVault())
            val acctId = engine.currentAccountId()
            store.upsertConversations(listOf(GmConversationDto("c-1", acctId, "Mom", "direct")))
            store.upsertMessages(
                listOf(
                    GmMessageDto(
                        id = "m-1",
                        conversationId = "c-1",
                        accountId = acctId,
                        content = "See photo",
                        timestampMs = 1_733_000_000_000L,
                        timestampIso = "2026-12-03T12:00:00Z",
                        attachments = listOf(
                            GmAttachmentDto(
                                id = "att-1",
                                filename = "photo.jpg",
                                contentType = "image/jpeg",
                                url = "local-media://googlemessages/c-1/m-1/att-1",
                            )
                        ),
                    )
                )
            )
            store.upsertThreadSync(GmThreadSyncState(conversationId = "c-1", fetchedAtMs = System.currentTimeMillis(), complete = true))

            val relay = GmRelayClient(engine = engine, allowLocalhostDebug = true)
            relay.link("u-1", "firebase-jwt-2", baseUrl)
            assertTrue(rpcLatch.await(5, TimeUnit.SECONDS))

            val acctResp = rpcResponses.first { it.optString("id") == "acct-1" }.getJSONObject("result")
            assertEquals("googlemessages", acctResp.getString("service"))
            assertEquals(false, acctResp.getBoolean("requiresExplicitAccountId"))
            assertEquals(1, acctResp.getJSONArray("accounts").length())

            val readResp = rpcResponses.first { it.optString("id") == "read-1" }.getJSONObject("result")
            assertEquals("c-1", readResp.getString("channelId"))
            val msgs = readResp.getJSONArray("messages")
            assertEquals(1, msgs.length())
            val att = msgs.getJSONObject(0).getJSONArray("attachments").getJSONObject(0)
            assertFalse("local-media:// URL must not leak into relay response", att.has("url"))
            assertEquals("att-1", att.getString("sourceId"))

            // Staged attachment download accepts backend's `id` and `name`, strips path separators, sends Bearer without Origin
            val staged = relay.downloadStagedAttachments(
                org.json.JSONArray().put(
                    JSONObject()
                        .put("id", "stage-uuid-1")
                        .put("name", "../evil/report.txt")
                        .put("contentType", "application/octet-stream")
                )
            )
            assertEquals(1, staged.size)
            assertEquals("hello-staged-bytes", String(staged[0].bytes, StandardCharsets.UTF_8))
            assertEquals("text/plain", staged[0].contentType)
            assertFalse(staged[0].name.contains("/"))
            assertFalse(staged[0].name.contains("\\"))
            assertEquals("Bearer firebase-jwt-2", capturedStageAuth)
            assertNull("Staged attachment fetch must not send Origin header", capturedStageOrigin)

            // Path-traversal transferId must be rejected
            var caughtTraversal = false
            try {
                relay.downloadStagedAttachments(org.json.JSONArray().put(JSONObject().put("id", "..")))
            } catch (_: IllegalArgumentException) {
                caughtTraversal = true
            }
            assertTrue("Traversal transferId must be rejected", caughtTraversal)

            // Redirect on staged attachment must throw SecurityException
            var caughtRedirect = false
            try {
                relay.downloadStagedAttachments(org.json.JSONArray().put(JSONObject().put("id", "stage-redir")))
            } catch (_: SecurityException) {
                caughtRedirect = true
            }
            assertTrue("Redirect on staged attachment must be forbidden", caughtRedirect)

            relay.unlink()
            serverWs?.close(1000, null)
        } finally {
            runCatching { serverWs?.close(1000, null) }
            runCatching { server.shutdown() }
        }
    }

    @Test
    fun unpairedStatusReportsConfiguredTrueAndPromptDetail() {
        val engine = GmSyncEngine(
            protocol = GmProtocolClient(retryBaseDelayMs = 10L),
            store = InMemoryGmStore(),
            vault = InMemoryGmVault(),
        )
        val status = engine.statusJson()
        assertFalse("Fresh unpaired engine must report connected=false", status.getBoolean("connected"))
        assertTrue("Built-in Kotlin runtime must report configured=true before pairing", status.getBoolean("configured"))
        assertFalse(status.getBoolean("loginPending"))
        assertTrue(status.optString("detail").contains("Sign in with Google"))
    }

    @Test
    fun relayClientStaysConnectedWhileIdlePastPongWatchdogMsWithoutRpcFrames() = runBlocking<Unit> {
        val closeEvents = AtomicInteger(0)
        val rpcResponses = CopyOnWriteArrayList<JSONObject>()
        val rpcLatch = CountDownLatch(1)
        var serverWs: WebSocket? = null

        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == "/api/v5/desktop/channels/ws") {
                    return MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            serverWs = webSocket
                            webSocket.send(JSONObject().put("type", "ready").put("leaseID", "lease-idle-1").toString())
                        }

                        override fun onMessage(webSocket: WebSocket, text: String) {
                            val msg = JSONObject(text)
                            if (msg.has("id")) {
                                rpcResponses.add(msg)
                                rpcLatch.countDown()
                            }
                        }

                        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                            closeEvents.incrementAndGet()
                            webSocket.close(1000, null)
                        }

                        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                            closeEvents.incrementAndGet()
                        }
                    })
                }
                return MockResponse().setResponseCode(404)
            }
        }
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val store = InMemoryGmStore()
            val protocol = GmProtocolClient()
            protocol.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    authToken = byteArrayOf(1),
                    authTokenExpiresAtMs = System.currentTimeMillis() + 86_400_000L,
                    aesKey = ByteArray(32) { 1 },
                    hmacKey = ByteArray(32) { 2 },
                    mobile = Device(1L, "mob", "GDitto"),
                    browser = Device(1L, "MOB", "GDitto"),
                    phoneNumber = "+15559998888",
                    paired = true,
                )
            )
            val engine = GmSyncEngine(protocol, store, InMemoryGmVault())
            val relay = GmRelayClient(
                engine = engine,
                allowLocalhostDebug = true,
                pongWatchdogMs = 150L,
                pingIntervalSeconds = 20L,
            )

            val initial = relay.link("u-idle", "jwt-idle", baseUrl)
            assertTrue(initial.connected)
            assertEquals("lease-idle-1", initial.leaseID)

            // Wait well past pongWatchdogMs with zero RPC frames arriving.
            delay(500L)

            val afterIdle = relay.status()
            assertTrue("Idle relay must remain connected past pongWatchdogMs", afterIdle.connected)
            assertEquals("lease-idle-1", afterIdle.leaseID)
            assertEquals("Idle relay must not close socket on inactivity", 0, closeEvents.get())

            // Verify the still-open socket can serve a live RPC frame.
            serverWs!!.send(
                JSONObject()
                    .put("id", "idle-rpc-1")
                    .put("service", "googlemessages")
                    .put("action", "list_accounts")
                    .toString()
            )
            assertTrue("RPC after idle period must succeed", rpcLatch.await(5, TimeUnit.SECONDS))
            assertEquals("idle-rpc-1", rpcResponses.first().getString("id"))

            relay.unlink()
            assertFalse(relay.status().connected)
        } finally {
            runCatching { serverWs?.close(1000, null) }
            runCatching { server.shutdown() }
        }
    }

    @Test
    fun relayClientReconnectsWithExponentialBackoffAfterUnexpectedDrop() = runBlocking<Unit> {
        val connections = AtomicInteger(0)
        val secondConnectionLatch = CountDownLatch(1)
        var firstWs: WebSocket? = null
        var secondWs: WebSocket? = null

        val server = MockWebServer()
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == "/api/v5/desktop/channels/ws") {
                    val connNum = connections.incrementAndGet()
                    return MockResponse().withWebSocketUpgrade(object : WebSocketListener() {
                        override fun onOpen(webSocket: WebSocket, response: Response) {
                            if (connNum == 1) {
                                firstWs = webSocket
                            } else {
                                secondWs = webSocket
                            }
                            webSocket.send(
                                JSONObject()
                                    .put("type", "ready")
                                    .put("leaseID", "lease-conn-$connNum")
                                    .toString()
                            )
                            if (connNum >= 2) {
                                secondConnectionLatch.countDown()
                            }
                        }

                        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
                            webSocket.close(1000, null)
                        }
                    })
                }
                return MockResponse().setResponseCode(404)
            }
        }
        server.start()
        try {
            val baseUrl = server.url("").toString().trimEnd('/')
            val store = InMemoryGmStore()
            val protocol = GmProtocolClient()
            protocol.restoreSession(
                GmSessionState(
                    pairingMethod = "google",
                    authToken = byteArrayOf(1),
                    authTokenExpiresAtMs = System.currentTimeMillis() + 86_400_000L,
                    aesKey = ByteArray(32) { 1 },
                    hmacKey = ByteArray(32) { 2 },
                    mobile = Device(1L, "mob", "GDitto"),
                    browser = Device(1L, "MOB", "GDitto"),
                    phoneNumber = "+15559998888",
                    paired = true,
                )
            )
            val engine = GmSyncEngine(protocol, store, InMemoryGmVault())
            val relay = GmRelayClient(
                engine = engine,
                allowLocalhostDebug = true,
                reconnectInitialDelayMs = 40L,
                reconnectMaxDelayMs = 200L,
            )

            assertTrue(relay.computeReconnectDelayMs(0) in 40L..50L)
            assertTrue(relay.computeReconnectDelayMs(1) in 80L..100L)
            assertTrue(relay.computeReconnectDelayMs(10) in 200L..250L)

            val firstStatus = relay.link("u-reconn", "jwt-reconn", baseUrl)
            assertEquals("lease-conn-1", firstStatus.leaseID)

            // Simulate server dropping socket #1 unexpectedly.
            firstWs!!.close(1011, "server restart")

            assertTrue(
                "Relay must automatically reconnect after drop",
                secondConnectionLatch.await(5, TimeUnit.SECONDS),
            )
            // Wait briefly for client to process ready on socket #2.
            var reconnected = false
            for (i in 0 until 20) {
                val st = relay.status()
                if (st.connected && st.leaseID == "lease-conn-2") {
                    reconnected = true
                    break
                }
                delay(25L)
            }
            assertTrue("Relay status must reflect reconnected lease-conn-2", reconnected)

            relay.unlink()
            assertFalse(relay.status().connected)
            val countAfterUnlink = connections.get()
            delay(150L)
            assertEquals("Unlink must stop automatic reconnects", countAfterUnlink, connections.get())
        } finally {
            runCatching { firstWs?.close(1000, null) }
            runCatching { secondWs?.close(1000, null) }
            runCatching { server.shutdown() }
        }
    }

    @Test
    fun syncEngineCapsIngestBatchAt25SkipsCatalogWhilePagingAndIgnoresHasUnreadInDigest() {
        val clock = 1_733_000_000_000L
        val store = InMemoryGmStore()
        val vault = InMemoryGmVault()
        val protocol = GmProtocolClient()
        protocol.restoreSession(
            GmSessionState(
                pairingMethod = "google",
                authToken = byteArrayOf(1, 2, 3),
                authTokenExpiresAtMs = clock + 86_400_000L,
                aesKey = ByteArray(32) { 1 },
                hmacKey = ByteArray(32) { 2 },
                mobile = Device(1L, "phone-src", "GDitto"),
                browser = Device(1L, "PHONE-SRC", "GDitto"),
                phoneNumber = "+15551234567",
                paired = true,
            )
        )
        val engine = GmSyncEngine(protocol, store, vault, deviceId = "android-test", nowMs = { clock })
        val accountId = engine.currentAccountId()
        val convUnread = GmConversationDto(
            id = "c-1",
            accountId = accountId,
            title = "Alice",
            kind = "direct",
            handle = "+15550001111",
            latestMessageAt = "2026-12-03T12:00:00Z",
            hasUnread = true,
            rawUpdatedAt = clock - 1000L,
        )
        store.upsertConversations(listOf(convUnread))

        val uid = "user-batch"
        engine.chatSyncAccount(uid, accountId, enabled = true)
        val regWork = engine.chatSyncPrepare(uid)!!
        assertEquals("register", regWork.getString("kind"))
        val key = regWork.getString("key")
        engine.chatSyncRegistered(uid, key, "src-uuid-batch", "cur-0")

        // While catalogRunning is true, chatSyncPrepare must NOT emit partial /catalog work.
        engine.setCatalogRunningForTest(true)
        assertNull("Catalog must be skipped while catalogRunning is true", engine.chatSyncPrepare(uid))
        engine.setCatalogRunningForTest(false)

        // Once catalogRunning finishes, chatSyncPrepare emits catalog once.
        val catWork = engine.chatSyncPrepare(uid)!!
        assertEquals("catalog", catWork.getString("kind"))
        val digestUnread = catWork.getString("catalogDigest")
        engine.chatSyncCatalogAck(uid, key, digestUnread)

        // Flipping hasUnread must produce the exact same catalog digest and emit NO redundant /catalog.
        store.upsertConversations(listOf(convUnread.copy(hasUnread = false)))
        val digestRead = engine.computeCatalogDigest(store.listConversations(), emptySet())
        assertEquals("hasUnread must not affect catalogDigest", digestUnread, digestRead)
        assertNull("Flipping hasUnread must not trigger redundant catalog upload", engine.chatSyncPrepare(uid))

        // Insert 60 undelivered messages and verify batches are strictly capped at 25 (25 + 25 + 10).
        assertEquals(25, GmSyncEngine.MAX_INGEST_BATCH_SIZE)
        val msgs = (1..60).map { i ->
            GmMessageDto(
                id = "m-${String.format("%03d", i)}",
                conversationId = "c-1",
                accountId = accountId,
                content = "Message $i",
                timestampMs = clock - 100_000L + i * 1_000L,
                timestampIso = "2026-12-03T11:${String.format("%02d", i % 60)}:00Z",
            )
        }
        store.upsertMessages(msgs)

        val batchSizes = mutableListOf<Int>()
        while (true) {
            val w = engine.chatSyncPrepare(uid) ?: break
            assertEquals("ingest", w.getString("kind"))
            val batch = w.getJSONObject("batch")
            val count = batch.getJSONArray("messages").length()
            assertTrue("Ingest batch size ($count) must not exceed 25", count <= 25)
            batchSizes.add(count)
            engine.chatSyncAck(uid, key, "src-uuid-batch", batch.getString("cursor"))
        }
        assertEquals(listOf(25, 25, 10), batchSizes)
    }
}

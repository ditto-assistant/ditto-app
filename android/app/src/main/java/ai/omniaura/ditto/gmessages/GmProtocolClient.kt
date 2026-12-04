package ai.omniaura.ditto.gmessages

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.BufferedReader
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.InputStreamReader
import java.io.OutputStream
import java.nio.charset.StandardCharsets
import java.security.KeyPair
import java.time.Instant
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

data class GmEndpoints(
    val webConfigUrl: String = "https://messages.google.com/web/config",
    val gaiaHost: String = "https://instantmessaging-pa.clients6.google.com",
    val bugleHost: String = "https://instantmessaging-pa.googleapis.com",
    val uploadUrl: String = "https://instantmessaging-pa.googleapis.com/upload",
    val messagesOrigin: String = "https://messages.google.com",
    val qrUrlPrefix: String = "https://support.google.com/messages/?p=web_computer#?c=",
    val apiKey: String = "AIzaSyCA4RsOZUFrm9whhtGosPlJLmVPnfSHKz8",
)

class GmProtocolException(
    val code: String,
    override val message: String,
    val httpStatus: Int? = null,
    val retryAfterSeconds: Long? = null,
    cause: Throwable? = null,
) : Exception(message, cause)

data class GaiaPairingChallenge(
    val pairingAttemptId: String,
    val emoji: String,
    val handshakeState: GmCrypto.Ukey2HandshakeState,
    val confirmedVerificationCodeVersion: Int,
    val confirmedKeyDerivationVersion: Int,
    val sessionKeys: GmCrypto.Ukey2SessionKeys,
    val sessionUuid: String,
)

data class QrPairingChallenge(
    val qrUrl: String,
    val qrDataUrl: String,
    val expiresAtIso: String,
    val validForSeconds: Long,
)

data class UploadedMediaResult(
    val mediaId: String,
    val mediaNumber: Long,
    val decryptionKey: ByteArray,
    val size: Long,
    val mimeType: String,
    val fileName: String,
)

/**
 * Clean-room OkHttp protocol transport for Google Messages for Web / Tachyon.
 *
 * Pure JVM (no Android SDK imports), testable against OkHttp MockWebServer.
 */
class GmProtocolClient(
    private val endpoints: GmEndpoints = GmEndpoints(),
    baseHttpClient: OkHttpClient = defaultHttpClient(),
    private val retryBaseDelayMs: Long = 1000L,
    private val ackFlushIntervalMs: Long = 5000L,
    private val settleDelayMs: Long = 2000L,
    private val rpcTimeoutMs: Long = 30_000L,
    private val onSessionUpdated: (GmSessionState) -> Unit = {},
) {
    private val rpcClient: OkHttpClient = baseHttpClient
    private val longPollClient: OkHttpClient = baseHttpClient.newBuilder()
        .readTimeout(30, TimeUnit.MINUTES)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val sessionLock = Any()

    @Volatile
    private var session: GmSessionState = GmSessionState()

    @Volatile
    private var refreshKeyPair: KeyPair? = null

    private val firstListConversationsSent = AtomicBoolean(false)
    private val longPollRunning = AtomicBoolean(false)
    private val activeLongPollCall = java.util.concurrent.atomic.AtomicReference<Call?>(null)
    private var longPollJob: Job? = null
    private var ackFlusherJob: Job? = null

    private val pendingRpcResponses = ConcurrentHashMap<String, CompletableDeferred<RPCMessageData>>()
    private val ackLock = Any()
    private val pendingAckIds = ArrayDeque<String>()
    private val oldMessageCountdown = AtomicInteger(0)
    private val lastLongPollActivityMs = AtomicLong(0L)

    @Volatile
    var onUpdateEvents: ((UpdateEvents, Boolean) -> Unit)? = null

    @Volatile
    var onPaired: ((PairedData) -> Unit)? = null

    @Volatile
    var onUnpaired: ((String) -> Unit)? = null

    @Volatile
    var onConnectionStateChanged: ((Boolean, String) -> Unit)? = null

    @Volatile
    var onRateLimited: ((Long?) -> Unit)? = null

    fun currentSession(): GmSessionState = session

    fun restoreSession(state: GmSessionState) {
        synchronized(sessionLock) {
            session = state
            refreshKeyPair = state.refreshKeyJwk.takeIf { it.isNotBlank() }?.let {
                runCatching { GmCrypto.jwkToEcKeyPair(JSONObject(it)) }.getOrNull()
            }
        }
        firstListConversationsSent.set(false)
    }

    fun clearSession() {
        stopLongPoll()
        synchronized(sessionLock) {
            session = GmSessionState()
            refreshKeyPair = null
        }
        firstListConversationsSent.set(false)
        synchronized(ackLock) {
            pendingAckIds.clear()
        }
        for ((_, def) in pendingRpcResponses) {
            def.cancel(CancellationException("Session cleared"))
        }
        pendingRpcResponses.clear()
    }

    private fun activeHost(): String =
        if (session.pairingMethod == "google") endpoints.gaiaHost else endpoints.bugleHost

    private fun activeAuthNetwork(): String =
        if (session.pairingMethod == "google") "GDitto" else ""

    private fun ensureRefreshKeyPair(): KeyPair {
        val existing = refreshKeyPair
        if (existing != null) return existing
        val kp = session.refreshKeyJwk.takeIf { it.isNotBlank() }?.let {
            runCatching { GmCrypto.jwkToEcKeyPair(JSONObject(it)) }.getOrNull()
        } ?: GmCrypto.generateP256KeyPair()
        refreshKeyPair = kp
        val jwkStr = GmCrypto.ecKeyPairToJwk(kp).toString()
        updateSession { current ->
            if (current.refreshKeyJwk == jwkStr) current else current.copy(refreshKeyJwk = jwkStr)
        }
        return kp
    }

    internal fun updateSession(transform: (GmSessionState) -> GmSessionState): GmSessionState {
        val (changed, next) = synchronized(sessionLock) {
            val prev = session
            val updated = transform(prev)
            if (updated == prev) {
                false to prev
            } else {
                session = updated
                true to updated
            }
        }
        if (changed) {
            onSessionUpdated(next)
        }
        return next
    }

    // --- Header Construction & Cookie Merging ---

    private fun applyStandardHeaders(
        builder: Request.Builder,
        isWebConfig: Boolean = false,
        contentType: String? = null,
    ): Request.Builder {
        builder.header("accept", "*/*")
        builder.header("user-agent", BrowserDetails.DEFAULT_USER_AGENT)
        builder.header("referer", "${endpoints.messagesOrigin}/")
        builder.header("sec-fetch-mode", "cors")
        builder.header("sec-fetch-dest", "empty")
        builder.header("accept-language", "en-US,en;q=0.9")

        if (isWebConfig) {
            builder.header("sec-fetch-site", "same-origin")
        } else {
            builder.header("x-user-agent", "grpc-web-javascript/0.1")
            builder.header("x-goog-api-key", endpoints.apiKey)
            builder.header("origin", endpoints.messagesOrigin)
            builder.header("sec-fetch-site", "cross-site")
            if (contentType != null) {
                builder.header("content-type", contentType)
            }
        }

        val cookies = session.cookies
        if (cookies.isNotEmpty()) {
            val cookieHeader = cookies.entries.joinToString("; ") { (k, v) -> "$k=$v" }
            builder.header("Cookie", cookieHeader)
            val sapisid = cookies["SAPISID"]
            if (!sapisid.isNullOrBlank()) {
                builder.header("Authorization", GmCrypto.computeSapisidHash(sapisid, endpoints.messagesOrigin))
            }
        }
        return builder
    }

    internal fun mergeSetCookies(setCookieHeaders: List<String>) {
        if (setCookieHeaders.isEmpty()) return
        updateSession { current ->
            val updated = LinkedHashMap(current.cookies)
            var changed = false
            for (raw in setCookieHeaders) {
                val parts = raw.split(';')
                val firstPair = parts.firstOrNull()?.trim().orEmpty()
                val eqIdx = firstPair.indexOf('=')
                if (eqIdx <= 0) continue
                val name = firstPair.substring(0, eqIdx).trim()
                val value = firstPair.substring(eqIdx + 1).trim()
                if (name.isEmpty()) continue
                val maxAge = parts.drop(1)
                    .firstOrNull { it.substringBefore('=').trim().equals("Max-Age", ignoreCase = true) }
                    ?.substringAfter('=', "")
                    ?.trim()
                    ?.toLongOrNull()
                if (maxAge != null && maxAge <= 0L) {
                    if (updated.remove(name) != null) changed = true
                } else if (updated[name] != value) {
                    updated[name] = value
                    changed = true
                }
            }
            if (changed) current.copy(cookies = updated) else current
        }
    }

    // --- HTTP Execution, Retry & Error Classification ---

    private suspend fun executeHttpWithRetry(
        requestFactory: () -> Request,
    ): Pair<ByteArray, String> = withContext(Dispatchers.IO) {
        var lastException: Exception? = null
        for (attempt in 1..3) {
            val req = requestFactory()
            var shouldRetry5xx = false
            try {
                rpcClient.newCall(req).execute().use { resp ->
                    mergeSetCookies(resp.headers("Set-Cookie"))
                    val bodyBytes = resp.body?.bytes() ?: ByteArray(0)
                    val contentType = resp.header("Content-Type").orEmpty()
                    if (resp.isSuccessful) {
                        return@withContext bodyBytes to contentType
                    }
                    val status = resp.code
                    if (status in 500..599 && attempt < 3) {
                        shouldRetry5xx = true
                    } else {
                        throw classifyHttpError(status, resp.header("Retry-After"), bodyBytes, contentType)
                    }
                }
                if (shouldRetry5xx) {
                    delay(attempt * retryBaseDelayMs)
                }
            } catch (e: GmProtocolException) {
                throw e
            } catch (e: CancellationException) {
                throw e
            } catch (e: IOException) {
                lastException = e
                if (attempt < 3) {
                    delay(attempt * retryBaseDelayMs)
                }
            }
        }
        throw GmProtocolException(
            code = "protocol_error",
            message = lastException?.message ?: "HTTP request failed after 3 attempts",
            cause = lastException,
        )
    }

    private fun classifyHttpError(
        status: Int,
        retryAfterHeader: String?,
        bodyBytes: ByteArray,
        contentType: String,
    ): GmProtocolException {
        val parsedMsg = extractErrorMessage(bodyBytes, contentType)
        return when (status) {
            429 -> {
                val retryAfter = parseRetryAfterSeconds(retryAfterHeader)
                onRateLimited?.invoke(retryAfter)
                GmProtocolException(
                    code = "rate_limited",
                    message = parsedMsg.ifEmpty { "Google Messages rate limited (HTTP 429)" },
                    httpStatus = 429,
                    retryAfterSeconds = retryAfter,
                )
            }
            401, 403 -> GmProtocolException(
                code = "authentication_failed",
                message = parsedMsg.ifEmpty { "Google Messages authentication failed (HTTP $status)" },
                httpStatus = status,
            )
            else -> GmProtocolException(
                code = "protocol_error",
                message = parsedMsg.ifEmpty { "Google Messages RPC failed with HTTP $status" },
                httpStatus = status,
            )
        }
    }

    private fun extractErrorMessage(bodyBytes: ByteArray, contentType: String): String {
        if (bodyBytes.isEmpty()) return ""
        return runCatching {
            val media = contentType.substringBefore(';').trim().lowercase()
            val err = if (media == "application/x-protobuf") {
                ErrorResponse.decode(bodyBytes)
            } else {
                PbLiteCodec.decodeErrorResponse(
                    PbLiteCodec.parseArray(String(bodyBytes, StandardCharsets.UTF_8))
                )
            }
            err.message
        }.getOrDefault("")
    }

    // --- FetchConfig ---

    suspend fun fetchConfig(): Config {
        val (bytes, _) = executeHttpWithRetry {
            applyStandardHeaders(
                Request.Builder().url(endpoints.webConfigUrl).get(),
                isWebConfig = true,
            ).build()
        }
        val text = String(bytes, StandardCharsets.UTF_8)
        val config = PbLiteCodec.decodeConfig(PbLiteCodec.parseArray(text))
        val email = config.deviceInfo?.email.orEmpty()
        if (email.isNotEmpty()) {
            updateSession { current ->
                if (current.email == email) current else current.copy(email = email)
            }
        }
        return config
    }

    // --- SignInGaia (Google Account Pairing Step 1) ---

    suspend fun signInGaia(cookies: Map<String, String>): SignInGaiaResponse {
        val sessionId = session.sessionId.ifEmpty { UUID.randomUUID().toString() }
        updateSession { current ->
            current.copy(
                pairingMethod = "google",
                cookies = LinkedHashMap(cookies),
                sessionId = sessionId,
            )
        }
        val kp = ensureRefreshKeyPair()
        val spki = GmCrypto.spkiPublicKeyBytes(kp.public)
        val uuidNoDashes = sessionId.replace("-", "")
        val req = SignInGaiaRequest(
            authMessage = AuthMessage(
                requestID = UUID.randomUUID().toString(),
                network = "GDitto",
                configVersion = session.configVersion,
            ),
            inner = SignInGaiaInner(
                deviceID = SignInGaiaDeviceID(
                    unknownInt1 = 3,
                    deviceID = "messages-web-$uuidNoDashes",
                ),
                someData = SignInGaiaInnerData(spkiPublicKey = spki),
            ),
            unknownInt3 = 2,
            network = "GDitto",
        )
        val jsonBody = PbLiteCodec.encodeSignInGaiaRequest(req).toString()
        val url = "${endpoints.gaiaHost}/\$rpc/google.internal.communications.instantmessaging.v1.Registration/SignInGaia"
        val (respBytes, ct) = executeHttpWithRetry {
            applyStandardHeaders(
                Request.Builder()
                    .url(url)
                    .post(jsonBody.toRequestBody(MEDIA_TYPE_PBLITE)),
                contentType = CONTENT_TYPE_PBLITE,
            ).build()
        }
        val resp = decodeResponse(
            respBytes,
            ct,
            { SignInGaiaResponse.decode(it) },
            { PbLiteCodec.decodeSignInGaiaResponse(it) },
        )
        val device = resp.deviceData?.deviceWrapper?.device
            ?: throw GmProtocolException("authentication_failed", "SignInGaia response missing device")
        val browser = device
        val mobile = device.copy(sourceID = device.sourceID.lowercase())
        val tokenData = resp.tokenData
            ?: throw GmProtocolException("authentication_failed", "SignInGaia response missing tokenData")
        val ttlMicros = if (tokenData.ttl > 0L) tokenData.ttl else DEFAULT_TOKEN_TTL_MICROS
        val expiresAtMs = System.currentTimeMillis() + (ttlMicros / 1000L)

        val primaryItem = resp.deviceData.unknownItems2.firstOrNull { it.deviceKind == 1 }
            ?: resp.deviceData.unknownItems2.firstOrNull()
        val destRegId = primaryItem?.destOrSourceUUID.orEmpty()
        val matchedMeta = resp.deviceData.unknownItems3.firstOrNull { it.destOrSourceUUID == destRegId }
            ?: resp.deviceData.unknownItems3.firstOrNull()
        val destPhoneTs = matchedMeta?.item8?.phoneTimestampId ?: 0L
        val destPhoneFallback = primaryItem?.unknownBigInt7 ?: 0L
        val phoneSuffix = if (destPhoneTs != 0L) destPhoneTs else destPhoneFallback
        val phoneId = if (phoneSuffix != 0L) "${mobile.sourceID}/$phoneSuffix" else mobile.sourceID

        updateSession { current ->
            current.copy(
                pairingMethod = "google",
                authToken = tokenData.tachyonAuthToken,
                authTokenExpiresAtMs = expiresAtMs,
                browser = browser,
                mobile = mobile,
                destRegId = destRegId,
                phoneId = phoneId,
                sessionId = sessionId,
            )
        }
        return resp
    }

    // --- Gaia UKEY2 Pairing ---

    suspend fun startGaiaPairing(cookies: Map<String, String>): GaiaPairingChallenge {
        updateSession { current ->
            current.copy(pairingMethod = "google", cookies = LinkedHashMap(cookies))
        }
        runCatching { fetchConfig() }
        signInGaia(cookies)
        startLongPoll(sendInitialSetActive = false)

        val handshake = GmCrypto.createUkey2ClientInit()
        val attemptId = UUID.randomUUID().toString()
        val container = GaiaPairingRequestContainer(
            pairingAttemptID = attemptId,
            browserDetails = BrowserDetails(),
            startTimestampMs = System.currentTimeMillis(),
            data = handshake.clientInitBytes,
            proposedVerificationCodeVersion = 1,
            proposedKeyDerivationVersion = 1,
        )
        val rpcResp = sendRpc(
            action = GmActionType.CREATE_GAIA_PAIRING_CLIENT_INIT,
            payloadBytes = container.encode(),
            dontEncrypt = true,
            messageType = GmMessageType.GAIA_2,
            customTtlMicros = 300_000_000L,
            expectResponse = true,
        ) ?: throw GmProtocolException("phone_not_responding", "No response to Gaia pairing init")

        val respContainer = GaiaPairingResponseContainer.decode(rpcResp.unencryptedData)
        if (respContainer.finishErrorType != 0) {
            throw mapGaiaFinishError(respContainer.finishErrorCode)
        }
        val derived = GmCrypto.completeUkey2ServerInit(
            state = handshake,
            serverInitRawBytes = respContainer.data,
            confirmedVerificationCodeVersion = respContainer.confirmedVerificationCodeVersion,
            confirmedKeyDerivationVersion = respContainer.confirmedKeyDerivationVersion,
        )
        return GaiaPairingChallenge(
            pairingAttemptId = attemptId,
            emoji = derived.emoji,
            handshakeState = handshake,
            confirmedVerificationCodeVersion = respContainer.confirmedVerificationCodeVersion,
            confirmedKeyDerivationVersion = respContainer.confirmedKeyDerivationVersion,
            sessionKeys = derived.sessionKeys,
            sessionUuid = respContainer.sessionUUID.ifEmpty { session.sessionId },
        )
    }

    suspend fun finishGaiaPairing(challenge: GaiaPairingChallenge): GmSessionState {
        val container = GaiaPairingRequestContainer(
            pairingAttemptID = challenge.pairingAttemptId,
            browserDetails = BrowserDetails(),
            startTimestampMs = System.currentTimeMillis(),
            data = challenge.handshakeState.clientFinishedBytes,
            proposedVerificationCodeVersion = challenge.confirmedVerificationCodeVersion,
            proposedKeyDerivationVersion = challenge.confirmedKeyDerivationVersion,
            privateAPIConfirmation = PRIVATE_API_CONFIRMATION,
        )
        val rpcResp = sendRpc(
            action = GmActionType.CREATE_GAIA_PAIRING_CLIENT_FINISHED,
            payloadBytes = container.encode(),
            dontEncrypt = true,
            messageType = GmMessageType.BUGLE_MESSAGE,
            customTtlMicros = 300_000_000L,
            expectResponse = true,
            timeoutMs = 180_000L,
        ) ?: throw GmProtocolException("timed_out", "Timed out waiting for emoji confirmation")

        val respContainer = GaiaPairingResponseContainer.decode(rpcResp.unencryptedData)
        if (respContainer.finishErrorType != 0) {
            throw mapGaiaFinishError(respContainer.finishErrorCode)
        }
        val nextSession = updateSession { current ->
            current.copy(
                aesKey = challenge.sessionKeys.aesKey,
                hmacKey = challenge.sessionKeys.hmacKey,
                sessionId = respContainer.sessionUUID.ifEmpty { challenge.sessionUuid },
                paired = true,
            )
        }
        return nextSession
    }

    suspend fun cancelGaiaPairing(pairingAttemptId: String) {
        if (pairingAttemptId.isBlank()) return
        runCatching {
            sendRpc(
                action = GmActionType.CANCEL_GAIA_PAIRING,
                payloadBytes = RevokeGaiaPairingRequest(pairingAttemptId).encode(),
                dontEncrypt = true,
                messageType = GmMessageType.BUGLE_MESSAGE,
                expectResponse = false,
            )
        }
    }

    private fun mapGaiaFinishError(errorCode: Int): GmProtocolException = when (errorCode) {
        GaiaFinishErrorCode.WRONG_VERIFICATION_CODE_SELECTED ->
            GmProtocolException("wrong_emoji", "Wrong verification emoji selected on your phone")
        GaiaFinishErrorCode.USER_CANCELED_VERIFICATION,
        GaiaFinishErrorCode.USER_DENIED_VERIFICATION_NOT_ME ->
            GmProtocolException("cancelled", "Pairing verification cancelled on your phone")
        GaiaFinishErrorCode.REQUEST_OUT_OF_DATE,
        GaiaFinishErrorCode.REQUEST_NOT_RECEIVED_QUICKLY,
        GaiaFinishErrorCode.VERIFICATION_TIMED_OUT ->
            GmProtocolException("timed_out", "Pairing verification timed out")
        else ->
            GmProtocolException("protocol_error", "Gaia pairing failed (code=$errorCode)")
    }

    // --- QR Pairing (Bugle Fallback) ---

    suspend fun registerPhoneRelay(): QrPairingChallenge {
        val kp = GmCrypto.generateP256KeyPair()
        refreshKeyPair = kp
        val aesKey = GmCrypto.randomBytes(32)
        val hmacKey = GmCrypto.randomBytes(32)
        val sessionId = UUID.randomUUID().toString()
        updateSession {
            GmSessionState(
                pairingMethod = "qr",
                aesKey = aesKey,
                hmacKey = hmacKey,
                refreshKeyJwk = GmCrypto.ecKeyPairToJwk(kp).toString(),
                sessionId = sessionId,
                paired = false,
            )
        }
        val container = AuthenticationContainer(
            authMessage = AuthMessage(
                requestID = UUID.randomUUID().toString(),
                network = "Bugle",
                configVersion = session.configVersion,
            ),
            browserDetails = BrowserDetails(),
            keyData = KeyData(
                ecdsaKeys = ECDSAKeys(
                    field1 = 2L,
                    spkiPublicKey = GmCrypto.spkiPublicKeyBytes(kp.public),
                )
            ),
        )
        val url = "${endpoints.bugleHost}/\$rpc/google.internal.communications.instantmessaging.v1.Pairing/RegisterPhoneRelay"
        val (respBytes, _) = executeHttpWithRetry {
            applyStandardHeaders(
                Request.Builder()
                    .url(url)
                    .post(container.encode().toRequestBody(MEDIA_TYPE_PROTOBUF)),
                contentType = CONTENT_TYPE_PROTOBUF,
            ).build()
        }
        val resp = RegisterPhoneRelayResponse.decode(respBytes)
        val tokenData = resp.authKeyData
            ?: throw GmProtocolException("authentication_failed", "RegisterPhoneRelay missing authKeyData")
        val ttlMicros = if (tokenData.ttl > 0L) tokenData.ttl else DEFAULT_TOKEN_TTL_MICROS
        updateSession { current ->
            current.copy(
                browser = resp.browser,
                authToken = tokenData.tachyonAuthToken,
                authTokenExpiresAtMs = System.currentTimeMillis() + (ttlMicros / 1000L),
            )
        }
        val qrUrl = buildQrUrl(resp.pairingKey, aesKey, hmacKey)
        val validForSec = if (resp.validFor > 0L) resp.validFor / 1_000_000L else 60L
        val expiresAt = Instant.now().plusSeconds(validForSec).toString()
        startLongPoll(sendInitialSetActive = false)
        return QrPairingChallenge(
            qrUrl = qrUrl,
            qrDataUrl = renderQrSvgDataUrl(qrUrl),
            expiresAtIso = expiresAt,
            validForSeconds = validForSec,
        )
    }

    suspend fun refreshPhoneRelay(): QrPairingChallenge {
        val container = AuthenticationContainer(
            authMessage = AuthMessage(
                requestID = UUID.randomUUID().toString(),
                network = "Bugle",
                tachyonAuthToken = session.authToken,
                configVersion = session.configVersion,
            ),
            browserDetails = BrowserDetails(),
        )
        val url = "${endpoints.bugleHost}/\$rpc/google.internal.communications.instantmessaging.v1.Pairing/RefreshPhoneRelay"
        val (respBytes, _) = executeHttpWithRetry {
            applyStandardHeaders(
                Request.Builder()
                    .url(url)
                    .post(container.encode().toRequestBody(MEDIA_TYPE_PROTOBUF)),
                contentType = CONTENT_TYPE_PROTOBUF,
            ).build()
        }
        val resp = RefreshPhoneRelayResponse.decode(respBytes)
        val qrUrl = buildQrUrl(resp.pairKey, session.aesKey, session.hmacKey)
        val validForSec = if (resp.validFor > 0L) resp.validFor / 1_000_000L else 60L
        return QrPairingChallenge(
            qrUrl = qrUrl,
            qrDataUrl = renderQrSvgDataUrl(qrUrl),
            expiresAtIso = Instant.now().plusSeconds(validForSec).toString(),
            validForSeconds = validForSec,
        )
    }

    fun buildQrUrl(pairingKey: ByteArray, aesKey: ByteArray, hmacKey: ByteArray): String {
        val urlData = URLData(pairingKey = pairingKey, aesKey = aesKey, hmacKey = hmacKey).encode()
        return endpoints.qrUrlPrefix + Base64.getEncoder().encodeToString(urlData)
    }

    // --- Token Refresh (RegisterRefresh) ---

    suspend fun ensureFreshAuthToken() {
        val s = session
        if (s.authToken.isEmpty() || s.browser == null) return
        val remainingMs = s.authTokenExpiresAtMs - System.currentTimeMillis()
        if (remainingMs > TOKEN_REFRESH_THRESHOLD_MS) return
        registerRefresh()
    }

    suspend fun registerRefresh(): TokenData {
        val s = session
        val browser = s.browser
            ?: throw GmProtocolException("authentication_failed", "Cannot refresh token without browser device")
        val kp = ensureRefreshKeyPair()
        val requestId = UUID.randomUUID().toString()
        val tsMicros = System.currentTimeMillis() * 1000L
        val sig = GmCrypto.signRefreshToken(kp.private, requestId, tsMicros)
        val req = RegisterRefreshRequest(
            messageAuth = AuthMessage(
                requestID = requestId,
                network = activeAuthNetwork(),
                tachyonAuthToken = s.authToken,
                configVersion = s.configVersion,
            ),
            currBrowserDevice = browser,
            unixTimestampMicros = tsMicros,
            signature = sig,
            parameters = RegisterRefreshParams(),
            messageType = 2,
        )
        val url = "${activeHost()}/\$rpc/google.internal.communications.instantmessaging.v1.Registration/RegisterRefresh"
        val body = PbLiteCodec.encodeRegisterRefreshRequest(req).toString()
        val (respBytes, ct) = executeHttpWithRetry {
            applyStandardHeaders(
                Request.Builder().url(url).post(body.toRequestBody(MEDIA_TYPE_PBLITE)),
                contentType = CONTENT_TYPE_PBLITE,
            ).build()
        }
        val resp = decodeResponse(
            respBytes,
            ct,
            { RegisterRefreshResponse.decode(it) },
            { PbLiteCodec.decodeRegisterRefreshResponse(it) },
        )
        val td = resp.tokenData
            ?: throw GmProtocolException("authentication_failed", "RegisterRefresh missing tokenData")
        val ttlMicros = if (td.ttl > 0L) td.ttl else DEFAULT_TOKEN_TTL_MICROS
        updateSession { current ->
            current.copy(
                authToken = td.tachyonAuthToken,
                authTokenExpiresAtMs = System.currentTimeMillis() + (ttlMicros / 1000L),
            )
        }
        return td
    }

    // --- AckMessages Periodic Batching ---

    fun queueAck(responseId: String) {
        if (responseId.isBlank()) return
        synchronized(ackLock) {
            while (pendingAckIds.size >= MAX_QUEUED_ACKS) {
                pendingAckIds.removeFirst()
            }
            pendingAckIds.addLast(responseId)
        }
    }

    internal fun pendingAckSnapshot(): List<String> = synchronized(ackLock) {
        pendingAckIds.toList()
    }

    suspend fun flushAcks() {
        val ids = synchronized(ackLock) {
            if (pendingAckIds.isEmpty()) return
            val batch = ArrayList<String>(minOf(pendingAckIds.size, MAX_QUEUED_ACKS))
            while (batch.size < MAX_QUEUED_ACKS && pendingAckIds.isNotEmpty()) {
                batch.add(pendingAckIds.removeFirst())
            }
            batch
        }
        fun requeueAcks() {
            synchronized(ackLock) {
                for (id in ids.asReversed()) {
                    if (pendingAckIds.size >= MAX_QUEUED_ACKS) {
                        pendingAckIds.removeLast()
                    }
                    pendingAckIds.addFirst(id)
                }
            }
        }
        val s = session
        val browser = s.browser
        if (browser == null || s.authToken.isEmpty()) {
            requeueAcks()
            return
        }
        val req = AckMessageRequest(
            authData = AuthMessage(
                requestID = UUID.randomUUID().toString(),
                network = activeAuthNetwork(),
                tachyonAuthToken = s.authToken,
                configVersion = s.configVersion,
            ),
            emptyArr = EmptyArr(),
            acks = ids.map { AckEntry(requestID = it, device = browser) },
        )
        val url = "${activeHost()}/\$rpc/google.internal.communications.instantmessaging.v1.Messaging/AckMessages"
        val body = PbLiteCodec.encodeAckMessageRequest(req).toString()
        try {
            executeHttpWithRetry {
                applyStandardHeaders(
                    Request.Builder().url(url).post(body.toRequestBody(MEDIA_TYPE_PBLITE)),
                    contentType = CONTENT_TYPE_PBLITE,
                ).build()
            }
        } catch (e: CancellationException) {
            requeueAcks()
            throw e
        } catch (_: Exception) {
            requeueAcks()
        }
    }

    // --- Long-Poll Stream (Foreground Live & Background Drain) ---

    fun startLongPoll(sendInitialSetActive: Boolean = true) {
        if (!longPollRunning.compareAndSet(false, true)) return
        ackFlusherJob?.cancel()
        ackFlusherJob = scope.launch {
            while (isActive && longPollRunning.get()) {
                delay(ackFlushIntervalMs)
                flushAcks()
            }
        }
        longPollJob = scope.launch {
            var backoffMs = 1_000L
            while (isActive && longPollRunning.get()) {
                try {
                    runCatching { ensureFreshAuthToken() }
                    runSingleLongPollPass(
                        sendInitialSetActive = sendInitialSetActive,
                        readTimeoutMs = 60_000L,
                        backgroundDrain = false,
                    )
                    backoffMs = 1_000L
                } catch (e: CancellationException) {
                    break
                } catch (e: GmProtocolException) {
                    if (e.code == "authentication_failed" || e.code == "unpaired") {
                        onConnectionStateChanged?.invoke(false, e.message)
                        longPollRunning.set(false)
                        break
                    }
                    onConnectionStateChanged?.invoke(false, e.message)
                    delay(backoffMs)
                    backoffMs = minOf(backoffMs * 2, 30_000L)
                } catch (e: Exception) {
                    onConnectionStateChanged?.invoke(false, e.message ?: "Long-poll disconnected")
                    delay(backoffMs)
                    backoffMs = minOf(backoffMs * 2, 30_000L)
                }
            }
        }
    }

    fun stopLongPoll() {
        longPollRunning.set(false)
        activeLongPollCall.getAndSet(null)?.cancel()
        longPollJob?.cancel()
        longPollJob = null
        ackFlusherJob?.cancel()
        ackFlusherJob = null
    }

    /**
     * Background delta drain: opens Tachyon long-poll with sliding idle timeout
     * (10 s initial, 5 s non-event, 3 s post-event), applies incoming deltas,
     * closes the stream cleanly, and flushes all queued acks.
     */
    suspend fun drainLongPoll(
        initialTimeoutMs: Long = 10_000L,
        nonEventTimeoutMs: Long = 5_000L,
        postEventTimeoutMs: Long = 3_000L,
    ): Int {
        if (!session.isUsable) return 0
        runCatching { ensureFreshAuthToken() }
        val eventCount = AtomicInteger(0)
        runCatching {
            runSingleLongPollPass(
                sendInitialSetActive = true,
                readTimeoutMs = initialTimeoutMs,
                backgroundDrain = true,
                nonEventTimeoutMs = nonEventTimeoutMs,
                postEventTimeoutMs = postEventTimeoutMs,
                onDataEventCounter = { eventCount.incrementAndGet() },
            )
        }.onFailure { e ->
            if (e is GmProtocolException &&
                (e.code == "authentication_failed" || e.code == "unpaired")
            ) {
                updateSession { it.copy(paired = false) }
                onConnectionStateChanged?.invoke(false, e.message)
                onUnpaired?.invoke(e.message)
            }
        }
        flushAcks()
        return eventCount.get()
    }

    private suspend fun runSingleLongPollPass(
        sendInitialSetActive: Boolean,
        readTimeoutMs: Long,
        backgroundDrain: Boolean,
        nonEventTimeoutMs: Long = 5_000L,
        postEventTimeoutMs: Long = 3_000L,
        onDataEventCounter: (() -> Unit)? = null,
    ) = withContext(Dispatchers.IO) {
        val s = session
        if (s.authToken.isEmpty()) {
            throw GmProtocolException("authentication_failed", "Missing Tachyon auth token")
        }
        val reqBody = PbLiteCodec.encodeReceiveMessagesRequest(
            ReceiveMessagesRequest(
                auth = AuthMessage(
                    requestID = UUID.randomUUID().toString(),
                    network = activeAuthNetwork(),
                    tachyonAuthToken = s.authToken,
                    configVersion = s.configVersion,
                ),
                empty2 = ReceiveMessagesEmpty2(),
            )
        ).toString()
        val url = "${activeHost()}/\$rpc/google.internal.communications.instantmessaging.v1.Messaging/ReceiveMessages"
        val req = applyStandardHeaders(
            Request.Builder().url(url).post(reqBody.toRequestBody(MEDIA_TYPE_PBLITE)),
            contentType = CONTENT_TYPE_PBLITE,
        ).build()

        val call = longPollClient.newCall(req)
        activeLongPollCall.set(call)
        val deadlineMs = AtomicLong(System.currentTimeMillis() + readTimeoutMs)
        val watchdog = launch {
            while (isActive) {
                val now = System.currentTimeMillis()
                if (now >= deadlineMs.get()) {
                    call.cancel()
                    break
                }
                delay(minOf(250L, maxOf(25L, deadlineMs.get() - now)))
            }
        }
        val settleJob = if (sendInitialSetActive) {
            launch {
                delay(settleDelayMs)
                flushAcks()
                runCatching { setActiveSession() }
            }
        } else null

        try {
            call.execute().use { resp ->
                mergeSetCookies(resp.headers("Set-Cookie"))
                if (!resp.isSuccessful) {
                    val errBytes = resp.body?.bytes() ?: ByteArray(0)
                    throw classifyHttpError(
                        resp.code,
                        resp.header("Retry-After"),
                        errBytes,
                        resp.header("Content-Type").orEmpty(),
                    )
                }
                onConnectionStateChanged?.invoke(true, "Connected")
                val stream = resp.body?.byteStream() ?: return@use
                parseLongPollStream(stream) { frameJson ->
                    val payload = PbLiteCodec.decodeLongPollingPayload(PbLiteCodec.parseArray(frameJson))
                    val wasDataEvent = handleLongPollPayload(payload)
                    val now = System.currentTimeMillis()
                    lastLongPollActivityMs.set(now)
                    if (backgroundDrain) {
                        if (wasDataEvent) {
                            onDataEventCounter?.invoke()
                            deadlineMs.set(now + postEventTimeoutMs)
                        } else {
                            deadlineMs.set(minOf(deadlineMs.get(), now + nonEventTimeoutMs))
                        }
                    } else {
                        deadlineMs.set(now + readTimeoutMs)
                    }
                }
            }
        } finally {
            settleJob?.cancel()
            watchdog.cancelAndJoin()
            activeLongPollCall.compareAndSet(call, null)
        }
    }

    internal fun handleLongPollPayload(payload: LongPollingPayload): Boolean {
        payload.ack?.let { ack ->
            if (ack.count > 0) {
                oldMessageCountdown.addAndGet(ack.count)
            }
        }
        val incoming = payload.data ?: return false
        if (incoming.responseID.isNotEmpty()) {
            queueAck(incoming.responseID)
        }
        when (incoming.bugleRoute) {
            GmBugleRoute.PAIR_EVENT -> {
                val pairData = RPCPairData.decode(incoming.messageData)
                pairData.paired?.let { paired ->
                    val td = paired.tokenData
                    val ttlMicros = if (td != null && td.ttl > 0L) td.ttl else DEFAULT_TOKEN_TTL_MICROS
                    updateSession { current ->
                        current.copy(
                            mobile = paired.mobile ?: current.mobile,
                            browser = paired.browser ?: current.browser,
                            authToken = td?.tachyonAuthToken?.takeIf { it.isNotEmpty() } ?: current.authToken,
                            authTokenExpiresAtMs = if (td != null) {
                                System.currentTimeMillis() + (ttlMicros / 1000L)
                            } else current.authTokenExpiresAtMs,
                            paired = true,
                        )
                    }
                    onPaired?.invoke(paired)
                }
                pairData.revoked?.let {
                    updateSession { it.copy(paired = false) }
                    onUnpaired?.invoke("Pairing revoked on phone")
                }
                return true
            }
            GmBugleRoute.DATA_EVENT -> {
                val isOld = oldMessageCountdown.getAndUpdate { if (it > 0) it - 1 else 0 } > 0
                val rpc = RPCMessageData.decode(incoming.messageData)
                val isGaia = session.pairingMethod == "google"
                // Detect GaiaLoggedOut sentinel frame
                if (isGaia &&
                    rpc.action == GmActionType.GET_UPDATES &&
                    rpc.encryptedData.isEmpty() &&
                    rpc.unencryptedData.contentEquals(GAIA_LOGGED_OUT_SENTINEL)
                ) {
                    updateSession { it.copy(paired = false) }
                    onUnpaired?.invoke("Signed out from Google Messages on phone")
                    return true
                }
                val isGaiaPairingAction = rpc.action == GmActionType.CREATE_GAIA_PAIRING_CLIENT_INIT ||
                    rpc.action == GmActionType.CREATE_GAIA_PAIRING_CLIENT_FINISHED ||
                    rpc.action == GmActionType.UNPAIR_GAIA_PAIRING ||
                    rpc.action == GmActionType.CANCEL_GAIA_PAIRING

                // Ignore intermediate unencrypted ack frames for regular RPCs in Google-account mode
                if (isGaia && !isGaiaPairingAction && rpc.encryptedData.isEmpty() && rpc.unencryptedData.isNotEmpty()) {
                    return false
                }

                // Correlate async RPC responses by sessionID == outgoing requestID
                if (rpc.sessionID.isNotEmpty()) {
                    val waiter = pendingRpcResponses.remove(rpc.sessionID)
                    if (waiter != null) {
                        waiter.complete(rpc)
                        return true
                    }
                }

                // Live GET_UPDATES push event
                if (rpc.action == GmActionType.GET_UPDATES && rpc.encryptedData.isNotEmpty()) {
                    val s = session
                    if (s.aesKey.size == 32 && s.hmacKey.size == 32) {
                        val decrypted = GmCrypto.rpcDecrypt(rpc.encryptedData, s.aesKey, s.hmacKey)
                        val events = UpdateEvents.decode(decrypted)
                        onUpdateEvents?.invoke(events, isOld)
                    }
                    return true
                }
                return true
            }
            else -> return false
        }
    }

    // --- SendMessage & High-Level RPC Actions ---

    suspend fun sendRpc(
        action: Int,
        payloadBytes: ByteArray = ByteArray(0),
        dontEncrypt: Boolean = false,
        messageType: Int = GmMessageType.BUGLE_MESSAGE,
        customTtlMicros: Long? = null,
        omitTtl: Boolean = false,
        expectResponse: Boolean = true,
        timeoutMs: Long = rpcTimeoutMs,
        requestIdOverride: String? = null,
        sessionIdOverride: String? = null,
    ): RPCMessageData? {
        ensureFreshAuthToken()
        val s = session
        val mobile = s.mobile
            ?: throw GmProtocolException("authentication_failed", "Session missing mobile device")
        val requestId = requestIdOverride ?: UUID.randomUUID().toString()
        val sessionId = sessionIdOverride ?: s.sessionId.ifEmpty { requestId }

        val rpcData = if (dontEncrypt) {
            OutgoingRPCData(
                requestID = requestId,
                action = action,
                unencryptedProtoData = payloadBytes,
                sessionID = sessionId,
            )
        } else {
            val enc = if (payloadBytes.isNotEmpty()) {
                GmCrypto.rpcEncrypt(payloadBytes, s.aesKey, s.hmacKey)
            } else {
                ByteArray(0)
            }
            OutgoingRPCData(
                requestID = requestId,
                action = action,
                encryptedProtoData = enc,
                sessionID = sessionId,
            )
        }

        val destIds = if (s.pairingMethod == "google" && s.destRegId.isNotEmpty()) {
            listOf(s.destRegId)
        } else {
            emptyList()
        }
        val ttl = when {
            omitTtl -> 0L
            customTtlMicros != null -> customTtlMicros
            else -> DEFAULT_RPC_TTL_MICROS
        }
        val msg = OutgoingRPCMessage(
            mobile = mobile,
            data = OutgoingRPCInnerData(
                requestID = requestId,
                bugleRoute = GmBugleRoute.DATA_EVENT,
                messageData = rpcData.encode(),
                type = OutgoingRPCType(EmptyArr(), messageType),
            ),
            auth = OutgoingRPCAuth(
                requestID = requestId,
                tachyonAuthToken = s.authToken,
                configVersion = s.configVersion,
            ),
            ttl = ttl,
            destRegistrationIDs = destIds,
        )

        val deferred = if (expectResponse) CompletableDeferred<RPCMessageData>() else null
        if (deferred != null) {
            pendingRpcResponses[requestId] = deferred
        }

        val url = "${activeHost()}/\$rpc/google.internal.communications.instantmessaging.v1.Messaging/SendMessage"
        val body = PbLiteCodec.encodeOutgoingRPCMessage(msg).toString()
        try {
            executeHttpWithRetry {
                applyStandardHeaders(
                    Request.Builder().url(url).post(body.toRequestBody(MEDIA_TYPE_PBLITE)),
                    contentType = CONTENT_TYPE_PBLITE,
                ).build()
            }
            if (deferred == null) return null
            return try {
                withTimeout(timeoutMs) { deferred.await() }
            } catch (e: kotlinx.coroutines.TimeoutCancellationException) {
                throw GmProtocolException("phone_not_responding", "Phone did not respond to RPC action $action", cause = e)
            }
        } finally {
            pendingRpcResponses.remove(requestId)
        }
    }

    private fun decryptRpcResponse(resp: RPCMessageData): ByteArray {
        val s = session
        return GmCrypto.rpcDecrypt(resp.encryptedData, s.aesKey, s.hmacKey)
    }

    suspend fun setActiveSession() {
        val newSessionId = UUID.randomUUID().toString()
        updateSession { it.copy(sessionId = newSessionId) }
        sendRpc(
            action = GmActionType.GET_UPDATES,
            payloadBytes = ByteArray(0),
            omitTtl = true,
            expectResponse = false,
            requestIdOverride = newSessionId,
            sessionIdOverride = newSessionId,
        )
    }

    suspend fun notifyDittoActivity() {
        sendRpc(
            action = GmActionType.NOTIFY_DITTO_ACTIVITY,
            payloadBytes = NotifyDittoActivityRequest(success = true).encode(),
            expectResponse = false,
        )
    }

    suspend fun listConversations(
        count: Long = 50L,
        folder: Int = GmConversationFolder.INBOX,
        cursor: Cursor? = null,
    ): ListConversationsResponse {
        val msgType = if (firstListConversationsSent.compareAndSet(false, true)) {
            GmMessageType.BUGLE_ANNOTATION
        } else {
            GmMessageType.BUGLE_MESSAGE
        }
        val resp = sendRpc(
            action = GmActionType.LIST_CONVERSATIONS,
            payloadBytes = ListConversationsRequest(count, folder, cursor).encode(),
            messageType = msgType,
            expectResponse = true,
        ) ?: throw GmProtocolException("phone_not_responding", "Empty LIST_CONVERSATIONS response")
        return ListConversationsResponse.decode(decryptRpcResponse(resp))
    }

    suspend fun getConversation(conversationId: String): Conversation? {
        val resp = sendRpc(
            action = GmActionType.GET_CONVERSATION,
            payloadBytes = GetConversationRequest(conversationId).encode(),
            expectResponse = true,
        ) ?: return null
        return GetConversationResponse.decode(decryptRpcResponse(resp)).conversation
    }

    suspend fun fetchMessages(
        conversationId: String,
        count: Long = 50L,
        cursor: Cursor? = null,
    ): ListMessagesResponse {
        val resp = sendRpc(
            action = GmActionType.LIST_MESSAGES,
            payloadBytes = ListMessagesRequest(conversationId, count, cursor).encode(),
            expectResponse = true,
        ) ?: throw GmProtocolException("phone_not_responding", "Empty LIST_MESSAGES response")
        return ListMessagesResponse.decode(decryptRpcResponse(resp))
    }

    suspend fun sendTextOrMediaMessage(
        conversationId: String,
        text: String,
        tmpId: String = UUID.randomUUID().toString(),
        simPayload: SIMPayload? = null,
        replyToId: String? = null,
        uploadedMedia: List<UploadedMediaResult> = emptyList(),
        forceRcs: Boolean = false,
    ): SendMessageResponse {
        val infos = mutableListOf<MessageInfo>()
        if (text.isNotEmpty()) {
            infos.add(MessageInfo(messageContent = MessageContent(text)))
        }
        for (media in uploadedMedia) {
            infos.add(
                MessageInfo(
                    mediaContent = MediaContent(
                        format = inferMediaFormatCode(media.mimeType),
                        mediaID = media.mediaId,
                        mediaName = media.fileName,
                        size = media.size,
                        decryptionKey = media.decryptionKey,
                        mimeType = media.mimeType,
                    )
                )
            )
        }
        val req = SendMessageRequest(
            conversationID = conversationId,
            messagePayload = MessagePayload(
                tmpID = tmpId,
                messagePayloadContent = if (text.isNotEmpty()) {
                    MessagePayloadContent(MessageContent(text))
                } else null,
                conversationID = conversationId,
                messageInfo = infos,
                tmpID2 = tmpId,
            ),
            simPayload = simPayload,
            tmpID = tmpId,
            forceRCS = forceRcs,
            reply = replyToId?.takeIf { it.isNotBlank() }?.let { ReplyPayload(it) },
        )
        val resp = sendRpc(
            action = GmActionType.SEND_MESSAGE,
            payloadBytes = req.encode(),
            expectResponse = true,
        ) ?: throw GmProtocolException("phone_not_responding", "Empty SEND_MESSAGE response")
        return SendMessageResponse.decode(decryptRpcResponse(resp))
    }

    suspend fun sendReaction(
        messageId: String,
        emoji: String,
        remove: Boolean,
        simPayload: SIMPayload? = null,
    ): SendReactionResponse {
        val req = SendReactionRequest(
            messageID = messageId,
            reactionData = ReactionData(unicode = emoji, type = 0),
            action = if (remove) GmReactionAction.REMOVE else GmReactionAction.ADD,
            simPayload = simPayload,
        )
        val resp = sendRpc(
            action = GmActionType.SEND_REACTION,
            payloadBytes = req.encode(),
            expectResponse = true,
        ) ?: throw GmProtocolException("phone_not_responding", "Empty SEND_REACTION response")
        return SendReactionResponse.decode(decryptRpcResponse(resp))
    }

    suspend fun deleteMessage(messageId: String): DeleteMessageResponse {
        val resp = sendRpc(
            action = GmActionType.DELETE_MESSAGE,
            payloadBytes = DeleteMessageRequest(messageId).encode(),
            expectResponse = true,
        ) ?: throw GmProtocolException("phone_not_responding", "Empty DELETE_MESSAGE response")
        return DeleteMessageResponse.decode(decryptRpcResponse(resp))
    }

    suspend fun markRead(conversationId: String, messageId: String) {
        sendRpc(
            action = GmActionType.MESSAGE_READ,
            payloadBytes = MessageReadRequest(conversationId, messageId).encode(),
            expectResponse = false,
        )
    }

    suspend fun setTyping(conversationId: String, typing: Boolean, simPayload: SIMPayload? = null) {
        sendRpc(
            action = GmActionType.TYPING_UPDATES,
            payloadBytes = TypingUpdateRequest(
                data = TypingUpdateData(conversationId, typing),
                simPayload = simPayload,
            ).encode(),
            expectResponse = false,
        )
    }

    suspend fun unpair() {
        val s = session
        runCatching {
            if (s.pairingMethod == "google") {
                sendRpc(
                    action = GmActionType.UNPAIR_GAIA_PAIRING,
                    payloadBytes = RevokeGaiaPairingRequest(s.sessionId).encode(),
                    dontEncrypt = true,
                    expectResponse = false,
                )
            } else if (s.browser != null) {
                val req = RevokeRelayPairingRequest(
                    authMessage = AuthMessage(
                        requestID = UUID.randomUUID().toString(),
                        network = "",
                        tachyonAuthToken = s.authToken,
                        configVersion = s.configVersion,
                    ),
                    browser = s.browser,
                )
                val url = "${endpoints.bugleHost}/\$rpc/google.internal.communications.instantmessaging.v1.Pairing/RevokeRelayPairing"
                executeHttpWithRetry {
                    applyStandardHeaders(
                        Request.Builder()
                            .url(url)
                            .post(req.encode().toRequestBody(MEDIA_TYPE_PROTOBUF)),
                        contentType = CONTENT_TYPE_PROTOBUF,
                    ).build()
                }
            }
        }
        clearSession()
    }

    // --- Media Upload & Download ---

    suspend fun uploadMedia(
        plaintextBytes: ByteArray,
        mimeType: String,
        fileName: String,
    ): UploadedMediaResult = withContext(Dispatchers.IO) {
        ensureFreshAuthToken()
        val s = session
        val mobile = s.mobile
            ?: throw GmProtocolException("authentication_failed", "Missing mobile device for upload")
        val decryptionKey = GmCrypto.randomBytes(32)
        val encrypted = GmCrypto.encryptMedia(plaintextBytes, decryptionKey)
        val startReq = StartMediaUploadRequest(
            attachmentType = 1L,
            authData = AuthMessage(
                requestID = UUID.randomUUID().toString(),
                network = activeAuthNetwork(),
                tachyonAuthToken = s.authToken,
                configVersion = s.configVersion,
            ),
            mobile = mobile,
        )
        val startBody = Base64.getEncoder().encodeToString(startReq.encode())
        val startHttp = Request.Builder()
            .url(endpoints.uploadUrl)
            .header("x-goog-upload-protocol", "resumable")
            .header("x-goog-upload-command", "start")
            .header("x-goog-upload-header-content-length", encrypted.size.toString())
            .header("x-goog-upload-header-content-type", mimeType)
            .header("origin", endpoints.messagesOrigin)
            .header("referer", "${endpoints.messagesOrigin}/")
            .header("user-agent", BrowserDetails.DEFAULT_USER_AGENT)
            .post(startBody.toRequestBody(MEDIA_TYPE_FORM))
            .build()

        val uploadLocation = rpcClient.newCall(startHttp).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw classifyHttpError(
                    resp.code,
                    resp.header("Retry-After"),
                    resp.body?.bytes() ?: ByteArray(0),
                    resp.header("Content-Type").orEmpty(),
                )
            }
            resp.header("x-goog-upload-url")
                ?: throw GmProtocolException("protocol_error", "Missing x-goog-upload-url header")
        }

        val finalizeHttp = Request.Builder()
            .url(uploadLocation)
            .header("x-goog-upload-command", "upload, finalize")
            .header("x-goog-upload-offset", "0")
            .header("x-goog-upload-header-content-length", encrypted.size.toString())
            .header("x-goog-upload-header-content-type", mimeType)
            .header("origin", endpoints.messagesOrigin)
            .header("referer", "${endpoints.messagesOrigin}/")
            .header("user-agent", BrowserDetails.DEFAULT_USER_AGENT)
            .post(encrypted.toRequestBody(MEDIA_TYPE_OCTET))
            .build()

        val uploadResp = rpcClient.newCall(finalizeHttp).execute().use { resp ->
            val raw = resp.body?.bytes() ?: ByteArray(0)
            if (!resp.isSuccessful) {
                throw classifyHttpError(
                    resp.code,
                    resp.header("Retry-After"),
                    raw,
                    resp.header("Content-Type").orEmpty(),
                )
            }
            decodeUploadMediaResponse(raw)
        }
        val media = uploadResp.media
            ?: throw GmProtocolException("protocol_error", "UploadMediaResponse missing media: ${uploadResp.message}")
        UploadedMediaResult(
            mediaId = media.mediaID,
            mediaNumber = media.mediaNumber,
            decryptionKey = decryptionKey,
            size = plaintextBytes.size.toLong(),
            mimeType = mimeType,
            fileName = fileName,
        )
    }

    suspend fun downloadMedia(
        mediaId: String,
        decryptionKey: ByteArray,
        outputStream: OutputStream,
    ) = withContext(Dispatchers.IO) {
        ensureFreshAuthToken()
        val s = session
        val metaProto = DownloadAttachmentRequest(
            info = AttachmentInfo(attachmentID = mediaId, encrypted = true),
            authData = AuthMessage(
                requestID = UUID.randomUUID().toString(),
                network = activeAuthNetwork(),
                tachyonAuthToken = s.authToken,
                configVersion = s.configVersion,
            ),
        ).encode()
        val metaHeader = Base64.getEncoder().encodeToString(metaProto)
        val req = Request.Builder()
            .url(endpoints.uploadUrl)
            .get()
            .header("x-goog-download-metadata", metaHeader)
            .header("origin", endpoints.messagesOrigin)
            .header("referer", "${endpoints.messagesOrigin}/")
            .header("user-agent", BrowserDetails.DEFAULT_USER_AGENT)
            .build()

        rpcClient.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw classifyHttpError(
                    resp.code,
                    resp.header("Retry-After"),
                    resp.body?.bytes() ?: ByteArray(0),
                    resp.header("Content-Type").orEmpty(),
                )
            }
            val bodyStream = resp.body?.byteStream()
                ?: throw GmProtocolException("protocol_error", "Empty media download body")
            GmCrypto.decryptMediaStream(bodyStream, outputStream, decryptionKey)
        }
    }

    suspend fun downloadMediaBytes(mediaId: String, decryptionKey: ByteArray): ByteArray {
        val baos = ByteArrayOutputStream()
        downloadMedia(mediaId, decryptionKey, baos)
        return baos.toByteArray()
    }

    private fun <T> decodeResponse(
        bytes: ByteArray,
        contentType: String,
        binaryDecoder: (ByteArray) -> T,
        pbliteDecoder: (org.json.JSONArray) -> T,
    ): T {
        val media = contentType.substringBefore(';').trim().lowercase()
        return if (media == CONTENT_TYPE_PROTOBUF) {
            binaryDecoder(bytes)
        } else {
            pbliteDecoder(PbLiteCodec.parseArray(String(bytes, StandardCharsets.UTF_8)))
        }
    }

    private fun decodeUploadMediaResponse(raw: ByteArray): UploadMediaResponse {
        // Response may be raw binary protobuf OR standard Base64-encoded binary protobuf
        val decodedDirect = runCatching { UploadMediaResponse.decode(raw) }.getOrNull()
        if (decodedDirect?.media?.mediaID?.isNotEmpty() == true) {
            return decodedDirect
        }
        val b64Candidate = String(raw, StandardCharsets.UTF_8).trim()
        val decodedB64 = runCatching {
            UploadMediaResponse.decode(PbLiteCodec.decodeBase64Lenient(b64Candidate))
        }.getOrNull()
        if (decodedB64?.media?.mediaID?.isNotEmpty() == true) {
            return decodedB64
        }
        return decodedDirect ?: UploadMediaResponse()
    }

    private fun inferMediaFormatCode(mimeType: String): Int {
        val lower = mimeType.lowercase()
        return when {
            lower == "image/jpeg" || lower == "image/jpg" -> 1
            lower == "image/png" -> 2
            lower == "image/gif" -> 3
            lower == "image/webp" -> 4
            lower.startsWith("image/") -> 1
            lower.startsWith("video/") -> 10
            lower.startsWith("audio/") -> 20
            else -> 0
        }
    }

    companion object {
        const val CONTENT_TYPE_PBLITE = "application/json+protobuf"
        const val CONTENT_TYPE_PROTOBUF = "application/x-protobuf"
        const val PRIVATE_API_CONFIRMATION =
            "This is an undocumented API. Use or access of undocumented Google APIs without express authorization is prohibited per the Google API Terms of Service (https://developers.google.com/terms)."

        private val MEDIA_TYPE_PBLITE = "$CONTENT_TYPE_PBLITE; charset=utf-8".toMediaType()
        private val MEDIA_TYPE_PROTOBUF = CONTENT_TYPE_PROTOBUF.toMediaType()
        private val MEDIA_TYPE_FORM = "application/x-www-form-urlencoded;charset=UTF-8".toMediaType()
        private val MEDIA_TYPE_OCTET = "application/octet-stream".toMediaType()

        private val GAIA_LOGGED_OUT_SENTINEL = byteArrayOf(0x72, 0x00)
        private const val DEFAULT_TOKEN_TTL_MICROS = 24L * 3600L * 1_000_000L
        private const val DEFAULT_RPC_TTL_MICROS = 60L * 1_000_000L
        private const val TOKEN_REFRESH_THRESHOLD_MS = 3_600_000L
        private const val MAX_QUEUED_ACKS = 1024

        fun defaultHttpClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .writeTimeout(30, TimeUnit.SECONDS)
            .build()

        fun parseRetryAfterSeconds(header: String?): Long? {
            val trimmed = header?.trim() ?: return null
            if (trimmed.isEmpty()) return null
            trimmed.toLongOrNull()?.let { return maxOf(0L, it) }
            return runCatching {
                val target = ZonedDateTime.parse(trimmed, DateTimeFormatter.RFC_1123_DATE_TIME).toInstant()
                val diff = target.epochSecond - Instant.now().epochSecond
                maxOf(0L, diff)
            }.getOrNull()
        }

        /**
         * Pure-JVM SVG QR code generator (`data:image/svg+xml;base64,...`) backed by ZXing core.
         */
        fun renderQrSvgDataUrl(text: String): String {
            val hints = mapOf(EncodeHintType.MARGIN to 2)
            val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 0, 0, hints)
            val w = matrix.width
            val h = matrix.height
            val path = StringBuilder()
            for (y in 0 until h) {
                var x = 0
                while (x < w) {
                    if (matrix.get(x, y)) {
                        val startX = x
                        while (x < w && matrix.get(x, y)) x++
                        val runLen = x - startX
                        path.append("M").append(startX).append(' ').append(y)
                            .append("h").append(runLen).append("v1h-").append(runLen).append('z')
                    } else {
                        x++
                    }
                }
            }
            val svg = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 $w $h" shape-rendering="crispEdges"><rect width="$w" height="$h" fill="#ffffff"/><path d="$path" fill="#000000"/></svg>"""
            val encoded = Base64.getEncoder().encodeToString(svg.toByteArray(StandardCharsets.UTF_8))
            return "data:image/svg+xml;base64,$encoded"
        }

        /**
         * Incrementally parses Tachyon's streaming `ReceiveMessages` JSON-array frame stream
         * (`[[ ... , ... ]]` or `[ ... , ... ]`), invoking [onFrame] immediately as each
         * complete `LongPollingPayload` JSON array frame finishes.
         */
        fun parseLongPollStream(inputStream: InputStream, onFrame: (String) -> Unit) {
            val reader = BufferedReader(InputStreamReader(inputStream, StandardCharsets.UTF_8))
            // Advance past outer opening bracket(s) so we are positioned right before the first frame.
            // A LongPollingPayload frame starts with `[null` or `[]` (never `[[`).
            var lookahead = readNonWhitespace(reader)
            if (lookahead == -1) return
            if (lookahead == '['.code) {
                val next = readNonWhitespace(reader)
                if (next == -1 || next == ']'.code) return
                lookahead = next
                if (lookahead == '['.code) {
                    // Could be `[[[null,...]]]` (double outer wrapper) or `[[null,...]]` (single wrapper + first frame).
                    val afterSecond = readNonWhitespace(reader)
                    if (afterSecond == -1 || afterSecond == ']'.code) return
                    if (afterSecond == '['.code) {
                        // Double outer wrapper: `afterSecond` is the `[` of the first frame!
                        emitFramesFromStream(reader, firstCharAlreadyBracket = true, pendingCharAfterBracket = -1, onFrame = onFrame)
                        return
                    } else {
                        // Single outer wrapper: `lookahead` was the `[` of the first frame, `afterSecond` is its first interior char!
                        emitFramesFromStream(reader, firstCharAlreadyBracket = true, pendingCharAfterBracket = afterSecond, onFrame = onFrame)
                        return
                    }
                }
            }
        }

        private fun emitFramesFromStream(
            reader: BufferedReader,
            firstCharAlreadyBracket: Boolean,
            pendingCharAfterBracket: Int,
            onFrame: (String) -> Unit,
        ) {
            val frame = StringBuilder()
            var depth = 0
            var inString = false
            var escape = false

            if (firstCharAlreadyBracket) {
                frame.append('[')
                depth = 1
                if (pendingCharAfterBracket != -1) {
                    val c = pendingCharAfterBracket.toChar()
                    frame.append(c)
                    if (c == '"') inString = true
                    else if (c == '[') depth++
                    else if (c == ']') {
                        depth--
                        if (depth == 0) {
                            onFrame(frame.toString())
                            frame.setLength(0)
                        }
                    }
                }
            }

            while (true) {
                val chInt = reader.read()
                if (chInt == -1) break
                val c = chInt.toChar()
                if (depth == 0) {
                    when {
                        c.isWhitespace() || c == ',' -> continue
                        c == '[' -> {
                            frame.setLength(0)
                            frame.append('[')
                            depth = 1
                            inString = false
                            escape = false
                        }
                        c == ']' -> break // closing outer stream array
                        else -> continue
                    }
                    continue
                }

                frame.append(c)
                if (inString) {
                    if (escape) {
                        escape = false
                    } else if (c == '\\') {
                        escape = true
                    } else if (c == '"') {
                        inString = false
                    }
                } else {
                    when (c) {
                        '"' -> inString = true
                        '[' -> depth++
                        ']' -> {
                            depth--
                            if (depth == 0) {
                                onFrame(frame.toString())
                                frame.setLength(0)
                            }
                        }
                    }
                }
            }
        }

        private fun readNonWhitespace(reader: BufferedReader): Int {
            while (true) {
                val c = reader.read()
                if (c == -1) return -1
                if (!c.toChar().isWhitespace()) return c
            }
        }
    }
}

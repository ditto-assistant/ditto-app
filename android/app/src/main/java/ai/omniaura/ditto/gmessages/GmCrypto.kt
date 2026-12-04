package ai.omniaura.ditto.gmessages

import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.math.BigInteger
import java.nio.charset.StandardCharsets
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.Signature
import java.security.interfaces.ECPrivateKey
import java.security.interfaces.ECPublicKey
import java.security.spec.ECFieldFp
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPrivateKeySpec
import java.security.spec.ECPublicKeySpec
import java.util.Arrays
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Clean-room JCA cryptographic primitives for Google Messages for Web / Tachyon.
 *
 * Pure JVM + standard JCA (no BouncyCastle, no Android SDK imports):
 * - SAPISIDHASH (SHA-1)
 * - AES-256-CTR + HMAC-SHA256 RPC cipher (constant-time MAC verification)
 * - P-256 ECDH + SHA-512 commitment + HKDF-SHA256 UKEY2 handshake, emoji tables (V0 & V1),
 *   and session key derivation (V0 & V1 with Java Arrays.hashCode signed-byte ordering)
 * - P-256 ECDSA ASN.1 DER token-refresh signing + JWK serialization
 * - Chunked AES-256-GCM media encryption and streaming decryption with 1-byte lookahead
 */
object GmCrypto {
    const val MESSAGES_ORIGIN = "https://messages.google.com"
    const val DEFAULT_MEDIA_LOG2_CHUNK_SIZE = 15 // 32768 bytes
    const val MIN_MEDIA_LOG2_CHUNK_SIZE = 5
    const val MAX_MEDIA_LOG2_CHUNK_SIZE = 22 // 4 MiB
    const val GCM_NONCE_LEN = 12
    const val GCM_TAG_LEN = 16

    private val secureRandom = SecureRandom()
    private val b64UrlNoPadEncoder = Base64.getUrlEncoder().withoutPadding()
    private val b64UrlDecoder = Base64.getUrlDecoder()

    val ENCRYPTION_KEY_INFO: ByteArray = intArrayOf(
        130, 170, 85, 160, 211, 151, 248, 131,
        70, 202, 28, 238, 141, 57, 9, 185,
        95, 19, 250, 125, 235, 29, 74, 179,
        131, 118, 184, 37, 109, 168, 85, 16,
    ).map { it.toByte() }.toByteArray()

    /**
     * Exact V0 emoji table (preserving duplicate 🍞 at index 288 as specified in Section 2.4.2).
     */
    val EMOJI_LIST_V0: List<String> = listOf(
        "😁", "😅", "🤣", "🫠", "🥰", "😇", "🤩", "😘", "😜", "🤗",
        "🤔", "🤐", "😴", "🥶", "🤯", "🤠", "🥳", "🥸", "😎", "🤓",
        "🧐", "🥹", "😭", "😱", "😖", "🥱", "😮‍💨", "🤡", "💩", "👻",
        "👽", "🤖", "😻", "💌", "💘", "💕", "❤", "💢", "💥", "💫",
        "💬", "🗯", "💤", "👋", "🙌", "🙏", "✍", "🦶", "👂", "🧠",
        "🦴", "👀", "🧑", "🧚", "🧍", "👣", "🐵", "🐶", "🐺", "🦊",
        "🦁", "🐯", "🦓", "🦄", "🐑", "🐮", "🐷", "🐿", "🐰", "🦇",
        "🐻", "🐨", "🐼", "🦥", "🐾", "🐔", "🐥", "🐦", "🕊", "🦆",
        "🦉", "🪶", "🦩", "🐸", "🐢", "🦎", "🐍", "🐳", "🐬", "🦭",
        "🐠", "🐡", "🦈", "🪸", "🐌", "🦋", "🐛", "🐝", "🐞", "🪱",
        "💐", "🌸", "🌹", "🌻", "🌱", "🌲", "🌴", "🌵", "🌾", "☘",
        "🍁", "🍂", "🍄", "🪺", "🍇", "🍈", "🍉", "🍋", "🍌", "🍍",
        "🍎", "🍐", "🍒", "🍓", "🥝", "🥥", "🥑", "🥕", "🌽", "🌶",
        "🫑", "🥦", "🥜", "🍞", "🥐", "🥨", "🧀", "🍗", "🍔", "🍟",
        "🍕", "🌭", "🌮", "🥗", "🥣", "🍿", "🦀", "🦑", "🍦", "🍩",
        "🍪", "🍫", "🍰", "🍬", "🍭", "☕", "🫖", "🍹", "🥤", "🧊",
        "🥢", "🍽", "🥄", "🧭", "🏔", "🌋", "🏕", "🏖", "🪵", "🏗",
        "🏡", "🏰", "🛝", "🚂", "🛵", "🛴", "🛼", "🚥", "⚓", "🛟",
        "⛵", "✈", "🚀", "🛸", "🧳", "⏰", "🌙", "🌡", "🌞", "🪐",
        "🌠", "🌧", "🌀", "🌈", "☂", "⚡", "❄", "⛄", "🔥", "🎇",
        "🧨", "✨", "🎈", "🎉", "🎁", "🏆", "🏅", "⚽", "⚾", "🏀",
        "🏐", "🏈", "🎾", "🎳", "🏓", "🥊", "⛳", "⛸", "🎯", "🪁",
        "🔮", "🎮", "🧩", "🧸", "🪩", "🖼", "🎨", "🧵", "🧶", "🦺",
        "🧣", "🧤", "🧦", "🎒", "🩴", "👟", "👑", "👒", "🎩", "🧢",
        "💎", "🔔", "🎤", "📻", "🎷", "🪗", "🎸", "🎺", "🎻", "🥁",
        "📺", "🔋", "💻", "💿", "☎", "🕯", "💡", "📖", "📚", "📬",
        "✏", "✒", "🖌", "🖍", "📝", "💼", "📋", "📌", "📎", "🔑",
        "🔧", "🧲", "🪜", "🧬", "🔭", "🩹", "🩺", "🪞", "🛋", "🪑",
        "🛁", "🧹", "🧺", "🔱", "🏁", "🐪", "🐘", "🦃", "🍞", "🍜",
        "🍠", "🚘", "🤿", "🃏", "👕", "📸", "🏷", "✂", "🧪", "🚪",
        "🧴", "🧻", "🪣", "🧽", "🚸",
    )

    private val EMOJI_V1_ADDED: List<String> = listOf(
        "🍋‍🟩", "🐦‍🔥", "🐲", "🪅", "🦜", "🏺", "🗿", "🫐", "⛽", "🍱", "🥡", "🧋", "🍼", "📐",
    )

    private val EMOJI_V1_REMOVED: Set<String> = setOf(
        "💻", "🤗", "💬", "👋", "😁", "😎", "😇", "🥰", "🤓", "🤩",
    )

    /**
     * Exact V1 emoji table derived from V0 deduplicated preserving first-occurrence order,
     * appending EMOJI_V1_ADDED, and removing EMOJI_V1_REMOVED.
     */
    val EMOJI_LIST_V1: List<String> = (EMOJI_LIST_V0.distinct() + EMOJI_V1_ADDED)
        .filterNot { it in EMOJI_V1_REMOVED }

    private val p256Spec: ECParameterSpec by lazy {
        val params = AlgorithmParameters.getInstance("EC")
        params.init(ECGenParameterSpec("secp256r1"))
        params.getParameterSpec(ECParameterSpec::class.java)
    }

    // --- Random & Digests ---

    fun randomBytes(length: Int): ByteArray {
        val out = ByteArray(length)
        secureRandom.nextBytes(out)
        return out
    }

    fun sha1(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-1").digest(data)

    fun sha256(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-256").digest(data)

    fun sha512(data: ByteArray): ByteArray = MessageDigest.getInstance("SHA-512").digest(data)

    fun toHexLower(bytes: ByteArray): String {
        val chars = CharArray(bytes.size * 2)
        val hex = "0123456789abcdef"
        for (i in bytes.indices) {
            val v = bytes[i].toInt() and 0xFF
            chars[i * 2] = hex[v ushr 4]
            chars[i * 2 + 1] = hex[v and 0x0F]
        }
        return String(chars)
    }

    fun sha256Hex(data: ByteArray): String = toHexLower(sha256(data))

    fun hmacSha256(key: ByteArray, data: ByteArray): ByteArray {
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(key, "HmacSHA256"))
        return mac.doFinal(data)
    }

    // --- SAPISIDHASH ---

    fun computeSapisidHash(
        sapisid: String,
        origin: String = MESSAGES_ORIGIN,
        timestampSeconds: Long = System.currentTimeMillis() / 1000L,
    ): String {
        val payload = "$timestampSeconds $sapisid $origin".toByteArray(StandardCharsets.UTF_8)
        val digestHex = toHexLower(sha1(payload))
        return "SAPISIDHASH ${timestampSeconds}_$digestHex"
    }

    // --- RPC AES-256-CTR + HMAC-SHA256 ---

    fun rpcEncrypt(
        plaintext: ByteArray,
        aesKey: ByteArray,
        hmacKey: ByteArray,
        ivOverride: ByteArray? = null,
    ): ByteArray {
        require(aesKey.size == 32) { "aesKey must be 32 bytes" }
        require(hmacKey.size == 32) { "hmacKey must be 32 bytes" }
        val iv = ivOverride?.also { require(it.size == 16) { "IV must be 16 bytes" } }
            ?: randomBytes(16)
        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, SecretKeySpec(aesKey, "AES"), IvParameterSpec(iv))
        val ciphertext = cipher.doFinal(plaintext)
        val body = ByteArray(ciphertext.size + 16)
        System.arraycopy(ciphertext, 0, body, 0, ciphertext.size)
        System.arraycopy(iv, 0, body, ciphertext.size, 16)
        val mac = hmacSha256(hmacKey, body)
        val out = ByteArray(body.size + 32)
        System.arraycopy(body, 0, out, 0, body.size)
        System.arraycopy(mac, 0, out, body.size, 32)
        return out
    }

    fun rpcDecrypt(blob: ByteArray, aesKey: ByteArray, hmacKey: ByteArray): ByteArray {
        require(aesKey.size == 32) { "aesKey must be 32 bytes" }
        require(hmacKey.size == 32) { "hmacKey must be 32 bytes" }
        if (blob.size < 48) {
            throw SecurityException("Encrypted RPC blob too short (${blob.size} bytes)")
        }
        val bodyLen = blob.size - 32
        val body = blob.copyOfRange(0, bodyLen)
        val receivedMac = blob.copyOfRange(bodyLen, blob.size)
        val expectedMac = hmacSha256(hmacKey, body)
        if (!MessageDigest.isEqual(expectedMac, receivedMac)) {
            throw SecurityException("RPC HMAC-SHA256 verification failed")
        }
        val ciphertextLen = bodyLen - 16
        val ciphertext = body.copyOfRange(0, ciphertextLen)
        val iv = body.copyOfRange(ciphertextLen, bodyLen)
        val cipher = Cipher.getInstance("AES/CTR/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(aesKey, "AES"), IvParameterSpec(iv))
        return cipher.doFinal(ciphertext)
    }

    // --- HKDF-SHA256 (RFC 5869) ---

    fun hkdfSha256(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        require(length in 1..(255 * 32)) { "Invalid HKDF output length: $length" }
        val effectiveSalt = if (salt.isEmpty()) ByteArray(32) else salt
        val prk = hmacSha256(effectiveSalt, ikm)
        val out = ByteArrayOutputStream(length)
        var t = ByteArray(0)
        var counter = 1
        while (out.size() < length) {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(prk, "HmacSHA256"))
            mac.update(t)
            mac.update(info)
            mac.update(counter.toByte())
            t = mac.doFinal()
            val needed = minOf(t.size, length - out.size())
            out.write(t, 0, needed)
            counter++
        }
        return out.toByteArray()
    }

    // --- P-256 Key & UKEY2 Handshake ---

    fun generateP256KeyPair(): KeyPair {
        val kpg = KeyPairGenerator.getInstance("EC")
        kpg.initialize(ECGenParameterSpec("secp256r1"), secureRandom)
        return kpg.generateKeyPair()
    }

    fun bigIntToUnsigned32(v: BigInteger): ByteArray {
        val raw = v.toByteArray()
        return when {
            raw.size == 32 -> raw
            raw.size == 33 && raw[0] == 0.toByte() -> raw.copyOfRange(1, 33)
            raw.size < 32 -> {
                val padded = ByteArray(32)
                System.arraycopy(raw, 0, padded, 32 - raw.size, raw.size)
                padded
            }
            else -> throw IllegalArgumentException("P-256 coordinate out of 32-byte range: ${raw.size}")
        }
    }

    fun unsigned32ToTwosComplement33(u32: ByteArray): ByteArray {
        require(u32.size == 32) { "Expected 32-byte unsigned coordinate" }
        val out = ByteArray(33)
        out[0] = 0
        System.arraycopy(u32, 0, out, 1, 32)
        return out
    }

    fun encodeEcP256PublicKey(publicKey: ECPublicKey): EcP256PublicKey {
        val x32 = bigIntToUnsigned32(publicKey.w.affineX)
        val y32 = bigIntToUnsigned32(publicKey.w.affineY)
        return EcP256PublicKey(
            x = unsigned32ToTwosComplement33(x32),
            y = unsigned32ToTwosComplement33(y32),
        )
    }

    fun parseServerEcP256PublicKey(protoKey: EcP256PublicKey): ECPublicKey {
        val x32 = parseP256Coord(protoKey.x, "x")
        val y32 = parseP256Coord(protoKey.y, "y")
        val x = BigInteger(1, x32)
        val y = BigInteger(1, y32)
        validatePointOnP256(x, y)
        val kf = KeyFactory.getInstance("EC")
        return kf.generatePublic(ECPublicKeySpec(ECPoint(x, y), p256Spec)) as ECPublicKey
    }

    private fun parseP256Coord(raw: ByteArray, axis: String): ByteArray {
        val stripped = when {
            raw.isEmpty() -> throw IllegalArgumentException("Empty P-256 $axis coordinate")
            raw.size == 33 -> {
                if (raw[0] != 0.toByte()) {
                    throw IllegalArgumentException("Negative or invalid 33-byte P-256 $axis coordinate")
                }
                raw.copyOfRange(1, 33)
            }
            raw.size > 33 -> throw IllegalArgumentException("P-256 $axis coordinate too long (${raw.size})")
            raw.size == 32 -> raw
            else -> {
                val padded = ByteArray(32)
                System.arraycopy(raw, 0, padded, 32 - raw.size, raw.size)
                padded
            }
        }
        return stripped
    }

    private fun validatePointOnP256(x: BigInteger, y: BigInteger) {
        val curve = p256Spec.curve
        val field = curve.field as ECFieldFp
        val p = field.p
        if (x < BigInteger.ZERO || x >= p || y < BigInteger.ZERO || y >= p) {
            throw IllegalArgumentException("EC point coordinates out of field bounds")
        }
        val lhs = y.multiply(y).mod(p)
        val rhs = x.pow(3).add(curve.a.multiply(x)).add(curve.b).mod(p)
        if (lhs != rhs) {
            throw IllegalArgumentException("EC point does not lie on NIST P-256 curve")
        }
    }

    fun ecdhP256(privateKey: PrivateKey, peerPublicKey: PublicKey): ByteArray {
        val ka = KeyAgreement.getInstance("ECDH")
        ka.init(privateKey)
        ka.doPhase(peerPublicKey, true)
        val raw = ka.generateSecret()
        return when {
            raw.size == 32 -> raw
            raw.size < 32 -> {
                val padded = ByteArray(32)
                System.arraycopy(raw, 0, padded, 32 - raw.size, raw.size)
                padded
            }
            else -> raw.copyOfRange(raw.size - 32, raw.size)
        }
    }

    data class Ukey2HandshakeState(
        val keyPair: KeyPair,
        val clientInitBytes: ByteArray,
        val clientFinishedBytes: ByteArray,
    )

    data class Ukey2SessionKeys(
        val aesKey: ByteArray,
        val hmacKey: ByteArray,
    ) {
        override fun equals(other: Any?): Boolean =
            this === other || (other is Ukey2SessionKeys && aesKey.contentEquals(other.aesKey) && hmacKey.contentEquals(other.hmacKey))

        override fun hashCode(): Int = 31 * aesKey.contentHashCode() + hmacKey.contentHashCode()
    }

    data class Ukey2DerivedHandshake(
        val ukeyV1Auth: ByteArray,
        val nextKey: ByteArray,
        val authNumber: Long,
        val emoji: String,
        val sessionKeys: Ukey2SessionKeys,
    )

    fun createUkey2ClientInit(
        keyPair: KeyPair = generateP256KeyPair(),
        random32: ByteArray = randomBytes(32),
    ): Ukey2HandshakeState {
        require(random32.size == 32) { "UKEY2 client random must be 32 bytes" }
        val ecPub = encodeEcP256PublicKey(keyPair.public as ECPublicKey)
        val clientFinished = Ukey2ClientFinished(
            publicKey = GenericPublicKey(
                type = GenericPublicKeyType.EC_P256,
                ecP256PublicKey = ecPub,
            )
        )
        val clientFinishedBytes = Ukey2Message(
            messageType = Ukey2MessageType.CLIENT_FINISH,
            messageData = clientFinished.encode(),
        ).encode()
        val commitment = sha512(clientFinishedBytes)
        val clientInit = Ukey2ClientInit(
            version = 1,
            random = random32,
            cipherCommitments = listOf(
                CipherCommitment(
                    handshakeCipher = Ukey2HandshakeCipher.P256_SHA512,
                    commitment = commitment,
                )
            ),
            nextProtocol = "AES_256_CBC-HMAC_SHA256",
        )
        val clientInitBytes = Ukey2Message(
            messageType = Ukey2MessageType.CLIENT_INIT,
            messageData = clientInit.encode(),
        ).encode()
        return Ukey2HandshakeState(keyPair, clientInitBytes, clientFinishedBytes)
    }

    fun selectPairingEmoji(authNumber: Long, verificationCodeVersion: Int): String {
        val table = when (verificationCodeVersion) {
            0 -> EMOJI_LIST_V0
            1 -> EMOJI_LIST_V1
            else -> throw IllegalArgumentException("Unsupported verification code version: $verificationCodeVersion")
        }
        val unsignedMod = java.lang.Long.remainderUnsigned(authNumber, table.size.toLong()).toInt()
        return table[unsignedMod]
    }

    fun deriveUkey2SessionKeys(nextKey: ByteArray, keyDerivationVersion: Int): Ukey2SessionKeys {
        val clientKey = hkdfSha256(
            ikm = nextKey,
            salt = ENCRYPTION_KEY_INFO,
            info = "client".toByteArray(StandardCharsets.UTF_8),
            length = 32,
        )
        val serverKey = hkdfSha256(
            ikm = nextKey,
            salt = ENCRYPTION_KEY_INFO,
            info = "server".toByteArray(StandardCharsets.UTF_8),
            length = 32,
        )
        return when (keyDerivationVersion) {
            0 -> Ukey2SessionKeys(aesKey = clientKey, hmacKey = serverKey)
            1 -> {
                val clientHash = Arrays.hashCode(clientKey)
                val serverHash = Arrays.hashCode(serverKey)
                val (first, second) = if (clientHash < serverHash) {
                    clientKey to serverKey
                } else {
                    serverKey to clientKey
                }
                val combined = ByteArray(ENCRYPTION_KEY_INFO.size + first.size + second.size)
                System.arraycopy(ENCRYPTION_KEY_INFO, 0, combined, 0, ENCRYPTION_KEY_INFO.size)
                System.arraycopy(first, 0, combined, ENCRYPTION_KEY_INFO.size, first.size)
                System.arraycopy(second, 0, combined, ENCRYPTION_KEY_INFO.size + first.size, second.size)
                val combinedHash = sha256(combined)
                val aesKey = hkdfSha256(
                    ikm = combinedHash,
                    salt = "Ditto salt 1".toByteArray(StandardCharsets.UTF_8),
                    info = "Ditto info 1".toByteArray(StandardCharsets.UTF_8),
                    length = 32,
                )
                val hmacKey = hkdfSha256(
                    ikm = combinedHash,
                    salt = "Ditto salt 2".toByteArray(StandardCharsets.UTF_8),
                    info = "Ditto info 2".toByteArray(StandardCharsets.UTF_8),
                    length = 32,
                )
                Ukey2SessionKeys(aesKey = aesKey, hmacKey = hmacKey)
            }
            else -> throw IllegalArgumentException("Unsupported key derivation version: $keyDerivationVersion")
        }
    }

    fun completeUkey2ServerInit(
        state: Ukey2HandshakeState,
        serverInitRawBytes: ByteArray,
        confirmedVerificationCodeVersion: Int,
        confirmedKeyDerivationVersion: Int,
    ): Ukey2DerivedHandshake {
        val outer = Ukey2Message.decode(serverInitRawBytes)
        require(outer.messageType == Ukey2MessageType.SERVER_INIT) {
            "Expected UKEY2 SERVER_INIT (3), got ${outer.messageType}"
        }
        val serverInit = Ukey2ServerInit.decode(outer.messageData)
        require(serverInit.version == 1) { "Unsupported UKEY2 server version: ${serverInit.version}" }
        require(serverInit.handshakeCipher == Ukey2HandshakeCipher.P256_SHA512) {
            "Unsupported UKEY2 handshake cipher: ${serverInit.handshakeCipher}"
        }
        require(serverInit.random.size == 32) {
            "Expected 32-byte UKEY2 server random, got ${serverInit.random.size}"
        }
        val genericPk = serverInit.publicKey
            ?: throw IllegalArgumentException("Missing server public key in UKEY2 SERVER_INIT")
        require(genericPk.type == GenericPublicKeyType.EC_P256) {
            "Unsupported UKEY2 public key type: ${genericPk.type}"
        }
        val ecProto = genericPk.ecP256PublicKey
            ?: throw IllegalArgumentException("Missing EcP256PublicKey in UKEY2 SERVER_INIT")
        val serverPubKey = parseServerEcP256PublicKey(ecProto)

        val ecdhSecret = ecdhP256(state.keyPair.private, serverPubKey)
        val sharedSecret = sha256(ecdhSecret)
        val authInfo = ByteArray(state.clientInitBytes.size + serverInitRawBytes.size)
        System.arraycopy(state.clientInitBytes, 0, authInfo, 0, state.clientInitBytes.size)
        System.arraycopy(serverInitRawBytes, 0, authInfo, state.clientInitBytes.size, serverInitRawBytes.size)

        val ukeyV1Auth = hkdfSha256(
            ikm = sharedSecret,
            salt = "UKEY2 v1 auth".toByteArray(StandardCharsets.UTF_8),
            info = authInfo,
            length = 32,
        )
        val nextKey = hkdfSha256(
            ikm = sharedSecret,
            salt = "UKEY2 v1 next".toByteArray(StandardCharsets.UTF_8),
            info = authInfo,
            length = 32,
        )
        val authNumber = ((ukeyV1Auth[0].toLong() and 0xFFL) shl 24) or
            ((ukeyV1Auth[1].toLong() and 0xFFL) shl 16) or
            ((ukeyV1Auth[2].toLong() and 0xFFL) shl 8) or
            (ukeyV1Auth[3].toLong() and 0xFFL)
        val emoji = selectPairingEmoji(authNumber, confirmedVerificationCodeVersion)
        val sessionKeys = deriveUkey2SessionKeys(nextKey, confirmedKeyDerivationVersion)
        return Ukey2DerivedHandshake(ukeyV1Auth, nextKey, authNumber, emoji, sessionKeys)
    }

    // --- ECDSA P-256 Token Refresh Signing & JWK Serialization ---

    fun signRefreshToken(privateKey: PrivateKey, requestId: String, timestampMicros: Long): ByteArray {
        val sig = Signature.getInstance("SHA256withECDSA")
        sig.initSign(privateKey, secureRandom)
        sig.update("$requestId:$timestampMicros".toByteArray(StandardCharsets.UTF_8))
        return sig.sign()
    }

    fun verifyRefreshToken(
        publicKey: PublicKey,
        requestId: String,
        timestampMicros: Long,
        signatureDer: ByteArray,
    ): Boolean {
        val sig = Signature.getInstance("SHA256withECDSA")
        sig.initVerify(publicKey)
        sig.update("$requestId:$timestampMicros".toByteArray(StandardCharsets.UTF_8))
        return sig.verify(signatureDer)
    }

    fun spkiPublicKeyBytes(publicKey: PublicKey): ByteArray = publicKey.encoded

    fun ecKeyPairToJwk(keyPair: KeyPair): JSONObject {
        val priv = keyPair.private as ECPrivateKey
        val pub = keyPair.public as ECPublicKey
        val d32 = bigIntToUnsigned32(priv.s)
        val x32 = bigIntToUnsigned32(pub.w.affineX)
        val y32 = bigIntToUnsigned32(pub.w.affineY)
        return JSONObject()
            .put("kty", "EC")
            .put("crv", "P-256")
            .put("x", b64UrlNoPadEncoder.encodeToString(x32))
            .put("y", b64UrlNoPadEncoder.encodeToString(y32))
            .put("d", b64UrlNoPadEncoder.encodeToString(d32))
    }

    fun jwkToEcKeyPair(jwk: JSONObject): KeyPair {
        require(jwk.optString("kty") == "EC") { "Expected EC JWK" }
        require(jwk.optString("crv") == "P-256") { "Expected P-256 JWK" }
        val xBytes = decodeBase64Url(jwk.getString("x"))
        val yBytes = decodeBase64Url(jwk.getString("y"))
        val dBytes = decodeBase64Url(jwk.getString("d"))
        require(xBytes.size == 32 && yBytes.size == 32 && dBytes.size == 32) {
            "Expected 32-byte raw P-256 JWK coordinates"
        }
        val x = BigInteger(1, xBytes)
        val y = BigInteger(1, yBytes)
        val d = BigInteger(1, dBytes)
        require(d > BigInteger.ZERO && d < p256Spec.order) {
            "P-256 private scalar out of range"
        }
        validatePointOnP256(x, y)
        val kf = KeyFactory.getInstance("EC")
        val pub = kf.generatePublic(ECPublicKeySpec(ECPoint(x, y), p256Spec))
        val priv = kf.generatePrivate(ECPrivateKeySpec(d, p256Spec))
        // Verify private scalar d corresponds to public point (x, y) on P-256
        val probe = "ditto-jwk-consistency-check".toByteArray(StandardCharsets.UTF_8)
        val signer = Signature.getInstance("SHA256withECDSA")
        signer.initSign(priv, secureRandom)
        signer.update(probe)
        val probeSig = signer.sign()
        val verifier = Signature.getInstance("SHA256withECDSA")
        verifier.initVerify(pub)
        verifier.update(probe)
        require(verifier.verify(probeSig)) {
            "EC JWK private scalar does not match public key coordinates"
        }
        return KeyPair(pub, priv)
    }

    private fun decodeBase64Url(s: String): ByteArray {
        val padded = when (s.length % 4) {
            2 -> "$s=="
            3 -> "$s="
            else -> s
        }
        return b64UrlDecoder.decode(padded)
    }

    // --- Chunked AES-256-GCM Media Encrypt / Decrypt ---

    fun mediaChunkAad(chunkIndex: Int, isLastChunk: Boolean): ByteArray = byteArrayOf(
        if (isLastChunk) 1 else 0,
        (chunkIndex ushr 24).toByte(),
        (chunkIndex ushr 16).toByte(),
        (chunkIndex ushr 8).toByte(),
        chunkIndex.toByte(),
    )

    fun encryptMedia(
        plaintext: ByteArray,
        key: ByteArray,
        log2ChunkSize: Int = DEFAULT_MEDIA_LOG2_CHUNK_SIZE,
    ): ByteArray {
        require(key.size == 32) { "Media key must be 32 bytes" }
        require(log2ChunkSize in MIN_MEDIA_LOG2_CHUNK_SIZE..MAX_MEDIA_LOG2_CHUNK_SIZE) {
            "Invalid log2ChunkSize: $log2ChunkSize"
        }
        val rawChunkSize = 1 shl log2ChunkSize
        val maxPlainChunk = rawChunkSize - GCM_NONCE_LEN - GCM_TAG_LEN
        require(maxPlainChunk > 0) { "Chunk size too small for GCM overhead" }

        val out = ByteArrayOutputStream(plaintext.size + 64)
        out.write(0)
        out.write(log2ChunkSize)

        val keySpec = SecretKeySpec(key, "AES")
        if (plaintext.isEmpty()) {
            val nonce = randomBytes(GCM_NONCE_LEN)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, keySpec, GCMParameterSpec(128, nonce))
            cipher.updateAAD(mediaChunkAad(0, true))
            val enc = cipher.doFinal(ByteArray(0))
            out.write(nonce)
            out.write(enc)
            return out.toByteArray()
        }

        var offset = 0
        var chunkIndex = 0
        while (offset < plaintext.size) {
            val end = minOf(offset + maxPlainChunk, plaintext.size)
            val isLast = end == plaintext.size
            val nonce = randomBytes(GCM_NONCE_LEN)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, keySpec, GCMParameterSpec(128, nonce))
            cipher.updateAAD(mediaChunkAad(chunkIndex, isLast))
            val enc = cipher.doFinal(plaintext, offset, end - offset)
            out.write(nonce)
            out.write(enc)
            offset = end
            chunkIndex++
        }
        return out.toByteArray()
    }

    fun decryptMedia(encrypted: ByteArray, key: ByteArray): ByteArray {
        val out = ByteArrayOutputStream(maxOf(0, encrypted.size - 30))
        decryptMediaStream(ByteArrayInputStream(encrypted), out, key)
        return out.toByteArray()
    }

    /**
     * Streaming chunked AES-256-GCM decryption with 1-byte lookahead so unknown-length
     * HTTP streams know whether the current chunk is the final chunk before calling `doFinal`.
     */
    fun decryptMediaStream(input: InputStream, output: OutputStream, key: ByteArray) {
        require(key.size == 32) { "Media key must be 32 bytes" }
        val h0 = input.read()
        val h1 = input.read()
        if (h0 == -1 || h1 == -1) {
            throw IllegalArgumentException("Truncated encrypted media header")
        }
        if (h0 != 0) {
            throw IllegalArgumentException("Unsupported encrypted media header version: $h0")
        }
        if (h1 < MIN_MEDIA_LOG2_CHUNK_SIZE || h1 > MAX_MEDIA_LOG2_CHUNK_SIZE) {
            throw IllegalArgumentException("Invalid encrypted media log2ChunkSize: $h1")
        }
        val rawChunkSize = 1 shl h1
        val buf = ByteArray(rawChunkSize)
        val keySpec = SecretKeySpec(key, "AES")

        var lookahead = input.read()
        if (lookahead == -1) {
            throw IllegalArgumentException("Encrypted media stream contains no chunks")
        }

        var chunkIndex = 0
        while (true) {
            buf[0] = lookahead.toByte()
            var filled = 1
            while (filled < rawChunkSize) {
                val n = input.read(buf, filled, rawChunkSize - filled)
                if (n == -1) break
                filled += n
            }

            lookahead = if (filled == rawChunkSize) input.read() else -1
            val isLast = lookahead == -1

            if (filled < GCM_NONCE_LEN + GCM_TAG_LEN) {
                throw SecurityException("Encrypted media chunk $chunkIndex truncated ($filled bytes)")
            }

            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, keySpec, GCMParameterSpec(128, buf, 0, GCM_NONCE_LEN))
            cipher.updateAAD(mediaChunkAad(chunkIndex, isLast))
            val plain = cipher.doFinal(buf, GCM_NONCE_LEN, filled - GCM_NONCE_LEN)
            output.write(plain)

            if (isLast) break
            chunkIndex++
        }
    }
}

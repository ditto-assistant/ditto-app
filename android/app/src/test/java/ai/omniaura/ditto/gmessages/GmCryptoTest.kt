package ai.omniaura.ditto.gmessages

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.math.BigInteger
import java.nio.charset.StandardCharsets
import java.security.interfaces.ECPublicKey
import java.util.Arrays

class GmCryptoTest {

    @Test
    fun sapisidHashMatchesKnownSha1Vector() {
        val actual = GmCrypto.computeSapisidHash(
            sapisid = "test-sapisid-value",
            origin = "https://messages.google.com",
            timestampSeconds = 1_700_000_000L,
        )
        val expectedDigest = GmCrypto.toHexLower(
            GmCrypto.sha1("1700000000 test-sapisid-value https://messages.google.com".toByteArray(StandardCharsets.UTF_8))
        )
        assertEquals("SAPISIDHASH 1700000000_$expectedDigest", actual)
    }

    @Test
    fun hkdfSha256MatchesRfc5869TestCase1() {
        val ikm = ByteArray(22) { 0x0b }
        val salt = hexToBytes("000102030405060708090a0b0c")
        val info = hexToBytes("f0f1f2f3f4f5f6f7f8f9")
        val okm = GmCrypto.hkdfSha256(ikm, salt, info, 42)
        assertEquals(
            "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
            GmCrypto.toHexLower(okm)
        )
    }

    @Test
    fun rpcAesCtrHmacRoundTripAndTamperRejection() {
        val aesKey = GmCrypto.randomBytes(32)
        val hmacKey = GmCrypto.randomBytes(32)
        for (plain in listOf(ByteArray(0), "hello".toByteArray(), ByteArray(1024) { (it * 7).toByte() })) {
            val blob = GmCrypto.rpcEncrypt(plain, aesKey, hmacKey)
            assertEquals(plain.size + 16 + 32, blob.size)
            assertArrayEquals(plain, GmCrypto.rpcDecrypt(blob, aesKey, hmacKey))

            // Tamper last byte (MAC)
            val badMac = blob.copyOf().apply { this[lastIndex] = (this[lastIndex].toInt() xor 0x01).toByte() }
            assertThrows<SecurityException> { GmCrypto.rpcDecrypt(badMac, aesKey, hmacKey) }

            // Tamper IV/ciphertext byte
            val badBody = blob.copyOf().apply { this[0] = (this[0].toInt() xor 0x80).toByte() }
            assertThrows<SecurityException> { GmCrypto.rpcDecrypt(badBody, aesKey, hmacKey) }
        }
        assertThrows<SecurityException> { GmCrypto.rpcDecrypt(ByteArray(47), aesKey, hmacKey) }
    }

    @Test
    fun emojiTablesPreserveV0DuplicateAndDeriveV1Deterministically() {
        assertEquals(305, GmCrypto.EMOJI_LIST_V0.size)
        assertEquals(2, GmCrypto.EMOJI_LIST_V0.count { it == "🍞" })
        assertEquals("😁", GmCrypto.EMOJI_LIST_V0.first())
        assertEquals("🚸", GmCrypto.EMOJI_LIST_V0.last())

        // V1: 304 distinct + 14 added - 10 removed = 308
        assertEquals(308, GmCrypto.EMOJI_LIST_V1.size)
        assertEquals(GmCrypto.EMOJI_LIST_V1.size, GmCrypto.EMOJI_LIST_V1.toSet().size)
        assertTrue("🍋‍🟩" in GmCrypto.EMOJI_LIST_V1)
        assertTrue("📐" in GmCrypto.EMOJI_LIST_V1)
        for (removed in listOf("💻", "🤗", "💬", "👋", "😁", "😎", "😇", "🥰", "🤓", "🤩")) {
            assertFalse("$removed should be removed in V1", removed in GmCrypto.EMOJI_LIST_V1)
        }
    }

    @Test
    fun ukey2HandshakeDerivesMatchingSecretsEmojiAndV0V1SessionKeys() {
        val clientState = GmCrypto.createUkey2ClientInit()
        // Verify commitment in CLIENT_INIT equals SHA-512(clientFinishedBytes)
        val initOuter = Ukey2Message.decode(clientState.clientInitBytes)
        assertEquals(Ukey2MessageType.CLIENT_INIT, initOuter.messageType)
        val initInner = Ukey2ClientInit.decode(initOuter.messageData)
        assertArrayEquals(
            GmCrypto.sha512(clientState.clientFinishedBytes),
            initInner.cipherCommitments.first().commitment
        )

        // Simulate phone server side generating P-256 keypair and SERVER_INIT
        val serverKp = GmCrypto.generateP256KeyPair()
        val serverEcProto = GmCrypto.encodeEcP256PublicKey(serverKp.public as ECPublicKey)
        assertEquals(33, serverEcProto.x.size)
        assertEquals(0.toByte(), serverEcProto.x[0])
        val serverInitBytes = Ukey2Message(
            messageType = Ukey2MessageType.SERVER_INIT,
            messageData = Ukey2ServerInit(
                version = 1,
                random = GmCrypto.randomBytes(32),
                handshakeCipher = Ukey2HandshakeCipher.P256_SHA512,
                publicKey = GenericPublicKey(GenericPublicKeyType.EC_P256, serverEcProto),
            ).encode()
        ).encode()

        val clientV1 = GmCrypto.completeUkey2ServerInit(clientState, serverInitBytes, 1, 1)
        val clientV0 = GmCrypto.completeUkey2ServerInit(clientState, serverInitBytes, 0, 0)

        // Server independently runs ECDH with client's CLIENT_FINISH public key
        val finishOuter = Ukey2Message.decode(clientState.clientFinishedBytes)
        val finishInner = Ukey2ClientFinished.decode(finishOuter.messageData)
        val clientPubOnServer = GmCrypto.parseServerEcP256PublicKey(finishInner.publicKey!!.ecP256PublicKey!!)
        val serverSharedSecret = GmCrypto.sha256(GmCrypto.ecdhP256(serverKp.private, clientPubOnServer))
        val authInfo = clientState.clientInitBytes + serverInitBytes
        val serverNextKey = GmCrypto.hkdfSha256(serverSharedSecret, "UKEY2 v1 next".toByteArray(), authInfo, 32)
        val serverV1Keys = GmCrypto.deriveUkey2SessionKeys(serverNextKey, 1)

        assertArrayEquals(serverNextKey, clientV1.nextKey)
        assertEquals(serverV1Keys, clientV1.sessionKeys)
        assertNotEquals(clientV0.sessionKeys, clientV1.sessionKeys)
        assertTrue(clientV0.emoji in GmCrypto.EMOJI_LIST_V0)
        assertTrue(clientV1.emoji in GmCrypto.EMOJI_LIST_V1)
    }

    @Test
    fun parseServerEcP256RejectsInvalidPointsAndNegativeCoordinates() {
        val bad33 = ByteArray(33).apply { this[0] = 0x01 }
        assertThrows<IllegalArgumentException> {
            GmCrypto.parseServerEcP256PublicKey(EcP256PublicKey(bad33, ByteArray(32) { 1 }))
        }
        // Off-curve point (1, 1)
        val one = BigInteger.ONE.toByteArray()
        assertThrows<IllegalArgumentException> {
            GmCrypto.parseServerEcP256PublicKey(EcP256PublicKey(one, one))
        }
    }

    @Test
    fun refreshTokenEcdsaSignVerifyAndJwkRoundTrip() {
        val kp = GmCrypto.generateP256KeyPair()
        val jwk = GmCrypto.ecKeyPairToJwk(kp)
        val restored = GmCrypto.jwkToEcKeyPair(jwk)

        val reqId = "req-1234-abcd"
        val ts = 1_733_000_123_456L
        val sig = GmCrypto.signRefreshToken(restored.private, reqId, ts)
        assertTrue(GmCrypto.verifyRefreshToken(kp.public, reqId, ts, sig))
        assertTrue(GmCrypto.verifyRefreshToken(restored.public, reqId, ts, sig))
        assertFalse(GmCrypto.verifyRefreshToken(kp.public, reqId, ts + 1, sig))

        // Mismatched private scalar d vs public point (x, y) must be rejected
        val other = GmCrypto.ecKeyPairToJwk(GmCrypto.generateP256KeyPair())
        val mismatched = org.json.JSONObject(jwk.toString()).put("d", other.getString("d"))
        assertThrows<IllegalArgumentException> { GmCrypto.jwkToEcKeyPair(mismatched) }

        // Zero scalar must be rejected
        val zeroD = org.json.JSONObject(jwk.toString())
            .put("d", java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(ByteArray(32)))
        assertThrows<IllegalArgumentException> { GmCrypto.jwkToEcKeyPair(zeroD) }
    }

    @Test
    fun chunkedAesGcmMediaEncryptAndStreamingLookaheadDecrypt() {
        val key = GmCrypto.randomBytes(32)
        // Test empty, small, exact boundary, and multi-chunk with small log2ChunkSize=6 (raw=64, maxPlain=36)
        val payloads = listOf(
            ByteArray(0),
            "short media".toByteArray(),
            ByteArray(36) { (it + 1).toByte() }, // exact 1-chunk boundary
            ByteArray(37) { (it + 3).toByte() }, // 2 chunks (1 byte in final chunk)
            ByteArray(250) { (it * 13).toByte() }, // 7 chunks
        )
        for (plain in payloads) {
            val enc = GmCrypto.encryptMedia(plain, key, log2ChunkSize = 6)
            assertEquals(0.toByte(), enc[0])
            assertEquals(6.toByte(), enc[1])
            assertArrayEquals(plain, GmCrypto.decryptMedia(enc, key))

            // Streaming decrypt feeding 1 byte per read() to stress lookahead logic
            val oneByteStream = object : InputStream() {
                private val inner = ByteArrayInputStream(enc)
                override fun read(): Int = inner.read()
                override fun read(b: ByteArray, off: Int, len: Int): Int {
                    val v = inner.read()
                    if (v == -1) return -1
                    b[off] = v.toByte()
                    return 1
                }
            }
            val out = ByteArrayOutputStream()
            GmCrypto.decryptMediaStream(oneByteStream, out, key)
            assertArrayEquals(plain, out.toByteArray())
        }

        // Default 32 KiB chunk size multi-chunk test (70 KiB)
        val large = ByteArray(70_000) { (it * 31).toByte() }
        val encLarge = GmCrypto.encryptMedia(large, key)
        assertArrayEquals(large, GmCrypto.decryptMedia(encLarge, key))

        // Reject invalid header version or out-of-range log2ChunkSize
        assertThrows<IllegalArgumentException> { GmCrypto.decryptMedia(byteArrayOf(1, 15, 0), key) }
        assertThrows<IllegalArgumentException> { GmCrypto.decryptMedia(byteArrayOf(0, 4, 0), key) }
        assertThrows<IllegalArgumentException> { GmCrypto.decryptMedia(byteArrayOf(0, 23, 0), key) }

        // Truncated final chunk must fail authentication (last-chunk AAD bit mismatch)
        val multiEnc = GmCrypto.encryptMedia(ByteArray(100) { it.toByte() }, key, log2ChunkSize = 6)
        val truncatedToFirstChunk = multiEnc.copyOfRange(0, 2 + 64)
        assertThrows<Exception> { GmCrypto.decryptMedia(truncatedToFirstChunk, key) }
    }

    private fun hexToBytes(hex: String): ByteArray {
        val out = ByteArray(hex.length / 2)
        for (i in out.indices) {
            out[i] = hex.substring(i * 2, i * 2 + 2).toInt(16).toByte()
        }
        return out
    }

    private inline fun <reified T : Throwable> assertThrows(block: () -> Unit) {
        try {
            block()
            fail("Expected ${T::class.java.simpleName} to be thrown")
        } catch (t: Throwable) {
            if (t !is T) {
                throw AssertionError("Expected ${T::class.java.simpleName}, got ${t::class.java.simpleName}: ${t.message}", t)
            }
        }
    }
}

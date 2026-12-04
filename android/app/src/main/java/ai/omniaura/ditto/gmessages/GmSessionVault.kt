package ai.omniaura.ditto.gmessages

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Serializable Google Messages Tachyon session state stored inside [GmVault].
 */
data class GmSessionState(
    val pairingMethod: String = "google", // "google" | "qr"
    val authToken: ByteArray = ByteArray(0),
    val authTokenExpiresAtMs: Long = 0L,
    val aesKey: ByteArray = ByteArray(0),
    val hmacKey: ByteArray = ByteArray(0),
    val refreshKeyJwk: String = "",
    val mobile: Device? = null,
    val browser: Device? = null,
    val destRegId: String = "",
    val phoneId: String = "",
    val email: String = "",
    val phoneNumber: String = "",
    val cookies: Map<String, String> = emptyMap(),
    val sessionId: String = "",
    val configVersion: ConfigVersion = ConfigVersion(),
    val paired: Boolean = false,
) {
    val isUsable: Boolean
        get() = paired &&
            authToken.isNotEmpty() &&
            aesKey.size == 32 &&
            hmacKey.size == 32 &&
            mobile != null &&
            browser != null

    val accountDisplayName: String
        get() = when {
            phoneNumber.isNotBlank() -> phoneNumber
            email.isNotBlank() -> email
            mobile?.sourceID?.isNotBlank() == true -> mobile.sourceID
            phoneId.isNotBlank() -> phoneId
            else -> "Google Messages"
        }

    fun toJson(): JSONObject {
        val enc = Base64.getEncoder()
        val obj = JSONObject()
        obj.put("pairingMethod", pairingMethod)
        obj.put("authToken", enc.encodeToString(authToken))
        obj.put("authTokenExpiresAtMs", authTokenExpiresAtMs)
        obj.put("aesKey", enc.encodeToString(aesKey))
        obj.put("hmacKey", enc.encodeToString(hmacKey))
        obj.put("refreshKeyJwk", refreshKeyJwk)
        mobile?.let {
            obj.put(
                "mobile",
                JSONObject()
                    .put("userID", it.userID)
                    .put("sourceID", it.sourceID)
                    .put("network", it.network)
            )
        }
        browser?.let {
            obj.put(
                "browser",
                JSONObject()
                    .put("userID", it.userID)
                    .put("sourceID", it.sourceID)
                    .put("network", it.network)
            )
        }
        obj.put("destRegId", destRegId)
        obj.put("phoneId", phoneId)
        obj.put("email", email)
        obj.put("phoneNumber", phoneNumber)
        val cookieObj = JSONObject()
        for ((k, v) in cookies) cookieObj.put(k, v)
        obj.put("cookies", cookieObj)
        obj.put("sessionId", sessionId)
        obj.put(
            "configVersion",
            JSONObject()
                .put("year", configVersion.year)
                .put("month", configVersion.month)
                .put("day", configVersion.day)
                .put("v1", configVersion.v1)
                .put("v2", configVersion.v2)
        )
        obj.put("paired", paired)
        return obj
    }

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is GmSessionState) return false
        return pairingMethod == other.pairingMethod &&
            authToken.contentEquals(other.authToken) &&
            authTokenExpiresAtMs == other.authTokenExpiresAtMs &&
            aesKey.contentEquals(other.aesKey) &&
            hmacKey.contentEquals(other.hmacKey) &&
            refreshKeyJwk == other.refreshKeyJwk &&
            mobile == other.mobile &&
            browser == other.browser &&
            destRegId == other.destRegId &&
            phoneId == other.phoneId &&
            email == other.email &&
            phoneNumber == other.phoneNumber &&
            cookies == other.cookies &&
            sessionId == other.sessionId &&
            configVersion == other.configVersion &&
            paired == other.paired
    }

    override fun hashCode(): Int {
        var r = pairingMethod.hashCode()
        r = 31 * r + authToken.contentHashCode()
        r = 31 * r + authTokenExpiresAtMs.hashCode()
        r = 31 * r + aesKey.contentHashCode()
        r = 31 * r + hmacKey.contentHashCode()
        r = 31 * r + refreshKeyJwk.hashCode()
        r = 31 * r + (mobile?.hashCode() ?: 0)
        r = 31 * r + (browser?.hashCode() ?: 0)
        r = 31 * r + destRegId.hashCode()
        r = 31 * r + phoneId.hashCode()
        r = 31 * r + email.hashCode()
        r = 31 * r + phoneNumber.hashCode()
        r = 31 * r + cookies.hashCode()
        r = 31 * r + sessionId.hashCode()
        r = 31 * r + configVersion.hashCode()
        r = 31 * r + paired.hashCode()
        return r
    }

    companion object {
        fun fromJson(obj: JSONObject): GmSessionState {
            val dec = Base64.getDecoder()
            fun b64(key: String): ByteArray {
                val s = obj.optString(key, "")
                return if (s.isEmpty()) ByteArray(0) else dec.decode(s)
            }
            fun parseDevice(key: String): Device? {
                val d = obj.optJSONObject(key) ?: return null
                return Device(
                    userID = d.optLong("userID", 0L),
                    sourceID = d.optString("sourceID", ""),
                    network = d.optString("network", ""),
                )
            }
            val cookies = linkedMapOf<String, String>()
            val cObj = obj.optJSONObject("cookies")
            if (cObj != null) {
                val keys = cObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    cookies[k] = cObj.optString(k, "")
                }
            }
            val cvObj = obj.optJSONObject("configVersion")
            val cv = if (cvObj != null) {
                ConfigVersion(
                    year = cvObj.optInt("year", 2026),
                    month = cvObj.optInt("month", 9),
                    day = cvObj.optInt("day", 2),
                    v1 = cvObj.optInt("v1", 4),
                    v2 = cvObj.optInt("v2", 6),
                )
            } else {
                ConfigVersion()
            }
            return GmSessionState(
                pairingMethod = obj.optString("pairingMethod", "google"),
                authToken = b64("authToken"),
                authTokenExpiresAtMs = obj.optLong("authTokenExpiresAtMs", 0L),
                aesKey = b64("aesKey"),
                hmacKey = b64("hmacKey"),
                refreshKeyJwk = obj.optString("refreshKeyJwk", ""),
                mobile = parseDevice("mobile"),
                browser = parseDevice("browser"),
                destRegId = obj.optString("destRegId", ""),
                phoneId = obj.optString("phoneId", ""),
                email = obj.optString("email", ""),
                phoneNumber = obj.optString("phoneNumber", ""),
                cookies = cookies,
                sessionId = obj.optString("sessionId", ""),
                configVersion = cv,
                paired = obj.optBoolean("paired", false),
            )
        }
    }
}

interface GmVault {
    fun load(): GmSessionState?
    fun save(state: GmSessionState)
    fun clear()
}

/**
 * Protects sensitive per-record secrets (such as attachment decryption keys) at rest in SQLite.
 */
interface GmFieldProtector {
    fun encryptString(plaintext: String): String
    fun decryptString(stored: String): String
}

object PassThroughFieldProtector : GmFieldProtector {
    override fun encryptString(plaintext: String): String = plaintext
    override fun decryptString(stored: String): String = stored
}

/**
 * Pure-JVM AES-256-GCM field protector for testing encrypted-at-rest storage without AndroidKeyStore.
 */
class AesGcmFieldProtector(private val rawKey: ByteArray = GmCrypto.randomBytes(32)) : GmFieldProtector {
    init {
        require(rawKey.size == 32) { "Field protector key must be 32 bytes" }
    }

    override fun encryptString(plaintext: String): String {
        if (plaintext.isEmpty()) return ""
        val iv = GmCrypto.randomBytes(12)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, javax.crypto.spec.SecretKeySpec(rawKey, "AES"), GCMParameterSpec(128, iv))
        val ct = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        val combined = ByteArray(iv.size + ct.size)
        System.arraycopy(iv, 0, combined, 0, iv.size)
        System.arraycopy(ct, 0, combined, iv.size, ct.size)
        return ENC_PREFIX + Base64.getEncoder().encodeToString(combined)
    }

    override fun decryptString(stored: String): String {
        if (stored.isEmpty()) return ""
        if (!stored.startsWith(ENC_PREFIX)) return stored
        return runCatching {
            val raw = Base64.getDecoder().decode(stored.removePrefix(ENC_PREFIX))
            if (raw.size <= 12 + 16) return ""
            val iv = raw.copyOfRange(0, 12)
            val ct = raw.copyOfRange(12, raw.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, javax.crypto.spec.SecretKeySpec(rawKey, "AES"), GCMParameterSpec(128, iv))
            String(cipher.doFinal(ct), StandardCharsets.UTF_8)
        }.getOrDefault("")
    }

    companion object {
        const val ENC_PREFIX = "enc:v1:"
    }
}

/**
 * Pure-JVM in-memory vault for unit tests.
 */
class InMemoryGmVault(initial: GmSessionState? = null) : GmVault {
    @Volatile
    private var current: GmSessionState? = initial

    override fun load(): GmSessionState? = current

    override fun save(state: GmSessionState) {
        current = state
    }

    override fun clear() {
        current = null
    }
}

/**
 * Encrypted session vault backed by AndroidKeyStore (AES-256-GCM, NoPadding).
 *
 * Persists encrypted session blobs ONLY under `context.noBackupFilesDir/gmessages/session.enc`
 * with owner-only permissions (`0600`) and atomic temp-file + rename. Never falls back to plaintext
 * and never uses `allowBackup`-eligible `filesDir` or `SharedPreferences`.
 */
class AndroidKeyStoreGmVault(context: Context) : GmVault, GmFieldProtector {
    private val dir = File(context.noBackupFilesDir, "gmessages")
    private val sessionFile = File(dir, "session.enc")
    private val lock = Any()

    override fun load(): GmSessionState? = synchronized(lock) {
        if (!sessionFile.exists()) return null
        return runCatching {
            val raw = sessionFile.readBytes()
            if (raw.size < 2 + 12 + 16) return null
            val version = raw[0].toInt() and 0xFF
            if (version != FORMAT_VERSION) return null
            val ivLen = raw[1].toInt() and 0xFF
            if (ivLen != 12 || raw.size < 2 + ivLen + 16) return null
            val iv = raw.copyOfRange(2, 2 + ivLen)
            val ciphertext = raw.copyOfRange(2 + ivLen, raw.size)
            val key = getOrCreateKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            val plaintext = cipher.doFinal(ciphertext)
            val json = JSONObject(String(plaintext, StandardCharsets.UTF_8))
            GmSessionState.fromJson(json)
        }.getOrNull()
    }

    override fun encryptString(plaintext: String): String = synchronized(lock) {
        if (plaintext.isEmpty()) return ""
        val key = getOrCreateKey()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        require(iv.size == 12) { "Unexpected AndroidKeyStore GCM IV size: ${iv.size}" }
        val ct = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
        val combined = ByteArray(iv.size + ct.size)
        System.arraycopy(iv, 0, combined, 0, iv.size)
        System.arraycopy(ct, 0, combined, iv.size, ct.size)
        AesGcmFieldProtector.ENC_PREFIX + Base64.getEncoder().encodeToString(combined)
    }

    override fun decryptString(stored: String): String = synchronized(lock) {
        if (stored.isEmpty()) return ""
        if (!stored.startsWith(AesGcmFieldProtector.ENC_PREFIX)) return stored
        return runCatching {
            val raw = Base64.getDecoder().decode(stored.removePrefix(AesGcmFieldProtector.ENC_PREFIX))
            if (raw.size <= 12 + 16) return ""
            val iv = raw.copyOfRange(0, 12)
            val ct = raw.copyOfRange(12, raw.size)
            val key = getOrCreateKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
            String(cipher.doFinal(ct), StandardCharsets.UTF_8)
        }.getOrDefault("")
    }

    override fun save(state: GmSessionState) = synchronized(lock) {
        if (!dir.exists() && !dir.mkdirs()) {
            throw IllegalStateException("Unable to create no-backup gmessages vault directory")
        }
        val plaintext = state.toJson().toString().toByteArray(StandardCharsets.UTF_8)
        val key = getOrCreateKey()
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        require(iv.size == 12) { "Unexpected AndroidKeyStore GCM IV size: ${iv.size}" }
        val ciphertext = cipher.doFinal(plaintext)

        val blob = ByteArray(2 + iv.size + ciphertext.size)
        blob[0] = FORMAT_VERSION.toByte()
        blob[1] = iv.size.toByte()
        System.arraycopy(iv, 0, blob, 2, iv.size)
        System.arraycopy(ciphertext, 0, blob, 2 + iv.size, ciphertext.size)

        val tmp = File(dir, "session.enc.tmp")
        FileOutputStream(tmp).use { fos ->
            fos.write(blob)
            fos.flush()
            fos.fd.sync()
        }
        // Restrict to owner read/write only (0600)
        tmp.setReadable(false, false)
        tmp.setReadable(true, true)
        tmp.setWritable(false, false)
        tmp.setWritable(true, true)
        tmp.setExecutable(false, false)

        if (!tmp.renameTo(sessionFile)) {
            if (sessionFile.exists()) {
                sessionFile.delete()
            }
            if (!tmp.renameTo(sessionFile)) {
                tmp.delete()
                throw IllegalStateException("Atomic rename of encrypted session vault failed")
            }
        }
    }

    override fun clear() = synchronized(lock) {
        if (sessionFile.exists()) {
            sessionFile.delete()
        }
        val tmp = File(dir, "session.enc.tmp")
        if (tmp.exists()) {
            tmp.delete()
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance(ANDROID_KEYSTORE)
        ks.load(null)
        val existing = ks.getKey(KEY_ALIAS, null) as? SecretKey
        if (existing != null) return existing
        val kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build()
        kg.init(spec)
        return kg.generateKey()
    }

    companion object {
        const val ANDROID_KEYSTORE = "AndroidKeyStore"
        const val KEY_ALIAS = "ai.omniaura.ditto.gmessages.vault.v1"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val FORMAT_VERSION = 1
    }
}

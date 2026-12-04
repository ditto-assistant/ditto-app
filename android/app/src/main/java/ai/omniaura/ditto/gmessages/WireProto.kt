package ai.omniaura.ditto.gmessages

import java.io.ByteArrayOutputStream
import java.nio.charset.StandardCharsets

/**
 * Clean-room minimal binary Protocol Buffers (proto3 wire format) codec and message models
 * for Google Messages for Web / Tachyon RPCs.
 *
 * Pure JVM (no Android SDK dependencies). Unknown fields are skipped gracefully on decode.
 */
object WireProto {
    const val WIRE_VARINT = 0
    const val WIRE_FIXED64 = 1
    const val WIRE_LENGTH_DELIMITED = 2
    const val WIRE_START_GROUP = 3
    const val WIRE_END_GROUP = 4
    const val WIRE_FIXED32 = 5

    class Writer {
        private val out = ByteArrayOutputStream()

        fun writeTag(fieldNumber: Int, wireType: Int) {
            writeRawVarint32((fieldNumber shl 3) or wireType)
        }

        fun writeRawVarint32(value: Int) {
            var v = value
            while ((v and 0x7F.inv()) != 0) {
                out.write((v and 0x7F) or 0x80)
                v = v ushr 7
            }
            out.write(v)
        }

        fun writeRawVarint64(value: Long) {
            var v = value
            while ((v and 0x7FL.inv()) != 0L) {
                out.write(((v.toInt()) and 0x7F) or 0x80)
                v = v ushr 7
            }
            out.write(v.toInt())
        }

        fun writeInt32(fieldNumber: Int, value: Int) {
            if (value == 0) return
            writeTag(fieldNumber, WIRE_VARINT)
            writeRawVarint64(value.toLong())
        }

        fun writeInt64(fieldNumber: Int, value: Long) {
            if (value == 0L) return
            writeTag(fieldNumber, WIRE_VARINT)
            writeRawVarint64(value)
        }

        fun writeUInt64(fieldNumber: Int, value: Long) {
            if (value == 0L) return
            writeTag(fieldNumber, WIRE_VARINT)
            writeRawVarint64(value)
        }

        fun writeBool(fieldNumber: Int, value: Boolean) {
            if (!value) return
            writeTag(fieldNumber, WIRE_VARINT)
            out.write(1)
        }

        fun writeString(fieldNumber: Int, value: String) {
            if (value.isEmpty()) return
            val bytes = value.toByteArray(StandardCharsets.UTF_8)
            writeTag(fieldNumber, WIRE_LENGTH_DELIMITED)
            writeRawVarint32(bytes.size)
            out.write(bytes)
        }

        fun writeBytes(fieldNumber: Int, value: ByteArray) {
            if (value.isEmpty()) return
            writeTag(fieldNumber, WIRE_LENGTH_DELIMITED)
            writeRawVarint32(value.size)
            out.write(value)
        }

        fun writeMessage(fieldNumber: Int, encodedMessage: ByteArray) {
            writeTag(fieldNumber, WIRE_LENGTH_DELIMITED)
            writeRawVarint32(encodedMessage.size)
            out.write(encodedMessage)
        }

        fun toByteArray(): ByteArray = out.toByteArray()
    }

    class Reader(private val data: ByteArray) {
        private var pos = 0

        fun hasRemaining(): Boolean = pos < data.size

        fun readTag(): Int {
            if (pos >= data.size) return 0
            val tag = readRawVarint32()
            if ((tag ushr 3) == 0) {
                throw IllegalArgumentException("Invalid protobuf tag with field number 0")
            }
            return tag
        }

        fun readRawVarint32(): Int = readRawVarint64().toInt()

        fun readRawVarint64(): Long {
            var shift = 0
            var result = 0L
            while (shift < 64) {
                if (pos >= data.size) {
                    throw IllegalArgumentException("Truncated protobuf varint")
                }
                val b = data[pos++].toInt()
                result = result or ((b and 0x7F).toLong() shl shift)
                if ((b and 0x80) == 0) {
                    return result
                }
                shift += 7
            }
            throw IllegalArgumentException("Malformed protobuf varint (>10 bytes)")
        }

        fun readInt32(): Int = readRawVarint32()
        fun readInt64(): Long = readRawVarint64()
        fun readUInt64(): Long = readRawVarint64()
        fun readBool(): Boolean = readRawVarint64() != 0L

        fun readBytes(): ByteArray {
            val len = readRawVarint32()
            if (len < 0 || pos + len > data.size) {
                throw IllegalArgumentException("Invalid protobuf length-delimited size: $len (remaining=${data.size - pos})")
            }
            val slice = data.copyOfRange(pos, pos + len)
            pos += len
            return slice
        }

        fun readString(): String = String(readBytes(), StandardCharsets.UTF_8)

        fun skipField(wireType: Int) {
            skipField(wireType, 0)
        }

        private fun skipField(wireType: Int, depth: Int) {
            if (depth > MAX_GROUP_SKIP_DEPTH) {
                throw IllegalArgumentException("Protobuf group nesting exceeds maximum depth")
            }
            when (wireType) {
                WIRE_VARINT -> readRawVarint64()
                WIRE_FIXED64 -> skipExact(8)
                WIRE_LENGTH_DELIMITED -> {
                    val len = readRawVarint32()
                    skipExact(len)
                }
                WIRE_START_GROUP -> {
                    while (hasRemaining()) {
                        val tag = readTag()
                        val wt = tag and 0x7
                        if (wt == WIRE_END_GROUP) break
                        skipField(wt, depth + 1)
                    }
                }
                WIRE_FIXED32 -> skipExact(4)
                else -> throw IllegalArgumentException("Unsupported protobuf wire type: $wireType")
            }
        }

        private fun skipExact(count: Int) {
            if (count < 0 || count > data.size - pos) {
                throw IllegalArgumentException("Truncated protobuf field skip: $count")
            }
            pos += count
        }

        companion object {
            private const val MAX_GROUP_SKIP_DEPTH = 100
        }
    }

    inline fun decodeFields(data: ByteArray, onField: (fieldNumber: Int, wireType: Int, reader: Reader) -> Unit) {
        val reader = Reader(data)
        while (reader.hasRemaining()) {
            val tag = reader.readTag()
            if (tag == 0) break
            val fieldNumber = tag ushr 3
            val wireType = tag and 0x7
            onField(fieldNumber, wireType, reader)
        }
    }
}

// --- Protocol Constants & Enums ---

object GmActionType {
    const val LIST_CONVERSATIONS = 1
    const val LIST_MESSAGES = 2
    const val SEND_MESSAGE = 3
    const val MESSAGE_READ = 10
    const val GET_UPDATES = 16
    const val TYPING_UPDATES = 17
    const val NOTIFY_DITTO_ACTIVITY = 22
    const val DELETE_MESSAGE = 23
    const val IS_BUGLE_DEFAULT = 31
    const val SEND_REACTION = 38
    const val GET_CONVERSATION = 43
    const val CREATE_GAIA_PAIRING_CLIENT_INIT = 44
    const val CREATE_GAIA_PAIRING_CLIENT_FINISHED = 45
    const val UNPAIR_GAIA_PAIRING = 46
    const val CANCEL_GAIA_PAIRING = 47
}

object GmBugleRoute {
    const val GAIA_EVENT = 7
    const val PAIR_EVENT = 14
    const val DATA_EVENT = 19
}

object GmMessageType {
    const val BUGLE_MESSAGE = 2
    const val BUGLE_ANNOTATION = 16
    const val GAIA_2 = 20
}

object GmConversationFolder {
    const val INBOX = 1
    const val ARCHIVE = 2
    const val SPAM_BLOCKED = 5
}

object GmConversationStatus {
    const val ACTIVE = 1
    const val ARCHIVED = 2
    const val DELETED = 3
    const val KEEP_ARCHIVED = 4
    const val SPAM = 5
    const val BLOCKED = 6
}

object GmConversationType {
    const val SMS = 1
    const val RCS = 2
}

object GmReactionAction {
    const val ADD = 1
    const val REMOVE = 2
    const val SWITCH = 3
}

object GmSendMessageStatus {
    const val SUCCESS = 1
    const val FAILURE_2 = 2
    const val FAILURE_3 = 3
    const val FAILURE_4 = 4
}

object Ukey2MessageType {
    const val ALERT = 1
    const val CLIENT_INIT = 2
    const val SERVER_INIT = 3
    const val CLIENT_FINISH = 4
}

object Ukey2HandshakeCipher {
    const val P256_SHA512 = 100
}

object GenericPublicKeyType {
    const val EC_P256 = 1
}

object GaiaFinishErrorCode {
    const val REQUEST_OUT_OF_DATE = 2
    const val REQUEST_NOT_RECEIVED_QUICKLY = 3
    const val WRONG_VERIFICATION_CODE_SELECTED = 5
    const val VERIFICATION_TIMED_OUT = 6
    const val USER_CANCELED_VERIFICATION = 7
    const val USER_DENIED_VERIFICATION_NOT_ME = 27
}

// --- Core & Authentication Messages (Section 3.1) ---

class EmptyArr {
    fun encode(): ByteArray = ByteArray(0)
    override fun equals(other: Any?): Boolean = other is EmptyArr
    override fun hashCode(): Int = 0
    override fun toString(): String = "EmptyArr()"

    companion object {
        fun decode(@Suppress("UNUSED_PARAMETER") data: ByteArray): EmptyArr = EmptyArr()
    }
}

data class ConfigDeviceInfo(
    val email: String = "",
    val zero: String = "",
    val deviceID: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(2, email)
        writeString(3, zero)
        writeString(4, deviceID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ConfigDeviceInfo {
            var email = ""
            var zero = ""
            var deviceID = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> email = r.readString()
                    3 -> zero = r.readString()
                    4 -> deviceID = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return ConfigDeviceInfo(email, zero, deviceID)
        }
    }
}

data class Config(
    val clientVersion: String = "",
    val serverVersion: String = "",
    val deviceInfo: ConfigDeviceInfo? = null,
    val countryCode: String = "",
    val generatedAtMS: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, clientVersion)
        writeString(2, serverVersion)
        deviceInfo?.let { writeMessage(5, it.encode()) }
        writeString(7, countryCode)
        writeInt64(9, generatedAtMS)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Config {
            var clientVersion = ""
            var serverVersion = ""
            var deviceInfo: ConfigDeviceInfo? = null
            var countryCode = ""
            var generatedAtMS = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> clientVersion = r.readString()
                    2 -> serverVersion = r.readString()
                    5 -> deviceInfo = ConfigDeviceInfo.decode(r.readBytes())
                    7 -> countryCode = r.readString()
                    9 -> generatedAtMS = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return Config(clientVersion, serverVersion, deviceInfo, countryCode, generatedAtMS)
        }
    }
}

data class ConfigVersion(
    val year: Int = 2026,
    val month: Int = 9,
    val day: Int = 2,
    val v1: Int = 4,
    val v2: Int = 6,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(3, year)
        writeInt32(4, month)
        writeInt32(5, day)
        writeInt32(7, v1)
        writeInt32(9, v2)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ConfigVersion {
            var year = 0
            var month = 0
            var day = 0
            var v1 = 0
            var v2 = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    3 -> year = r.readInt32()
                    4 -> month = r.readInt32()
                    5 -> day = r.readInt32()
                    7 -> v1 = r.readInt32()
                    9 -> v2 = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return ConfigVersion(year, month, day, v1, v2)
        }
    }
}

data class BrowserDetails(
    val userAgent: String = DEFAULT_USER_AGENT,
    val browserType: Int = 1, // OTHER
    val os: String = "Android",
    val deviceType: Int = 2, // TABLET
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, userAgent)
        writeInt32(2, browserType)
        writeString(3, os)
        writeInt32(6, deviceType)
    }.toByteArray()

    companion object {
        const val DEFAULT_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36"

        fun decode(data: ByteArray): BrowserDetails {
            var userAgent = ""
            var browserType = 0
            var os = ""
            var deviceType = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> userAgent = r.readString()
                    2 -> browserType = r.readInt32()
                    3 -> os = r.readString()
                    6 -> deviceType = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return BrowserDetails(userAgent, browserType, os, deviceType)
        }
    }
}

data class Device(
    val userID: Long = 0L,
    val sourceID: String = "",
    val network: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt64(1, userID)
        writeString(2, sourceID)
        writeString(3, network)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Device {
            var userID = 0L
            var sourceID = ""
            var network = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> userID = r.readInt64()
                    2 -> sourceID = r.readString()
                    3 -> network = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return Device(userID, sourceID, network)
        }
    }
}

data class AuthMessage(
    val requestID: String = "",
    val network: String = "",
    val tachyonAuthToken: ByteArray = ByteArray(0),
    val configVersion: ConfigVersion? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, requestID)
        writeString(3, network)
        writeBytes(6, tachyonAuthToken)
        configVersion?.let { writeMessage(7, it.encode()) }
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is AuthMessage) return false
        return requestID == other.requestID &&
            network == other.network &&
            tachyonAuthToken.contentEquals(other.tachyonAuthToken) &&
            configVersion == other.configVersion
    }

    override fun hashCode(): Int {
        var r = requestID.hashCode()
        r = 31 * r + network.hashCode()
        r = 31 * r + tachyonAuthToken.contentHashCode()
        r = 31 * r + (configVersion?.hashCode() ?: 0)
        return r
    }

    companion object {
        fun decode(data: ByteArray): AuthMessage {
            var requestID = ""
            var network = ""
            var token = ByteArray(0)
            var configVersion: ConfigVersion? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> requestID = r.readString()
                    3 -> network = r.readString()
                    6 -> token = r.readBytes()
                    7 -> configVersion = ConfigVersion.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return AuthMessage(requestID, network, token, configVersion)
        }
    }
}

data class TokenData(
    val tachyonAuthToken: ByteArray = ByteArray(0),
    val ttl: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBytes(1, tachyonAuthToken)
        writeInt64(2, ttl)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is TokenData) return false
        return tachyonAuthToken.contentEquals(other.tachyonAuthToken) && ttl == other.ttl
    }

    override fun hashCode(): Int = 31 * tachyonAuthToken.contentHashCode() + ttl.hashCode()

    companion object {
        fun decode(data: ByteArray): TokenData {
            var token = ByteArray(0)
            var ttl = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> token = r.readBytes()
                    2 -> ttl = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return TokenData(token, ttl)
        }
    }
}

data class ErrorClass(val className: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, className)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ErrorClass {
            var className = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> className = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return ErrorClass(className)
        }
    }
}

data class ErrorResponse(
    val type: Long = 0L,
    val message: String = "",
    val classes: List<ErrorClass> = emptyList(),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt64(1, type)
        writeString(2, message)
        for (c in classes) writeMessage(3, c.encode())
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ErrorResponse {
            var type = 0L
            var message = ""
            val classes = mutableListOf<ErrorClass>()
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> type = r.readInt64()
                    2 -> message = r.readString()
                    3 -> classes.add(ErrorClass.decode(r.readBytes()))
                    else -> r.skipField(wt)
                }
            }
            return ErrorResponse(type, message, classes)
        }
    }
}

data class SignInGaiaDeviceID(
    val unknownInt1: Int = 3,
    val deviceID: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, unknownInt1)
        writeString(2, deviceID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SignInGaiaDeviceID {
            var unknownInt1 = 0
            var deviceID = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> unknownInt1 = r.readInt32()
                    2 -> deviceID = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return SignInGaiaDeviceID(unknownInt1, deviceID)
        }
    }
}

data class SignInGaiaInnerData(
    val spkiPublicKey: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBytes(3, spkiPublicKey)
    }.toByteArray()

    override fun equals(other: Any?): Boolean =
        this === other || (other is SignInGaiaInnerData && spkiPublicKey.contentEquals(other.spkiPublicKey))

    override fun hashCode(): Int = spkiPublicKey.contentHashCode()

    companion object {
        fun decode(data: ByteArray): SignInGaiaInnerData {
            var spki = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    3 -> spki = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return SignInGaiaInnerData(spki)
        }
    }
}

data class SignInGaiaInner(
    val deviceID: SignInGaiaDeviceID? = null,
    val someData: SignInGaiaInnerData? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        deviceID?.let { writeMessage(1, it.encode()) }
        someData?.let { writeMessage(36, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SignInGaiaInner {
            var deviceID: SignInGaiaDeviceID? = null
            var someData: SignInGaiaInnerData? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> deviceID = SignInGaiaDeviceID.decode(r.readBytes())
                    36 -> someData = SignInGaiaInnerData.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return SignInGaiaInner(deviceID, someData)
        }
    }
}

data class SignInGaiaRequest(
    val authMessage: AuthMessage? = null,
    val inner: SignInGaiaInner? = null,
    val unknownInt3: Int = 0,
    val network: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        authMessage?.let { writeMessage(1, it.encode()) }
        inner?.let { writeMessage(2, it.encode()) }
        writeInt32(3, unknownInt3)
        writeString(4, network)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SignInGaiaRequest {
            var authMessage: AuthMessage? = null
            var inner: SignInGaiaInner? = null
            var unknownInt3 = 0
            var network = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> authMessage = AuthMessage.decode(r.readBytes())
                    2 -> inner = SignInGaiaInner.decode(r.readBytes())
                    3 -> unknownInt3 = r.readInt32()
                    4 -> network = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return SignInGaiaRequest(authMessage, inner, unknownInt3, network)
        }
    }
}

data class SignInGaiaHeader(
    val unknownInt2: Long = 0L,
    val unknownTimestamp: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeUInt64(2, unknownInt2)
        writeInt64(4, unknownTimestamp)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SignInGaiaHeader {
            var unknownInt2 = 0L
            var unknownTimestamp = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> unknownInt2 = r.readUInt64()
                    4 -> unknownTimestamp = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return SignInGaiaHeader(unknownInt2, unknownTimestamp)
        }
    }
}

data class DeviceWrapper(val device: Device? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        device?.let { writeMessage(1, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): DeviceWrapper {
            var device: Device? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> device = Device.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return DeviceWrapper(device)
        }
    }
}

data class PrimaryItem(
    val destOrSourceUUID: String = "",
    val deviceKind: Int = 0,
    val languageCode: String = "",
    val unknownBigInt7: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, destOrSourceUUID)
        writeInt32(4, deviceKind)
        writeString(5, languageCode)
        writeUInt64(7, unknownBigInt7)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): PrimaryItem {
            var uuid = ""
            var kind = 0
            var lang = ""
            var bigInt7 = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> uuid = r.readString()
                    4 -> kind = r.readInt32()
                    5 -> lang = r.readString()
                    7 -> bigInt7 = r.readUInt64()
                    else -> r.skipField(wt)
                }
            }
            return PrimaryItem(uuid, kind, lang, bigInt7)
        }
    }
}

data class DeviceMetaItem8(val phoneTimestampId: Long = 0L) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeUInt64(2, phoneTimestampId)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): DeviceMetaItem8 {
            var ts = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> ts = r.readUInt64()
                    else -> r.skipField(wt)
                }
            }
            return DeviceMetaItem8(ts)
        }
    }
}

data class DeviceMetaItem(
    val destOrSourceUUID: String = "",
    val unknownInt3: Int = 0,
    val unknownInt4: Int = 0,
    val lastSeenMicros: Long = 0L,
    val item8: DeviceMetaItem8? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, destOrSourceUUID)
        writeInt32(3, unknownInt3)
        writeInt32(4, unknownInt4)
        writeInt64(7, lastSeenMicros)
        item8?.let { writeMessage(8, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): DeviceMetaItem {
            var uuid = ""
            var u3 = 0
            var u4 = 0
            var lastSeen = 0L
            var item8: DeviceMetaItem8? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> uuid = r.readString()
                    3 -> u3 = r.readInt32()
                    4 -> u4 = r.readInt32()
                    7 -> lastSeen = r.readInt64()
                    8 -> item8 = DeviceMetaItem8.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return DeviceMetaItem(uuid, u3, u4, lastSeen, item8)
        }
    }
}

data class DeviceData(
    val deviceWrapper: DeviceWrapper? = null,
    val unknownItems2: List<PrimaryItem> = emptyList(),
    val unknownItems3: List<DeviceMetaItem> = emptyList(),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        deviceWrapper?.let { writeMessage(1, it.encode()) }
        for (item in unknownItems2) writeMessage(2, item.encode())
        for (item in unknownItems3) writeMessage(3, item.encode())
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): DeviceData {
            var wrapper: DeviceWrapper? = null
            val items2 = mutableListOf<PrimaryItem>()
            val items3 = mutableListOf<DeviceMetaItem>()
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> wrapper = DeviceWrapper.decode(r.readBytes())
                    2 -> items2.add(PrimaryItem.decode(r.readBytes()))
                    3 -> items3.add(DeviceMetaItem.decode(r.readBytes()))
                    else -> r.skipField(wt)
                }
            }
            return DeviceData(wrapper, items2, items3)
        }
    }
}

data class SignInGaiaResponse(
    val header: SignInGaiaHeader? = null,
    val maybeBrowserUUID: String = "",
    val deviceData: DeviceData? = null,
    val tokenData: TokenData? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        header?.let { writeMessage(1, it.encode()) }
        writeString(2, maybeBrowserUUID)
        deviceData?.let { writeMessage(3, it.encode()) }
        tokenData?.let { writeMessage(4, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SignInGaiaResponse {
            var header: SignInGaiaHeader? = null
            var maybeBrowserUUID = ""
            var deviceData: DeviceData? = null
            var tokenData: TokenData? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> header = SignInGaiaHeader.decode(r.readBytes())
                    2 -> maybeBrowserUUID = r.readString()
                    3 -> deviceData = DeviceData.decode(r.readBytes())
                    4 -> tokenData = TokenData.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return SignInGaiaResponse(header, maybeBrowserUUID, deviceData, tokenData)
        }
    }
}

data class RegisterRefreshParams(val empty: EmptyArr = EmptyArr()) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeMessage(9, empty.encode())
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): RegisterRefreshParams {
            WireProto.decodeFields(data) { _, wt, r -> r.skipField(wt) }
            return RegisterRefreshParams()
        }
    }
}

data class RegisterRefreshRequest(
    val messageAuth: AuthMessage? = null,
    val currBrowserDevice: Device? = null,
    val unixTimestampMicros: Long = 0L,
    val signature: ByteArray = ByteArray(0),
    val parameters: RegisterRefreshParams? = RegisterRefreshParams(),
    val messageType: Int = 2,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        messageAuth?.let { writeMessage(1, it.encode()) }
        currBrowserDevice?.let { writeMessage(2, it.encode()) }
        writeInt64(3, unixTimestampMicros)
        writeBytes(4, signature)
        parameters?.let { writeMessage(13, it.encode()) }
        writeInt32(16, messageType)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is RegisterRefreshRequest) return false
        return messageAuth == other.messageAuth &&
            currBrowserDevice == other.currBrowserDevice &&
            unixTimestampMicros == other.unixTimestampMicros &&
            signature.contentEquals(other.signature) &&
            parameters == other.parameters &&
            messageType == other.messageType
    }

    override fun hashCode(): Int {
        var r = messageAuth?.hashCode() ?: 0
        r = 31 * r + (currBrowserDevice?.hashCode() ?: 0)
        r = 31 * r + unixTimestampMicros.hashCode()
        r = 31 * r + signature.contentHashCode()
        r = 31 * r + (parameters?.hashCode() ?: 0)
        r = 31 * r + messageType
        return r
    }

    companion object {
        fun decode(data: ByteArray): RegisterRefreshRequest {
            var auth: AuthMessage? = null
            var dev: Device? = null
            var ts = 0L
            var sig = ByteArray(0)
            var params: RegisterRefreshParams? = null
            var mt = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> auth = AuthMessage.decode(r.readBytes())
                    2 -> dev = Device.decode(r.readBytes())
                    3 -> ts = r.readInt64()
                    4 -> sig = r.readBytes()
                    13 -> params = RegisterRefreshParams.decode(r.readBytes())
                    16 -> mt = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return RegisterRefreshRequest(auth, dev, ts, sig, params, mt)
        }
    }
}

data class RegisterRefreshResponse(val tokenData: TokenData? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        tokenData?.let { writeMessage(2, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): RegisterRefreshResponse {
            var td: TokenData? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> td = TokenData.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return RegisterRefreshResponse(td)
        }
    }
}

data class ECDSAKeys(
    val field1: Long = 2L,
    val spkiPublicKey: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt64(1, field1)
        writeBytes(2, spkiPublicKey)
    }.toByteArray()

    override fun equals(other: Any?): Boolean =
        this === other || (other is ECDSAKeys && field1 == other.field1 && spkiPublicKey.contentEquals(other.spkiPublicKey))

    override fun hashCode(): Int = 31 * field1.hashCode() + spkiPublicKey.contentHashCode()

    companion object {
        fun decode(data: ByteArray): ECDSAKeys {
            var f1 = 0L
            var spki = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> f1 = r.readInt64()
                    2 -> spki = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return ECDSAKeys(f1, spki)
        }
    }
}

data class KeyData(val ecdsaKeys: ECDSAKeys? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        ecdsaKeys?.let { writeMessage(6, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): KeyData {
            var keys: ECDSAKeys? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    6 -> keys = ECDSAKeys.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return KeyData(keys)
        }
    }
}

data class AuthenticationContainer(
    val authMessage: AuthMessage? = null,
    val browserDetails: BrowserDetails? = null,
    val keyData: KeyData? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        authMessage?.let { writeMessage(1, it.encode()) }
        browserDetails?.let { writeMessage(3, it.encode()) }
        keyData?.let { writeMessage(4, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): AuthenticationContainer {
            var auth: AuthMessage? = null
            var browser: BrowserDetails? = null
            var keyData: KeyData? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> auth = AuthMessage.decode(r.readBytes())
                    3 -> browser = BrowserDetails.decode(r.readBytes())
                    4 -> keyData = KeyData.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return AuthenticationContainer(auth, browser, keyData)
        }
    }
}

data class RegisterPhoneRelayResponse(
    val browser: Device? = null,
    val pairingKey: ByteArray = ByteArray(0),
    val validFor: Long = 0L,
    val authKeyData: TokenData? = null,
    val responseID: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        browser?.let { writeMessage(2, it.encode()) }
        writeBytes(3, pairingKey)
        writeInt64(4, validFor)
        authKeyData?.let { writeMessage(5, it.encode()) }
        writeString(6, responseID)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is RegisterPhoneRelayResponse) return false
        return browser == other.browser &&
            pairingKey.contentEquals(other.pairingKey) &&
            validFor == other.validFor &&
            authKeyData == other.authKeyData &&
            responseID == other.responseID
    }

    override fun hashCode(): Int {
        var r = browser?.hashCode() ?: 0
        r = 31 * r + pairingKey.contentHashCode()
        r = 31 * r + validFor.hashCode()
        r = 31 * r + (authKeyData?.hashCode() ?: 0)
        r = 31 * r + responseID.hashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): RegisterPhoneRelayResponse {
            var browser: Device? = null
            var pairingKey = ByteArray(0)
            var validFor = 0L
            var authKeyData: TokenData? = null
            var responseID = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> browser = Device.decode(r.readBytes())
                    3 -> pairingKey = r.readBytes()
                    4 -> validFor = r.readInt64()
                    5 -> authKeyData = TokenData.decode(r.readBytes())
                    6 -> responseID = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return RegisterPhoneRelayResponse(browser, pairingKey, validFor, authKeyData, responseID)
        }
    }
}

data class RefreshPhoneRelayResponse(
    val pairKey: ByteArray = ByteArray(0),
    val validFor: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBytes(2, pairKey)
        writeInt64(3, validFor)
    }.toByteArray()

    override fun equals(other: Any?): Boolean =
        this === other || (other is RefreshPhoneRelayResponse && pairKey.contentEquals(other.pairKey) && validFor == other.validFor)

    override fun hashCode(): Int = 31 * pairKey.contentHashCode() + validFor.hashCode()

    companion object {
        fun decode(data: ByteArray): RefreshPhoneRelayResponse {
            var pairKey = ByteArray(0)
            var validFor = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> pairKey = r.readBytes()
                    3 -> validFor = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return RefreshPhoneRelayResponse(pairKey, validFor)
        }
    }
}

data class URLData(
    val pairingKey: ByteArray = ByteArray(0),
    val aesKey: ByteArray = ByteArray(0),
    val hmacKey: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBytes(1, pairingKey)
        writeBytes(2, aesKey)
        writeBytes(3, hmacKey)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is URLData) return false
        return pairingKey.contentEquals(other.pairingKey) &&
            aesKey.contentEquals(other.aesKey) &&
            hmacKey.contentEquals(other.hmacKey)
    }

    override fun hashCode(): Int {
        var r = pairingKey.contentHashCode()
        r = 31 * r + aesKey.contentHashCode()
        r = 31 * r + hmacKey.contentHashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): URLData {
            var pk = ByteArray(0)
            var aes = ByteArray(0)
            var hmac = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> pk = r.readBytes()
                    2 -> aes = r.readBytes()
                    3 -> hmac = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return URLData(pk, aes, hmac)
        }
    }
}

data class RevokeRelayPairingRequest(
    val authMessage: AuthMessage? = null,
    val browser: Device? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        authMessage?.let { writeMessage(1, it.encode()) }
        browser?.let { writeMessage(2, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): RevokeRelayPairingRequest {
            var auth: AuthMessage? = null
            var browser: Device? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> auth = AuthMessage.decode(r.readBytes())
                    2 -> browser = Device.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return RevokeRelayPairingRequest(auth, browser)
        }
    }
}

data class RevokeGaiaPairingRequest(val pairingAttemptID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, pairingAttemptID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): RevokeGaiaPairingRequest {
            var id = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return RevokeGaiaPairingRequest(id)
        }
    }
}

data class GaiaPairingRequestContainer(
    val pairingAttemptID: String = "",
    val browserDetails: BrowserDetails? = null,
    val startTimestampMs: Long = 0L,
    val data: ByteArray = ByteArray(0),
    val proposedVerificationCodeVersion: Int = 0,
    val proposedKeyDerivationVersion: Int = 0,
    val privateAPIConfirmation: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, pairingAttemptID)
        browserDetails?.let { writeMessage(2, it.encode()) }
        writeInt64(3, startTimestampMs)
        writeBytes(4, data)
        writeInt32(5, proposedVerificationCodeVersion)
        writeInt32(6, proposedKeyDerivationVersion)
        writeString(8, privateAPIConfirmation)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is GaiaPairingRequestContainer) return false
        return pairingAttemptID == other.pairingAttemptID &&
            browserDetails == other.browserDetails &&
            startTimestampMs == other.startTimestampMs &&
            data.contentEquals(other.data) &&
            proposedVerificationCodeVersion == other.proposedVerificationCodeVersion &&
            proposedKeyDerivationVersion == other.proposedKeyDerivationVersion &&
            privateAPIConfirmation == other.privateAPIConfirmation
    }

    override fun hashCode(): Int {
        var r = pairingAttemptID.hashCode()
        r = 31 * r + (browserDetails?.hashCode() ?: 0)
        r = 31 * r + startTimestampMs.hashCode()
        r = 31 * r + data.contentHashCode()
        r = 31 * r + proposedVerificationCodeVersion
        r = 31 * r + proposedKeyDerivationVersion
        r = 31 * r + privateAPIConfirmation.hashCode()
        return r
    }

    companion object {
        fun decode(bytes: ByteArray): GaiaPairingRequestContainer {
            var attemptId = ""
            var browser: BrowserDetails? = null
            var ts = 0L
            var payload = ByteArray(0)
            var pv = 0
            var pk = 0
            var conf = ""
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    1 -> attemptId = r.readString()
                    2 -> browser = BrowserDetails.decode(r.readBytes())
                    3 -> ts = r.readInt64()
                    4 -> payload = r.readBytes()
                    5 -> pv = r.readInt32()
                    6 -> pk = r.readInt32()
                    8 -> conf = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return GaiaPairingRequestContainer(attemptId, browser, ts, payload, pv, pk, conf)
        }
    }
}

data class GaiaPairingResponseContainer(
    val finishErrorType: Int = 0,
    val finishErrorCode: Int = 0,
    val unknownInt3: Int = 0,
    val sessionUUID: String = "",
    val data: ByteArray = ByteArray(0),
    val confirmedVerificationCodeVersion: Int = 0,
    val confirmedKeyDerivationVersion: Int = 0,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, finishErrorType)
        writeInt32(2, finishErrorCode)
        writeInt32(3, unknownInt3)
        writeString(4, sessionUUID)
        writeBytes(5, data)
        writeInt32(6, confirmedVerificationCodeVersion)
        writeInt32(7, confirmedKeyDerivationVersion)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is GaiaPairingResponseContainer) return false
        return finishErrorType == other.finishErrorType &&
            finishErrorCode == other.finishErrorCode &&
            unknownInt3 == other.unknownInt3 &&
            sessionUUID == other.sessionUUID &&
            data.contentEquals(other.data) &&
            confirmedVerificationCodeVersion == other.confirmedVerificationCodeVersion &&
            confirmedKeyDerivationVersion == other.confirmedKeyDerivationVersion
    }

    override fun hashCode(): Int {
        var r = finishErrorType
        r = 31 * r + finishErrorCode
        r = 31 * r + unknownInt3
        r = 31 * r + sessionUUID.hashCode()
        r = 31 * r + data.contentHashCode()
        r = 31 * r + confirmedVerificationCodeVersion
        r = 31 * r + confirmedKeyDerivationVersion
        return r
    }

    companion object {
        fun decode(bytes: ByteArray): GaiaPairingResponseContainer {
            var errType = 0
            var errCode = 0
            var u3 = 0
            var sessionUUID = ""
            var payload = ByteArray(0)
            var cv = 0
            var ck = 0
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    1 -> errType = r.readInt32()
                    2 -> errCode = r.readInt32()
                    3 -> u3 = r.readInt32()
                    4 -> sessionUUID = r.readString()
                    5 -> payload = r.readBytes()
                    6 -> cv = r.readInt32()
                    7 -> ck = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return GaiaPairingResponseContainer(errType, errCode, u3, sessionUUID, payload, cv, ck)
        }
    }
}

// --- UKEY2 Messages (Section 3.2) ---

data class EcP256PublicKey(
    val x: ByteArray = ByteArray(0),
    val y: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBytes(1, x)
        writeBytes(2, y)
    }.toByteArray()

    override fun equals(other: Any?): Boolean =
        this === other || (other is EcP256PublicKey && x.contentEquals(other.x) && y.contentEquals(other.y))

    override fun hashCode(): Int = 31 * x.contentHashCode() + y.contentHashCode()

    companion object {
        fun decode(data: ByteArray): EcP256PublicKey {
            var x = ByteArray(0)
            var y = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> x = r.readBytes()
                    2 -> y = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return EcP256PublicKey(x, y)
        }
    }
}

data class GenericPublicKey(
    val type: Int = GenericPublicKeyType.EC_P256,
    val ecP256PublicKey: EcP256PublicKey? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, type)
        ecP256PublicKey?.let { writeMessage(2, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): GenericPublicKey {
            var type = 0
            var ec: EcP256PublicKey? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> type = r.readInt32()
                    2 -> ec = EcP256PublicKey.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return GenericPublicKey(type, ec)
        }
    }
}

data class CipherCommitment(
    val handshakeCipher: Int = Ukey2HandshakeCipher.P256_SHA512,
    val commitment: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, handshakeCipher)
        writeBytes(2, commitment)
    }.toByteArray()

    override fun equals(other: Any?): Boolean =
        this === other || (other is CipherCommitment && handshakeCipher == other.handshakeCipher && commitment.contentEquals(other.commitment))

    override fun hashCode(): Int = 31 * handshakeCipher + commitment.contentHashCode()

    companion object {
        fun decode(data: ByteArray): CipherCommitment {
            var cipher = 0
            var commit = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> cipher = r.readInt32()
                    2 -> commit = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return CipherCommitment(cipher, commit)
        }
    }
}

data class Ukey2ClientInit(
    val version: Int = 1,
    val random: ByteArray = ByteArray(0),
    val cipherCommitments: List<CipherCommitment> = emptyList(),
    val nextProtocol: String = "AES_256_CBC-HMAC_SHA256",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, version)
        writeBytes(2, random)
        for (c in cipherCommitments) writeMessage(3, c.encode())
        writeString(4, nextProtocol)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is Ukey2ClientInit) return false
        return version == other.version &&
            random.contentEquals(other.random) &&
            cipherCommitments == other.cipherCommitments &&
            nextProtocol == other.nextProtocol
    }

    override fun hashCode(): Int {
        var r = version
        r = 31 * r + random.contentHashCode()
        r = 31 * r + cipherCommitments.hashCode()
        r = 31 * r + nextProtocol.hashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): Ukey2ClientInit {
            var version = 0
            var random = ByteArray(0)
            val commitments = mutableListOf<CipherCommitment>()
            var nextProtocol = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> version = r.readInt32()
                    2 -> random = r.readBytes()
                    3 -> commitments.add(CipherCommitment.decode(r.readBytes()))
                    4 -> nextProtocol = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return Ukey2ClientInit(version, random, commitments, nextProtocol)
        }
    }
}

data class Ukey2ServerInit(
    val version: Int = 0,
    val random: ByteArray = ByteArray(0),
    val handshakeCipher: Int = 0,
    val publicKey: GenericPublicKey? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, version)
        writeBytes(2, random)
        writeInt32(3, handshakeCipher)
        publicKey?.let { writeMessage(4, it.encode()) }
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is Ukey2ServerInit) return false
        return version == other.version &&
            random.contentEquals(other.random) &&
            handshakeCipher == other.handshakeCipher &&
            publicKey == other.publicKey
    }

    override fun hashCode(): Int {
        var r = version
        r = 31 * r + random.contentHashCode()
        r = 31 * r + handshakeCipher
        r = 31 * r + (publicKey?.hashCode() ?: 0)
        return r
    }

    companion object {
        fun decode(data: ByteArray): Ukey2ServerInit {
            var version = 0
            var random = ByteArray(0)
            var cipher = 0
            var pk: GenericPublicKey? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> version = r.readInt32()
                    2 -> random = r.readBytes()
                    3 -> cipher = r.readInt32()
                    4 -> pk = GenericPublicKey.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return Ukey2ServerInit(version, random, cipher, pk)
        }
    }
}

data class Ukey2ClientFinished(val publicKey: GenericPublicKey? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        publicKey?.let { writeMessage(1, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Ukey2ClientFinished {
            var pk: GenericPublicKey? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> pk = GenericPublicKey.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return Ukey2ClientFinished(pk)
        }
    }
}

data class Ukey2Message(
    val messageType: Int = 0,
    val messageData: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, messageType)
        writeBytes(2, messageData)
    }.toByteArray()

    override fun equals(other: Any?): Boolean =
        this === other || (other is Ukey2Message && messageType == other.messageType && messageData.contentEquals(other.messageData))

    override fun hashCode(): Int = 31 * messageType + messageData.contentHashCode()

    companion object {
        fun decode(data: ByteArray): Ukey2Message {
            var mt = 0
            var md = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> mt = r.readInt32()
                    2 -> md = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return Ukey2Message(mt, md)
        }
    }
}

// --- RPC Envelopes & Long-Poll (Section 3.3) ---

data class ReceiveMessagesEmpty2(val inner: EmptyArr = EmptyArr()) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeMessage(2, inner.encode())
    }.toByteArray()
}

data class ReceiveMessagesRequest(
    val auth: AuthMessage? = null,
    val empty2: ReceiveMessagesEmpty2? = ReceiveMessagesEmpty2(),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        auth?.let { writeMessage(1, it.encode()) }
        empty2?.let { writeMessage(4, it.encode()) }
    }.toByteArray()
}

data class StartAckMessage(val count: Int = 0) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, count)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): StartAckMessage {
            var count = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> count = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return StartAckMessage(count)
        }
    }
}

data class IncomingRPCMessage(
    val responseID: String = "",
    val bugleRoute: Int = 0,
    val messageType: Int = 0,
    val mobile: Device? = null,
    val browser: Device? = null,
    val messageData: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, responseID)
        writeInt32(2, bugleRoute)
        writeInt32(5, messageType)
        mobile?.let { writeMessage(8, it.encode()) }
        browser?.let { writeMessage(9, it.encode()) }
        writeBytes(12, messageData)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is IncomingRPCMessage) return false
        return responseID == other.responseID &&
            bugleRoute == other.bugleRoute &&
            messageType == other.messageType &&
            mobile == other.mobile &&
            browser == other.browser &&
            messageData.contentEquals(other.messageData)
    }

    override fun hashCode(): Int {
        var r = responseID.hashCode()
        r = 31 * r + bugleRoute
        r = 31 * r + messageType
        r = 31 * r + (mobile?.hashCode() ?: 0)
        r = 31 * r + (browser?.hashCode() ?: 0)
        r = 31 * r + messageData.contentHashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): IncomingRPCMessage {
            var respId = ""
            var route = 0
            var mt = 0
            var mobile: Device? = null
            var browser: Device? = null
            var md = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> respId = r.readString()
                    2 -> route = r.readInt32()
                    5 -> mt = r.readInt32()
                    8 -> mobile = Device.decode(r.readBytes())
                    9 -> browser = Device.decode(r.readBytes())
                    12 -> md = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return IncomingRPCMessage(respId, route, mt, mobile, browser, md)
        }
    }
}

data class LongPollingPayload(
    val data: IncomingRPCMessage? = null,
    val heartbeat: EmptyArr? = null,
    val ack: StartAckMessage? = null,
    val startRead: EmptyArr? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        data?.let { writeMessage(2, it.encode()) }
        heartbeat?.let { writeMessage(3, it.encode()) }
        ack?.let { writeMessage(4, it.encode()) }
        startRead?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): LongPollingPayload {
            var data: IncomingRPCMessage? = null
            var heartbeat: EmptyArr? = null
            var ack: StartAckMessage? = null
            var startRead: EmptyArr? = null
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    2 -> data = IncomingRPCMessage.decode(r.readBytes())
                    3 -> {
                        r.readBytes()
                        heartbeat = EmptyArr()
                    }
                    4 -> ack = StartAckMessage.decode(r.readBytes())
                    5 -> {
                        r.readBytes()
                        startRead = EmptyArr()
                    }
                    else -> r.skipField(wt)
                }
            }
            return LongPollingPayload(data, heartbeat, ack, startRead)
        }
    }
}

data class RPCMessageData(
    val sessionID: String = "",
    val timestamp: Long = 0L,
    val action: Int = 0,
    val unencryptedData: ByteArray = ByteArray(0),
    val encryptedData: ByteArray = ByteArray(0),
    val encryptedData2: ByteArray = ByteArray(0),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, sessionID)
        writeInt64(3, timestamp)
        writeInt32(4, action)
        writeBytes(5, unencryptedData)
        writeBytes(8, encryptedData)
        writeBytes(11, encryptedData2)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is RPCMessageData) return false
        return sessionID == other.sessionID &&
            timestamp == other.timestamp &&
            action == other.action &&
            unencryptedData.contentEquals(other.unencryptedData) &&
            encryptedData.contentEquals(other.encryptedData) &&
            encryptedData2.contentEquals(other.encryptedData2)
    }

    override fun hashCode(): Int {
        var r = sessionID.hashCode()
        r = 31 * r + timestamp.hashCode()
        r = 31 * r + action
        r = 31 * r + unencryptedData.contentHashCode()
        r = 31 * r + encryptedData.contentHashCode()
        r = 31 * r + encryptedData2.contentHashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): RPCMessageData {
            var sessionID = ""
            var ts = 0L
            var action = 0
            var unenc = ByteArray(0)
            var enc = ByteArray(0)
            var enc2 = ByteArray(0)
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> sessionID = r.readString()
                    3 -> ts = r.readInt64()
                    4 -> action = r.readInt32()
                    5 -> unenc = r.readBytes()
                    8 -> enc = r.readBytes()
                    11 -> enc2 = r.readBytes()
                    else -> r.skipField(wt)
                }
            }
            return RPCMessageData(sessionID, ts, action, unenc, enc, enc2)
        }
    }
}

data class PairedData(
    val mobile: Device? = null,
    val tokenData: TokenData? = null,
    val browser: Device? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        mobile?.let { writeMessage(1, it.encode()) }
        tokenData?.let { writeMessage(2, it.encode()) }
        browser?.let { writeMessage(3, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): PairedData {
            var mobile: Device? = null
            var td: TokenData? = null
            var browser: Device? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> mobile = Device.decode(r.readBytes())
                    2 -> td = TokenData.decode(r.readBytes())
                    3 -> browser = Device.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return PairedData(mobile, td, browser)
        }
    }
}

data class RevokePairData(val revokedDevice: Device? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        revokedDevice?.let { writeMessage(1, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): RevokePairData {
            var dev: Device? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> dev = Device.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return RevokePairData(dev)
        }
    }
}

data class RPCPairData(
    val paired: PairedData? = null,
    val revoked: RevokePairData? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        paired?.let { writeMessage(4, it.encode()) }
        revoked?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): RPCPairData {
            var paired: PairedData? = null
            var revoked: RevokePairData? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    4 -> paired = PairedData.decode(r.readBytes())
                    5 -> revoked = RevokePairData.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return RPCPairData(paired, revoked)
        }
    }
}

data class OutgoingRPCData(
    val requestID: String = "",
    val action: Int = 0,
    val unencryptedProtoData: ByteArray = ByteArray(0),
    val encryptedProtoData: ByteArray = ByteArray(0),
    val sessionID: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, requestID)
        writeInt32(2, action)
        writeBytes(3, unencryptedProtoData)
        writeBytes(5, encryptedProtoData)
        writeString(6, sessionID)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is OutgoingRPCData) return false
        return requestID == other.requestID &&
            action == other.action &&
            unencryptedProtoData.contentEquals(other.unencryptedProtoData) &&
            encryptedProtoData.contentEquals(other.encryptedProtoData) &&
            sessionID == other.sessionID
    }

    override fun hashCode(): Int {
        var r = requestID.hashCode()
        r = 31 * r + action
        r = 31 * r + unencryptedProtoData.contentHashCode()
        r = 31 * r + encryptedProtoData.contentHashCode()
        r = 31 * r + sessionID.hashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): OutgoingRPCData {
            var reqId = ""
            var action = 0
            var unenc = ByteArray(0)
            var enc = ByteArray(0)
            var sid = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> reqId = r.readString()
                    2 -> action = r.readInt32()
                    3 -> unenc = r.readBytes()
                    5 -> enc = r.readBytes()
                    6 -> sid = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return OutgoingRPCData(reqId, action, unenc, enc, sid)
        }
    }
}

data class OutgoingRPCType(
    val emptyArr: EmptyArr = EmptyArr(),
    val messageType: Int = GmMessageType.BUGLE_MESSAGE,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeMessage(1, emptyArr.encode())
        writeInt32(2, messageType)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): OutgoingRPCType {
            var mt = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> mt = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return OutgoingRPCType(EmptyArr(), mt)
        }
    }
}

data class OutgoingRPCInnerData(
    val requestID: String = "",
    val bugleRoute: Int = GmBugleRoute.DATA_EVENT,
    val messageData: ByteArray = ByteArray(0),
    val type: OutgoingRPCType? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, requestID)
        writeInt32(2, bugleRoute)
        writeBytes(12, messageData)
        type?.let { writeMessage(23, it.encode()) }
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is OutgoingRPCInnerData) return false
        return requestID == other.requestID &&
            bugleRoute == other.bugleRoute &&
            messageData.contentEquals(other.messageData) &&
            type == other.type
    }

    override fun hashCode(): Int {
        var r = requestID.hashCode()
        r = 31 * r + bugleRoute
        r = 31 * r + messageData.contentHashCode()
        r = 31 * r + (type?.hashCode() ?: 0)
        return r
    }

    companion object {
        fun decode(data: ByteArray): OutgoingRPCInnerData {
            var reqId = ""
            var route = 0
            var md = ByteArray(0)
            var type: OutgoingRPCType? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> reqId = r.readString()
                    2 -> route = r.readInt32()
                    12 -> md = r.readBytes()
                    23 -> type = OutgoingRPCType.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return OutgoingRPCInnerData(reqId, route, md, type)
        }
    }
}

data class OutgoingRPCAuth(
    val requestID: String = "",
    val tachyonAuthToken: ByteArray = ByteArray(0),
    val configVersion: ConfigVersion? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, requestID)
        writeBytes(6, tachyonAuthToken)
        configVersion?.let { writeMessage(7, it.encode()) }
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is OutgoingRPCAuth) return false
        return requestID == other.requestID &&
            tachyonAuthToken.contentEquals(other.tachyonAuthToken) &&
            configVersion == other.configVersion
    }

    override fun hashCode(): Int {
        var r = requestID.hashCode()
        r = 31 * r + tachyonAuthToken.contentHashCode()
        r = 31 * r + (configVersion?.hashCode() ?: 0)
        return r
    }

    companion object {
        fun decode(data: ByteArray): OutgoingRPCAuth {
            var reqId = ""
            var token = ByteArray(0)
            var cv: ConfigVersion? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> reqId = r.readString()
                    6 -> token = r.readBytes()
                    7 -> cv = ConfigVersion.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return OutgoingRPCAuth(reqId, token, cv)
        }
    }
}

data class OutgoingRPCMessage(
    val mobile: Device? = null,
    val data: OutgoingRPCInnerData? = null,
    val auth: OutgoingRPCAuth? = null,
    val ttl: Long = 0L,
    val destRegistrationIDs: List<String> = emptyList(),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        mobile?.let { writeMessage(1, it.encode()) }
        data?.let { writeMessage(2, it.encode()) }
        auth?.let { writeMessage(3, it.encode()) }
        writeInt64(5, ttl)
        for (id in destRegistrationIDs) writeString(9, id)
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): OutgoingRPCMessage {
            var mobile: Device? = null
            var data: OutgoingRPCInnerData? = null
            var auth: OutgoingRPCAuth? = null
            var ttl = 0L
            val destIds = mutableListOf<String>()
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    1 -> mobile = Device.decode(r.readBytes())
                    2 -> data = OutgoingRPCInnerData.decode(r.readBytes())
                    3 -> auth = OutgoingRPCAuth.decode(r.readBytes())
                    5 -> ttl = r.readInt64()
                    9 -> destIds.add(r.readString())
                    else -> r.skipField(wt)
                }
            }
            return OutgoingRPCMessage(mobile, data, auth, ttl, destIds)
        }
    }
}

data class AckEntry(
    val requestID: String = "",
    val device: Device? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, requestID)
        device?.let { writeMessage(2, it.encode()) }
    }.toByteArray()
}

data class AckMessageRequest(
    val authData: AuthMessage? = null,
    val emptyArr: EmptyArr = EmptyArr(),
    val acks: List<AckEntry> = emptyList(),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        authData?.let { writeMessage(1, it.encode()) }
        writeMessage(2, emptyArr.encode())
        for (ack in acks) writeMessage(4, ack.encode())
    }.toByteArray()
}

// --- Action Payloads (Section 3.4) ---

data class NotifyDittoActivityRequest(val success: Boolean = true) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBool(2, success)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): NotifyDittoActivityRequest {
            var success = false
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> success = r.readBool()
                    else -> r.skipField(wt)
                }
            }
            return NotifyDittoActivityRequest(success)
        }
    }
}

data class Cursor(
    val lastItemID: String = "",
    val lastItemTimestamp: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, lastItemID)
        writeInt64(2, lastItemTimestamp)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Cursor {
            var id = ""
            var ts = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    2 -> ts = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return Cursor(id, ts)
        }
    }
}

data class SIMPayload(
    val two: Int = 2,
    val simNumber: Int = 0,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, two)
        writeInt32(2, simNumber)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SIMPayload {
            var two = 0
            var simNumber = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> two = r.readInt32()
                    2 -> simNumber = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return SIMPayload(two, simNumber)
        }
    }
}

data class SIMData(
    val simPayload: SIMPayload? = null,
    val formattedPhoneNumber: String = "",
    val internationalPhoneNumber: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        simPayload?.let { writeMessage(1, it.encode()) }
        writeString(6, formattedPhoneNumber)
        writeString(7, internationalPhoneNumber)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SIMData {
            var sp: SIMPayload? = null
            var fmt = ""
            var intl = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> sp = SIMPayload.decode(r.readBytes())
                    6 -> fmt = r.readString()
                    7 -> intl = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return SIMData(sp, fmt, intl)
        }
    }
}

data class SIMCard(val simData: SIMData? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        simData?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SIMCard {
            var sd: SIMData? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    5 -> sd = SIMData.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return SIMCard(sd)
        }
    }
}

data class LatestMessage(
    val displayContent: String = "",
    val fromMe: Long = 0L,
    val displayName: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, displayContent)
        writeInt64(2, fromMe)
        writeString(4, displayName)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): LatestMessage {
            var dc = ""
            var fm = 0L
            var dn = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> dc = r.readString()
                    2 -> fm = r.readInt64()
                    4 -> dn = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return LatestMessage(dc, fm, dn)
        }
    }
}

data class SomeKindOfGroupID(val conversationID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, conversationID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SomeKindOfGroupID {
            var id = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return SomeKindOfGroupID(id)
        }
    }
}

data class AnotherMessageID(val messageID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, messageID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): AnotherMessageID {
            var id = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return AnotherMessageID(id)
        }
    }
}

data class ParticipantSmallInfo(
    val type: Int = 0,
    val number: String = "",
    val participantID: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, type)
        writeString(2, number)
        writeString(3, participantID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ParticipantSmallInfo {
            var type = 0
            var number = ""
            var pid = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> type = r.readInt32()
                    2 -> number = r.readString()
                    3 -> pid = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return ParticipantSmallInfo(type, number, pid)
        }
    }
}

data class Participant(
    val id: ParticipantSmallInfo? = null,
    val firstName: String = "",
    val fullName: String = "",
    val isMe: Boolean = false,
    val simPayload: SIMPayload? = null,
    val formattedNumber: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        id?.let { writeMessage(1, it.encode()) }
        writeString(2, firstName)
        writeString(3, fullName)
        writeBool(6, isMe)
        simPayload?.let { writeMessage(7, it.encode()) }
        writeString(15, formattedNumber)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Participant {
            var id: ParticipantSmallInfo? = null
            var fn = ""
            var full = ""
            var isMe = false
            var sp: SIMPayload? = null
            var fmt = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = ParticipantSmallInfo.decode(r.readBytes())
                    2 -> fn = r.readString()
                    3 -> full = r.readString()
                    6 -> isMe = r.readBool()
                    7 -> sp = SIMPayload.decode(r.readBytes())
                    15 -> fmt = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return Participant(id, fn, full, isMe, sp, fmt)
        }
    }
}

data class Conversation(
    val conversationID: String = "",
    val name: String = "",
    val latestMessage: LatestMessage? = null,
    val lastMessageTimestamp: Long = 0L,
    val unread: Boolean = false,
    val isGroupChat: Boolean = false,
    val defaultOutgoingID: String = "",
    val status: Int = GmConversationStatus.ACTIVE,
    val readOnly: Boolean = false,
    val latestMessageID: String = "",
    val participants: List<Participant> = emptyList(),
    val otherParticipants: List<String> = emptyList(),
    val type: Int = GmConversationType.SMS,
    val someKindOfGroupID: SomeKindOfGroupID? = null,
    val simCard: SIMCard? = null,
    val groupAvatarURL: String = "",
    val latestMessageAnotherID: AnotherMessageID? = null,
) {
    val resolvedConversationID: String
        get() = conversationID.ifEmpty { someKindOfGroupID?.conversationID.orEmpty() }

    val resolvedLatestMessageID: String
        get() = latestMessageID.ifEmpty { latestMessageAnotherID?.messageID.orEmpty() }

    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, conversationID)
        writeString(2, name)
        latestMessage?.let { writeMessage(4, it.encode()) }
        writeInt64(5, lastMessageTimestamp)
        writeBool(6, unread)
        writeBool(10, isGroupChat)
        writeString(11, defaultOutgoingID)
        writeInt32(12, status)
        writeBool(13, readOnly)
        writeString(17, latestMessageID)
        for (p in participants) writeMessage(20, p.encode())
        for (op in otherParticipants) writeString(21, op)
        writeInt32(22, type)
        someKindOfGroupID?.let { writeMessage(31, it.encode()) }
        simCard?.let { writeMessage(32, it.encode()) }
        writeString(34, groupAvatarURL)
        latestMessageAnotherID?.let { writeMessage(35, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Conversation {
            var convId = ""
            var name = ""
            var lm: LatestMessage? = null
            var ts = 0L
            var unread = false
            var isGroup = false
            var defOut = ""
            var status = 0
            var readOnly = false
            var latestMsgId = ""
            val participants = mutableListOf<Participant>()
            val otherParticipants = mutableListOf<String>()
            var type = 0
            var groupId: SomeKindOfGroupID? = null
            var simCard: SIMCard? = null
            var avatarUrl = ""
            var anotherMsgId: AnotherMessageID? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> convId = r.readString()
                    2 -> name = r.readString()
                    4 -> lm = LatestMessage.decode(r.readBytes())
                    5 -> ts = r.readInt64()
                    6 -> unread = r.readBool()
                    10 -> isGroup = r.readBool()
                    11 -> defOut = r.readString()
                    12 -> status = r.readInt32()
                    13 -> readOnly = r.readBool()
                    17 -> latestMsgId = r.readString()
                    20 -> participants.add(Participant.decode(r.readBytes()))
                    21 -> otherParticipants.add(r.readString())
                    22 -> type = r.readInt32()
                    31 -> groupId = SomeKindOfGroupID.decode(r.readBytes())
                    32 -> simCard = SIMCard.decode(r.readBytes())
                    34 -> avatarUrl = r.readString()
                    35 -> anotherMsgId = AnotherMessageID.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return Conversation(
                conversationID = convId,
                name = name,
                latestMessage = lm,
                lastMessageTimestamp = ts,
                unread = unread,
                isGroupChat = isGroup,
                defaultOutgoingID = defOut,
                status = status,
                readOnly = readOnly,
                latestMessageID = latestMsgId,
                participants = participants,
                otherParticipants = otherParticipants,
                type = type,
                someKindOfGroupID = groupId,
                simCard = simCard,
                groupAvatarURL = avatarUrl,
                latestMessageAnotherID = anotherMsgId,
            )
        }
    }
}

data class MessageContent(val content: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, content)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): MessageContent {
            var content = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> content = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return MessageContent(content)
        }
    }
}

data class Dimensions(
    val width: Long = 0L,
    val height: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt64(1, width)
        writeInt64(2, height)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Dimensions {
            var w = 0L
            var h = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> w = r.readInt64()
                    2 -> h = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return Dimensions(w, h)
        }
    }
}

data class MediaContent(
    val format: Int = 0,
    val mediaID: String = "",
    val mediaName: String = "",
    val size: Long = 0L,
    val dimensions: Dimensions? = null,
    val mediaData: ByteArray = ByteArray(0),
    val thumbnailMediaID: String = "",
    val decryptionKey: ByteArray = ByteArray(0),
    val thumbnailDecryptionKey: ByteArray = ByteArray(0),
    val mimeType: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(1, format)
        writeString(2, mediaID)
        writeString(4, mediaName)
        writeInt64(5, size)
        dimensions?.let { writeMessage(6, it.encode()) }
        writeBytes(7, mediaData)
        writeString(9, thumbnailMediaID)
        writeBytes(11, decryptionKey)
        writeBytes(12, thumbnailDecryptionKey)
        writeString(14, mimeType)
    }.toByteArray()

    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is MediaContent) return false
        return format == other.format &&
            mediaID == other.mediaID &&
            mediaName == other.mediaName &&
            size == other.size &&
            dimensions == other.dimensions &&
            mediaData.contentEquals(other.mediaData) &&
            thumbnailMediaID == other.thumbnailMediaID &&
            decryptionKey.contentEquals(other.decryptionKey) &&
            thumbnailDecryptionKey.contentEquals(other.thumbnailDecryptionKey) &&
            mimeType == other.mimeType
    }

    override fun hashCode(): Int {
        var r = format
        r = 31 * r + mediaID.hashCode()
        r = 31 * r + mediaName.hashCode()
        r = 31 * r + size.hashCode()
        r = 31 * r + (dimensions?.hashCode() ?: 0)
        r = 31 * r + mediaData.contentHashCode()
        r = 31 * r + thumbnailMediaID.hashCode()
        r = 31 * r + decryptionKey.contentHashCode()
        r = 31 * r + thumbnailDecryptionKey.contentHashCode()
        r = 31 * r + mimeType.hashCode()
        return r
    }

    companion object {
        fun decode(data: ByteArray): MediaContent {
            var format = 0
            var mediaID = ""
            var mediaName = ""
            var size = 0L
            var dims: Dimensions? = null
            var mediaData = ByteArray(0)
            var thumbId = ""
            var decKey = ByteArray(0)
            var thumbKey = ByteArray(0)
            var mime = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> format = r.readInt32()
                    2 -> mediaID = r.readString()
                    4 -> mediaName = r.readString()
                    5 -> size = r.readInt64()
                    6 -> dims = Dimensions.decode(r.readBytes())
                    7 -> mediaData = r.readBytes()
                    9 -> thumbId = r.readString()
                    11 -> decKey = r.readBytes()
                    12 -> thumbKey = r.readBytes()
                    14 -> mime = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return MediaContent(format, mediaID, mediaName, size, dims, mediaData, thumbId, decKey, thumbKey, mime)
        }
    }
}

data class LocationContent(
    val mediaContent: MediaContent? = null,
    val messageContent: MessageContent? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        mediaContent?.let { writeMessage(1, it.encode()) }
        messageContent?.let { writeMessage(2, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): LocationContent {
            var media: MediaContent? = null
            var msg: MessageContent? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> media = MediaContent.decode(r.readBytes())
                    2 -> msg = MessageContent.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return LocationContent(media, msg)
        }
    }
}

data class MessageInfo(
    val actionMessageID: String = "",
    val messageContent: MessageContent? = null,
    val mediaContent: MediaContent? = null,
    val locationContent: LocationContent? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, actionMessageID)
        messageContent?.let { writeMessage(2, it.encode()) }
        mediaContent?.let { writeMessage(3, it.encode()) }
        locationContent?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): MessageInfo {
            var actionId = ""
            var msg: MessageContent? = null
            var media: MediaContent? = null
            var loc: LocationContent? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> actionId = r.readString()
                    2 -> msg = MessageContent.decode(r.readBytes())
                    3 -> media = MediaContent.decode(r.readBytes())
                    5 -> loc = LocationContent.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return MessageInfo(actionId, msg, media, loc)
        }
    }
}

data class MessageStatus(val status: Int = 0) {
    val isOutgoing: Boolean get() = status in 1..27
    val isIncoming: Boolean get() = status in 100..118
    val isTombstone: Boolean get() = status in 200..279
    val isDeleted: Boolean get() = status == 300

    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(2, status)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): MessageStatus {
            var s = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> s = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return MessageStatus(s)
        }
    }
}

data class ReactionData(
    val unicode: String = "",
    val type: Int = 0,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, unicode)
        writeInt32(2, type)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ReactionData {
            var u = ""
            var t = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> u = r.readString()
                    2 -> t = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return ReactionData(u, t)
        }
    }
}

data class ReactionEntry(
    val data: ReactionData? = null,
    val participantIDs: List<String> = emptyList(),
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        data?.let { writeMessage(1, it.encode()) }
        for (p in participantIDs) writeString(2, p)
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): ReactionEntry {
            var data: ReactionData? = null
            val pids = mutableListOf<String>()
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    1 -> data = ReactionData.decode(r.readBytes())
                    2 -> pids.add(r.readString())
                    else -> r.skipField(wt)
                }
            }
            return ReactionEntry(data, pids)
        }
    }
}

data class ReplyMessage(val messageID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, messageID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ReplyMessage {
            var id = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return ReplyMessage(id)
        }
    }
}

data class Message(
    val messageID: String = "",
    val messageStatus: MessageStatus? = null,
    val timestamp: Long = 0L,
    val conversationID: String = "",
    val participantID: String = "",
    val messageInfo: List<MessageInfo> = emptyList(),
    val tmpID: String = "",
    val subject: String = "",
    val reactions: List<ReactionEntry> = emptyList(),
    val replyMessage: ReplyMessage? = null,
    val someKindOfGroupID: SomeKindOfGroupID? = null,
    val anotherMessageID: AnotherMessageID? = null,
    val senderParticipant: Participant? = null,
) {
    val resolvedMessageID: String
        get() = messageID.ifEmpty { anotherMessageID?.messageID.orEmpty() }

    val resolvedConversationID: String
        get() = conversationID.ifEmpty { someKindOfGroupID?.conversationID.orEmpty() }

    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, messageID)
        messageStatus?.let { writeMessage(4, it.encode()) }
        writeInt64(5, timestamp)
        writeString(7, conversationID)
        writeString(9, participantID)
        for (mi in messageInfo) writeMessage(10, mi.encode())
        writeString(12, tmpID)
        writeString(14, subject)
        for (rx in reactions) writeMessage(19, rx.encode())
        replyMessage?.let { writeMessage(21, it.encode()) }
        someKindOfGroupID?.let { writeMessage(23, it.encode()) }
        anotherMessageID?.let { writeMessage(24, it.encode()) }
        senderParticipant?.let { writeMessage(25, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): Message {
            var msgId = ""
            var status: MessageStatus? = null
            var ts = 0L
            var convId = ""
            var partId = ""
            val infos = mutableListOf<MessageInfo>()
            var tmpId = ""
            var subject = ""
            val reactions = mutableListOf<ReactionEntry>()
            var reply: ReplyMessage? = null
            var groupId: SomeKindOfGroupID? = null
            var anotherId: AnotherMessageID? = null
            var sender: Participant? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> msgId = r.readString()
                    4 -> status = MessageStatus.decode(r.readBytes())
                    5 -> ts = r.readInt64()
                    7 -> convId = r.readString()
                    9 -> partId = r.readString()
                    10 -> infos.add(MessageInfo.decode(r.readBytes()))
                    12 -> tmpId = r.readString()
                    14 -> subject = r.readString()
                    19 -> reactions.add(ReactionEntry.decode(r.readBytes()))
                    21 -> reply = ReplyMessage.decode(r.readBytes())
                    23 -> groupId = SomeKindOfGroupID.decode(r.readBytes())
                    24 -> anotherId = AnotherMessageID.decode(r.readBytes())
                    25 -> sender = Participant.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return Message(
                messageID = msgId,
                messageStatus = status,
                timestamp = ts,
                conversationID = convId,
                participantID = partId,
                messageInfo = infos,
                tmpID = tmpId,
                subject = subject,
                reactions = reactions,
                replyMessage = reply,
                someKindOfGroupID = groupId,
                anotherMessageID = anotherId,
                senderParticipant = sender,
            )
        }
    }
}

data class ListConversationsRequest(
    val count: Long = 50L,
    val folder: Int = GmConversationFolder.INBOX,
    val cursor: Cursor? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt64(2, count)
        writeInt32(4, folder)
        cursor?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ListConversationsRequest {
            var count = 0L
            var folder = 0
            var cursor: Cursor? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> count = r.readInt64()
                    4 -> folder = r.readInt32()
                    5 -> cursor = Cursor.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return ListConversationsRequest(count, folder, cursor)
        }
    }
}

data class ListConversationsResponse(
    val conversations: List<Conversation> = emptyList(),
    val cursor: Cursor? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        for (c in conversations) writeMessage(2, c.encode())
        cursor?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ListConversationsResponse {
            val convs = mutableListOf<Conversation>()
            var cursor: Cursor? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> convs.add(Conversation.decode(r.readBytes()))
                    5 -> cursor = Cursor.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return ListConversationsResponse(convs, cursor)
        }
    }
}

data class GetConversationRequest(val conversationID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, conversationID)
    }.toByteArray()
}

data class GetConversationResponse(val conversation: Conversation? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        conversation?.let { writeMessage(1, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): GetConversationResponse {
            var conv: Conversation? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> conv = Conversation.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return GetConversationResponse(conv)
        }
    }
}

data class ListMessagesRequest(
    val conversationID: String = "",
    val count: Long = 50L,
    val cursor: Cursor? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(2, conversationID)
        writeInt64(3, count)
        cursor?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ListMessagesRequest {
            var convId = ""
            var count = 0L
            var cursor: Cursor? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> convId = r.readString()
                    3 -> count = r.readInt64()
                    5 -> cursor = Cursor.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return ListMessagesRequest(convId, count, cursor)
        }
    }
}

data class ListMessagesResponse(
    val messages: List<Message> = emptyList(),
    val totalMessages: Long = 0L,
    val cursor: Cursor? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        for (m in messages) writeMessage(2, m.encode())
        writeInt64(4, totalMessages)
        cursor?.let { writeMessage(5, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ListMessagesResponse {
            val msgs = mutableListOf<Message>()
            var total = 0L
            var cursor: Cursor? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> msgs.add(Message.decode(r.readBytes()))
                    4 -> total = r.readInt64()
                    5 -> cursor = Cursor.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return ListMessagesResponse(msgs, total, cursor)
        }
    }
}

data class MessagePayloadContent(val messageContent: MessageContent? = null) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        messageContent?.let { writeMessage(1, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): MessagePayloadContent {
            var mc: MessageContent? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> mc = MessageContent.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return MessagePayloadContent(mc)
        }
    }
}

data class MessagePayload(
    val tmpID: String = "",
    val messagePayloadContent: MessagePayloadContent? = null,
    val conversationID: String = "",
    val participantID: String = "",
    val messageInfo: List<MessageInfo> = emptyList(),
    val tmpID2: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, tmpID)
        messagePayloadContent?.let { writeMessage(6, it.encode()) }
        writeString(7, conversationID)
        writeString(9, participantID)
        for (mi in messageInfo) writeMessage(10, mi.encode())
        writeString(12, tmpID2)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): MessagePayload {
            var tmpId = ""
            var content: MessagePayloadContent? = null
            var convId = ""
            var partId = ""
            val infos = mutableListOf<MessageInfo>()
            var tmpId2 = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> tmpId = r.readString()
                    6 -> content = MessagePayloadContent.decode(r.readBytes())
                    7 -> convId = r.readString()
                    9 -> partId = r.readString()
                    10 -> infos.add(MessageInfo.decode(r.readBytes()))
                    12 -> tmpId2 = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return MessagePayload(tmpId, content, convId, partId, infos, tmpId2)
        }
    }
}

data class ReplyPayload(val messageID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, messageID)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): ReplyPayload {
            var id = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return ReplyPayload(id)
        }
    }
}

data class SendMessageRequest(
    val conversationID: String = "",
    val messagePayload: MessagePayload? = null,
    val simPayload: SIMPayload? = null,
    val tmpID: String = "",
    val forceRCS: Boolean = false,
    val reply: ReplyPayload? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(2, conversationID)
        messagePayload?.let { writeMessage(3, it.encode()) }
        simPayload?.let { writeMessage(4, it.encode()) }
        writeString(5, tmpID)
        writeBool(6, forceRCS)
        reply?.let { writeMessage(8, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SendMessageRequest {
            var convId = ""
            var payload: MessagePayload? = null
            var sp: SIMPayload? = null
            var tmpId = ""
            var forceRcs = false
            var reply: ReplyPayload? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> convId = r.readString()
                    3 -> payload = MessagePayload.decode(r.readBytes())
                    4 -> sp = SIMPayload.decode(r.readBytes())
                    5 -> tmpId = r.readString()
                    6 -> forceRcs = r.readBool()
                    8 -> reply = ReplyPayload.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return SendMessageRequest(convId, payload, sp, tmpId, forceRcs, reply)
        }
    }
}

data class SendMessageResponse(val status: Int = 0) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(3, status)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SendMessageResponse {
            var status = 0
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    3 -> status = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return SendMessageResponse(status)
        }
    }
}

data class SendReactionRequest(
    val messageID: String = "",
    val reactionData: ReactionData? = null,
    val action: Int = GmReactionAction.ADD,
    val simPayload: SIMPayload? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, messageID)
        reactionData?.let { writeMessage(2, it.encode()) }
        writeInt32(3, action)
        simPayload?.let { writeMessage(4, it.encode()) }
    }.toByteArray()
}

data class SendReactionResponse(val success: Boolean = false) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBool(1, success)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): SendReactionResponse {
            var ok = false
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> ok = r.readBool()
                    else -> r.skipField(wt)
                }
            }
            return SendReactionResponse(ok)
        }
    }
}

data class DeleteMessageRequest(val messageID: String = "") {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(2, messageID)
    }.toByteArray()
}

data class DeleteMessageResponse(val success: Boolean = false) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeBool(2, success)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): DeleteMessageResponse {
            var ok = false
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    2 -> ok = r.readBool()
                    else -> r.skipField(wt)
                }
            }
            return DeleteMessageResponse(ok)
        }
    }
}

data class MessageReadRequest(
    val conversationID: String = "",
    val messageID: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(2, conversationID)
        writeString(3, messageID)
    }.toByteArray()
}

data class TypingUpdateData(
    val conversationID: String = "",
    val typing: Boolean = false,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, conversationID)
        writeBool(3, typing)
    }.toByteArray()
}

data class TypingUpdateRequest(
    val data: TypingUpdateData? = null,
    val simPayload: SIMPayload? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        data?.let { writeMessage(2, it.encode()) }
        simPayload?.let { writeMessage(3, it.encode()) }
    }.toByteArray()
}

data class ConversationEvent(val data: List<Conversation> = emptyList()) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        for (c in data) writeMessage(2, c.encode())
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): ConversationEvent {
            val list = mutableListOf<Conversation>()
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    2 -> list.add(Conversation.decode(r.readBytes()))
                    else -> r.skipField(wt)
                }
            }
            return ConversationEvent(list)
        }
    }
}

data class MessageEvent(val data: List<Message> = emptyList()) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        for (m in data) writeMessage(2, m.encode())
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): MessageEvent {
            val list = mutableListOf<Message>()
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    2 -> list.add(Message.decode(r.readBytes()))
                    else -> r.skipField(wt)
                }
            }
            return MessageEvent(list)
        }
    }
}

data class UserAlertEvent(val alertType: Int = 0) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt32(2, alertType)
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): UserAlertEvent {
            var t = 0
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    2 -> t = r.readInt32()
                    else -> r.skipField(wt)
                }
            }
            return UserAlertEvent(t)
        }
    }
}

data class UpdateEvents(
    val conversationEvent: ConversationEvent? = null,
    val messageEvent: MessageEvent? = null,
    val hasSettings: Boolean = false,
    val userAlertEvent: UserAlertEvent? = null,
    val hasBrowserPresenceCheck: Boolean = false,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        conversationEvent?.let { writeMessage(2, it.encode()) }
        messageEvent?.let { writeMessage(3, it.encode()) }
        if (hasSettings) writeMessage(5, ByteArray(0))
        userAlertEvent?.let { writeMessage(6, it.encode()) }
        if (hasBrowserPresenceCheck) writeMessage(7, ByteArray(0))
    }.toByteArray()

    companion object {
        fun decode(bytes: ByteArray): UpdateEvents {
            var ce: ConversationEvent? = null
            var me: MessageEvent? = null
            var hasSettings = false
            var alert: UserAlertEvent? = null
            var hasPresence = false
            WireProto.decodeFields(bytes) { f, wt, r ->
                when (f) {
                    2 -> ce = ConversationEvent.decode(r.readBytes())
                    3 -> me = MessageEvent.decode(r.readBytes())
                    5 -> {
                        r.readBytes()
                        hasSettings = true
                    }
                    6 -> alert = UserAlertEvent.decode(r.readBytes())
                    7 -> {
                        r.readBytes()
                        hasPresence = true
                    }
                    else -> r.skipField(wt)
                }
            }
            return UpdateEvents(ce, me, hasSettings, alert, hasPresence)
        }
    }
}

data class StartMediaUploadRequest(
    val attachmentType: Long = 1L,
    val authData: AuthMessage? = null,
    val mobile: Device? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeInt64(1, attachmentType)
        authData?.let { writeMessage(2, it.encode()) }
        mobile?.let { writeMessage(3, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): StartMediaUploadRequest {
            var at = 0L
            var auth: AuthMessage? = null
            var mobile: Device? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> at = r.readInt64()
                    2 -> auth = AuthMessage.decode(r.readBytes())
                    3 -> mobile = Device.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return StartMediaUploadRequest(at, auth, mobile)
        }
    }
}

data class UploadedMedia(
    val mediaID: String = "",
    val mediaNumber: Long = 0L,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, mediaID)
        writeInt64(2, mediaNumber)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): UploadedMedia {
            var id = ""
            var num = 0L
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    2 -> num = r.readInt64()
                    else -> r.skipField(wt)
                }
            }
            return UploadedMedia(id, num)
        }
    }
}

data class UploadMediaResponse(
    val media: UploadedMedia? = null,
    val message: String = "",
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        media?.let { writeMessage(1, it.encode()) }
        writeString(2, message)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): UploadMediaResponse {
            var media: UploadedMedia? = null
            var msg = ""
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> media = UploadedMedia.decode(r.readBytes())
                    2 -> msg = r.readString()
                    else -> r.skipField(wt)
                }
            }
            return UploadMediaResponse(media, msg)
        }
    }
}

data class AttachmentInfo(
    val attachmentID: String = "",
    val encrypted: Boolean = true,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        writeString(1, attachmentID)
        writeBool(2, encrypted)
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): AttachmentInfo {
            var id = ""
            var enc = false
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> id = r.readString()
                    2 -> enc = r.readBool()
                    else -> r.skipField(wt)
                }
            }
            return AttachmentInfo(id, enc)
        }
    }
}

data class DownloadAttachmentRequest(
    val info: AttachmentInfo? = null,
    val authData: AuthMessage? = null,
) {
    fun encode(): ByteArray = WireProto.Writer().apply {
        info?.let { writeMessage(1, it.encode()) }
        authData?.let { writeMessage(2, it.encode()) }
    }.toByteArray()

    companion object {
        fun decode(data: ByteArray): DownloadAttachmentRequest {
            var info: AttachmentInfo? = null
            var auth: AuthMessage? = null
            WireProto.decodeFields(data) { f, wt, r ->
                when (f) {
                    1 -> info = AttachmentInfo.decode(r.readBytes())
                    2 -> auth = AuthMessage.decode(r.readBytes())
                    else -> r.skipField(wt)
                }
            }
            return DownloadAttachmentRequest(info, auth)
        }
    }
}

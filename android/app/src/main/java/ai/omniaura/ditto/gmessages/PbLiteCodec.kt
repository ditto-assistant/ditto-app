package ai.omniaura.ditto.gmessages

import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.Base64

/**
 * Clean-room serializer & deserializer for Google's positional JSON-array protobuf encoding
 * (`application/json+protobuf`, a.k.a. `pblite`).
 *
 * Implements:
 * - 1-based field number -> (N - 1) array index with trailing-null trimming
 * - Overflow high-field trailing JSON object (`> 50` on encode; any trailing JSONObject on decode)
 * - Standard Base64 encoding for `bytes`
 * - All 6 `pblite_binary` fields defined in the specification
 */
object PbLiteCodec {
    private const val OVERFLOW_THRESHOLD = 50
    private const val MAX_SAFE_JS_INT = 9_007_199_254_740_991L

    private val b64Encoder: Base64.Encoder = Base64.getEncoder()
    private val b64Decoder: Base64.Decoder = Base64.getDecoder()
    private val b64UrlDecoder: Base64.Decoder = Base64.getUrlDecoder()

    fun stripXssiPrefix(raw: String): String {
        val trimmed = raw.trimStart()
        return if (trimmed.startsWith(")]}'")) {
            val nl = trimmed.indexOf('\n')
            if (nl >= 0) trimmed.substring(nl + 1).trimStart() else trimmed.substring(4).trimStart()
        } else {
            trimmed
        }
    }

    fun parseArray(json: String): JSONArray = JSONArray(stripXssiPrefix(json))

    // --- Generic positional + overflow builder & reader ---

    class ArrayBuilder {
        private val fields = linkedMapOf<Int, Any>()

        fun putString(fieldNum: Int, value: String) {
            if (value.isNotEmpty()) fields[fieldNum] = value
        }

        fun putPbliteBinaryString(fieldNum: Int, value: String) {
            if (value.isNotEmpty()) {
                fields[fieldNum] = b64Encoder.encodeToString(value.toByteArray(StandardCharsets.UTF_8))
            }
        }

        fun putPbliteBinaryBytes(fieldNum: Int, value: ByteArray) {
            if (value.isNotEmpty()) {
                fields[fieldNum] = b64Encoder.encodeToString(value)
            }
        }

        fun putBool(fieldNum: Int, value: Boolean) {
            if (value) fields[fieldNum] = true
        }

        fun putInt32(fieldNum: Int, value: Int) {
            if (value != 0) fields[fieldNum] = value
        }

        fun putInt64(fieldNum: Int, value: Long) {
            if (value != 0L) {
                fields[fieldNum] = if (value in -MAX_SAFE_JS_INT..MAX_SAFE_JS_INT) value else value.toString()
            }
        }

        fun putUInt64(fieldNum: Int, value: Long) {
            if (value != 0L) {
                fields[fieldNum] = if (value in 0L..MAX_SAFE_JS_INT) {
                    value
                } else {
                    value.toULong().toString()
                }
            }
        }

        fun putBytes(fieldNum: Int, value: ByteArray) {
            if (value.isNotEmpty()) {
                fields[fieldNum] = b64Encoder.encodeToString(value)
            }
        }

        fun putMessage(fieldNum: Int, value: JSONArray?) {
            if (value != null) fields[fieldNum] = value
        }

        fun putRepeated(fieldNum: Int, items: List<Any>) {
            if (items.isNotEmpty()) {
                val arr = JSONArray()
                for (item in items) arr.put(item)
                fields[fieldNum] = arr
            }
        }

        fun build(): JSONArray {
            val low = fields.filterKeys { it <= OVERFLOW_THRESHOLD }
            val high = fields.filterKeys { it > OVERFLOW_THRESHOLD }
            val maxLow = low.keys.maxOrNull() ?: 0
            val out = JSONArray()
            for (i in 1..maxLow) {
                val v = low[i]
                if (v == null) out.put(JSONObject.NULL) else out.put(v)
            }
            if (high.isNotEmpty()) {
                val overflow = JSONObject()
                for ((k, v) in high.toSortedMap()) {
                    overflow.put(k.toString(), v)
                }
                out.put(overflow)
            }
            return out
        }
    }

    class ArrayReader(private val arr: JSONArray) {
        private val overflow: JSONObject?
        private val positionalLen: Int

        init {
            val len = arr.length()
            if (len > 0 && arr.opt(len - 1) is JSONObject) {
                overflow = arr.getJSONObject(len - 1)
                positionalLen = len - 1
            } else {
                overflow = null
                positionalLen = len
            }
        }

        fun raw(fieldNum: Int): Any? {
            if (fieldNum in 1..positionalLen) {
                val v = arr.opt(fieldNum - 1)
                if (v != null && v != JSONObject.NULL) return v
            }
            val ov = overflow?.opt(fieldNum.toString())
            return if (ov != null && ov != JSONObject.NULL) ov else null
        }

        fun getString(fieldNum: Int): String = when (val v = raw(fieldNum)) {
            is String -> v
            null -> ""
            else -> v.toString()
        }

        fun getPbliteBinaryString(fieldNum: Int): String {
            val s = getString(fieldNum)
            if (s.isEmpty()) return ""
            return String(decodeBase64Lenient(s), StandardCharsets.UTF_8)
        }

        fun getPbliteBinaryBytes(fieldNum: Int): ByteArray {
            val s = getString(fieldNum)
            if (s.isEmpty()) return ByteArray(0)
            return decodeBase64Lenient(s)
        }

        fun getBool(fieldNum: Int): Boolean = when (val v = raw(fieldNum)) {
            is Boolean -> v
            is Number -> v.toInt() != 0
            is String -> v == "1" || v.equals("true", ignoreCase = true)
            else -> false
        }

        fun getInt32(fieldNum: Int): Int = when (val v = raw(fieldNum)) {
            is Number -> v.toInt()
            is String -> v.trim().toIntOrNull() ?: v.trim().toLongOrNull()?.toInt() ?: 0
            else -> 0
        }

        fun getInt64(fieldNum: Int): Long = when (val v = raw(fieldNum)) {
            is Number -> v.toLong()
            is String -> {
                val t = v.trim()
                t.toLongOrNull() ?: t.toULongOrNull()?.toLong() ?: 0L
            }
            else -> 0L
        }

        fun getUInt64(fieldNum: Int): Long = getInt64(fieldNum)

        fun getBytes(fieldNum: Int): ByteArray = when (val v = raw(fieldNum)) {
            is String -> if (v.isEmpty()) ByteArray(0) else decodeBase64Lenient(v)
            else -> ByteArray(0)
        }

        fun getMessage(fieldNum: Int): JSONArray? = raw(fieldNum) as? JSONArray

        fun getRepeated(fieldNum: Int): List<Any?> {
            val a = raw(fieldNum) as? JSONArray ?: return emptyList()
            val out = ArrayList<Any?>(a.length())
            for (i in 0 until a.length()) {
                val item = a.opt(i)
                out.add(if (item == JSONObject.NULL) null else item)
            }
            return out
        }
    }

    fun decodeBase64Lenient(input: String): ByteArray {
        val cleaned = input.trim().replace("\n", "").replace("\r", "")
        if (cleaned.isEmpty()) return ByteArray(0)
        val padded = when (cleaned.length % 4) {
            1 -> return ByteArray(0)
            2 -> "$cleaned=="
            3 -> "$cleaned="
            else -> cleaned
        }
        return if (padded.contains('-') || padded.contains('_')) {
            b64UrlDecoder.decode(padded)
        } else {
            b64Decoder.decode(padded)
        }
    }

    // --- Encoders ---

    fun encodeConfigVersion(v: ConfigVersion): JSONArray = ArrayBuilder().apply {
        putInt32(3, v.year)
        putInt32(4, v.month)
        putInt32(5, v.day)
        putInt32(7, v.v1)
        putInt32(9, v.v2)
    }.build()

    fun encodeDevice(d: Device): JSONArray = ArrayBuilder().apply {
        putInt64(1, d.userID)
        putString(2, d.sourceID)
        putString(3, d.network)
    }.build()

    fun encodeAuthMessage(a: AuthMessage): JSONArray = ArrayBuilder().apply {
        putString(1, a.requestID)
        putString(3, a.network)
        putBytes(6, a.tachyonAuthToken)
        a.configVersion?.let { putMessage(7, encodeConfigVersion(it)) }
    }.build()

    fun encodeTokenData(t: TokenData): JSONArray = ArrayBuilder().apply {
        putBytes(1, t.tachyonAuthToken)
        putInt64(2, t.ttl)
    }.build()

    fun encodeSignInGaiaRequest(req: SignInGaiaRequest): JSONArray = ArrayBuilder().apply {
        req.authMessage?.let { putMessage(1, encodeAuthMessage(it)) }
        req.inner?.let { inner ->
            val innerArr = ArrayBuilder().apply {
                inner.deviceID?.let { devId ->
                    putMessage(
                        1,
                        ArrayBuilder().apply {
                            putInt32(1, devId.unknownInt1)
                            putString(2, devId.deviceID)
                        }.build()
                    )
                }
                // pblite_binary field #1: SignInGaiaRequest.Inner.someData (field 36, message)
                inner.someData?.let { putPbliteBinaryBytes(36, it.encode()) }
            }.build()
            putMessage(2, innerArr)
        }
        putInt32(3, req.unknownInt3)
        putString(4, req.network)
    }.build()

    fun encodeSignInGaiaResponse(resp: SignInGaiaResponse): JSONArray = ArrayBuilder().apply {
        resp.header?.let { h ->
            putMessage(
                1,
                ArrayBuilder().apply {
                    putUInt64(2, h.unknownInt2)
                    putInt64(4, h.unknownTimestamp)
                }.build()
            )
        }
        // pblite_binary field #2: SignInGaiaResponse.maybeBrowserUUID (field 2, string)
        putPbliteBinaryString(2, resp.maybeBrowserUUID)
        resp.deviceData?.let { dd ->
            val ddArr = ArrayBuilder().apply {
                dd.deviceWrapper?.let { dw ->
                    putMessage(
                        1,
                        ArrayBuilder().apply {
                            dw.device?.let { putMessage(1, encodeDevice(it)) }
                        }.build()
                    )
                }
                if (dd.unknownItems2.isNotEmpty()) {
                    putRepeated(
                        2,
                        dd.unknownItems2.map { item ->
                            ArrayBuilder().apply {
                                // pblite_binary field #3: DeviceData.unknownItems2[].destOrSourceUUID
                                putPbliteBinaryString(1, item.destOrSourceUUID)
                                putInt32(4, item.deviceKind)
                                putString(5, item.languageCode)
                                putUInt64(7, item.unknownBigInt7)
                            }.build()
                        }
                    )
                }
                if (dd.unknownItems3.isNotEmpty()) {
                    putRepeated(
                        3,
                        dd.unknownItems3.map { item ->
                            ArrayBuilder().apply {
                                // pblite_binary field #4: DeviceData.unknownItems3[].destOrSourceUUID
                                putPbliteBinaryString(1, item.destOrSourceUUID)
                                putInt32(3, item.unknownInt3)
                                putInt32(4, item.unknownInt4)
                                putInt64(7, item.lastSeenMicros)
                                // pblite_binary field #5: DeviceData.unknownItems3[].item8 (message)
                                item.item8?.let { putPbliteBinaryBytes(8, it.encode()) }
                            }.build()
                        }
                    )
                }
            }.build()
            putMessage(3, ddArr)
        }
        resp.tokenData?.let { putMessage(4, encodeTokenData(it)) }
    }.build()

    fun encodeRegisterRefreshRequest(req: RegisterRefreshRequest): JSONArray = ArrayBuilder().apply {
        req.messageAuth?.let { putMessage(1, encodeAuthMessage(it)) }
        req.currBrowserDevice?.let { putMessage(2, encodeDevice(it)) }
        putInt64(3, req.unixTimestampMicros)
        putBytes(4, req.signature)
        req.parameters?.let {
            putMessage(
                13,
                ArrayBuilder().apply {
                    putMessage(9, JSONArray())
                }.build()
            )
        }
        putInt32(16, req.messageType)
    }.build()

    fun encodeReceiveMessagesRequest(req: ReceiveMessagesRequest): JSONArray = ArrayBuilder().apply {
        req.auth?.let { putMessage(1, encodeAuthMessage(it)) }
        req.empty2?.let {
            putMessage(
                4,
                ArrayBuilder().apply {
                    putMessage(2, JSONArray())
                }.build()
            )
        }
    }.build()

    fun encodeOutgoingRPCMessage(msg: OutgoingRPCMessage): JSONArray = ArrayBuilder().apply {
        msg.mobile?.let { putMessage(1, encodeDevice(it)) }
        msg.data?.let { d ->
            putMessage(
                2,
                ArrayBuilder().apply {
                    putString(1, d.requestID)
                    putInt32(2, d.bugleRoute)
                    putBytes(12, d.messageData)
                    d.type?.let { t ->
                        putMessage(
                            23,
                            ArrayBuilder().apply {
                                putMessage(1, JSONArray())
                                putInt32(2, t.messageType)
                            }.build()
                        )
                    }
                }.build()
            )
        }
        msg.auth?.let { a ->
            putMessage(
                3,
                ArrayBuilder().apply {
                    putString(1, a.requestID)
                    putBytes(6, a.tachyonAuthToken)
                    a.configVersion?.let { putMessage(7, encodeConfigVersion(it)) }
                }.build()
            )
        }
        putInt64(5, msg.ttl)
        // pblite_binary field #6: OutgoingRPCMessage.destRegistrationIDs (field 9, repeated string)
        if (msg.destRegistrationIDs.isNotEmpty()) {
            putRepeated(
                9,
                msg.destRegistrationIDs.map { id ->
                    b64Encoder.encodeToString(id.toByteArray(StandardCharsets.UTF_8))
                }
            )
        }
    }.build()

    fun encodeAckMessageRequest(req: AckMessageRequest): JSONArray = ArrayBuilder().apply {
        req.authData?.let { putMessage(1, encodeAuthMessage(it)) }
        putMessage(2, JSONArray())
        if (req.acks.isNotEmpty()) {
            putRepeated(
                4,
                req.acks.map { ack ->
                    ArrayBuilder().apply {
                        putString(1, ack.requestID)
                        ack.device?.let { putMessage(2, encodeDevice(it)) }
                    }.build()
                }
            )
        }
    }.build()

    fun encodeLongPollingPayload(payload: LongPollingPayload): JSONArray = ArrayBuilder().apply {
        payload.data?.let { d ->
            putMessage(
                2,
                ArrayBuilder().apply {
                    putString(1, d.responseID)
                    putInt32(2, d.bugleRoute)
                    putInt32(5, d.messageType)
                    d.mobile?.let { putMessage(8, encodeDevice(it)) }
                    d.browser?.let { putMessage(9, encodeDevice(it)) }
                    putBytes(12, d.messageData)
                }.build()
            )
        }
        payload.heartbeat?.let { putMessage(3, JSONArray()) }
        payload.ack?.let { a ->
            putMessage(
                4,
                ArrayBuilder().apply {
                    putInt32(1, a.count)
                }.build()
            )
        }
        payload.startRead?.let { putMessage(5, JSONArray()) }
    }.build()

    fun encodeErrorResponse(err: ErrorResponse): JSONArray = ArrayBuilder().apply {
        putInt64(1, err.type)
        putString(2, err.message)
        if (err.classes.isNotEmpty()) {
            putRepeated(
                3,
                err.classes.map { c ->
                    ArrayBuilder().apply { putString(1, c.className) }.build()
                }
            )
        }
    }.build()

    // --- Decoders ---

    fun decodeConfigVersion(arr: JSONArray): ConfigVersion {
        val r = ArrayReader(arr)
        return ConfigVersion(
            year = r.getInt32(3),
            month = r.getInt32(4),
            day = r.getInt32(5),
            v1 = r.getInt32(7),
            v2 = r.getInt32(9),
        )
    }

    fun decodeDevice(arr: JSONArray): Device {
        val r = ArrayReader(arr)
        return Device(
            userID = r.getInt64(1),
            sourceID = r.getString(2),
            network = r.getString(3),
        )
    }

    fun decodeAuthMessage(arr: JSONArray): AuthMessage {
        val r = ArrayReader(arr)
        return AuthMessage(
            requestID = r.getString(1),
            network = r.getString(3),
            tachyonAuthToken = r.getBytes(6),
            configVersion = r.getMessage(7)?.let { decodeConfigVersion(it) },
        )
    }

    fun decodeTokenData(arr: JSONArray): TokenData {
        val r = ArrayReader(arr)
        return TokenData(
            tachyonAuthToken = r.getBytes(1),
            ttl = r.getInt64(2),
        )
    }

    fun decodeConfig(arr: JSONArray): Config {
        val r = ArrayReader(arr)
        val devInfo = r.getMessage(5)?.let { di ->
            val dr = ArrayReader(di)
            ConfigDeviceInfo(
                email = dr.getString(2),
                zero = dr.getString(3),
                deviceID = dr.getString(4),
            )
        }
        return Config(
            clientVersion = r.getString(1),
            serverVersion = r.getString(2),
            deviceInfo = devInfo,
            countryCode = r.getString(7),
            generatedAtMS = r.getInt64(9),
        )
    }

    fun decodeErrorResponse(arr: JSONArray): ErrorResponse {
        val r = ArrayReader(arr)
        val classes = r.getRepeated(3).mapNotNull { item ->
            (item as? JSONArray)?.let { ErrorClass(ArrayReader(it).getString(1)) }
        }
        return ErrorResponse(
            type = r.getInt64(1),
            message = r.getString(2),
            classes = classes,
        )
    }

    fun decodeSignInGaiaRequest(arr: JSONArray): SignInGaiaRequest {
        val r = ArrayReader(arr)
        val inner = r.getMessage(2)?.let { inArr ->
            val ir = ArrayReader(inArr)
            val devId = ir.getMessage(1)?.let { dArr ->
                val dr = ArrayReader(dArr)
                SignInGaiaDeviceID(dr.getInt32(1), dr.getString(2))
            }
            val someDataBytes = ir.getPbliteBinaryBytes(36)
            val someData = if (someDataBytes.isNotEmpty()) SignInGaiaInnerData.decode(someDataBytes) else null
            SignInGaiaInner(devId, someData)
        }
        return SignInGaiaRequest(
            authMessage = r.getMessage(1)?.let { decodeAuthMessage(it) },
            inner = inner,
            unknownInt3 = r.getInt32(3),
            network = r.getString(4),
        )
    }

    fun decodeSignInGaiaResponse(arr: JSONArray): SignInGaiaResponse {
        val r = ArrayReader(arr)
        val header = r.getMessage(1)?.let { hArr ->
            val hr = ArrayReader(hArr)
            SignInGaiaHeader(hr.getUInt64(2), hr.getInt64(4))
        }
        // pblite_binary field #2
        val maybeBrowserUUID = r.getPbliteBinaryString(2)
        val deviceData = r.getMessage(3)?.let { ddArr ->
            val ddr = ArrayReader(ddArr)
            val wrapper = ddr.getMessage(1)?.let { wArr ->
                DeviceWrapper(ArrayReader(wArr).getMessage(1)?.let { decodeDevice(it) })
            }
            val items2 = ddr.getRepeated(2).mapNotNull { el ->
                (el as? JSONArray)?.let { ia ->
                    val ir = ArrayReader(ia)
                    PrimaryItem(
                        // pblite_binary field #3
                        destOrSourceUUID = ir.getPbliteBinaryString(1),
                        deviceKind = ir.getInt32(4),
                        languageCode = ir.getString(5),
                        unknownBigInt7 = ir.getUInt64(7),
                    )
                }
            }
            val items3 = ddr.getRepeated(3).mapNotNull { el ->
                (el as? JSONArray)?.let { ia ->
                    val ir = ArrayReader(ia)
                    // pblite_binary field #5
                    val item8Bytes = ir.getPbliteBinaryBytes(8)
                    val item8 = if (item8Bytes.isNotEmpty()) DeviceMetaItem8.decode(item8Bytes) else null
                    DeviceMetaItem(
                        // pblite_binary field #4
                        destOrSourceUUID = ir.getPbliteBinaryString(1),
                        unknownInt3 = ir.getInt32(3),
                        unknownInt4 = ir.getInt32(4),
                        lastSeenMicros = ir.getInt64(7),
                        item8 = item8,
                    )
                }
            }
            DeviceData(wrapper, items2, items3)
        }
        val tokenData = r.getMessage(4)?.let { decodeTokenData(it) }
        return SignInGaiaResponse(header, maybeBrowserUUID, deviceData, tokenData)
    }

    fun decodeRegisterRefreshResponse(arr: JSONArray): RegisterRefreshResponse {
        val r = ArrayReader(arr)
        return RegisterRefreshResponse(tokenData = r.getMessage(2)?.let { decodeTokenData(it) })
    }

    fun decodeOutgoingRPCMessage(arr: JSONArray): OutgoingRPCMessage {
        val r = ArrayReader(arr)
        val data = r.getMessage(2)?.let { dArr ->
            val dr = ArrayReader(dArr)
            val type = dr.getMessage(23)?.let { tArr ->
                OutgoingRPCType(EmptyArr(), ArrayReader(tArr).getInt32(2))
            }
            OutgoingRPCInnerData(
                requestID = dr.getString(1),
                bugleRoute = dr.getInt32(2),
                messageData = dr.getBytes(12),
                type = type,
            )
        }
        val auth = r.getMessage(3)?.let { aArr ->
            val ar = ArrayReader(aArr)
            OutgoingRPCAuth(
                requestID = ar.getString(1),
                tachyonAuthToken = ar.getBytes(6),
                configVersion = ar.getMessage(7)?.let { decodeConfigVersion(it) },
            )
        }
        // pblite_binary field #6
        val destIds = r.getRepeated(9).mapNotNull { el ->
            (el as? String)?.takeIf { it.isNotEmpty() }?.let {
                String(decodeBase64Lenient(it), StandardCharsets.UTF_8)
            }
        }
        return OutgoingRPCMessage(
            mobile = r.getMessage(1)?.let { decodeDevice(it) },
            data = data,
            auth = auth,
            ttl = r.getInt64(5),
            destRegistrationIDs = destIds,
        )
    }

    fun decodeLongPollingPayload(arr: JSONArray): LongPollingPayload {
        val r = ArrayReader(arr)
        val incoming = r.getMessage(2)?.let { dArr ->
            val dr = ArrayReader(dArr)
            IncomingRPCMessage(
                responseID = dr.getString(1),
                bugleRoute = dr.getInt32(2),
                messageType = dr.getInt32(5),
                mobile = dr.getMessage(8)?.let { decodeDevice(it) },
                browser = dr.getMessage(9)?.let { decodeDevice(it) },
                messageData = dr.getBytes(12),
            )
        }
        val heartbeat = r.getMessage(3)?.let { EmptyArr() }
        val ack = r.getMessage(4)?.let { StartAckMessage(ArrayReader(it).getInt32(1)) }
        val startRead = r.getMessage(5)?.let { EmptyArr() }
        return LongPollingPayload(incoming, heartbeat, ack, startRead)
    }
}

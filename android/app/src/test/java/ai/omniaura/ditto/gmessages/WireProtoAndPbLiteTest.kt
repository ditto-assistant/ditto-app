package ai.omniaura.ditto.gmessages

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.nio.charset.StandardCharsets
import java.util.Base64

class WireProtoAndPbLiteTest {

    @Test
    fun wireProtoRoundTripsMessagesAndSkipsUnknownFields() {
        val original = Conversation(
            conversationID = "conv-1",
            name = "Alice",
            latestMessage = LatestMessage("Hey there", 0L, "Alice"),
            lastMessageTimestamp = 1_733_000_000_000_000L,
            unread = true,
            isGroupChat = false,
            status = GmConversationStatus.ACTIVE,
            latestMessageID = "msg-99",
            participants = listOf(
                Participant(
                    id = ParticipantSmallInfo(1, "+15551234567", "p-1"),
                    firstName = "Alice",
                    fullName = "Alice Smith",
                    isMe = false,
                    formattedNumber = "(555) 123-4567",
                )
            ),
            type = GmConversationType.RCS,
            simCard = SIMCard(SIMData(SIMPayload(2, 1), "(555) 000-0000", "+15550000000")),
        )
        val encoded = original.encode()
        // Append unknown fields of every wire type (varint=0, fixed64=1, len=2, fixed32=5)
        val extra = WireProto.Writer().apply {
            writeTag(99, WireProto.WIRE_VARINT)
            writeRawVarint64(123456789L)
            writeTag(100, WireProto.WIRE_FIXED64)
            repeat(8) { writeRawVarint32(0x11) }
            writeTag(101, WireProto.WIRE_LENGTH_DELIMITED)
            writeRawVarint32(3)
            writeRawVarint32(0x41)
            writeRawVarint32(0x42)
            writeRawVarint32(0x43)
            writeTag(102, WireProto.WIRE_FIXED32)
            repeat(4) { writeRawVarint32(0x22) }
        }.toByteArray()

        val combined = encoded + extra
        val decoded = Conversation.decode(combined)
        assertEquals(original, decoded)
    }

    @Test
    fun conversationAndMessageFallbackIdResolutionWorks() {
        val conv = Conversation(
            conversationID = "",
            someKindOfGroupID = SomeKindOfGroupID("fallback-conv-42"),
            latestMessageID = "",
            latestMessageAnotherID = AnotherMessageID("fallback-msg-77"),
        )
        val convDecoded = Conversation.decode(conv.encode())
        assertEquals("fallback-conv-42", convDecoded.resolvedConversationID)
        assertEquals("fallback-msg-77", convDecoded.resolvedLatestMessageID)

        val msg = Message(
            messageID = "",
            anotherMessageID = AnotherMessageID("alt-msg-9"),
            conversationID = "",
            someKindOfGroupID = SomeKindOfGroupID("alt-conv-8"),
        )
        val msgDecoded = Message.decode(msg.encode())
        assertEquals("alt-msg-9", msgDecoded.resolvedMessageID)
        assertEquals("alt-conv-8", msgDecoded.resolvedConversationID)
    }

    @Test
    fun pbLitePositionalTrimmingAndHighFieldOverflowObject() {
        val built = PbLiteCodec.ArrayBuilder().apply {
            putString(1, "alpha")
            putInt32(3, 42)
            putBool(5, true)
            putString(108, "overflow-val")
            putInt64(120, 9_999_999_999_999_999L)
        }.build()

        // Low fields 1..5 occupy indices 0..4, followed by trailing overflow JSONObject at index 5
        assertEquals(6, built.length())
        assertEquals("alpha", built.getString(0))
        assertTrue(built.isNull(1))
        assertEquals(42, built.getInt(2))
        assertTrue(built.isNull(3))
        assertEquals(true, built.getBoolean(4))
        val overflow = built.getJSONObject(5)
        assertEquals("overflow-val", overflow.getString("108"))
        assertEquals("9999999999999999", overflow.getString("120"))

        val reader = PbLiteCodec.ArrayReader(built)
        assertEquals("alpha", reader.getString(1))
        assertEquals(42, reader.getInt32(3))
        assertEquals(true, reader.getBool(5))
        assertEquals("overflow-val", reader.getString(108))
        assertEquals(9_999_999_999_999_999L, reader.getInt64(120))

        // Bool accepts 0/1 integers when deserializing
        val boolCompat = PbLiteCodec.ArrayReader(JSONArray("[1, 0]"))
        assertEquals(true, boolCompat.getBool(1))
        assertEquals(false, boolCompat.getBool(2))
    }

    @Test
    fun pbLiteEncodesAndDecodesAllSixPbliteBinaryFields() {
        val spki = byteArrayOf(1, 2, 3, 4, 5, 6, 7, 8)
        val signInReq = SignInGaiaRequest(
            authMessage = AuthMessage("req-1", "GDitto", ByteArray(0), ConfigVersion()),
            inner = SignInGaiaInner(
                deviceID = SignInGaiaDeviceID(3, "messages-web-abc"),
                someData = SignInGaiaInnerData(spkiPublicKey = spki),
            ),
            unknownInt3 = 2,
            network = "GDitto",
        )
        val reqJson = PbLiteCodec.encodeSignInGaiaRequest(signInReq)
        // Field #1: SignInGaiaRequest.Inner.someData at field 36 (index 35) MUST be base64 string
        val innerArr = reqJson.getJSONArray(1)
        val someDataB64 = innerArr.getString(35)
        assertArrayEquals(SignInGaiaInnerData(spki).encode(), Base64.getDecoder().decode(someDataB64))
        val reqDecoded = PbLiteCodec.decodeSignInGaiaRequest(reqJson)
        assertArrayEquals(spki, reqDecoded.inner?.someData?.spkiPublicKey)

        // Fields #2, #3, #4, #5 in SignInGaiaResponse
        val signInResp = SignInGaiaResponse(
            header = SignInGaiaHeader(unknownInt2 = 77L, unknownTimestamp = 123456L),
            maybeBrowserUUID = "browser-uuid-123",
            deviceData = DeviceData(
                deviceWrapper = DeviceWrapper(Device(1L, "SOURCE-ID", "GDitto")),
                unknownItems2 = listOf(PrimaryItem("phone-uuid-1", 1, "en-US", 987654321L)),
                unknownItems3 = listOf(
                    DeviceMetaItem(
                        destOrSourceUUID = "phone-uuid-1",
                        unknownInt3 = 3,
                        unknownInt4 = 4,
                        lastSeenMicros = 555_000L,
                        item8 = DeviceMetaItem8(phoneTimestampId = 1122334455L),
                    )
                ),
            ),
            tokenData = TokenData(byteArrayOf(9, 8, 7), 86_400_000_000L),
        )
        val respJson = PbLiteCodec.encodeSignInGaiaResponse(signInResp)
        assertEquals(
            Base64.getEncoder().encodeToString("browser-uuid-123".toByteArray(StandardCharsets.UTF_8)),
            respJson.getString(1)
        )
        val ddArr = respJson.getJSONArray(2)
        val item2Arr = ddArr.getJSONArray(1).getJSONArray(0)
        assertEquals(
            Base64.getEncoder().encodeToString("phone-uuid-1".toByteArray(StandardCharsets.UTF_8)),
            item2Arr.getString(0)
        )
        val item3Arr = ddArr.getJSONArray(2).getJSONArray(0)
        assertEquals(
            Base64.getEncoder().encodeToString("phone-uuid-1".toByteArray(StandardCharsets.UTF_8)),
            item3Arr.getString(0)
        )
        assertArrayEquals(
            DeviceMetaItem8(1122334455L).encode(),
            Base64.getDecoder().decode(item3Arr.getString(7))
        )

        val respDecoded = PbLiteCodec.decodeSignInGaiaResponse(respJson)
        assertEquals("browser-uuid-123", respDecoded.maybeBrowserUUID)
        assertEquals("phone-uuid-1", respDecoded.deviceData?.unknownItems2?.first()?.destOrSourceUUID)
        assertEquals("phone-uuid-1", respDecoded.deviceData?.unknownItems3?.first()?.destOrSourceUUID)
        assertEquals(1122334455L, respDecoded.deviceData?.unknownItems3?.first()?.item8?.phoneTimestampId)

        // Field #6: OutgoingRPCMessage.destRegistrationIDs (field 9, repeated string)
        val outRpc = OutgoingRPCMessage(
            mobile = Device(1L, "src", "GDitto"),
            data = OutgoingRPCInnerData("req-9", GmBugleRoute.DATA_EVENT, byteArrayOf(1, 2), OutgoingRPCType(EmptyArr(), GmMessageType.BUGLE_MESSAGE)),
            auth = OutgoingRPCAuth("req-9", byteArrayOf(3, 4), ConfigVersion()),
            ttl = 60_000_000L,
            destRegistrationIDs = listOf("dest-uuid-alpha", "dest-uuid-beta"),
        )
        val outJson = PbLiteCodec.encodeOutgoingRPCMessage(outRpc)
        val destArr = outJson.getJSONArray(8)
        assertEquals(
            Base64.getEncoder().encodeToString("dest-uuid-alpha".toByteArray(StandardCharsets.UTF_8)),
            destArr.getString(0)
        )
        val outDecoded = PbLiteCodec.decodeOutgoingRPCMessage(outJson)
        assertEquals(listOf("dest-uuid-alpha", "dest-uuid-beta"), outDecoded.destRegistrationIDs)
    }

    @Test
    fun longPollStreamParserHandlesSingleAndDoubleWrappedFrames() {
        val frame1 = PbLiteCodec.encodeLongPollingPayload(LongPollingPayload(startRead = EmptyArr())).toString()
        val frame2 = PbLiteCodec.encodeLongPollingPayload(LongPollingPayload(ack = StartAckMessage(3))).toString()
        val frame3 = PbLiteCodec.encodeLongPollingPayload(
            LongPollingPayload(
                data = IncomingRPCMessage(
                    responseID = "resp-[1]\"quoted\"",
                    bugleRoute = GmBugleRoute.DATA_EVENT,
                    messageData = byteArrayOf(1, 2, 3),
                )
            )
        ).toString()

        val singleWrapped = "[$frame1,$frame2,$frame3]"
        val framesA = mutableListOf<String>()
        GmProtocolClient.parseLongPollStream(ByteArrayInputStream(singleWrapped.toByteArray(StandardCharsets.UTF_8))) {
            framesA.add(it)
        }
        assertEquals(3, framesA.size)
        val decoded3 = PbLiteCodec.decodeLongPollingPayload(PbLiteCodec.parseArray(framesA[2]))
        assertEquals("resp-[1]\"quoted\"", decoded3.data?.responseID)

        val doubleWrapped = "[[$frame1,\n$frame2,\n$frame3]]"
        val framesB = mutableListOf<String>()
        GmProtocolClient.parseLongPollStream(ByteArrayInputStream(doubleWrapped.toByteArray(StandardCharsets.UTF_8))) {
            framesB.add(it)
        }
        assertEquals(3, framesB.size)
        assertEquals(3, PbLiteCodec.decodeLongPollingPayload(PbLiteCodec.parseArray(framesB[1])).ack?.count)
    }

    @Test
    fun pbLiteHandlesLongMinValueAndMalformedMod4Len1Base64() {
        val arr = PbLiteCodec.ArrayBuilder().apply {
            putInt64(1, Long.MIN_VALUE)
            putInt64(2, 42L)
            putInt64(3, -9_007_199_254_740_991L)
        }.build()
        // Long.MIN_VALUE must be emitted as a String, not an unsafe JS number
        assertEquals("-9223372036854775808", arr.get(0))
        assertEquals(42L, arr.getLong(1))
        assertEquals(-9_007_199_254_740_991L, arr.getLong(2))

        // Base64 length % 4 == 1 must return empty bytes without throwing
        assertArrayEquals(ByteArray(0), PbLiteCodec.decodeBase64Lenient("A"))
        assertArrayEquals(ByteArray(0), PbLiteCodec.decodeBase64Lenient("ABCDE"))
    }

    @Test
    fun wireProtoRejectsOverflowingSkipLengthAndDeepNestedGroups() {
        // Unknown field #15 (length-delimited wire type 2) with length = Int.MAX_VALUE
        val overflowBytes = WireProto.Writer().apply {
            writeTag(15, WireProto.WIRE_LENGTH_DELIMITED)
            writeRawVarint64(Int.MAX_VALUE.toLong())
        }.toByteArray()
        var overflowRejected = false
        try {
            Config.decode(overflowBytes)
        } catch (_: IllegalArgumentException) {
            overflowRejected = true
        }
        assertTrue("Expected IllegalArgumentException for overflowing skipExact length", overflowRejected)

        // 110 nested START_GROUP tags for unknown field #15 -> must throw IllegalArgumentException (not StackOverflowError)
        val deepGroupBytes = WireProto.Writer().apply {
            repeat(110) { writeTag(15, WireProto.WIRE_START_GROUP) }
        }.toByteArray()
        var groupRejected = false
        try {
            Config.decode(deepGroupBytes)
        } catch (_: IllegalArgumentException) {
            groupRejected = true
        }
        assertTrue("Expected IllegalArgumentException for overly deep nested groups", groupRejected)
    }
}

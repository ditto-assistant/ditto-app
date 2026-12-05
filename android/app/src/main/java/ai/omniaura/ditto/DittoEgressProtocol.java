package ai.omniaura.ditto;

import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Binary data-plane frame codec for the Ditto Device Egress Tunnel protocol
 * (parity with desktop/runtime/src/egress-protocol.cjs and backend
 * pkg/services/desktopegress/protocol.go).
 *
 * Frame layout: [type: 1B][streamID: 4B big-endian uint32][payload...]
 */
public final class DittoEgressProtocol {

    public static final int FRAME_HEADER_LEN = 5;

    public static final byte FRAME_OPEN = 0x01;
    public static final byte FRAME_OPEN_OK = 0x02;
    public static final byte FRAME_OPEN_ERR = 0x03;
    public static final byte FRAME_DATA = 0x04;
    public static final byte FRAME_WINDOW = 0x05;
    public static final byte FRAME_EOF = 0x06;
    public static final byte FRAME_CLOSE = 0x07;

    public static final int MAX_CHUNK_BYTES = 64 * 1024;
    public static final int INITIAL_STREAM_WINDOW = 256 * 1024;
    public static final int WINDOW_REFILL_THRESHOLD = 64 * 1024;
    public static final int MAX_CONCURRENT_STREAMS = 64;
    public static final int MAX_FRAME_BYTES = FRAME_HEADER_LEN + MAX_CHUNK_BYTES + 1024;

    public static final int CLOSE_CODE_TOKEN_EXPIRED = 4401;
    public static final int CLOSE_CODE_REVOKED = 4403;
    public static final int CLOSE_CODE_DESKTOP_OFFLINE = 4404;
    public static final int CLOSE_CODE_REPLACED = 4409;

    private DittoEgressProtocol() {}

    public static final class Frame {
        public final byte type;
        public final long streamId;
        public final byte[] payload;

        public Frame(byte type, long streamId, byte[] payload) {
            this.type = type;
            this.streamId = streamId;
            this.payload = payload;
        }
    }

    public static byte[] encodeFrame(byte frameType, long streamId, byte[] payload) {
        int payloadLen = payload == null ? 0 : payload.length;
        byte[] buf = new byte[FRAME_HEADER_LEN + payloadLen];
        buf[0] = frameType;
        buf[1] = (byte) ((streamId >>> 24) & 0xff);
        buf[2] = (byte) ((streamId >>> 16) & 0xff);
        buf[3] = (byte) ((streamId >>> 8) & 0xff);
        buf[4] = (byte) (streamId & 0xff);
        if (payloadLen > 0) {
            System.arraycopy(payload, 0, buf, FRAME_HEADER_LEN, payloadLen);
        }
        return buf;
    }

    public static Frame decodeFrame(byte[] raw) {
        if (raw == null || raw.length < FRAME_HEADER_LEN) {
            return null;
        }
        byte type = raw[0];
        long streamId =
            ((long) (raw[1] & 0xff) << 24) |
            ((long) (raw[2] & 0xff) << 16) |
            ((long) (raw[3] & 0xff) << 8) |
            ((long) (raw[4] & 0xff));
        byte[] payload = new byte[raw.length - FRAME_HEADER_LEN];
        if (payload.length > 0) {
            System.arraycopy(raw, FRAME_HEADER_LEN, payload, 0, payload.length);
        }
        return new Frame(type, streamId, payload);
    }

    public static byte[] encodeWindow(long streamId, long delta) {
        byte[] payload = new byte[4];
        payload[0] = (byte) ((delta >>> 24) & 0xff);
        payload[1] = (byte) ((delta >>> 16) & 0xff);
        payload[2] = (byte) ((delta >>> 8) & 0xff);
        payload[3] = (byte) (delta & 0xff);
        return encodeFrame(FRAME_WINDOW, streamId, payload);
    }

    public static long decodeWindowDelta(byte[] payload) {
        if (payload == null || payload.length < 4) return 0L;
        return (
            ((long) (payload[0] & 0xff) << 24) |
            ((long) (payload[1] & 0xff) << 16) |
            ((long) (payload[2] & 0xff) << 8) |
            ((long) (payload[3] & 0xff))
        );
    }

    public static byte[] encodeOpenErr(long streamId, String code, String message) {
        JSONObject obj = new JSONObject();
        try {
            obj.put("code", code == null ? "connect_failed" : code);
            obj.put("message", message == null ? "" : message);
        } catch (Exception ignored) {
            // JSONObject.put with String keys/values does not throw.
        }
        return encodeFrame(
            FRAME_OPEN_ERR,
            streamId,
            obj.toString().getBytes(StandardCharsets.UTF_8)
        );
    }
}

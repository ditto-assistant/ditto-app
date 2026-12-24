import Foundation

/// Binary data-plane frame codec for the Ditto Device Egress Tunnel protocol
/// (parity with desktop/runtime/src/egress-protocol.cjs and backend
/// pkg/services/desktopegress/protocol.go).
///
/// Frame layout: [type: 1B][streamID: 4B big-endian uint32][payload...]
public enum DittoEgressProtocol {
    public static let frameHeaderLen = 5

    public static let frameOpen: UInt8 = 0x01
    public static let frameOpenOK: UInt8 = 0x02
    public static let frameOpenErr: UInt8 = 0x03
    public static let frameData: UInt8 = 0x04
    public static let frameWindow: UInt8 = 0x05
    public static let frameEOF: UInt8 = 0x06
    public static let frameClose: UInt8 = 0x07

    public static let maxChunkBytes = 64 * 1024
    public static let initialStreamWindow = 256 * 1024
    public static let windowRefillThreshold = 64 * 1024
    public static let maxConcurrentStreams = 64
    public static let maxFrameBytes = frameHeaderLen + maxChunkBytes + 1024

    public static let closeCodeTokenExpired = 4401
    public static let closeCodeRevoked = 4403
    public static let closeCodeDesktopOffline = 4404
    public static let closeCodeReplaced = 4409

    public struct Frame {
        public let type: UInt8
        public let streamId: UInt32
        public let payload: Data
    }

    public static func encodeFrame(type: UInt8, streamId: UInt32, payload: Data = Data()) -> Data {
        var out = Data(capacity: frameHeaderLen + payload.count)
        out.append(type)
        out.append(UInt8((streamId >> 24) & 0xff))
        out.append(UInt8((streamId >> 16) & 0xff))
        out.append(UInt8((streamId >> 8) & 0xff))
        out.append(UInt8(streamId & 0xff))
        if !payload.isEmpty {
            out.append(payload)
        }
        return out
    }

    public static func decodeFrame(_ raw: Data) -> Frame? {
        guard raw.count >= frameHeaderLen else { return nil }
        let bytes = [UInt8](raw.prefix(frameHeaderLen))
        let type = bytes[0]
        let streamId =
            (UInt32(bytes[1]) << 24) |
            (UInt32(bytes[2]) << 16) |
            (UInt32(bytes[3]) << 8) |
            UInt32(bytes[4])
        let payload = raw.count > frameHeaderLen ? raw.subdata(in: frameHeaderLen..<raw.count) : Data()
        return Frame(type: type, streamId: streamId, payload: payload)
    }

    public static func encodeWindow(streamId: UInt32, delta: UInt32) -> Data {
        var payload = Data(capacity: 4)
        payload.append(UInt8((delta >> 24) & 0xff))
        payload.append(UInt8((delta >> 16) & 0xff))
        payload.append(UInt8((delta >> 8) & 0xff))
        payload.append(UInt8(delta & 0xff))
        return encodeFrame(type: frameWindow, streamId: streamId, payload: payload)
    }

    public static func decodeWindowDelta(_ payload: Data) -> UInt32 {
        guard payload.count >= 4 else { return 0 }
        let b = [UInt8](payload.prefix(4))
        return
            (UInt32(b[0]) << 24) |
            (UInt32(b[1]) << 16) |
            (UInt32(b[2]) << 8) |
            UInt32(b[3])
    }

    public static func encodeOpenErr(streamId: UInt32, code: String, message: String) -> Data {
        let obj: [String: String] = ["code": code, "message": message]
        let payload = (try? JSONSerialization.data(withJSONObject: obj, options: [])) ?? Data("{}".utf8)
        return encodeFrame(type: frameOpenErr, streamId: streamId, payload: payload)
    }
}

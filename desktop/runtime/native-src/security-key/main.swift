// Ditto macOS Hardware Security Key Helper (CTAP2 over CTAPHID via IOKit.hid).
// Reads one JSON request line from stdin, communicates directly with a plugged-in
// FIDO2/U2F USB/NFC security key (HID Usage Page 0xF1D0, Usage 0x01), streams
// progress events ({"event":"touch_required"}) on stdout, and writes one final
// JSON response line containing ONLY the public WebAuthn credential output.
//
// Zero third-party dependencies: uses macOS IOKit, CryptoKit, CommonCrypto, Foundation.

import Foundation
import IOKit.hid
import CryptoKit
import CommonCrypto

// MARK: - Base64URL

func base64URLEncode(_ data: Data) -> String {
    data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

func base64URLDecode(_ str: String) -> Data? {
    var s = str.trimmingCharacters(in: .whitespacesAndNewlines)
        .replacingOccurrences(of: "-", with: "+")
        .replacingOccurrences(of: "_", with: "/")
    let rem = s.count % 4
    if rem > 0 { s += String(repeating: "=", count: 4 - rem) }
    return Data(base64Encoded: s)
}

func emitJSON(_ dict: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
          let str = String(data: data, encoding: .utf8) else { return }
    FileHandle.standardOutput.write(Data((str + "\n").utf8))
}

// MARK: - Canonical CBOR (RFC 8949 / CTAP2)

enum CBORValue: Equatable {
    case uint(UInt64)
    case nint(Int64) // negative value (< 0)
    case bytes(Data)
    case text(String)
    case array([CBORValue])
    case map([(CBORValue, CBORValue)])
    case bool(Bool)
    case null

    static func int(_ v: Int64) -> CBORValue {
        v >= 0 ? .uint(UInt64(v)) : .nint(v)
    }

    var intValue: Int64? {
        switch self {
        case .uint(let u) where u <= UInt64(Int64.max): return Int64(u)
        case .nint(let n): return n
        default: return nil
        }
    }

    var bytesValue: Data? {
        if case .bytes(let d) = self { return d }
        return nil
    }

    var textValue: String? {
        if case .text(let s) = self { return s }
        return nil
    }

    var boolValue: Bool? {
        if case .bool(let b) = self { return b }
        return nil
    }

    var mapValue: [(CBORValue, CBORValue)]? {
        if case .map(let pairs) = self { return pairs }
        return nil
    }

    func mapGet(int key: Int64) -> CBORValue? {
        guard case .map(let pairs) = self else { return nil }
        return pairs.first(where: { $0.0.intValue == key })?.1
    }

    func mapGet(text key: String) -> CBORValue? {
        guard case .map(let pairs) = self else { return nil }
        return pairs.first(where: { $0.0.textValue == key })?.1
    }

    static func == (lhs: CBORValue, rhs: CBORValue) -> Bool {
        switch (lhs, rhs) {
        case (.uint(let a), .uint(let b)): return a == b
        case (.nint(let a), .nint(let b)): return a == b
        case (.bytes(let a), .bytes(let b)): return a == b
        case (.text(let a), .text(let b)): return a == b
        case (.array(let a), .array(let b)): return a == b
        case (.bool(let a), .bool(let b)): return a == b
        case (.null, .null): return true
        case (.map(let a), .map(let b)):
            guard a.count == b.count else { return false }
            for i in 0..<a.count {
                if a[i].0 != b[i].0 || a[i].1 != b[i].1 { return false }
            }
            return true
        default: return false
        }
    }
}

func encodeCBORHead(_ major: UInt8, _ n: UInt64) -> Data {
    let base = major << 5
    var out = Data()
    if n < 24 {
        out.append(base | UInt8(n))
    } else if n <= 0xFF {
        out.append(base | 24)
        out.append(UInt8(n))
    } else if n <= 0xFFFF {
        out.append(base | 25)
        var be = UInt16(n).bigEndian
        out.append(Data(bytes: &be, count: 2))
    } else if n <= 0xFFFF_FFFF {
        out.append(base | 26)
        var be = UInt32(n).bigEndian
        out.append(Data(bytes: &be, count: 4))
    } else {
        out.append(base | 27)
        var be = n.bigEndian
        out.append(Data(bytes: &be, count: 8))
    }
    return out
}

func encodeCBOR(_ value: CBORValue) -> Data {
    switch value {
    case .uint(let u):
        return encodeCBORHead(0, u)
    case .nint(let n):
        return encodeCBORHead(1, UInt64(-1 - n))
    case .bytes(let d):
        var out = encodeCBORHead(2, UInt64(d.count))
        out.append(d)
        return out
    case .text(let s):
        let utf8 = Data(s.utf8)
        var out = encodeCBORHead(3, UInt64(utf8.count))
        out.append(utf8)
        return out
    case .array(let arr):
        var out = encodeCBORHead(4, UInt64(arr.count))
        for item in arr { out.append(encodeCBOR(item)) }
        return out
    case .map(let pairs):
        // CTAP2 canonical CBOR orders keys by encoded key bytes (shortest first, then lex).
        let encoded = pairs.map { (encodeCBOR($0.0), encodeCBOR($0.1)) }
            .sorted { a, b in
                if a.0.count != b.0.count { return a.0.count < b.0.count }
                return a.0.lexicographicallyPrecedes(b.0)
            }
        var out = encodeCBORHead(5, UInt64(encoded.count))
        for (k, v) in encoded {
            out.append(k)
            out.append(v)
        }
        return out
    case .bool(let b):
        return Data([b ? 0xF5 : 0xF4])
    case .null:
        return Data([0xF6])
    }
}

struct CBORDecodeError: Error {}

struct CBORReader {
    let data: [UInt8]
    var pos: Int = 0

    mutating func readByte() throws -> UInt8 {
        guard pos < data.count else { throw CBORDecodeError() }
        let b = data[pos]
        pos += 1
        return b
    }

    mutating func readBytes(_ n: Int) throws -> Data {
        guard n >= 0, n <= data.count - pos else { throw CBORDecodeError() }
        let out = Data(data[pos..<(pos + n)])
        pos += n
        return out
    }

    mutating func readUint(_ ai: UInt8) throws -> UInt64 {
        if ai < 24 { return UInt64(ai) }
        if ai == 24 { return UInt64(try readByte()) }
        if ai == 25 {
            let b = try readBytes(2)
            return (UInt64(b[0]) << 8) | UInt64(b[1])
        }
        if ai == 26 {
            let b = try readBytes(4)
            return (UInt64(b[0]) << 24) | (UInt64(b[1]) << 16) | (UInt64(b[2]) << 8) | UInt64(b[3])
        }
        if ai == 27 {
            let b = try readBytes(8)
            var v: UInt64 = 0
            for byte in b { v = (v << 8) | UInt64(byte) }
            return v
        }
        throw CBORDecodeError()
    }

    mutating func readValue(depth: Int = 0) throws -> CBORValue {
        guard depth <= 16 else { throw CBORDecodeError() }
        let hdr = try readByte()
        let major = hdr >> 5
        let ai = hdr & 0x1F
        switch major {
        case 0:
            return .uint(try readUint(ai))
        case 1:
            let u = try readUint(ai)
            guard u <= UInt64(Int64.max) else { throw CBORDecodeError() }
            return .nint(-1 - Int64(u))
        case 2:
            let n = try readUint(ai)
            guard n <= 65536 else { throw CBORDecodeError() }
            return .bytes(try readBytes(Int(n)))
        case 3:
            let n = try readUint(ai)
            guard n <= 65536 else { throw CBORDecodeError() }
            let raw = try readBytes(Int(n))
            guard let s = String(data: raw, encoding: .utf8) else { throw CBORDecodeError() }
            return .text(s)
        case 4:
            let n = try readUint(ai)
            guard n <= 256 else { throw CBORDecodeError() }
            var arr: [CBORValue] = []
            arr.reserveCapacity(Int(n))
            for _ in 0..<Int(n) { arr.append(try readValue(depth: depth + 1)) }
            return .array(arr)
        case 5:
            let n = try readUint(ai)
            guard n <= 256 else { throw CBORDecodeError() }
            var pairs: [(CBORValue, CBORValue)] = []
            pairs.reserveCapacity(Int(n))
            for _ in 0..<Int(n) {
                let k = try readValue(depth: depth + 1)
                let v = try readValue(depth: depth + 1)
                pairs.append((k, v))
            }
            return .map(pairs)
        case 7:
            switch ai {
            case 20: return .bool(false)
            case 21: return .bool(true)
            case 22, 23: return .null
            default: throw CBORDecodeError()
            }
        default:
            throw CBORDecodeError()
        }
    }
}

func decodeCBOR(_ data: Data) throws -> CBORValue {
    var reader = CBORReader(data: [UInt8](data))
    let val = try reader.readValue()
    guard reader.pos == data.count else { throw CBORDecodeError() }
    return val
}

// MARK: - CTAPHID Framing

let CTAPHID_PACKET_SIZE = 64
let CTAPHID_BROADCAST_CID: UInt32 = 0xFFFF_FFFF
let CTAPHID_CMD_INIT: UInt8 = 0x86
let CTAPHID_CMD_CBOR: UInt8 = 0x90
let CTAPHID_CMD_CANCEL: UInt8 = 0x91
let CTAPHID_CMD_ERROR: UInt8 = 0xBF
let CTAPHID_CMD_KEEPALIVE: UInt8 = 0xBB

func packetizeCTAPHID(cid: UInt32, cmd: UInt8, payload: Data) -> [Data] {
    var packets: [Data] = []
    let total = payload.count
    var offset = 0

    var initPkt = Data(count: CTAPHID_PACKET_SIZE)
    initPkt[0] = UInt8((cid >> 24) & 0xFF)
    initPkt[1] = UInt8((cid >> 16) & 0xFF)
    initPkt[2] = UInt8((cid >> 8) & 0xFF)
    initPkt[3] = UInt8(cid & 0xFF)
    initPkt[4] = cmd | 0x80
    initPkt[5] = UInt8((total >> 8) & 0xFF)
    initPkt[6] = UInt8(total & 0xFF)
    let firstChunk = min(total, CTAPHID_PACKET_SIZE - 7)
    if firstChunk > 0 {
        initPkt.replaceSubrange(7..<(7 + firstChunk), with: payload[0..<firstChunk])
    }
    packets.append(initPkt)
    offset += firstChunk

    var seq: UInt8 = 0
    while offset < total {
        var cont = Data(count: CTAPHID_PACKET_SIZE)
        cont[0] = UInt8((cid >> 24) & 0xFF)
        cont[1] = UInt8((cid >> 16) & 0xFF)
        cont[2] = UInt8((cid >> 8) & 0xFF)
        cont[3] = UInt8(cid & 0xFF)
        cont[4] = seq & 0x7F
        let take = min(total - offset, CTAPHID_PACKET_SIZE - 5)
        cont.replaceSubrange(5..<(5 + take), with: payload[offset..<(offset + take)])
        packets.append(cont)
        offset += take
        seq &+= 1
    }
    return packets
}

// MARK: - Crypto Helpers (CTAP2 PIN Protocol 1 & 2)

func aes256CBCEncrypt(key: Data, iv: Data, plaintext: Data) -> Data? {
    var outLen = 0
    var out = Data(count: plaintext.count + kCCBlockSizeAES128)
    let outCap = out.count
    let status = out.withUnsafeMutableBytes { outPtr in
        plaintext.withUnsafeBytes { inPtr in
            key.withUnsafeBytes { keyPtr in
                iv.withUnsafeBytes { ivPtr in
                    CCCrypt(
                        CCOperation(kCCEncrypt),
                        CCAlgorithm(kCCAlgorithmAES),
                        0, // no padding (CTAP2 pre-pads to 16-byte blocks)
                        keyPtr.baseAddress, key.count,
                        ivPtr.baseAddress,
                        inPtr.baseAddress, plaintext.count,
                        outPtr.baseAddress, outCap,
                        &outLen
                    )
                }
            }
        }
    }
    guard status == kCCSuccess else { return nil }
    return out.prefix(outLen)
}

func aes256CBCDecrypt(key: Data, iv: Data, ciphertext: Data) -> Data? {
    var outLen = 0
    var out = Data(count: ciphertext.count + kCCBlockSizeAES128)
    let outCap = out.count
    let status = out.withUnsafeMutableBytes { outPtr in
        ciphertext.withUnsafeBytes { inPtr in
            key.withUnsafeBytes { keyPtr in
                iv.withUnsafeBytes { ivPtr in
                    CCCrypt(
                        CCOperation(kCCDecrypt),
                        CCAlgorithm(kCCAlgorithmAES),
                        0,
                        keyPtr.baseAddress, key.count,
                        ivPtr.baseAddress,
                        inPtr.baseAddress, ciphertext.count,
                        outPtr.baseAddress, outCap,
                        &outLen
                    )
                }
            }
        }
    }
    guard status == kCCSuccess else { return nil }
    return out.prefix(outLen)
}

func hmacSHA256(key: Data, data: Data) -> Data {
    let mac = HMAC<SHA256>.authenticationCode(for: data, using: SymmetricKey(data: key))
    return Data(mac)
}

func randomBytes(_ count: Int) -> Data? {
    var data = Data(count: count)
    let rc = data.withUnsafeMutableBytes { buf -> Int32 in
        guard let base = buf.baseAddress else { return errSecParam }
        return SecRandomCopyBytes(kSecRandomDefault, count, base)
    }
    return rc == errSecSuccess ? data : nil
}

func derivePinProtocol2Keys(sharedSecret: Data) -> (hmacKey: Data, aesKey: Data) {
    let salt = Data(count: 32)
    let ikm = SymmetricKey(data: sharedSecret)
    let hmacSym = HKDF<SHA256>.deriveKey(
        inputKeyMaterial: ikm,
        salt: salt,
        info: Data("CTAP2 HMAC key".utf8),
        outputByteCount: 32
    )
    let aesSym = HKDF<SHA256>.deriveKey(
        inputKeyMaterial: ikm,
        salt: salt,
        info: Data("CTAP2 AES key".utf8),
        outputByteCount: 32
    )
    let hmacKey = hmacSym.withUnsafeBytes { Data($0) }
    let aesKey = aesSym.withUnsafeBytes { Data($0) }
    return (hmacKey, aesKey)
}

func computePinUvAuthParam(token: Data, protocolVersion: Int64, message: Data) -> Data {
    let full = hmacSHA256(key: token, data: message)
    return protocolVersion == 2 ? full : Data(full.prefix(16))
}

enum ExchangeResult {
    case packet(UInt8, Data)
    case timedOut
    case transportError
}

enum CTAPCBORResult {
    case cbor(status: UInt8, body: Data)
    case hidError(UInt8)
    case transportLost
}

func ctapHIDErrorDescription(_ code: UInt8) -> (String, String, String) {
    switch code {
    case 0x06: return ("NotAllowedError", "hid_busy", "Security key is busy with another request. Try again.")
    case 0x0B: return ("NotAllowedError", "hid_invalid_channel", "Security key channel was reset. Try again.")
    case 0x05: return ("NotAllowedError", "hid_timeout", "Timed out communicating with the security key.")
    default:   return ("NotAllowedError", String(format: "hid_0x%02x", code), String(format: "Security key HID error 0x%02x.", code))
    }
}

final class FIDOHIDDevice {
    let device: IOHIDDevice
    var cid: UInt32 = 0
    // Explicitly heap-owned report buffer whose address remains stable for the
    // entire lifetime of the asynchronous IOKit input report callback.
    private let reportBuf: UnsafeMutablePointer<UInt8>
    private var incoming: [Data] = []
    private let cond = NSCondition()
    private var runLoop: CFRunLoop?
    private let runLoopDone = DispatchSemaphore(value: 0)
    private var runLoopStarted = false
    private var closed = false

    init?(device: IOHIDDevice) {
        self.device = device
        self.reportBuf = UnsafeMutablePointer<UInt8>.allocate(capacity: CTAPHID_PACKET_SIZE)
        self.reportBuf.initialize(repeating: 0, count: CTAPHID_PACKET_SIZE)
        let ret = IOHIDDeviceOpen(device, IOOptionBits(kIOHIDOptionsTypeNone))
        guard ret == kIOReturnSuccess else {
            // Returning nil after initializing all stored properties invokes deinit,
            // which owns reportBuf.deallocate(). Mark closed so deinit skips IOHIDDeviceClose.
            self.closed = true
            return nil
        }

        let context = Unmanaged.passUnretained(self).toOpaque()
        IOHIDDeviceRegisterInputReportCallback(
            device,
            reportBuf,
            CTAPHID_PACKET_SIZE,
            { ctx, _, _, _, _, report, reportLength in
                guard let ctx = ctx else { return }
                let me = Unmanaged<FIDOHIDDevice>.fromOpaque(ctx).takeUnretainedValue()
                let pkt = Data(bytes: report, count: reportLength)
                me.cond.lock()
                if !me.closed {
                    me.incoming.append(pkt)
                    me.cond.signal()
                }
                me.cond.unlock()
            },
            context
        )

        let readySem = DispatchSemaphore(value: 0)
        Thread.detachNewThread {
            guard let rl = CFRunLoopGetCurrent() else {
                readySem.signal()
                self.runLoopDone.signal()
                return
            }
            self.cond.lock()
            self.runLoop = rl
            self.runLoopStarted = true
            self.cond.unlock()
            IOHIDDeviceScheduleWithRunLoop(device, rl, CFRunLoopMode.defaultMode.rawValue)
            readySem.signal()
            CFRunLoopRun()
            IOHIDDeviceUnscheduleFromRunLoop(device, rl, CFRunLoopMode.defaultMode.rawValue)
            self.runLoopDone.signal()
        }
        readySem.wait()
    }

    deinit {
        close()
        reportBuf.deallocate()
    }

    func close() {
        cond.lock()
        if closed {
            cond.unlock()
            return
        }
        closed = true
        let rl = runLoop
        let shouldJoin = runLoopStarted
        cond.broadcast()
        cond.unlock()
        if shouldJoin, let rl = rl {
            CFRunLoopPerformBlock(rl, CFRunLoopMode.defaultMode.rawValue) {
                CFRunLoopStop(rl)
            }
            CFRunLoopWakeUp(rl)
            runLoopDone.wait()
        }
        IOHIDDeviceClose(device, IOOptionBits(kIOHIDOptionsTypeNone))
    }

    func sendPacket(_ pkt: Data) -> Bool {
        var bytes = [UInt8](pkt)
        let r = IOHIDDeviceSetReport(device, kIOHIDReportTypeOutput, 0, &bytes, bytes.count)
        return r == kIOReturnSuccess
    }

    func readPacket(timeoutSec: Double) -> Data? {
        let deadline = Date().addingTimeInterval(timeoutSec)
        cond.lock()
        defer { cond.unlock() }
        while incoming.isEmpty && !closed {
            if !cond.wait(until: deadline) { return nil }
        }
        guard !incoming.isEmpty else { return nil }
        return incoming.removeFirst()
    }

    func exchange(cid: UInt32, cmd: UInt8, payload: Data, timeoutSec: Double, onTouchNeeded: () -> Void) -> ExchangeResult {
        for pkt in packetizeCTAPHID(cid: cid, cmd: cmd, payload: payload) {
            guard sendPacket(pkt) else { return .transportError }
        }
        let deadline = Date().addingTimeInterval(timeoutSec)
        var emittedTouch = false
        var sawKeepalive = false
        while Date() < deadline {
            let remaining = max(0.05, deadline.timeIntervalSinceNow)
            guard let pkt = readPacket(timeoutSec: remaining) else {
                return (sawKeepalive || Date() >= deadline) ? .timedOut : .transportError
            }
            guard pkt.count >= 7 else { return .transportError }
            let respCid = (UInt32(pkt[0]) << 24) | (UInt32(pkt[1]) << 16) | (UInt32(pkt[2]) << 8) | UInt32(pkt[3])
            if respCid != cid { continue }
            let respCmd = pkt[4]
            guard (respCmd & 0x80) != 0 else { continue }
            let bcnt = (Int(pkt[5]) << 8) | Int(pkt[6])
            var data = Data(pkt[7..<min(pkt.count, 7 + bcnt)])
            var expectedSeq: UInt8 = 0
            while data.count < bcnt {
                let rem2 = max(0.05, deadline.timeIntervalSinceNow)
                guard let cont = readPacket(timeoutSec: rem2) else {
                    return (sawKeepalive || Date() >= deadline) ? .timedOut : .transportError
                }
                guard cont.count >= 5 else { return .transportError }
                let cCid = (UInt32(cont[0]) << 24) | (UInt32(cont[1]) << 16) | (UInt32(cont[2]) << 8) | UInt32(cont[3])
                if cCid != cid { continue }
                if cont[4] != expectedSeq { continue }
                let need = min(bcnt - data.count, cont.count - 5)
                data.append(cont[5..<(5 + need)])
                expectedSeq &+= 1
            }
            if respCmd == CTAPHID_CMD_KEEPALIVE {
                sawKeepalive = true
                if data.first == 0x02 && !emittedTouch {
                    emittedTouch = true
                    onTouchNeeded()
                }
                continue
            }
            return .packet(respCmd, data)
        }
        return .timedOut
    }

    func initChannel() -> Bool {
        var nonce = Data(count: 8)
        _ = nonce.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 8, $0.baseAddress!) }
        guard case .packet(let respCmd, let data) = exchange(cid: CTAPHID_BROADCAST_CID, cmd: CTAPHID_CMD_INIT, payload: nonce, timeoutSec: 3.0, onTouchNeeded: {}),
              respCmd == CTAPHID_CMD_INIT,
              data.count >= 12,
              data.prefix(8) == nonce else {
            return false
        }
        cid = (UInt32(data[8]) << 24) | (UInt32(data[9]) << 16) | (UInt32(data[10]) << 8) | UInt32(data[11])
        return cid != 0
    }

    func ctapCBORResult(command: UInt8, body: CBORValue?, timeoutSec: Double, onTouchNeeded: () -> Void) -> CTAPCBORResult {
        var payload = Data([command])
        if let body = body {
            payload.append(encodeCBOR(body))
        }
        switch exchange(cid: cid, cmd: CTAPHID_CMD_CBOR, payload: payload, timeoutSec: timeoutSec, onTouchNeeded: onTouchNeeded) {
        case .timedOut:
            cancel()
            // Drain a bounded number of late response packets belonging to the
            // canceled transaction so they cannot be mistaken for the next
            // command's reply without allowing a noisy device to block forever.
            let drainDeadline = Date().addingTimeInterval(0.4)
            var drained = 0
            while drained < 16 && Date() < drainDeadline && readPacket(timeoutSec: 0.1) != nil {
                drained += 1
            }
            return .cbor(status: 0x3A, body: Data())
        case .transportError:
            return .transportLost
        case .packet(let respCmd, let data):
            if respCmd == CTAPHID_CMD_ERROR {
                return .hidError(data.first ?? 0x7F)
            }
            guard respCmd == CTAPHID_CMD_CBOR, let status = data.first else {
                return .transportLost
            }
            return .cbor(status: status, body: data.dropFirst())
        }
    }

    func ctapCBOR(command: UInt8, body: CBORValue?, timeoutSec: Double, onTouchNeeded: () -> Void) -> (UInt8, Data)? {
        if case .cbor(let status, let respBody) = ctapCBORResult(command: command, body: body, timeoutSec: timeoutSec, onTouchNeeded: onTouchNeeded) {
            return (status, respBody)
        }
        return nil
    }

    func cancel() {
        for pkt in packetizeCTAPHID(cid: cid, cmd: CTAPHID_CMD_CANCEL, payload: Data()) {
            _ = sendPacket(pkt)
        }
    }
}

func discoverFIDODevice() -> FIDOHIDDevice? {
    let manager = IOHIDManagerCreate(kCFAllocatorDefault, IOOptionBits(kIOHIDOptionsTypeNone))
    let match: [String: Any] = [
        kIOHIDDeviceUsagePageKey: 0xF1D0,
        kIOHIDDeviceUsageKey: 0x01,
    ]
    IOHIDManagerSetDeviceMatching(manager, match as CFDictionary)
    guard IOHIDManagerOpen(manager, IOOptionBits(kIOHIDOptionsTypeNone)) == kIOReturnSuccess else {
        return nil
    }
    let copied = IOHIDManagerCopyDevices(manager) as? Set<IOHIDDevice>
    // Close the enumerating manager BEFORE individually opening any copied device;
    // otherwise IOHIDManagerClose tears down the device connection opened below.
    IOHIDManagerClose(manager, IOOptionBits(kIOHIDOptionsTypeNone))
    guard let set = copied, !set.isEmpty else {
        return nil
    }
    for dev in set {
        if let fido = FIDOHIDDevice(device: dev) {
            if fido.initChannel() {
                return fido
            }
            fido.close()
        }
    }
    return nil
}

// MARK: - CTAP2 PIN Token Acquisition (PIN/UV Auth Protocol 2 & 1)

func supportedPinProtocols(device: FIDOHIDDevice) -> [Int64] {
    guard let (status, body) = device.ctapCBOR(command: 0x04, body: nil, timeoutSec: 3.0, onTouchNeeded: {}),
          status == 0x00,
          let info = try? decodeCBOR(body),
          case .array(let items)? = info.mapGet(int: 6) else {
        return [2, 1]
    }
    var out: [Int64] = []
    for item in items {
        if let v = item.intValue, (v == 1 || v == 2), !out.contains(v) {
            out.append(v)
        }
    }
    if out.isEmpty {
        return [2, 1]
    }
    // Prefer CTAP 2.1 Protocol 2 over Protocol 1 when both are advertised.
    return out.sorted(by: >)
}

enum PinAcquireResult {
    case ok(pinUvAuthToken: Data, protocolVersion: Int64)
    case terminalError(UInt8)
    case transportError
    case unsupportedProtocol
}

func isTerminalPinStatus(_ status: UInt8) -> Bool {
    // 0x31 PIN_INVALID, 0x32 PIN_BLOCKED, 0x34 PIN_AUTH_BLOCKED,
    // 0x35 PIN_NOT_SET, 0x36 PIN_REQUIRED (PUAT_REQUIRED)
    status == 0x31 || status == 0x32 || status == 0x34 || status == 0x35 || status == 0x36
}

func acquirePinTokenWithProtocol(
    device: FIDOHIDDevice,
    pin: String,
    protoVer: Int64,
    permission: UInt8,
    rpId: String
) -> PinAcquireResult {
    // 1. getKeyAgreement (subCommand = 0x02)
    let kaReq: CBORValue = .map([
        (.int(1), .int(protoVer)),
        (.int(2), .int(2)), // subCommand = getKeyAgreement
    ])
    let kaStatus: UInt8
    let kaBody: Data
    switch device.ctapCBORResult(command: 0x06, body: kaReq, timeoutSec: 5.0, onTouchNeeded: {}) {
    case .cbor(let st, let b):
        kaStatus = st
        kaBody = b
    case .transportLost:
        return .transportError
    case .hidError:
        return .unsupportedProtocol
    }
    guard kaStatus == 0x00,
          let kaMap = try? decodeCBOR(kaBody),
          let keyAgreement = kaMap.mapGet(int: 1),
          let x = keyAgreement.mapGet(int: -2)?.bytesValue,
          let y = keyAgreement.mapGet(int: -3)?.bytesValue,
          x.count == 32, y.count == 32 else {
        return .unsupportedProtocol
    }

    var peerRaw = Data([0x04])
    peerRaw.append(x)
    peerRaw.append(y)
    guard let peerPub = try? P256.KeyAgreement.PublicKey(x963Representation: peerRaw) else {
        return .unsupportedProtocol
    }
    let ephPriv = P256.KeyAgreement.PrivateKey()
    let ephX963 = ephPriv.publicKey.x963Representation
    let ephX = Data(ephX963[1..<33])
    let ephY = Data(ephX963[33..<65])

    guard let sharedSecret = try? ephPriv.sharedSecretFromKeyAgreement(with: peerPub) else {
        return .unsupportedProtocol
    }
    let sharedBytes = sharedSecret.withUnsafeBytes { Data($0) }
    let pinHash16 = Data(SHA256.hash(data: Data(pin.utf8)).prefix(16))

    // FIDO2 CTAP 2.1 §6.5.6 (Protocol 1) and §6.5.7 (Protocol 2) both define
    // encrypt(key, demPlaintext) as unpadded AES-256-CBC over exact 16-byte
    // block multiples (LEFT(SHA-256(pin), 16) is 16 bytes; pinUvAuthToken is
    // 16 or 32 bytes). Protocol 2 prepends a random 16-byte IV; PKCS#7 padding
    // MUST NOT be applied (matches Yubico/python-fido2 PinProtocolV2).
    let aesKey: Data
    let encPinHash: Data
    if protoVer == 2 {
        let (_, derivedAES) = derivePinProtocol2Keys(sharedSecret: sharedBytes)
        aesKey = derivedAES
        guard let iv = randomBytes(16),
              let ct = aes256CBCEncrypt(key: aesKey, iv: iv, plaintext: pinHash16) else {
            return .unsupportedProtocol
        }
        var combined = Data()
        combined.append(iv)
        combined.append(ct)
        encPinHash = combined
    } else {
        aesKey = Data(SHA256.hash(data: sharedBytes))
        guard let ct = aes256CBCEncrypt(key: aesKey, iv: Data(count: 16), plaintext: pinHash16) else {
            return .unsupportedProtocol
        }
        encPinHash = ct
    }

    let cosePlatformKey: CBORValue = .map([
        (.int(1), .int(2)),  // EC2
        (.int(3), .int(-25)), // ECDH-ES+HKDF-256
        (.int(-1), .int(1)), // P-256
        (.int(-2), .bytes(ephX)),
        (.int(-3), .bytes(ephY)),
    ])

    func decryptToken(_ encToken: Data) -> Data? {
        // CTAP 2.1 §6.5.7: Protocol 2 ciphertext is 16-byte IV || AES-256-CBC-NoPadding(token),
        // yielding an exact 32-byte pinUvAuthToken (16 or 32 bytes for Protocol 1).
        if protoVer == 2 {
            guard encToken.count >= 32, encToken.count % 16 == 0 else { return nil }
            let iv = Data(encToken.prefix(16))
            let ct = Data(encToken.dropFirst(16))
            guard let pt = aes256CBCDecrypt(key: aesKey, iv: iv, ciphertext: ct),
                  pt.count == 32 else { return nil }
            return pt
        }
        guard let pt = aes256CBCDecrypt(key: aesKey, iv: Data(count: 16), ciphertext: encToken),
              pt.count == 16 || pt.count == 32 else { return nil }
        return pt
    }

    // CTAP 2.1: prefer getPinUvAuthTokenUsingPinWithPermissions (0x09) on protocol 2,
    // falling back to legacy getPinToken (0x05) when unsupported.
    if protoVer == 2 {
        let permReq: CBORValue = .map([
            (.int(1), .int(protoVer)),
            (.int(2), .int(9)), // subCommand = getPinUvAuthTokenUsingPinWithPermissions
            (.int(3), cosePlatformKey),
            (.int(6), .bytes(encPinHash)),
            (.int(9), .int(Int64(permission))),
            (.int(10), .text(rpId)),
        ])
        switch device.ctapCBORResult(command: 0x06, body: permReq, timeoutSec: 5.0, onTouchNeeded: {}) {
        case .transportLost:
            return .transportError
        case .hidError:
            break
        case .cbor(let tokStatus, let tokBody):
            if tokStatus == 0x00,
               let tokMap = try? decodeCBOR(tokBody),
               let encToken = tokMap.mapGet(int: 2)?.bytesValue,
               let pinToken = decryptToken(encToken) {
                return .ok(pinUvAuthToken: pinToken, protocolVersion: protoVer)
            }
            // Invalid PIN / blocked PIN must not fall through and burn another retry.
            if isTerminalPinStatus(tokStatus) {
                return .terminalError(tokStatus)
            }
        }
    }

    let tokenReq: CBORValue = .map([
        (.int(1), .int(protoVer)),
        (.int(2), .int(5)), // subCommand = getPinToken
        (.int(3), cosePlatformKey),
        (.int(6), .bytes(encPinHash)),
    ])
    let tokStatus: UInt8
    let tokBody: Data
    switch device.ctapCBORResult(command: 0x06, body: tokenReq, timeoutSec: 5.0, onTouchNeeded: {}) {
    case .transportLost:
        return .transportError
    case .hidError:
        return .unsupportedProtocol
    case .cbor(let st, let b):
        tokStatus = st
        tokBody = b
    }
    if isTerminalPinStatus(tokStatus) {
        return .terminalError(tokStatus)
    }
    guard tokStatus == 0x00,
          let tokMap = try? decodeCBOR(tokBody),
          let encToken = tokMap.mapGet(int: 2)?.bytesValue,
          let pinToken = decryptToken(encToken) else {
        return .unsupportedProtocol
    }
    return .ok(pinUvAuthToken: pinToken, protocolVersion: protoVer)
}

func acquirePinToken(device: FIDOHIDDevice, pin: String, permission: UInt8, rpId: String) -> PinAcquireResult {
    for protoVer in supportedPinProtocols(device: device) {
        let res = acquirePinTokenWithProtocol(
            device: device,
            pin: pin,
            protoVer: protoVer,
            permission: permission,
            rpId: rpId
        )
        switch res {
        case .ok, .terminalError, .transportError:
            return res
        case .unsupportedProtocol:
            continue
        }
    }
    return .unsupportedProtocol
}

func pinAcquireErrorResponse(_ res: PinAcquireResult) -> [String: Any] {
    switch res {
    case .transportError:
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "transport_error", "error": "Lost connection to your security key. Please reconnect it and try again."]
    case .terminalError(let status):
        if status == 0x36 {
            emitJSON(["event": "pin_required"])
        }
        let (name, code, msg) = ctapErrorDescription(status)
        return ["ok": false, "errorName": name, "errorCode": code, "error": msg]
    case .unsupportedProtocol, .ok:
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "pin_invalid", "error": "Could not verify security key PIN."]
    }
}

// MARK: - CTAP2 Operations

func ctapErrorDescription(_ status: UInt8) -> (String, String, String) {
    switch status {
    case 0x2E: return ("NotAllowedError", "no_credentials", "No matching credential found on this security key.")
    case 0x19: return ("InvalidStateError", "credential_excluded", "This security key is already registered for this site.")
    case 0x31: return ("NotAllowedError", "pin_invalid", "Incorrect security key PIN.")
    case 0x32: return ("NotAllowedError", "pin_blocked", "Security key PIN is blocked.")
    case 0x34: return ("NotAllowedError", "pin_auth_blocked", "Security key PIN authentication is temporarily blocked. Reinsert your security key and try again.")
    case 0x35: return ("NotAllowedError", "pin_not_set", "This security key does not have a PIN configured.")
    case 0x36: return ("NotAllowedError", "pin_required", "This security key requires a PIN.")
    case 0x3A: return ("NotAllowedError", "user_action_timeout", "Timed out waiting for you to touch your security key.")
    case 0x2D: return ("AbortError", "cancelled", "Security key request was cancelled.")
    default:   return ("NotAllowedError", String(format: "ctap_0x%02x", status), String(format: "Security key returned error 0x%02x.", status))
    }
}

func runGetAssertion(device: FIDOHIDDevice, req: [String: Any]) -> [String: Any] {
    guard let rpId = req["rpId"] as? String,
          let cdHashStr = req["clientDataHash"] as? String,
          let cdHash = base64URLDecode(cdHashStr), cdHash.count == 32 else {
        return ["ok": false, "errorName": "NotSupportedError", "errorCode": "invalid_request", "error": "Missing rpId or clientDataHash."]
    }

    var mapPairs: [(CBORValue, CBORValue)] = [
        (.int(1), .text(rpId)),
        (.int(2), .bytes(cdHash)),
    ]

    if let allow = req["allowCredentials"] as? [[String: Any]], !allow.isEmpty {
        var list: [CBORValue] = []
        for item in allow {
            if let idStr = item["id"] as? String, let idData = base64URLDecode(idStr) {
                list.append(.map([
                    (.text("type"), .text("public-key")),
                    (.text("id"), .bytes(idData)),
                ]))
            }
        }
        if !list.isEmpty {
            mapPairs.append((.int(3), .array(list)))
        }
    }

    var optionsPairs: [(CBORValue, CBORValue)] = [(.text("up"), .bool(true))]
    let uvRequested = (req["userVerification"] as? String)?.lowercased() == "required"
    if let pin = req["pin"] as? String, !pin.isEmpty {
        let pinRes = acquirePinToken(device: device, pin: pin, permission: 0x02, rpId: rpId)
        guard case .ok(let pinToken, let protoVer) = pinRes else {
            return pinAcquireErrorResponse(pinRes)
        }
        let pinAuth = computePinUvAuthParam(token: pinToken, protocolVersion: protoVer, message: cdHash)
        mapPairs.append((.int(6), .bytes(pinAuth)))
        mapPairs.append((.int(7), .int(protoVer)))
    } else if uvRequested {
        optionsPairs.append((.text("uv"), .bool(true)))
    }
    mapPairs.append((.int(5), .map(optionsPairs)))

    let timeoutSec = min(120.0, max(5.0, Double((req["timeoutMs"] as? Int) ?? 90_000) / 1000.0))
    let cborRes = device.ctapCBORResult(command: 0x02, body: .map(mapPairs), timeoutSec: timeoutSec, onTouchNeeded: {
        emitJSON(["event": "touch_required"])
    })
    let status: UInt8
    let body: Data
    switch cborRes {
    case .cbor(let s, let b):
        status = s
        body = b
    case .hidError(let code):
        let (name, errCode, msg) = ctapHIDErrorDescription(code)
        return ["ok": false, "errorName": name, "errorCode": errCode, "error": msg]
    case .transportLost:
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "transport_error", "error": "Lost connection to security key."]
    }

    if status != 0x00 {
        let (name, code, msg) = ctapErrorDescription(status)
        if status == 0x36 { emitJSON(["event": "pin_required"]) }
        return ["ok": false, "errorName": name, "errorCode": code, "error": msg]
    }

    guard let resp = try? decodeCBOR(body),
          let authData = resp.mapGet(int: 2)?.bytesValue,
          let signature = resp.mapGet(int: 3)?.bytesValue else {
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "malformed_response", "error": "Security key returned an unreadable assertion."]
    }

    var credIdData = resp.mapGet(int: 1)?.mapGet(text: "id")?.bytesValue
    if credIdData == nil, let allow = req["allowCredentials"] as? [[String: Any]], allow.count == 1,
       let firstId = allow[0]["id"] as? String {
        credIdData = base64URLDecode(firstId)
    }
    guard let finalCredId = credIdData else {
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "missing_credential_id", "error": "Security key response omitted credential ID."]
    }

    var credObj: [String: Any] = [
        "id": base64URLEncode(finalCredId),
        "rawId": base64URLEncode(finalCredId),
        "type": "public-key",
        "authenticatorAttachment": "cross-platform",
        "authenticatorData": base64URLEncode(authData),
        "signature": base64URLEncode(signature),
    ]
    if let userId = resp.mapGet(int: 4)?.mapGet(text: "id")?.bytesValue {
        credObj["userHandle"] = base64URLEncode(userId)
    }
    return ["ok": true, "credential": credObj]
}

func runMakeCredential(device: FIDOHIDDevice, req: [String: Any]) -> [String: Any] {
    guard let rpId = req["rpId"] as? String,
          let cdHashStr = req["clientDataHash"] as? String,
          let cdHash = base64URLDecode(cdHashStr), cdHash.count == 32,
          let userDict = req["user"] as? [String: Any],
          let userIdStr = userDict["id"] as? String,
          let userId = base64URLDecode(userIdStr),
          let userName = userDict["name"] as? String else {
        return ["ok": false, "errorName": "NotSupportedError", "errorCode": "invalid_request", "error": "Missing required registration parameters."]
    }

    let rpName = (req["rpName"] as? String) ?? rpId
    let displayName = (userDict["displayName"] as? String) ?? userName

    var pubKeyParams: [CBORValue] = []
    if let rawParams = req["pubKeyCredParams"] as? [[String: Any]] {
        for p in rawParams {
            if let alg = p["alg"] as? Int {
                pubKeyParams.append(.map([
                    (.text("type"), .text("public-key")),
                    (.text("alg"), .int(Int64(alg))),
                ]))
            }
        }
    }
    if pubKeyParams.isEmpty {
        pubKeyParams = [
            .map([(.text("type"), .text("public-key")), (.text("alg"), .int(-7))]),
            .map([(.text("type"), .text("public-key")), (.text("alg"), .int(-8))]),
            .map([(.text("type"), .text("public-key")), (.text("alg"), .int(-257))]),
        ]
    }

    var mapPairs: [(CBORValue, CBORValue)] = [
        (.int(1), .bytes(cdHash)),
        (.int(2), .map([(.text("id"), .text(rpId)), (.text("name"), .text(rpName))])),
        (.int(3), .map([(.text("id"), .bytes(userId)), (.text("name"), .text(userName)), (.text("displayName"), .text(displayName))])),
        (.int(4), .array(pubKeyParams)),
    ]

    if let excl = req["excludeCredentials"] as? [[String: Any]], !excl.isEmpty {
        var list: [CBORValue] = []
        for item in excl {
            if let idStr = item["id"] as? String, let idData = base64URLDecode(idStr) {
                list.append(.map([(.text("type"), .text("public-key")), (.text("id"), .bytes(idData))]))
            }
        }
        if !list.isEmpty {
            mapPairs.append((.int(5), .array(list)))
        }
    }

    var makeOptions: [(CBORValue, CBORValue)] = []
    let authSel = req["authenticatorSelection"] as? [String: Any]
    let rkRequired =
        ((req["residentKey"] as? String)?.lowercased() == "required") ||
        ((authSel?["residentKey"] as? String)?.lowercased() == "required") ||
        ((authSel?["requireResidentKey"] as? Bool) == true)
    if rkRequired {
        makeOptions.append((.text("rk"), .bool(true)))
    }
    let uvRequired =
        ((req["userVerification"] as? String)?.lowercased() == "required") ||
        ((authSel?["userVerification"] as? String)?.lowercased() == "required")
    if let pin = req["pin"] as? String, !pin.isEmpty {
        let pinRes = acquirePinToken(device: device, pin: pin, permission: 0x01, rpId: rpId)
        guard case .ok(let pinToken, let protoVer) = pinRes else {
            return pinAcquireErrorResponse(pinRes)
        }
        let pinAuth = computePinUvAuthParam(token: pinToken, protocolVersion: protoVer, message: cdHash)
        mapPairs.append((.int(8), .bytes(pinAuth)))
        mapPairs.append((.int(9), .int(protoVer)))
    } else if uvRequired {
        makeOptions.append((.text("uv"), .bool(true)))
    }
    if !makeOptions.isEmpty {
        mapPairs.append((.int(7), .map(makeOptions)))
    }

    let timeoutSec = min(120.0, max(5.0, Double((req["timeoutMs"] as? Int) ?? 90_000) / 1000.0))
    let cborRes = device.ctapCBORResult(command: 0x01, body: .map(mapPairs), timeoutSec: timeoutSec, onTouchNeeded: {
        emitJSON(["event": "touch_required"])
    })
    let status: UInt8
    let body: Data
    switch cborRes {
    case .cbor(let s, let b):
        status = s
        body = b
    case .hidError(let code):
        let (name, errCode, msg) = ctapHIDErrorDescription(code)
        return ["ok": false, "errorName": name, "errorCode": errCode, "error": msg]
    case .transportLost:
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "transport_error", "error": "Lost connection to security key."]
    }

    if status != 0x00 {
        let (name, code, msg) = ctapErrorDescription(status)
        if status == 0x36 { emitJSON(["event": "pin_required"]) }
        return ["ok": false, "errorName": name, "errorCode": code, "error": msg]
    }

    guard let resp = try? decodeCBOR(body),
          let fmt = resp.mapGet(int: 1)?.textValue,
          let authData = resp.mapGet(int: 2)?.bytesValue,
          let attStmt = resp.mapGet(int: 3),
          authData.count >= 55 else {
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "malformed_response", "error": "Security key returned an unreadable attestation."]
    }

    let credIdLen = (Int(authData[53]) << 8) | Int(authData[54])
    guard credIdLen > 0, authData.count >= 55 + credIdLen else {
        return ["ok": false, "errorName": "NotAllowedError", "errorCode": "malformed_authdata", "error": "Security key attestation had invalid credential ID."]
    }
    let credId = authData[55..<(55 + credIdLen)]

    let attObj = encodeCBOR(.map([
        (.text("fmt"), .text(fmt)),
        (.text("attStmt"), attStmt),
        (.text("authData"), .bytes(authData)),
    ]))

    return [
        "ok": true,
        "credential": [
            "id": base64URLEncode(credId),
            "rawId": base64URLEncode(credId),
            "type": "public-key",
            "authenticatorAttachment": "cross-platform",
            "attestationObject": base64URLEncode(attObj),
            "authenticatorData": base64URLEncode(authData),
            "transports": ["usb"],
        ],
    ]
}

// MARK: - Self Test

func runSelfTest() -> Int32 {
    let sample: CBORValue = .map([
        (.text("rpId"), .text("github.com")),
        (.int(1), .bytes(Data([1, 2, 3, 4]))),
        (.int(-7), .bool(true)),
    ])
    let enc = encodeCBOR(sample)
    guard let dec = try? decodeCBOR(enc),
          dec.mapGet(text: "rpId")?.textValue == "github.com",
          dec.mapGet(int: 1)?.bytesValue == Data([1, 2, 3, 4]),
          dec.mapGet(int: -7)?.boolValue == true else {
        fputs("self-test failed: CBOR roundtrip mismatch\n", stderr)
        return 1
    }
    let bigPayload = Data((0..<140).map { UInt8($0 & 0xFF) })
    let pkts = packetizeCTAPHID(cid: 0x01020304, cmd: CTAPHID_CMD_CBOR, payload: bigPayload)
    guard pkts.count == 3, pkts.allSatisfy({ $0.count == CTAPHID_PACKET_SIZE }) else {
        fputs("self-test failed: CTAPHID packetizer\n", stderr)
        return 1
    }
    let (p2Hmac, p2Aes) = derivePinProtocol2Keys(sharedSecret: Data(repeating: 0xAB, count: 32))
    let p2Plain = Data(repeating: 0x11, count: 16)
    let p2IV = Data(repeating: 0x22, count: 16)
    guard p2Hmac.count == 32, p2Aes.count == 32,
          let p2Ct = aes256CBCEncrypt(key: p2Aes, iv: p2IV, plaintext: p2Plain),
          let p2Dec = aes256CBCDecrypt(key: p2Aes, iv: p2IV, ciphertext: p2Ct),
          p2Dec == p2Plain,
          computePinUvAuthParam(token: p2Hmac, protocolVersion: 2, message: p2Plain).count == 32,
          computePinUvAuthParam(token: p2Hmac, protocolVersion: 1, message: p2Plain).count == 16 else {
        fputs("self-test failed: CTAP2 PIN protocol 2 crypto\n", stderr)
        return 1
    }
    emitJSON(["ok": true, "selfTest": "passed"])
    return 0
}

// MARK: - Entry Point

if CommandLine.arguments.contains("--self-test") {
    exit(runSelfTest())
}

let inputData = FileHandle.standardInput.readDataToEndOfFile()
guard let req = (try? JSONSerialization.jsonObject(with: inputData, options: [])) as? [String: Any],
      let op = req["operation"] as? String else {
    emitJSON(["ok": false, "errorName": "NotSupportedError", "errorCode": "invalid_input", "error": "Invalid JSON input."])
    exit(0)
}

guard let device = discoverFIDODevice() else {
    emitJSON([
        "ok": false,
        "errorName": "NotAllowedError",
        "errorCode": "no_key_found",
        "error": "No hardware security key detected. Plug in your security key (such as a YubiKey) and try again.",
    ])
    exit(0)
}
defer { device.close() }

signal(SIGTERM, SIG_IGN)
let termSrc = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
termSrc.setEventHandler {
    device.cancel()
    device.close()
    exit(0)
}
termSrc.resume()

if op == "get" {
    emitJSON(runGetAssertion(device: device, req: req))
} else if op == "create" {
    emitJSON(runMakeCredential(device: device, req: req))
} else {
    emitJSON(["ok": false, "errorName": "NotSupportedError", "errorCode": "unsupported_operation", "error": "Unsupported WebAuthn operation."])
}

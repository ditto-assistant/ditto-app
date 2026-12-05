import Capacitor
import Foundation
import Network
import UIKit

/// Foreground-only iOS egress relay Capacitor plugin (`deviceKind: "ios"`).
///
/// Architectural constraints (DITTO-3595 verdict):
/// - Zero NetworkExtension entitlements (`NEPacketTunnelProvider` / `NEAppProxyProvider`).
/// - Zero background-mode abuse (never uses silent audio, fake location, or PushKit).
/// - Runs strictly while the app is in the foreground (default mode: only while
///   the Live browser view is open).
/// - On `didEnterBackgroundNotification`, stops accepting new stream opens,
///   gives active streams a brief bounded drain (<= 5s via `beginBackgroundTask`),
///   then closes the WebSocket cleanly with `pauseReason = "backgrounded"`.
/// - Enforces Wi-Fi-only default (`NWPathMonitor`), optional charging-only,
///   daily byte cap, allowlisted ports 80/443, and full fail-closed SSRF /
///   DNS-rebinding protection via `DittoEgressPolicy`.
@objc(DittoMobileEgressPlugin)
public class DittoMobileEgressPlugin: CAPPlugin, CAPBridgedPlugin, URLSessionWebSocketDelegate {
    public let identifier = "DittoMobileEgressPlugin"
    public let jsName = "DittoMobileEgress"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "updateLimits", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "resetDailyUsage", returnType: CAPPluginReturnPromise),
    ]

    private static let defaultDailyCapBytes: Int64 = 250 * 1024 * 1024
    private static let defaultHeartbeatIntervalSec = 30
    private static let defaultLeaseTtlSec = 90
    private static let batteryStateWaitSeconds: TimeInterval = 1.5
    private static let streamIdleTimeoutSeconds: TimeInterval = 120.0
    private static let backgroundDrainGraceSeconds: TimeInterval = 5.0
    private static let usageDateKey = "ditto_mobile_egress_usage_date"
    private static let usageSentKey = "ditto_mobile_egress_bytes_sent"
    private static let usageRecvKey = "ditto_mobile_egress_bytes_received"

    private final class StreamEntry {
        let streamId: UInt32
        var connection: NWConnection?
        var opening = true
        var closed = false
        var pendingWrites: [Data] = []
        var pendingBytes = 0
        var pendingEof = false
        var sendWindow = DittoEgressProtocol.initialStreamWindow
        var unackedRx = 0
        var readingPaused = false
        var idleTimer: DispatchSourceTimer?

        init(streamId: UInt32) {
            self.streamId = streamId
        }
    }

    private let stateQueue = DispatchQueue(label: "ai.omniaura.ditto.mobile-egress")
    private let dialQueue = DispatchQueue(
        label: "ai.omniaura.ditto.mobile-egress.dial",
        attributes: .concurrent
    )
    private let rateLimiter = DittoEgressPolicy.HostRateLimiter()

    private var urlSession: URLSession?
    private var webSocketTask: URLSessionWebSocketTask?
    private var pathMonitor: NWPathMonitor?
    private var heartbeatTimer: DispatchSourceTimer?
    private var lifecycleObservers: [NSObjectProtocol] = []
    private var backgroundDrainTask: UIBackgroundTaskIdentifier = .invalid
    private var activeRelayURL: URL?
    private var activeToken: String?
    private var lastLivenessAt: Date?
    private var staleHeartbeatTimeoutSeconds: TimeInterval = TimeInterval(DittoMobileEgressPlugin.defaultLeaseTtlSec)
    private var pendingBatteryStartCall: CAPPluginCall?
    private var pendingBatteryStartTimer: DispatchSourceTimer?
    private var lifecycleGen: UInt64 = 0

    private var isOnWifi = false
    private var isCharging = false
    private var isBackgrounded = false

    private var wifiOnly = true
    private var chargingOnly = false
    private var dailyCapBytes: Int64 = DittoMobileEgressPlugin.defaultDailyCapBytes
    private var state = "off" // off | paused | connecting | connected | disconnected
    private var pauseReason = ""
    private var leaseId = ""
    private var leaseExpiresAt = ""
    private var deviceId = ""
    private var deviceName = ""
    private var maxStreams = DittoEgressProtocol.maxConcurrentStreams
    private var closeCode = 0
    private var replaced = false
    private var revoked = false
    private var authFailed = false
    private var ready = false
    private var statusSeq = 0
    private var totalStreams: Int64 = 0
    private var bytesSentToday: Int64 = 0
    private var bytesReceivedToday: Int64 = 0
    private var usageDate = ""
    private var streams: [UInt32: StreamEntry] = [:]

    override public func load() {
        super.load()
        stateQueue.sync {
            loadDailyUsageLocked()
        }
        startPathMonitor()
        installLifecycleObservers()
    }

    deinit {
        pathMonitor?.cancel()
        for obs in lifecycleObservers {
            NotificationCenter.default.removeObserver(obs)
        }
        stateQueue.sync {
            lifecycleGen &+= 1
            activeRelayURL = nil
            activeToken = nil
            tearDownLocked(nextState: "off", reason: "")
            cancelPendingBatteryStartLocked()
        }
    }

    @objc func getStatus(_ call: CAPPluginCall) {
        let snapshot = stateQueue.sync {
            rolloverDailyUsageIfNeededLocked()
            return buildStatusLocked()
        }
        call.resolve(snapshot)
    }

    @objc func start(_ call: CAPPluginCall) {
        guard call.getBool("optIn") == true else {
            call.reject("Explicit user opt-in is required.")
            return
        }
        guard
            let token = call.getString("token"), !token.isEmpty,
            let apiBase = call.getString("apiBase"), !apiBase.isEmpty
        else {
            call.reject("Missing authentication token or API base.")
            return
        }
        let allowLocal = call.getBool("allowLocal") ?? false
        let relayURL: URL
        do {
            relayURL = try DittoEgressPolicy.validateRelayURL(apiBase, allowLocal: allowLocal)
        } catch let err as DittoEgressPolicy.PolicyError {
            call.reject(err.message)
            return
        } catch {
            call.reject("Unsupported Ditto API.")
            return
        }

        let requestedWifiOnly = call.getBool("wifiOnly") ?? true
        let requestedChargingOnly = call.getBool("chargingOnly") ?? false
        let requestedCap = Int64(call.getInt("dailyCapBytes") ?? Int(Self.defaultDailyCapBytes))
        let requestedDeviceId = sanitizeId(call.getString("deviceId") ?? "")
        let requestedDeviceName = (call.getString("deviceName") ?? "").trimmingCharacters(in: .whitespacesAndNewlines)

        let startGen: UInt64 = stateQueue.sync {
            lifecycleGen &+= 1
            return lifecycleGen
        }

        DispatchQueue.main.async {
            UIDevice.current.isBatteryMonitoringEnabled = true
            let batteryState = UIDevice.current.batteryState
            let currentlyBackgrounded = UIApplication.shared.applicationState == .background
            let fallbackName = UIDevice.current.name

            self.stateQueue.async {
                guard self.lifecycleGen == startGen else {
                    let snap = self.buildStatusLocked()
                    DispatchQueue.main.async { call.resolve(snap) }
                    return
                }
                self.cancelPendingBatteryStartLocked()
                self.activeRelayURL = relayURL
                self.activeToken = token
                self.isBackgrounded = currentlyBackgrounded
                self.wifiOnly = requestedWifiOnly
                self.chargingOnly = requestedChargingOnly
                self.dailyCapBytes = requestedCap > 0 ? requestedCap : Self.defaultDailyCapBytes
                self.deviceId = requestedDeviceId
                self.deviceName = requestedDeviceName.isEmpty ? fallbackName : requestedDeviceName

                self.rolloverDailyUsageIfNeededLocked()

                if requestedChargingOnly && batteryState == .unknown {
                    if let nonBatteryBlock = self.checkNonChargingPreconditionsLocked() {
                        self.tearDownLocked(nextState: "paused", reason: nonBatteryBlock)
                        let snap = self.buildStatusLocked()
                        DispatchQueue.main.async { call.resolve(snap) }
                        return
                    }
                    // Battery monitoring was just enabled; wait briefly for the initial
                    // batteryStateDidChangeNotification before failing closed.
                    self.pendingBatteryStartCall = call
                    let timer = DispatchSource.makeTimerSource(queue: self.stateQueue)
                    timer.schedule(deadline: .now() + Self.batteryStateWaitSeconds)
                    timer.setEventHandler { [weak self] in
                        guard let self else { return }
                        DispatchQueue.main.async {
                            let latest = UIDevice.current.batteryState
                            self.stateQueue.async {
                                guard self.lifecycleGen == startGen else { return }
                                self.completePendingBatteryStartLocked(batteryState: latest)
                            }
                        }
                    }
                    timer.resume()
                    self.pendingBatteryStartTimer = timer
                    return
                }

                self.isCharging = (batteryState == .charging || batteryState == .full)
                if let blockReason = self.checkPreconditionsLocked() {
                    self.tearDownLocked(nextState: "paused", reason: blockReason)
                    let snap = self.buildStatusLocked()
                    DispatchQueue.main.async { call.resolve(snap) }
                    return
                }
                self.connectLocked(relayURL: relayURL, token: token)
                let snap = self.buildStatusLocked()
                DispatchQueue.main.async { call.resolve(snap) }
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        let snapshot = stateQueue.sync {
            lifecycleGen &+= 1
            activeRelayURL = nil
            activeToken = nil
            tearDownLocked(nextState: "off", reason: "")
            cancelPendingBatteryStartLocked()
            return buildStatusLocked()
        }
        call.resolve(snapshot)
    }

    @objc func updateLimits(_ call: CAPPluginCall) {
        let requestedWifiOnly = call.getBool("wifiOnly")
        let requestedChargingOnly = call.getBool("chargingOnly")
        let requestedCap = call.getInt("dailyCapBytes")

        let snapshot = stateQueue.sync {
            if let w = requestedWifiOnly { wifiOnly = w }
            if let c = requestedChargingOnly { chargingOnly = c }
            if let cap = requestedCap, cap > 0 { dailyCapBytes = Int64(cap) }
            if webSocketTask != nil, let reason = checkPreconditionsLocked() {
                tearDownLocked(nextState: "paused", reason: reason)
            } else {
                publishStatusLocked()
            }
            return buildStatusLocked()
        }
        call.resolve(snapshot)
    }

    @objc func resetDailyUsage(_ call: CAPPluginCall) {
        let snapshot = stateQueue.sync {
            usageDate = Self.todayKey()
            bytesSentToday = 0
            bytesReceivedToday = 0
            persistDailyUsageLocked()
            if
                state == "paused",
                pauseReason == "cap_reached",
                let relayURL = activeRelayURL,
                let token = activeToken
            {
                if let blockReason = checkPreconditionsLocked() {
                    pauseReason = blockReason
                    publishStatusLocked()
                } else {
                    connectLocked(relayURL: relayURL, token: token)
                }
            } else {
                publishStatusLocked()
            }
            return buildStatusLocked()
        }
        call.resolve(snapshot)
    }

    // MARK: - Network & Lifecycle Guards

    private func startPathMonitor() {
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { [weak self] path in
            guard let self else { return }
            let wifi = path.status == .satisfied && path.usesInterfaceType(.wifi)
            self.stateQueue.async {
                let wasWifi = self.isOnWifi
                self.isOnWifi = wifi
                if self.webSocketTask != nil && self.wifiOnly && !wifi {
                    self.tearDownLocked(nextState: "paused", reason: "wifi_required")
                } else if wasWifi != wifi && self.webSocketTask != nil && !self.wifiOnly {
                    // Cleanly tear down on Wi-Fi <-> cellular switch so the backend
                    // observes a clean transition instead of mixing IPs silently.
                    self.tearDownLocked(nextState: "disconnected", reason: "network_changed")
                }
            }
        }
        monitor.start(queue: stateQueue)
        pathMonitor = monitor
    }

    private func installLifecycleObservers() {
        let nc = NotificationCenter.default
        let bgObs = nc.addObserver(
            forName: UIApplication.didEnterBackgroundNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleEnteredBackground()
        }
        let fgObs = nc.addObserver(
            forName: UIApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.handleBecameActive()
        }
        let battObs = nc.addObserver(
            forName: UIDevice.batteryStateDidChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self else { return }
            let st = UIDevice.current.batteryState
            let charging = st == .charging || st == .full
            self.stateQueue.async {
                if st != .unknown && self.pendingBatteryStartCall != nil {
                    self.completePendingBatteryStartLocked(batteryState: st)
                    return
                }
                self.isCharging = charging
                if self.webSocketTask != nil && self.chargingOnly && !charging {
                    self.tearDownLocked(nextState: "paused", reason: "charging_required")
                } else if
                    self.state == "paused",
                    self.pauseReason == "charging_required",
                    charging,
                    let relayURL = self.activeRelayURL,
                    let token = self.activeToken,
                    self.checkPreconditionsLocked() == nil
                {
                    self.connectLocked(relayURL: relayURL, token: token)
                }
            }
        }
        lifecycleObservers = [bgObs, fgObs, battObs]
    }

    private func cancelPendingBatteryStartLocked() {
        pendingBatteryStartTimer?.cancel()
        pendingBatteryStartTimer = nil
        if let pendingCall = pendingBatteryStartCall {
            pendingBatteryStartCall = nil
            let snap = buildStatusLocked()
            DispatchQueue.main.async { pendingCall.resolve(snap) }
        }
    }

    private func completePendingBatteryStartLocked(batteryState: UIDevice.BatteryState) {
        guard let pendingCall = pendingBatteryStartCall else { return }
        pendingBatteryStartCall = nil
        pendingBatteryStartTimer?.cancel()
        pendingBatteryStartTimer = nil

        isCharging = (batteryState == .charging || batteryState == .full)
        if let blockReason = checkPreconditionsLocked() {
            tearDownLocked(nextState: "paused", reason: blockReason)
        } else if let relayURL = activeRelayURL, let token = activeToken {
            connectLocked(relayURL: relayURL, token: token)
        } else {
            tearDownLocked(nextState: "off", reason: "")
        }
        let snap = buildStatusLocked()
        DispatchQueue.main.async { pendingCall.resolve(snap) }
    }

    private func handleEnteredBackground() {
        stateQueue.async {
            self.isBackgrounded = true
            guard self.webSocketTask != nil else { return }
            if self.streams.isEmpty {
                self.tearDownLocked(nextState: "paused", reason: "backgrounded")
                return
            }
            // Brief bounded drain (<= 5s) so in-flight HTTPS requests can finish cleanly.
            // New FrameOpen requests are rejected immediately while isBackgrounded == true.
            DispatchQueue.main.async {
                self.backgroundDrainTask = UIApplication.shared.beginBackgroundTask(
                    withName: "DittoMobileEgressDrain"
                ) { [weak self] in
                    self?.stateQueue.async {
                        self?.tearDownLocked(nextState: "paused", reason: "backgrounded")
                        self?.endBackgroundDrainTask()
                    }
                }
            }
            self.stateQueue.asyncAfter(deadline: .now() + Self.backgroundDrainGraceSeconds) { [weak self] in
                guard let self, self.isBackgrounded, self.webSocketTask != nil else { return }
                self.tearDownLocked(nextState: "paused", reason: "backgrounded")
                self.endBackgroundDrainTask()
            }
        }
    }

    private func handleBecameActive() {
        stateQueue.async {
            self.isBackgrounded = false
            self.endBackgroundDrainTask()
            if self.state == "paused" && self.pauseReason == "backgrounded" {
                self.state = "disconnected"
                self.pauseReason = ""
                self.publishStatusLocked()
            }
        }
    }

    private func endBackgroundDrainTask() {
        DispatchQueue.main.async {
            if self.backgroundDrainTask != .invalid {
                UIApplication.shared.endBackgroundTask(self.backgroundDrainTask)
                self.backgroundDrainTask = .invalid
            }
        }
    }

    private func checkNonChargingPreconditionsLocked() -> String? {
        rolloverDailyUsageIfNeededLocked()
        if isBackgrounded {
            return "backgrounded"
        }
        if bytesSentToday + bytesReceivedToday >= dailyCapBytes {
            return "cap_reached"
        }
        if wifiOnly && !isOnWifi {
            return "wifi_required"
        }
        return nil
    }

    private func checkPreconditionsLocked() -> String? {
        if let nonCharging = checkNonChargingPreconditionsLocked() {
            return nonCharging
        }
        if chargingOnly && !isCharging {
            return "charging_required"
        }
        return nil
    }

    // MARK: - WebSocket Tunnel

    private func connectLocked(relayURL: URL, token: String) {
        tearDownLocked(nextState: "connecting", reason: "")
        replaced = false
        revoked = false
        authFailed = false
        closeCode = 0
        ready = false

        let config = URLSessionConfiguration.ephemeral
        config.waitsForConnectivity = false
        config.timeoutIntervalForRequest = 15
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        urlSession = session

        var request = URLRequest(url: relayURL)
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        // Explicitly do NOT send Origin header (/api/v5/desktop/egress/ws rejects Origin).
        request.setValue(nil, forHTTPHeaderField: "Origin")

        let task = session.webSocketTask(with: request)
        task.maximumMessageSize = DittoEgressProtocol.maxFrameBytes
        webSocketTask = task
        publishStatusLocked()
        task.resume()
        receiveNextLocked(task: task)
    }

    private func receiveNextLocked(task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self else { return }
            self.stateQueue.async {
                guard self.webSocketTask === task else { return }
                switch result {
                case .success(let message):
                    switch message {
                    case .string(let text):
                        self.handleTextMessageLocked(task: task, text: text)
                    case .data(let data):
                        if self.ready {
                            self.handleBinaryFrameLocked(task: task, data: data)
                        }
                    @unknown default:
                        break
                    }
                    if self.webSocketTask === task {
                        self.receiveNextLocked(task: task)
                    }
                case .failure:
                    if self.webSocketTask === task {
                        let code = Int(task.closeCode.rawValue)
                        self.handleDisconnectLocked(code: code)
                    }
                }
            }
        }
    }

    public func urlSession(
        _ session: URLSession,
        webSocketTask: URLSessionWebSocketTask,
        didCloseWith closeCode: URLSessionWebSocketTask.CloseCode,
        reason: Data?
    ) {
        stateQueue.async {
            guard self.webSocketTask === webSocketTask else { return }
            self.handleDisconnectLocked(code: Int(closeCode.rawValue))
        }
    }

    private func handleDisconnectLocked(code: Int) {
        closeCode = code
        replaced = code == DittoEgressProtocol.closeCodeReplaced
        revoked = code == DittoEgressProtocol.closeCodeRevoked
        if code == 1008 {
            authFailed = true
        }
        if revoked || replaced || authFailed {
            activeRelayURL = nil
            activeToken = nil
        }
        let reason = revoked ? "revoked" : (replaced ? "replaced" : "")
        tearDownLocked(nextState: "disconnected", reason: reason)
    }

    private func handleTextMessageLocked(task: URLSessionWebSocketTask, text: String) {
        guard
            let data = text.data(using: .utf8),
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            let type = obj["type"] as? String
        else {
            tearDownLocked(nextState: "disconnected", reason: "")
            return
        }

        if !ready {
            guard type == "ready", let lid = obj["leaseId"] as? String, UUID(uuidString: lid) != nil else {
                tearDownLocked(nextState: "disconnected", reason: "")
                return
            }
            ready = true
            leaseId = lid
            leaseExpiresAt = obj["leaseExpiresAt"] as? String ?? ""
            if let srvMax = obj["maxStreams"] as? Int, srvMax > 0 {
                maxStreams = min(DittoEgressProtocol.maxConcurrentStreams, srvMax)
            } else {
                maxStreams = DittoEgressProtocol.maxConcurrentStreams
            }
            let hbSec: Int
            if let srvHb = obj["heartbeatIntervalSec"] as? Int, srvHb >= 5, srvHb <= 300 {
                hbSec = srvHb
            } else {
                hbSec = Self.defaultHeartbeatIntervalSec
            }
            let ttlSec: Int
            if let srvTtl = obj["leaseTtlSec"] as? Int, srvTtl >= 30, srvTtl <= 600 {
                ttlSec = srvTtl
            } else {
                ttlSec = Self.defaultLeaseTtlSec
            }
            staleHeartbeatTimeoutSeconds = TimeInterval(max(ttlSec, hbSec * 2 + 10))
            lastLivenessAt = Date()

            sendHelloLocked(task: task)
            startHeartbeatLocked(task: task, intervalSec: hbSec)
            state = "connected"
            pauseReason = ""
            publishStatusLocked()
            return
        }

        if type == "heartbeat.ack" {
            lastLivenessAt = Date()
            if let exp = obj["leaseExpiresAt"] as? String, !exp.isEmpty {
                leaseExpiresAt = exp
            }
            return
        }
        if type == "ping" {
            lastLivenessAt = Date()
            sendTextLocked(task: task, obj: ["type": "pong"])
            return
        }
        if type == "auth.challenge" {
            authFailed = true
            activeRelayURL = nil
            activeToken = nil
            closeCode = DittoEgressProtocol.closeCodeTokenExpired
            tearDownLocked(nextState: "disconnected", reason: "auth_failed")
        }
    }

    private func sendHelloLocked(task: URLSessionWebSocketTask) {
        let localeId = Locale.current.identifier.replacingOccurrences(of: "_", with: "-")
        let env: [String: Any] = [
            "locale": localeId,
            "acceptLanguage": localeId,
            "timezone": TimeZone.current.identifier,
        ]
        var hello: [String: Any] = [
            "type": "hello",
            "deviceKind": "ios",
            "env": env,
        ]
        if !deviceId.isEmpty { hello["deviceId"] = deviceId }
        if !deviceName.isEmpty { hello["deviceName"] = deviceName }
        sendTextLocked(task: task, obj: hello)
    }

    private func startHeartbeatLocked(task: URLSessionWebSocketTask, intervalSec: Int) {
        heartbeatTimer?.cancel()
        let timer = DispatchSource.makeTimerSource(queue: stateQueue)
        timer.schedule(
            deadline: .now() + .seconds(intervalSec),
            repeating: .seconds(intervalSec)
        )
        timer.setEventHandler { [weak self] in
            guard let self, self.webSocketTask === task else { return }
            if let last = self.lastLivenessAt, Date().timeIntervalSince(last) > self.staleHeartbeatTimeoutSeconds {
                self.tearDownLocked(nextState: "disconnected", reason: "")
                return
            }
            if let blockReason = self.checkPreconditionsLocked() {
                self.tearDownLocked(nextState: "paused", reason: blockReason)
                return
            }
            self.sendTextLocked(
                task: task,
                obj: [
                    "type": "heartbeat",
                    "ts": Int64(Date().timeIntervalSince1970 * 1000),
                    "activeStreams": self.streams.count,
                ]
            )
            task.sendPing { [weak self] error in
                guard let self else { return }
                self.stateQueue.async {
                    guard self.webSocketTask === task else { return }
                    if error != nil {
                        self.tearDownLocked(nextState: "disconnected", reason: "")
                    }
                }
            }
        }
        timer.resume()
        heartbeatTimer = timer
    }

    private func sendTextLocked(task: URLSessionWebSocketTask, obj: [String: Any]) {
        guard webSocketTask === task else { return }
        guard
            let data = try? JSONSerialization.data(withJSONObject: obj, options: []),
            let text = String(data: data, encoding: .utf8)
        else { return }
        task.send(.string(text)) { _ in }
    }

    private func sendBinaryLocked(task: URLSessionWebSocketTask, data: Data) {
        guard webSocketTask === task else { return }
        task.send(.data(data)) { _ in }
    }

    // MARK: - Multiplexed TCP Streams (NWConnection)

    private func handleBinaryFrameLocked(task: URLSessionWebSocketTask, data: Data) {
        guard let frame = DittoEgressProtocol.decodeFrame(data), frame.streamId != 0 else { return }

        if frame.type == DittoEgressProtocol.frameOpen {
            handleOpenLocked(task: task, streamId: frame.streamId, payload: frame.payload)
            return
        }

        guard let entry = streams[frame.streamId], !entry.closed else { return }

        switch frame.type {
        case DittoEgressProtocol.frameData:
            if frame.payload.count > DittoEgressProtocol.maxChunkBytes {
                closeStreamLocked(streamId: frame.streamId, notifyBackend: true)
                return
            }
            if !recordBytesAndCheckCapLocked(sentDelta: Int64(frame.payload.count), recvDelta: 0) {
                tearDownLocked(nextState: "paused", reason: "cap_reached")
                return
            }
            touchIdleLocked(entry: entry)
            if entry.opening || entry.connection == nil {
                if entry.pendingBytes + frame.payload.count > DittoEgressProtocol.initialStreamWindow {
                    closeStreamLocked(streamId: frame.streamId, notifyBackend: true)
                    return
                }
                entry.pendingWrites.append(frame.payload)
                entry.pendingBytes += frame.payload.count
                return
            }
            writeToStreamLocked(task: task, entry: entry, payload: frame.payload)

        case DittoEgressProtocol.frameWindow:
            let delta = Int64(DittoEgressProtocol.decodeWindowDelta(frame.payload))
            let nextWindow = min(
                Int64(entry.sendWindow) + delta,
                Int64(DittoEgressProtocol.initialStreamWindow)
            )
            entry.sendWindow = Int(nextWindow)
            if entry.sendWindow > 0 && entry.readingPaused, let conn = entry.connection {
                entry.readingPaused = false
                receiveFromConnectionLocked(task: task, entry: entry, connection: conn)
            }

        case DittoEgressProtocol.frameEOF:
            if entry.opening || entry.connection == nil {
                entry.pendingEof = true
                return
            }
            entry.connection?.send(
                content: nil,
                contentContext: .finalMessage,
                isComplete: true,
                completion: .contentProcessed { _ in }
            )

        case DittoEgressProtocol.frameClose:
            closeStreamLocked(streamId: frame.streamId, notifyBackend: false)

        default:
            break
        }
    }

    private func handleOpenLocked(task: URLSessionWebSocketTask, streamId: UInt32, payload: Data) {
        if isBackgrounded {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: "offline",
                    message: "app is backgrounded"
                )
            )
            return
        }
        if streams[streamId] != nil {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: "invalid",
                    message: "duplicate stream id"
                )
            )
            return
        }
        if streams.count >= maxStreams {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: "limit_exceeded",
                    message: "too many concurrent streams"
                )
            )
            return
        }
        guard
            let req = try? JSONSerialization.jsonObject(with: payload) as? [String: Any],
            let host = req["host"] as? String,
            let port = req["port"] as? Int
        else {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: "invalid",
                    message: "malformed open frame"
                )
            )
            return
        }

        let validated: DittoEgressPolicy.ValidatedTarget
        do {
            validated = try DittoEgressPolicy.validateTarget(host: host, port: port)
        } catch let err as DittoEgressPolicy.PolicyError {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: err.code,
                    message: err.message
                )
            )
            return
        } catch {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: "invalid",
                    message: "Destination host is invalid."
                )
            )
            return
        }

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        guard rateLimiter.allow(host: validated.host, nowMs: nowMs) else {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeOpenErr(
                    streamId: streamId,
                    code: "rate_limited",
                    message: "too many connections to destination host"
                )
            )
            return
        }

        let entry = StreamEntry(streamId: streamId)
        streams[streamId] = entry
        totalStreams += 1
        touchIdleLocked(entry: entry)
        publishStatusLocked()

        let prohibitCellular = wifiOnly
        dialQueue.async { [weak self] in
            guard let self else { return }
            let resolved: DittoEgressPolicy.ResolvedAddress
            do {
                resolved = try DittoEgressPolicy.resolveAndValidate(host: host, port: port)
            } catch let err as DittoEgressPolicy.PolicyError {
                self.stateQueue.async {
                    guard self.streams[streamId] === entry else { return }
                    self.streams.removeValue(forKey: streamId)
                    entry.idleTimer?.cancel()
                    entry.closed = true
                    self.sendBinaryLocked(
                        task: task,
                        data: DittoEgressProtocol.encodeOpenErr(
                            streamId: streamId,
                            code: err.code,
                            message: err.message
                        )
                    )
                    self.publishStatusLocked()
                }
                return
            } catch {
                self.stateQueue.async {
                    guard self.streams[streamId] === entry else { return }
                    self.streams.removeValue(forKey: streamId)
                    entry.idleTimer?.cancel()
                    entry.closed = true
                    self.sendBinaryLocked(
                        task: task,
                        data: DittoEgressProtocol.encodeOpenErr(
                            streamId: streamId,
                            code: "connect_failed",
                            message: "DNS resolution failed."
                        )
                    )
                    self.publishStatusLocked()
                }
                return
            }

            self.stateQueue.async {
                guard !entry.closed, self.webSocketTask === task, let nwPort = NWEndpoint.Port(rawValue: UInt16(port)) else {
                    self.streams.removeValue(forKey: streamId)
                    entry.idleTimer?.cancel()
                    return
                }

                let tcpOpts = NWProtocolTCP.Options()
                tcpOpts.noDelay = true
                tcpOpts.connectionTimeout = Int(DittoEgressPolicy.defaultConnectTimeoutSeconds)
                let params = NWParameters(tls: nil, tcp: tcpOpts)
                if prohibitCellular {
                    params.prohibitedInterfaceTypes = [.cellular]
                }

                let conn = NWConnection(host: NWEndpoint.Host(resolved.ip), port: nwPort, using: params)
                entry.connection = conn

                conn.stateUpdateHandler = { [weak self] connState in
                    guard let self else { return }
                    self.stateQueue.async {
                        guard self.streams[streamId] === entry, !entry.closed else {
                            conn.cancel()
                            return
                        }
                        switch connState {
                        case .ready:
                            guard entry.opening else { return }
                            // Defense-in-depth peer IP check after connect.
                            if
                                case let .hostPort(host: remoteHost, port: _) = conn.currentPath?.remoteEndpoint,
                                case let .ipv4(v4) = remoteHost,
                                DittoEgressPolicy.isBlockedIPv4Bytes(Array(v4.rawValue))
                            {
                                self.streams.removeValue(forKey: streamId)
                                entry.idleTimer?.cancel()
                                entry.closed = true
                                conn.cancel()
                                self.sendBinaryLocked(
                                    task: task,
                                    data: DittoEgressProtocol.encodeOpenErr(
                                        streamId: streamId,
                                        code: "blocked_ip",
                                        message: "Connected remote address is blocked."
                                    )
                                )
                                self.publishStatusLocked()
                                return
                            }
                            if
                                case let .hostPort(host: remoteHost, port: _) = conn.currentPath?.remoteEndpoint,
                                case let .ipv6(v6) = remoteHost,
                                DittoEgressPolicy.isBlockedIPBytes(Array(v6.rawValue))
                            {
                                self.streams.removeValue(forKey: streamId)
                                entry.idleTimer?.cancel()
                                entry.closed = true
                                conn.cancel()
                                self.sendBinaryLocked(
                                    task: task,
                                    data: DittoEgressProtocol.encodeOpenErr(
                                        streamId: streamId,
                                        code: "blocked_ip",
                                        message: "Connected remote address is blocked."
                                    )
                                )
                                self.publishStatusLocked()
                                return
                            }

                            entry.opening = false
                            self.sendBinaryLocked(
                                task: task,
                                data: DittoEgressProtocol.encodeFrame(
                                    type: DittoEgressProtocol.frameOpenOK,
                                    streamId: streamId
                                )
                            )
                            let queued = entry.pendingWrites
                            entry.pendingWrites.removeAll()
                            entry.pendingBytes = 0
                            for chunk in queued where !entry.closed {
                                self.writeToStreamLocked(task: task, entry: entry, payload: chunk)
                            }
                            if entry.pendingEof && !entry.closed {
                                entry.pendingEof = false
                                conn.send(
                                    content: nil,
                                    contentContext: .finalMessage,
                                    isComplete: true,
                                    completion: .contentProcessed { _ in }
                                )
                            }
                            self.receiveFromConnectionLocked(task: task, entry: entry, connection: conn)

                        case .failed:
                            if entry.opening {
                                self.streams.removeValue(forKey: streamId)
                                entry.idleTimer?.cancel()
                                entry.closed = true
                                conn.cancel()
                                self.sendBinaryLocked(
                                    task: task,
                                    data: DittoEgressProtocol.encodeOpenErr(
                                        streamId: streamId,
                                        code: "connect_failed",
                                        message: "Could not connect to destination."
                                    )
                                )
                                self.publishStatusLocked()
                            } else {
                                self.closeStreamLocked(streamId: streamId, notifyBackend: true)
                            }

                        case .cancelled:
                            if !entry.closed {
                                self.closeStreamLocked(streamId: streamId, notifyBackend: true)
                            }

                        default:
                            break
                        }
                    }
                }
                conn.start(queue: self.stateQueue)
            }
        }
    }

    private func writeToStreamLocked(
        task: URLSessionWebSocketTask,
        entry: StreamEntry,
        payload: Data
    ) {
        guard let conn = entry.connection, !entry.closed else { return }
        conn.send(content: payload, completion: .contentProcessed { [weak self] error in
            guard let self else { return }
            self.stateQueue.async {
                guard !entry.closed else { return }
                if error != nil {
                    self.closeStreamLocked(streamId: entry.streamId, notifyBackend: true)
                    return
                }
                entry.unackedRx += payload.count
                if entry.unackedRx >= DittoEgressProtocol.windowRefillThreshold {
                    let delta = UInt32(entry.unackedRx)
                    entry.unackedRx = 0
                    self.sendBinaryLocked(
                        task: task,
                        data: DittoEgressProtocol.encodeWindow(streamId: entry.streamId, delta: delta)
                    )
                }
            }
        })
    }

    private func receiveFromConnectionLocked(
        task: URLSessionWebSocketTask,
        entry: StreamEntry,
        connection: NWConnection
    ) {
        guard !entry.closed, webSocketTask === task else { return }
        if entry.sendWindow <= 0 {
            entry.readingPaused = true
            return
        }
        connection.receive(minimumIncompleteLength: 1, maximumLength: DittoEgressProtocol.maxChunkBytes) {
            [weak self] data, _, isComplete, error in
            guard let self else { return }
            self.stateQueue.async {
                guard !entry.closed, self.webSocketTask === task else { return }
                if let chunk = data, !chunk.isEmpty {
                    if !self.recordBytesAndCheckCapLocked(sentDelta: 0, recvDelta: Int64(chunk.count)) {
                        self.tearDownLocked(nextState: "paused", reason: "cap_reached")
                        return
                    }
                    self.touchIdleLocked(entry: entry)
                    entry.sendWindow -= chunk.count
                    self.sendBinaryLocked(
                        task: task,
                        data: DittoEgressProtocol.encodeFrame(
                            type: DittoEgressProtocol.frameData,
                            streamId: entry.streamId,
                            payload: chunk
                        )
                    )
                }
                if isComplete {
                    self.sendBinaryLocked(
                        task: task,
                        data: DittoEgressProtocol.encodeFrame(
                            type: DittoEgressProtocol.frameEOF,
                            streamId: entry.streamId
                        )
                    )
                    self.closeStreamLocked(streamId: entry.streamId, notifyBackend: true)
                    return
                }
                if error != nil {
                    self.closeStreamLocked(streamId: entry.streamId, notifyBackend: true)
                    return
                }
                self.receiveFromConnectionLocked(task: task, entry: entry, connection: connection)
            }
        }
    }

    private func touchIdleLocked(entry: StreamEntry) {
        entry.idleTimer?.cancel()
        let timer = DispatchSource.makeTimerSource(queue: stateQueue)
        timer.schedule(deadline: .now() + Self.streamIdleTimeoutSeconds)
        timer.setEventHandler { [weak self] in
            self?.closeStreamLocked(streamId: entry.streamId, notifyBackend: true)
        }
        timer.resume()
        entry.idleTimer = timer
    }

    private func closeStreamLocked(streamId: UInt32, notifyBackend: Bool) {
        guard let entry = streams.removeValue(forKey: streamId) else { return }
        guard !entry.closed else { return }
        entry.closed = true
        entry.idleTimer?.cancel()
        entry.idleTimer = nil
        entry.connection?.cancel()
        entry.connection = nil
        if notifyBackend, let task = webSocketTask {
            sendBinaryLocked(
                task: task,
                data: DittoEgressProtocol.encodeFrame(
                    type: DittoEgressProtocol.frameClose,
                    streamId: streamId
                )
            )
        }
        if isBackgrounded && streams.isEmpty && webSocketTask != nil {
            tearDownLocked(nextState: "paused", reason: "backgrounded")
            endBackgroundDrainTask()
            return
        }
        publishStatusLocked()
    }

    private func tearDownLocked(nextState: String, reason: String) {
        heartbeatTimer?.cancel()
        heartbeatTimer = nil
        lastLivenessAt = nil
        for sid in Array(streams.keys) {
            if let entry = streams.removeValue(forKey: sid) {
                entry.closed = true
                entry.idleTimer?.cancel()
                entry.idleTimer = nil
                entry.connection?.cancel()
                entry.connection = nil
            }
        }
        rateLimiter.clear()
        if let task = webSocketTask {
            webSocketTask = nil
            task.cancel(with: .normalClosure, reason: nil)
        }
        urlSession?.invalidateAndCancel()
        urlSession = nil
        ready = false
        leaseId = ""
        leaseExpiresAt = ""
        state = nextState
        pauseReason = reason
        persistDailyUsageLocked()
        publishStatusLocked()
    }

    // MARK: - Daily Usage & Status

    private func recordBytesAndCheckCapLocked(sentDelta: Int64, recvDelta: Int64) -> Bool {
        rolloverDailyUsageIfNeededLocked()
        bytesSentToday += sentDelta
        bytesReceivedToday += recvDelta
        let total = bytesSentToday + bytesReceivedToday
        if total % (256 * 1024) < max(1, sentDelta + recvDelta) {
            persistDailyUsageLocked()
        }
        return total < dailyCapBytes
    }

    private static func todayKey() -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter.string(from: Date())
    }

    private func loadDailyUsageLocked() {
        let today = Self.todayKey()
        let defaults = UserDefaults.standard
        if defaults.string(forKey: Self.usageDateKey) == today {
            usageDate = today
            bytesSentToday = max(0, Int64(defaults.object(forKey: Self.usageSentKey) as? Int64 ?? 0))
            bytesReceivedToday = max(0, Int64(defaults.object(forKey: Self.usageRecvKey) as? Int64 ?? 0))
        } else {
            usageDate = today
            bytesSentToday = 0
            bytesReceivedToday = 0
            persistDailyUsageLocked()
        }
    }

    private func rolloverDailyUsageIfNeededLocked() {
        let today = Self.todayKey()
        if usageDate != today {
            usageDate = today
            bytesSentToday = 0
            bytesReceivedToday = 0
            persistDailyUsageLocked()
        }
    }

    private func persistDailyUsageLocked() {
        let defaults = UserDefaults.standard
        defaults.set(usageDate.isEmpty ? Self.todayKey() : usageDate, forKey: Self.usageDateKey)
        defaults.set(bytesSentToday, forKey: Self.usageSentKey)
        defaults.set(bytesReceivedToday, forKey: Self.usageRecvKey)
    }

    private func buildStatusLocked() -> [String: Any] {
        return [
            "seq": statusSeq,
            "platform": "ios",
            "deviceKind": "ios",
            "state": state,
            "connected": state == "connected" && ready && webSocketTask != nil,
            "pauseReason": pauseReason,
            "replaced": replaced,
            "revoked": revoked,
            "authFailed": authFailed,
            "closeCode": closeCode,
            "leaseId": leaseId,
            "leaseExpiresAt": leaseExpiresAt,
            "activeStreams": streams.count,
            "totalStreams": totalStreams,
            "bytesSentToday": bytesSentToday,
            "bytesReceivedToday": bytesReceivedToday,
            "dailyCapBytes": dailyCapBytes,
            "wifiOnly": wifiOnly,
            "chargingOnly": chargingOnly,
        ]
    }

    private func publishStatusLocked() {
        statusSeq += 1
        let snapshot = buildStatusLocked()
        DispatchQueue.main.async {
            self.notifyListeners("statusChange", data: snapshot)
        }
    }

    private func sanitizeId(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var out = ""
        for scalar in trimmed.unicodeScalars where scalar.value > 0x20 && scalar.value < 0x7f {
            out.unicodeScalars.append(scalar)
            if out.count >= 64 { break }
        }
        return out
    }
}

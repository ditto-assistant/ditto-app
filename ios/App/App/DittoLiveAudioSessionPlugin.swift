import AVFoundation
import Capacitor
import Foundation
import MediaPlayer
import UIKit

@objc(DittoLiveAudioSessionPlugin)
public class DittoLiveAudioSessionPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoLiveAudioSessionPlugin"
    public let jsName = "DittoLiveAudioSession"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    private var isActive = false
    private var currentTitle = "Ditto Live"
    private var currentStatus = "Listening"
    private var currentMuted = false
    private var keepalivePlayer: AVAudioPlayer?
    private var observers: [NSObjectProtocol] = []
    private var remoteCommandTargetsRegistered = false

    deinit {
        if Thread.isMainThread {
            tearDownSession()
        } else {
            DispatchQueue.main.sync {
                self.tearDownSession()
            }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "Ditto Live"
        let status = call.getString("status") ?? "Listening"
        let muted = call.getBool("muted") ?? false

        DispatchQueue.main.async {
            var audioSessionActivated = false
            do {
                self.currentTitle = title
                self.currentStatus = status
                self.currentMuted = muted
                try self.configureAndActivateAudioSession()
                audioSessionActivated = true
                try self.startKeepalivePlayer()
                self.isActive = true
                self.installObservers()
                self.installRemoteCommands()
                self.updateNowPlaying(title: title, status: status)
                call.resolve()
            } catch {
                self.tearDownSession(deactivateAudioSession: audioSessionActivated)
                call.reject("Unable to start live audio session", nil, error)
            }
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "Ditto Live"
        let status = call.getString("status") ?? "Listening"
        let muted = call.getBool("muted") ?? self.currentMuted

        DispatchQueue.main.async {
            guard self.isActive else {
                call.resolve()
                return
            }
            self.currentTitle = title
            self.currentStatus = status
            self.currentMuted = muted
            self.updateNowPlaying(title: title, status: status)
            self.ensureKeepalivePlaying()
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.tearDownSession()
            call.resolve()
        }
    }

    private func configureAndActivateAudioSession() throws {
        let session = AVAudioSession.sharedInstance()
        // Use HFP (bidirectional voice headset) without A2DP, which is
        // incompatible with HFP on .playAndRecord.
        #if compiler(>=6.2)
        let options: AVAudioSession.CategoryOptions = [
            .defaultToSpeaker,
            .allowBluetoothHFP,
        ]
        #else
        let options: AVAudioSession.CategoryOptions = [
            .defaultToSpeaker,
            .allowBluetooth,
        ]
        #endif
        try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
        try session.setActive(true, options: [])
    }

    private func startKeepalivePlayer() throws {
        if let player = keepalivePlayer {
            if !player.isPlaying && !player.play() {
                throw NSError(
                    domain: "DittoLiveAudioSession",
                    code: 2,
                    userInfo: [NSLocalizedDescriptionKey: "Failed to start keepalive audio player"]
                )
            }
            return
        }
        guard let wavData = Self.makeSilentWavData() else {
            throw NSError(
                domain: "DittoLiveAudioSession",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Failed to build keepalive audio buffer"]
            )
        }
        let player = try AVAudioPlayer(data: wavData, fileTypeHint: AVFileType.wav.rawValue)
        player.numberOfLoops = -1
        player.volume = 0.01
        guard player.prepareToPlay(), player.play() else {
            throw NSError(
                domain: "DittoLiveAudioSession",
                code: 2,
                userInfo: [NSLocalizedDescriptionKey: "Failed to start keepalive audio player"]
            )
        }
        keepalivePlayer = player
    }

    private func ensureKeepalivePlaying() {
        guard isActive else { return }
        if let player = keepalivePlayer {
            if !player.isPlaying {
                player.play()
            }
        } else {
            try? startKeepalivePlayer()
        }
    }

    private func installObservers() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default

        observers.append(
            center.addObserver(
                forName: AVAudioSession.interruptionNotification,
                object: AVAudioSession.sharedInstance(),
                queue: .main
            ) { [weak self] notification in
                self?.handleAudioInterruption(notification)
            }
        )

        observers.append(
            center.addObserver(
                forName: AVAudioSession.routeChangeNotification,
                object: AVAudioSession.sharedInstance(),
                queue: .main
            ) { [weak self] _ in
                guard let self, self.isActive else { return }
                self.ensureKeepalivePlaying()
            }
        )

        observers.append(
            center.addObserver(
                forName: UIApplication.didEnterBackgroundNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                guard let self, self.isActive else { return }
                try? AVAudioSession.sharedInstance().setActive(true, options: [])
                self.ensureKeepalivePlaying()
            }
        )

        observers.append(
            center.addObserver(
                forName: AVAudioSession.mediaServicesWereResetNotification,
                object: AVAudioSession.sharedInstance(),
                queue: .main
            ) { [weak self] _ in
                self?.handleMediaServicesReset()
            }
        )

        observers.append(
            center.addObserver(
                forName: UIApplication.willEnterForegroundNotification,
                object: nil,
                queue: .main
            ) { [weak self] _ in
                guard let self, self.isActive else { return }
                do {
                    try self.configureAndActivateAudioSession()
                } catch {
                    // Best-effort restore
                }
                self.ensureKeepalivePlaying()
            }
        )
    }

    private func handleMediaServicesReset() {
        guard isActive else { return }
        keepalivePlayer?.stop()
        keepalivePlayer = nil
        do {
            try configureAndActivateAudioSession()
            try startKeepalivePlayer()
        } catch {
            // Best-effort reinitialization after media services reset.
        }
        updateNowPlaying(title: currentTitle, status: currentStatus)
        notifyListeners("interruption", data: ["state": "ended", "shouldResume": true])
    }

    private func handleAudioInterruption(_ notification: Notification) {
        guard isActive,
              let userInfo = notification.userInfo,
              let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeValue)
        else {
            return
        }

        switch type {
        case .began:
            notifyListeners("interruption", data: ["state": "began"])
        case .ended:
            let optionsValue = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let options = AVAudioSession.InterruptionOptions(rawValue: optionsValue)
            let shouldResume = options.contains(.shouldResume)
            if shouldResume {
                do {
                    try configureAndActivateAudioSession()
                } catch {
                    // Best-effort re-activation after system interruption (call/Siri).
                }
                ensureKeepalivePlaying()
            }
            notifyListeners("interruption", data: [
                "state": "ended",
                "shouldResume": shouldResume,
            ])
        @unknown default:
            break
        }
    }

    private func installRemoteCommands() {
        guard !remoteCommandTargetsRegistered else { return }
        let commandCenter = MPRemoteCommandCenter.shared()

        commandCenter.togglePlayPauseCommand.isEnabled = true
        commandCenter.togglePlayPauseCommand.addTarget(
            self,
            action: #selector(handleToggleMuteCommand(_:))
        )

        commandCenter.pauseCommand.isEnabled = true
        commandCenter.pauseCommand.addTarget(
            self,
            action: #selector(handlePauseCommand(_:))
        )

        commandCenter.playCommand.isEnabled = true
        commandCenter.playCommand.addTarget(
            self,
            action: #selector(handlePlayCommand(_:))
        )

        commandCenter.stopCommand.isEnabled = true
        commandCenter.stopCommand.addTarget(
            self,
            action: #selector(handleEndSessionCommand(_:))
        )

        remoteCommandTargetsRegistered = true
    }

    private func removeRemoteCommands() {
        guard remoteCommandTargetsRegistered else { return }
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.togglePlayPauseCommand.removeTarget(self)
        commandCenter.pauseCommand.removeTarget(self)
        commandCenter.playCommand.removeTarget(self)
        commandCenter.stopCommand.removeTarget(self)
        commandCenter.togglePlayPauseCommand.isEnabled = false
        commandCenter.pauseCommand.isEnabled = false
        commandCenter.playCommand.isEnabled = false
        commandCenter.stopCommand.isEnabled = false
        remoteCommandTargetsRegistered = false
    }

    @objc private func handleToggleMuteCommand(_ event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        guard isActive else { return .noActionableNowPlayingItem }
        notifyListeners("action", data: ["action": "toggleMute"])
        ensureKeepalivePlaying()
        return .success
    }

    @objc private func handlePauseCommand(_ event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        guard isActive else { return .noActionableNowPlayingItem }
        if !currentMuted {
            notifyListeners("action", data: ["action": "toggleMute"])
        }
        ensureKeepalivePlaying()
        return .success
    }

    @objc private func handlePlayCommand(_ event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        guard isActive else { return .noActionableNowPlayingItem }
        if currentMuted {
            notifyListeners("action", data: ["action": "toggleMute"])
        }
        ensureKeepalivePlaying()
        return .success
    }

    @objc private func handleEndSessionCommand(_ event: MPRemoteCommandEvent) -> MPRemoteCommandHandlerStatus {
        guard isActive else { return .noActionableNowPlayingItem }
        notifyListeners("action", data: ["action": "endSession"])
        return .success
    }

    private func updateNowPlaying(title: String, status: String) {
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: title,
            MPMediaItemPropertyArtist: status,
            MPNowPlayingInfoPropertyIsLiveStream: true,
            MPNowPlayingInfoPropertyPlaybackRate: 1.0,
        ]
        if let appIcon = Self.appIconImage() {
            info[MPMediaItemPropertyArtwork] = MPMediaItemArtwork(boundsSize: appIcon.size) { _ in appIcon }
        }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
    }

    private func tearDownSession(deactivateAudioSession: Bool = false) {
        let wasActive = isActive
        isActive = false
        currentMuted = false

        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
        observers.removeAll()

        removeRemoteCommands()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil

        keepalivePlayer?.stop()
        keepalivePlayer = nil

        if wasActive || deactivateAudioSession {
            try? AVAudioSession.sharedInstance().setActive(
                false,
                options: [.notifyOthersOnDeactivation]
            )
        }
    }

    private static func appIconImage() -> UIImage? {
        guard let icons = Bundle.main.infoDictionary?["CFBundleIcons"] as? [String: Any],
              let primary = icons["CFBundlePrimaryIcon"] as? [String: Any],
              let files = primary["CFBundleIconFiles"] as? [String],
              let name = files.last
        else {
            return nil
        }
        return UIImage(named: name)
    }

    /// Generates a 1-second 8 kHz mono 16-bit silent WAV buffer in memory so
    /// iOS maintains the Background Audio process assertion between spoken turns.
    private static func makeSilentWavData() -> Data? {
        let sampleRate: UInt32 = 8000
        let sampleCount: UInt32 = sampleRate
        let dataSize: UInt32 = sampleCount * 2
        let riffSize: UInt32 = 36 + dataSize

        var data = Data(capacity: Int(44 + dataSize))
        func appendLE<T: FixedWidthInteger>(_ value: T) {
            var little = value.littleEndian
            withUnsafeBytes(of: &little) { data.append(contentsOf: $0) }
        }

        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // RIFF
        appendLE(riffSize)
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // WAVE
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // fmt
        appendLE(UInt32(16)) // PCM chunk size
        appendLE(UInt16(1))  // PCM
        appendLE(UInt16(1))  // mono
        appendLE(sampleRate)
        appendLE(sampleRate * 2) // byte rate
        appendLE(UInt16(2))  // block align
        appendLE(UInt16(16)) // bits per sample
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // data
        appendLE(dataSize)
        data.append(Data(count: Int(dataSize)))
        return data
    }
}

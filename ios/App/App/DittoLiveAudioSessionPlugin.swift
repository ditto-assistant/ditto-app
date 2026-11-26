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

    private struct SavedRemoteCommandStates {
        let togglePlayPause: Bool
        let pause: Bool
        let play: Bool
        let stop: Bool
    }

    private let audioSessionQueue = DispatchQueue(
        label: "ai.omniaura.ditto.liveAudioSession",
        qos: .userInitiated
    )

    private var isActive = false
    private var sessionDesiredActive = false
    private var sessionGeneration = 0
    private var currentTitle = "Ditto Live"
    private var currentStatus = "Listening"
    private var currentMuted = false
    private var keepalivePlayer: AVAudioPlayer?
    private var observers: [NSObjectProtocol] = []
    private var savedRemoteCommandStates: SavedRemoteCommandStates?

    deinit {
        let shouldDeactivate = isActive || sessionDesiredActive
        let currentObservers = observers
        let savedStates = savedRemoteCommandStates
        let player = keepalivePlayer
        let queue = audioSessionQueue

        for observer in currentObservers {
            NotificationCenter.default.removeObserver(observer)
        }
        player?.stop()

        let cleanupMain = {
            if let states = savedStates {
                let commandCenter = MPRemoteCommandCenter.shared()
                commandCenter.togglePlayPauseCommand.isEnabled = states.togglePlayPause
                commandCenter.pauseCommand.isEnabled = states.pause
                commandCenter.playCommand.isEnabled = states.play
                commandCenter.stopCommand.isEnabled = states.stop
            }
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        }
        if Thread.isMainThread {
            cleanupMain()
        } else {
            DispatchQueue.main.async(execute: cleanupMain)
        }

        if shouldDeactivate {
            queue.async {
                try? AVAudioSession.sharedInstance().setActive(
                    false,
                    options: [.notifyOthersOnDeactivation]
                )
            }
        }
    }

    @objc func start(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "Ditto Live"
        let status = call.getString("status") ?? "Listening"
        let muted = call.getBool("muted") ?? false

        DispatchQueue.main.async {
            self.sessionGeneration += 1
            let generation = self.sessionGeneration
            self.sessionDesiredActive = true
            self.currentTitle = title
            self.currentStatus = status
            self.currentMuted = muted

            self.audioSessionQueue.async {
                do {
                    try Self.configureAndActivateAudioSession()
                } catch {
                    DispatchQueue.main.async {
                        if self.sessionGeneration == generation {
                            self.tearDownSession(deactivateAudioSession: false)
                        }
                        call.reject("Unable to start live audio session", nil, error)
                    }
                    return
                }

                DispatchQueue.main.async {
                    guard self.sessionGeneration == generation else {
                        // Superseded by a stop() (which already enqueued deactivation
                        // on the serial audioSessionQueue behind this activation) or a
                        // newer start() (which owns the active audio session).
                        call.resolve()
                        return
                    }

                    do {
                        try self.startKeepalivePlayer()
                        self.isActive = true
                        self.installObservers()
                        self.installRemoteCommands()
                        self.updateNowPlaying(title: self.currentTitle, status: self.currentStatus)
                        call.resolve()
                    } catch {
                        self.tearDownSession(deactivateAudioSession: true)
                        call.reject("Unable to start live audio session", nil, error)
                    }
                }
            }
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        let title = call.getString("title") ?? "Ditto Live"
        let status = call.getString("status") ?? "Listening"
        let muted = call.getBool("muted")

        DispatchQueue.main.async {
            self.currentTitle = title
            self.currentStatus = status
            if let muted {
                self.currentMuted = muted
            }
            guard self.isActive else {
                call.resolve()
                return
            }
            self.updateNowPlaying(title: title, status: status)
            self.ensureKeepalivePlaying()
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.sessionGeneration += 1
            self.tearDownSession()
            call.resolve()
        }
    }

    private static func configureAndActivateAudioSession() throws {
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

    private func reactivateAudioSessionAsync(
        reconfigureCategory: Bool,
        recreatePlayer: Bool = false,
        completion: ((Bool) -> Void)? = nil
    ) {
        let generation = sessionGeneration
        audioSessionQueue.async {
            var sessionReady = false
            do {
                if reconfigureCategory {
                    try Self.configureAndActivateAudioSession()
                } else {
                    try AVAudioSession.sharedInstance().setActive(true, options: [])
                }
                sessionReady = true
            } catch {
                sessionReady = false
            }
            DispatchQueue.main.async {
                guard self.isActive, self.sessionGeneration == generation else { return }
                var playerReady = true
                if recreatePlayer {
                    self.keepalivePlayer?.stop()
                    self.keepalivePlayer = nil
                    do {
                        try self.startKeepalivePlayer()
                    } catch {
                        playerReady = false
                    }
                } else {
                    self.ensureKeepalivePlaying()
                    playerReady = self.keepalivePlayer?.isPlaying == true
                }
                completion?(sessionReady && playerReady)
            }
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
                self.ensureKeepalivePlaying()
                self.reactivateAudioSessionAsync(reconfigureCategory: false)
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
                self.reactivateAudioSessionAsync(reconfigureCategory: true)
            }
        )
    }

    private func handleMediaServicesReset() {
        guard isActive else { return }
        keepalivePlayer?.stop()
        keepalivePlayer = nil
        reactivateAudioSessionAsync(reconfigureCategory: true, recreatePlayer: true) { [weak self] recovered in
            guard let self, self.isActive else { return }
            self.updateNowPlaying(title: self.currentTitle, status: self.currentStatus)
            self.notifyListeners("interruption", data: [
                "state": "ended",
                "shouldResume": recovered,
            ])
        }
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
                reactivateAudioSessionAsync(reconfigureCategory: true) { [weak self] recovered in
                    self?.notifyListeners("interruption", data: [
                        "state": "ended",
                        "shouldResume": recovered,
                    ])
                }
            } else {
                notifyListeners("interruption", data: [
                    "state": "ended",
                    "shouldResume": false,
                ])
            }
        @unknown default:
            break
        }
    }

    private func installRemoteCommands() {
        guard savedRemoteCommandStates == nil else { return }
        let commandCenter = MPRemoteCommandCenter.shared()
        savedRemoteCommandStates = SavedRemoteCommandStates(
            togglePlayPause: commandCenter.togglePlayPauseCommand.isEnabled,
            pause: commandCenter.pauseCommand.isEnabled,
            play: commandCenter.playCommand.isEnabled,
            stop: commandCenter.stopCommand.isEnabled
        )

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
    }

    private func removeRemoteCommands() {
        guard let prior = savedRemoteCommandStates else { return }
        savedRemoteCommandStates = nil
        let commandCenter = MPRemoteCommandCenter.shared()
        commandCenter.togglePlayPauseCommand.removeTarget(self)
        commandCenter.pauseCommand.removeTarget(self)
        commandCenter.playCommand.removeTarget(self)
        commandCenter.stopCommand.removeTarget(self)
        commandCenter.togglePlayPauseCommand.isEnabled = prior.togglePlayPause
        commandCenter.pauseCommand.isEnabled = prior.pause
        commandCenter.playCommand.isEnabled = prior.play
        commandCenter.stopCommand.isEnabled = prior.stop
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

    private func tearDownSession(deactivateAudioSession: Bool? = nil) {
        let shouldDeactivate =
            deactivateAudioSession ?? (isActive || sessionDesiredActive)
        isActive = false
        sessionDesiredActive = false
        currentMuted = false

        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
        observers.removeAll()

        removeRemoteCommands()
        MPNowPlayingInfoCenter.default().nowPlayingInfo = nil

        keepalivePlayer?.stop()
        keepalivePlayer = nil

        if shouldDeactivate {
            audioSessionQueue.async {
                try? AVAudioSession.sharedInstance().setActive(
                    false,
                    options: [.notifyOthersOnDeactivation]
                )
            }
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

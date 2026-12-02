import Capacitor
import Foundation
import UIKit

@objc(DittoScreenVisibilityPlugin)
public class DittoScreenVisibilityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoScreenVisibilityPlugin"
    public let jsName = "DittoScreenVisibility"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getState", returnType: CAPPluginReturnPromise),
    ]

    private var observers: [NSObjectProtocol] = []

    override public func load() {
        super.load()
        installObservers()
    }

    deinit {
        for observer in observers {
            NotificationCenter.default.removeObserver(observer)
        }
        observers.removeAll()
    }

    @objc func getState(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            call.resolve(self.currentPayload())
        }
    }

    private func installObservers() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        let names: [Notification.Name] = [
            UIApplication.didBecomeActiveNotification,
            UIApplication.willResignActiveNotification,
            UIApplication.didEnterBackgroundNotification,
            UIApplication.willEnterForegroundNotification,
            UIApplication.protectedDataDidBecomeAvailableNotification,
            UIApplication.protectedDataWillBecomeUnavailableNotification,
        ]
        for name in names {
            let token = center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                guard let self else { return }
                self.notifyListeners("visibilityChange", data: self.currentPayload())
            }
            observers.append(token)
        }
    }

    private func currentPayload() -> [String: Any] {
        let app = UIApplication.shared
        let active = app.applicationState == .active
        let protectedDataAvailable = app.isProtectedDataAvailable
        // On iOS, locking or turning off the screen immediately resigns active
        // and enters background (and locks protected data when passcode is set).
        // Avoid checking UIScreen.main.brightness == 0 because a user can
        // manually dim brightness to 0 while actively viewing the screen.
        let visible = active && protectedDataAvailable
        let observedAtMs = Int64(ProcessInfo.processInfo.systemUptime * 1000.0)
        return [
            "visible": visible,
            "source": "ios_application_state",
            "active": active,
            "protectedDataAvailable": protectedDataAvailable,
            "observedAtMs": observedAtMs,
        ]
    }
}

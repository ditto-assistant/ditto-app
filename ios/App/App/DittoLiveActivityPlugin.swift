import Capacitor
import Darwin
import Foundation
import UIKit

#if canImport(ActivityKit)
import ActivityKit
#endif

@objc(DittoLiveActivityPlugin)
public class DittoLiveActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoLiveActivityPlugin"
    public let jsName = "DittoLiveActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "upsertJob", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endJob", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "endAll", returnType: CAPPluginReturnPromise),
    ]

    private var pushToStartToken: String?

    public override func load() {
        super.load()
        observePushToStartTokens()
    }

    @objc func getCapabilities(_ call: CAPPluginCall) {
        Task { @MainActor in
            let islandCapability = self.dynamicIslandCapability
            let safeAreaInsets = self.currentSafeAreaInsets
            let cutoutCapability = self.displayCutoutCapability(
                dynamicIslandCapability: islandCapability,
                safeAreaInsets: safeAreaInsets
            )
            var result: [String: Any] = [
                "supported": false,
                "enabled": false,
                "dynamicIslandCapable": islandCapability.capable,
                "dynamicIslandDetection": islandCapability.source,
                "displayCutout": cutoutCapability.kind,
                "displayCutoutDetection": cutoutCapability.source,
                "safeAreaInsets": [
                    "top": safeAreaInsets.top,
                    "right": safeAreaInsets.right,
                    "bottom": safeAreaInsets.bottom,
                    "left": safeAreaInsets.left,
                ],
                "environment": self.pushEnvironment,
            ]

            #if canImport(ActivityKit)
            if #available(iOS 16.1, *) {
                result["supported"] = true
                result["enabled"] = ActivityAuthorizationInfo().areActivitiesEnabled
                result["pushToStartToken"] = self.pushToStartToken as Any
            }
            #endif
            call.resolve(result)
        }
    }

    @objc func upsertJob(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.1, *) else {
            call.resolve()
            return
        }
        guard let job = parseJob(call) else { return }

        Task {
            if let activity = activity(for: job.jobID) {
                if #available(iOS 16.2, *) {
                    await activity.update(
                        ActivityContent(
                            state: job.contentState,
                            staleDate: Date().addingTimeInterval(15 * 60)
                        )
                    )
                } else {
                    await activity.update(using: job.contentState)
                }
                call.resolve(["activityID": activity.id])
                return
            }

            guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                call.resolve()
                return
            }
            do {
                let attributes = DittoJobActivityAttributes(
                    jobID: job.jobID,
                    userID: job.userID,
                    kgID: job.kgID
                )
                let activity: Activity<DittoJobActivityAttributes>
                if #available(iOS 16.2, *) {
                    activity = try Activity.request(
                        attributes: attributes,
                        content: ActivityContent(
                            state: job.contentState,
                            staleDate: Date().addingTimeInterval(15 * 60)
                        ),
                        pushType: .token
                    )
                } else {
                    activity = try Activity.request(
                        attributes: attributes,
                        contentState: job.contentState,
                        pushType: .token
                    )
                }
                observeUpdateTokens(for: activity)
                call.resolve(["activityID": activity.id])
            } catch {
                call.reject("Unable to start Live Activity", nil, error)
            }
        }
        #else
        call.resolve()
        #endif
    }

    @objc func endJob(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.1, *) else {
            call.resolve()
            return
        }
        guard let job = parseJob(call) else { return }

        Task {
            guard let activity = activity(for: job.jobID) else {
                call.resolve()
                return
            }
            let dismissalPolicy = ActivityUIDismissalPolicy.after(
                Date().addingTimeInterval(15 * 60)
            )
            if #available(iOS 16.2, *) {
                await activity.end(
                    ActivityContent(state: job.contentState, staleDate: nil),
                    dismissalPolicy: dismissalPolicy
                )
            } else {
                await activity.end(
                    using: job.contentState,
                    dismissalPolicy: dismissalPolicy
                )
            }
            call.resolve()
        }
        #else
        call.resolve()
        #endif
    }

    @objc func endAll(_ call: CAPPluginCall) {
        #if canImport(ActivityKit)
        guard #available(iOS 16.1, *) else {
            call.resolve()
            return
        }
        Task {
            for activity in Activity<DittoJobActivityAttributes>.activities {
                if #available(iOS 16.2, *) {
                    await activity.end(nil, dismissalPolicy: .immediate)
                } else {
                    await activity.end(using: nil, dismissalPolicy: .immediate)
                }
            }
            call.resolve()
        }
        #else
        call.resolve()
        #endif
    }

    private var pushEnvironment: String {
        #if DEBUG
        return "development"
        #else
        return "production"
        #endif
    }

    private var dynamicIslandCapability: (capable: Bool, source: String) {
        let environment = ProcessInfo.processInfo.environment
        if let simulatorModel = environment["SIMULATOR_MODEL_IDENTIFIER"],
           !simulatorModel.isEmpty {
            return (
                Self.dynamicIslandModels.contains(simulatorModel),
                "simulator-model"
            )
        }

        var systemInfo = utsname()
        guard uname(&systemInfo) == 0 else {
            return (false, "unknown")
        }
        let machine = withUnsafePointer(to: &systemInfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) {
                String(cString: $0)
            }
        }
        guard machine.hasPrefix("iPhone") else {
            return (false, "unknown")
        }
        if Self.dynamicIslandModels.contains(machine) {
            return (true, "device-model")
        }
        if Self.isPreDynamicIslandIPhone(machine) {
            return (false, "device-model")
        }
        return (false, "unknown")
    }

    @MainActor
    private var currentSafeAreaInsets: UIEdgeInsets {
        guard let view = bridge?.viewController?.view else { return .zero }
        view.layoutIfNeeded()
        return view.window?.safeAreaInsets ?? view.safeAreaInsets
    }

    @MainActor
    private func displayCutoutCapability(
        dynamicIslandCapability: (capable: Bool, source: String),
        safeAreaInsets: UIEdgeInsets
    ) -> (kind: String, source: String) {
        if dynamicIslandCapability.capable {
            return ("dynamic-island", dynamicIslandCapability.source)
        }
        guard UIDevice.current.userInterfaceIdiom == .phone else {
            return ("none", "safe-area")
        }

        // An edge-to-edge iPhone reserves a bottom safe area for the home
        // indicator. Combined with the Dynamic Island check above, this is a
        // public, runtime signal for the notched presentation. UIKit does not
        // expose the cutout's horizontal bounds.
        if safeAreaInsets.bottom > 0 {
            return ("notch", "safe-area")
        }
        return ("none", "safe-area")
    }

    // Apple does not expose a public Dynamic Island capability flag. Keep this
    // compatibility table limited to that distinction; notch detection and
    // placement use the current view's public safe-area geometry at runtime.
    private static let dynamicIslandModels: Set<String> = [
        "iPhone15,2", "iPhone15,3", "iPhone15,4", "iPhone15,5",
        "iPhone16,1", "iPhone16,2",
        "iPhone17,1", "iPhone17,2", "iPhone17,3", "iPhone17,4",
        "iPhone18,1", "iPhone18,2", "iPhone18,3", "iPhone18,4",
    ]

    private static func isPreDynamicIslandIPhone(_ identifier: String) -> Bool {
        guard
            let generationText = identifier
                .dropFirst("iPhone".count)
                .split(separator: ",")
                .first,
            let generation = Int(generationText)
        else {
            return false
        }
        return generation <= 14
    }

    private func tokenString(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    private func observePushToStartTokens() {
        #if canImport(ActivityKit)
        if #available(iOS 17.2, *) {
            Task { [weak self] in
                for await tokenData in Activity<DittoJobActivityAttributes>.pushToStartTokenUpdates {
                    guard let self else { return }
                    let token = self.tokenString(tokenData)
                    self.pushToStartToken = token
                    self.notifyListeners("liveActivityToken", data: [
                        "token": token,
                        "tokenKind": "push-to-start",
                        "environment": self.pushEnvironment,
                    ])
                }
            }
        }
        #endif
    }

    #if canImport(ActivityKit)
    @available(iOS 16.1, *)
    private func activity(for jobID: String) -> Activity<DittoJobActivityAttributes>? {
        Activity<DittoJobActivityAttributes>.activities.first {
            $0.attributes.jobID == jobID
        }
    }

    @available(iOS 16.1, *)
    private func observeUpdateTokens(for activity: Activity<DittoJobActivityAttributes>) {
        Task { [weak self] in
            for await tokenData in activity.pushTokenUpdates {
                guard let self else { return }
                self.notifyListeners("liveActivityToken", data: [
                    "token": self.tokenString(tokenData),
                    "tokenKind": "activity-update",
                    "activityID": activity.id,
                    "jobID": activity.attributes.jobID,
                    "environment": self.pushEnvironment,
                ])
            }
        }
    }

    @available(iOS 16.1, *)
    private struct ParsedJob {
        let jobID: String
        let userID: String
        let kgID: String
        let status: String
        let title: String
        let detail: String

        var contentState: DittoJobActivityAttributes.ContentState {
            DittoJobActivityAttributes.ContentState(
                status: status,
                title: title,
                detail: detail
            )
        }
    }

    @available(iOS 16.1, *)
    private func parseJob(_ call: CAPPluginCall) -> ParsedJob? {
        guard
            let jobID = call.getString("jobID"), !jobID.isEmpty,
            let userID = call.getString("userID"), !userID.isEmpty,
            let status = call.getString("status"), !status.isEmpty
        else {
            call.reject("jobID, userID, and status are required")
            return nil
        }
        return ParsedJob(
            jobID: jobID,
            userID: userID,
            kgID: call.getString("kgID") ?? "",
            status: status,
            title: call.getString("title") ?? "Ditto task",
            detail: call.getString("detail") ?? "Working in the background"
        )
    }
    #endif
}

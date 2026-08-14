import Capacitor
import Darwin
import Foundation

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
        let cutoutCapability = displayCutoutCapability
        #if canImport(ActivityKit)
        if #available(iOS 16.1, *) {
            call.resolve([
                "supported": true,
                "enabled": ActivityAuthorizationInfo().areActivitiesEnabled,
                "dynamicIslandCapable": cutoutCapability.kind == "dynamic-island",
                "dynamicIslandDetection": cutoutCapability.source,
                "displayCutout": cutoutCapability.kind,
                "pushToStartToken": pushToStartToken as Any,
                "environment": pushEnvironment,
            ])
            return
        }
        #endif
        call.resolve([
            "supported": false,
            "enabled": false,
            "dynamicIslandCapable": cutoutCapability.kind == "dynamic-island",
            "dynamicIslandDetection": cutoutCapability.source,
            "displayCutout": cutoutCapability.kind,
            "environment": pushEnvironment,
        ])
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

    private var displayCutoutCapability: (kind: String, source: String) {
        let environment = ProcessInfo.processInfo.environment
        if let simulatorModel = environment["SIMULATOR_MODEL_IDENTIFIER"],
           !simulatorModel.isEmpty {
            return (
                Self.displayCutout(for: simulatorModel),
                "simulator-model"
            )
        }

        var systemInfo = utsname()
        guard uname(&systemInfo) == 0 else {
            return ("unknown", "unknown")
        }
        let machine = withUnsafePointer(to: &systemInfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: 1) {
                String(cString: $0)
            }
        }
        guard machine.hasPrefix("iPhone") else {
            return ("none", "device-model")
        }
        let cutout = Self.displayCutout(for: machine)
        return (cutout, cutout == "unknown" ? "unknown" : "device-model")
    }

    // Apple exposes safe-area insets, but not a public API that identifies the
    // shape of the hardware cutout. Keep the hardware classification explicit
    // so a new iPhone fails closed to a detached software island until its
    // display is verified. Simulator identifiers use the same values.
    private static let dynamicIslandModels: Set<String> = [
        "iPhone15,2", "iPhone15,3", "iPhone15,4", "iPhone15,5",
        "iPhone16,1", "iPhone16,2",
        "iPhone17,1", "iPhone17,2", "iPhone17,3", "iPhone17,4",
        "iPhone18,1", "iPhone18,2", "iPhone18,3", "iPhone18,4",
    ]

    private static let knownNotchModels: Set<String> = [
        "iPhone10,3", "iPhone10,6", // iPhone X
        "iPhone17,5", // iPhone 16e
        "iPhone18,5", // iPhone 17e
    ]

    private static let knownHomeButtonModels: Set<String> = [
        "iPhone10,1", "iPhone10,2", "iPhone10,4", "iPhone10,5", // iPhone 8
        "iPhone12,8", // iPhone SE (2nd generation)
        "iPhone14,6", // iPhone SE (3rd generation)
    ]

    private static func displayCutout(for identifier: String) -> String {
        if dynamicIslandModels.contains(identifier) {
            return "dynamic-island"
        }
        if knownNotchModels.contains(identifier) {
            return "notch"
        }
        if knownHomeButtonModels.contains(identifier) {
            return "none"
        }

        guard
            let generationText = identifier
                .dropFirst("iPhone".count)
                .split(separator: ",")
                .first,
            let generation = Int(generationText)
        else {
            return "unknown"
        }

        if generation <= 9 {
            return "none"
        }
        if generation >= 11 && generation <= 14 {
            return "notch"
        }
        return "unknown"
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

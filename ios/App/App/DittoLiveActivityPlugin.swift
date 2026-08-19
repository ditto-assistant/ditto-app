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
        let islandCapability = dynamicIslandCapability
        #if canImport(ActivityKit)
        if #available(iOS 16.1, *) {
            call.resolve([
                "supported": true,
                "enabled": ActivityAuthorizationInfo().areActivitiesEnabled,
                "dynamicIslandCapable": islandCapability.capable,
                "dynamicIslandDetection": islandCapability.source,
                "pushToStartToken": pushToStartToken as Any,
                "environment": pushEnvironment,
            ])
            return
        }
        #endif
        call.resolve([
            "supported": false,
            "enabled": false,
            "dynamicIslandCapable": islandCapability.capable,
            "dynamicIslandDetection": islandCapability.source,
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

        var foregroundActivity: Activity<DittoJobActivityAttributes>?
        if job.presentForegroundActivity,
           dynamicIslandCapability.capable,
           #available(iOS 18.0, *),
           ActivityAuthorizationInfo().areActivitiesEnabled {
            do {
                foregroundActivity = try requestForegroundActivity(for: job)
            } catch {
                CAPLog.print(
                    "[live-activity] Unable to start foreground activity:",
                    error.localizedDescription
                )
            }
        }

        Task {
            do {
                let standardActivity: Activity<DittoJobActivityAttributes>
                if let activity = activity(for: job.jobID, foreground: false) {
                    await updateActivity(activity, with: job.contentState)
                    standardActivity = activity
                } else {
                    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
                        call.resolve()
                        return
                    }
                    standardActivity = try requestStandardActivity(for: job)
                    observeUpdateTokens(for: standardActivity)
                }

                var response = JSObject()
                response["activityID"] = standardActivity.id
                if let foregroundActivity {
                    response["foregroundActivityID"] = foregroundActivity.id
                }
                call.resolve(response)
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
            let activities = Activity<DittoJobActivityAttributes>.activities.filter {
                $0.attributes.jobID == job.jobID
            }
            guard !activities.isEmpty else {
                call.resolve()
                return
            }
            for activity in activities {
                let dismissalPolicy: ActivityUIDismissalPolicy =
                    isForegroundActivity(activity)
                    ? .immediate
                    : .after(Date().addingTimeInterval(15 * 60))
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
        if Self.knownNonDynamicIslandModels.contains(machine) ||
            Self.isPreDynamicIslandIPhone(machine) {
            return (false, "device-model")
        }
        return (false, "unknown")
    }

    // Apple does not expose a public Dynamic Island capability flag. Keep this
    // small table explicit so a new iPhone fails closed to the software island
    // until its hardware is verified. Simulator model identifiers use the same
    // values, which makes both presentation paths testable in Xcode.
    private static let dynamicIslandModels: Set<String> = [
        "iPhone15,2", "iPhone15,3", "iPhone15,4", "iPhone15,5",
        "iPhone16,1", "iPhone16,2",
        "iPhone17,1", "iPhone17,2", "iPhone17,3", "iPhone17,4",
        "iPhone18,1", "iPhone18,2", "iPhone18,3", "iPhone18,4",
    ]

    private static let knownNonDynamicIslandModels: Set<String> = [
        "iPhone17,5", // iPhone 16e
        "iPhone18,5", // iPhone 17e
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
    private func activity(
        for jobID: String,
        foreground: Bool
    ) -> Activity<DittoJobActivityAttributes>? {
        Activity<DittoJobActivityAttributes>.activities.first {
            $0.attributes.jobID == jobID &&
                isForegroundActivity($0) == foreground
        }
    }

    @available(iOS 16.1, *)
    private func isForegroundActivity(
        _ activity: Activity<DittoJobActivityAttributes>
    ) -> Bool {
        activity.attributes.presentation == "foreground-transient"
    }

    @available(iOS 16.1, *)
    private func updateActivity(
        _ activity: Activity<DittoJobActivityAttributes>,
        with state: DittoJobActivityAttributes.ContentState
    ) async {
        if #available(iOS 16.2, *) {
            await activity.update(
                ActivityContent(
                    state: state,
                    staleDate: Date().addingTimeInterval(15 * 60),
                    relevanceScore: isForegroundActivity(activity) ? 100 : 0
                )
            )
        } else {
            await activity.update(using: state)
        }
    }

    @available(iOS 16.1, *)
    private func requestStandardActivity(
        for job: ParsedJob
    ) throws -> Activity<DittoJobActivityAttributes> {
        let attributes = DittoJobActivityAttributes(
            jobID: job.jobID,
            userID: job.userID,
            kgID: job.kgID
        )
        if #available(iOS 16.2, *) {
            return try Activity.request(
                attributes: attributes,
                content: ActivityContent(
                    state: job.contentState,
                    staleDate: Date().addingTimeInterval(15 * 60)
                ),
                pushType: .token
            )
        }
        return try Activity.request(
            attributes: attributes,
            contentState: job.contentState,
            pushType: .token
        )
    }

    @available(iOS 18.0, *)
    private func requestForegroundActivity(
        for job: ParsedJob
    ) throws -> Activity<DittoJobActivityAttributes> {
        let foregroundActivities =
            Activity<DittoJobActivityAttributes>.activities.filter {
                isForegroundActivity($0)
            }
        if let activity = foregroundActivities.first(where: {
            $0.attributes.jobID == job.jobID
        }) {
            Task {
                await updateActivity(activity, with: job.foregroundContentState)
            }
            return activity
        }
        let attributes = DittoJobActivityAttributes(
            jobID: job.jobID,
            userID: job.userID,
            kgID: job.kgID,
            presentation: "foreground-transient"
        )
        let foregroundActivity = try Activity.request(
            attributes: attributes,
            content: ActivityContent(
                state: job.foregroundContentState,
                staleDate: Date().addingTimeInterval(15 * 60),
                relevanceScore: 100
            ),
            pushType: nil,
            style: .transient
        )
        Task {
            for activity in foregroundActivities {
                await activity.end(nil, dismissalPolicy: .immediate)
            }
        }
        return foregroundActivity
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
        let presentForegroundActivity: Bool

        var contentState: DittoJobActivityAttributes.ContentState {
            DittoJobActivityAttributes.ContentState(
                status: status,
                title: title,
                detail: detail
            )
        }

        var foregroundContentState: DittoJobActivityAttributes.ContentState {
            DittoJobActivityAttributes.ContentState(
                status: status,
                title: title,
                detail: "Task started. Tap to view in Tasks."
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
            detail: call.getString("detail") ?? "Working in the background",
            presentForegroundActivity:
                call.getBool("presentForegroundActivity") ?? false
        )
    }
    #endif
}

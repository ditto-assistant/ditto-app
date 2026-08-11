import Capacitor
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
        #if canImport(ActivityKit)
        if #available(iOS 16.1, *) {
            call.resolve([
                "supported": true,
                "enabled": ActivityAuthorizationInfo().areActivitiesEnabled,
                "pushToStartToken": pushToStartToken as Any,
                "environment": pushEnvironment,
            ])
            return
        }
        #endif
        call.resolve([
            "supported": false,
            "enabled": false,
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

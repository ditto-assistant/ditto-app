import UIKit
import UserNotifications
import Capacitor

/// App-wide callbacks only. The window, URL opens, Universal Links and the
/// active-state badge reset live in `SceneDelegate`: under the UIScene life
/// cycle (required since the iOS 27 SDK) UIKit no longer calls the app
/// delegate's window, `open url`, `continue userActivity` or active-state
/// methods.
@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    /// Mirrors the scene's window for plugin code that still reads
    /// `UIApplication.shared.delegate?.window`. Set by `SceneDelegate`.
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        registerApprovalNotificationCategories()
        return true
    }

    private func registerApprovalNotificationCategories() {
        let approveOnce = UNNotificationAction(
            identifier: "APPROVE_ACTION",
            title: "Approve",
            options: [.authenticationRequired]
        )
        let approve15m = UNNotificationAction(
            identifier: "APPROVE_15M_ACTION",
            title: "Allow 15 min",
            options: [.authenticationRequired]
        )
        let deny = UNNotificationAction(
            identifier: "DENY_ACTION",
            title: "Deny",
            options: [.destructive, .authenticationRequired]
        )

        // Generic tool approvals (email, Telegram, MCP, or sealed rows) never
        // offer lock-screen Approve because the notification may not show the
        // full action; users open Ditto to review or tap Deny.
        let toolApprovalCategory = UNNotificationCategory(
            identifier: "TOOL_APPROVAL",
            actions: [deny],
            intentIdentifiers: [],
            options: []
        )
        let computerApprovalCategory = UNNotificationCategory(
            identifier: "COMPUTER_APPROVAL",
            actions: [approveOnce, approve15m, deny],
            intentIdentifiers: [],
            options: []
        )
        let computerApprovalOnceCategory = UNNotificationCategory(
            identifier: "COMPUTER_APPROVAL_ONCE",
            actions: [approveOnce, deny],
            intentIdentifiers: [],
            options: []
        )
        UNUserNotificationCenter.current().setNotificationCategories([
            toolApprovalCategory,
            computerApprovalCategory,
            computerApprovalOnceCategory,
        ])
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any], fetchCompletionHandler completionHandler: @escaping (UIBackgroundFetchResult) -> Void) {
        NotificationCenter.default.post(name: Notification.Name("didReceiveRemoteNotification"), object: completionHandler, userInfo: userInfo)
    }
}

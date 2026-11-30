import UIKit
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
        return true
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

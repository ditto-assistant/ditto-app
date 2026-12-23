import UIKit
import Capacitor
import FirebaseAuth
import UserNotifications

/// Owns Ditto's single window under the UIScene life cycle.
///
/// Apps built with the iOS 27 SDK must adopt UIScene or UIKit refuses to
/// launch them (`_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`).
/// The window and its root `MainViewController` come from `Main.storyboard`
/// through `UISceneStoryboardFile` in Info.plist.
///
/// Under scenes UIKit stops calling the app delegate's URL, user-activity and
/// active-state callbacks, so this class forwards them to the same handlers the
/// AppDelegate used: Firebase Auth first, then Capacitor's
/// `ApplicationDelegateProxy`, which posts the notifications the App plugin
/// turns into `appUrlOpen` and remembers the launch URL for `getLaunchUrl`.
/// `UIApplication.didBecomeActiveNotification` and friends are still posted,
/// so plugins that observe them need nothing here.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        // Some plugin code still reads `UIApplication.shared.delegate?.window`.
        (UIApplication.shared.delegate as? AppDelegate)?.window = window

        // A cold launch delivers its URL or Universal Link here instead of
        // through scene(_:openURLContexts:) / scene(_:continue:). At this point
        // the storyboard's MainViewController has not loaded its view, so the
        // Capacitor bridge and App plugin do not exist yet and an `appUrlOpen`
        // posted now would have no listener. One main-queue hop later UIKit has
        // finished connecting the scene and the bridge is up.
        DispatchQueue.main.async {
            if !connectionOptions.urlContexts.isEmpty {
                self.openURLContexts(connectionOptions.urlContexts)
            }
            for userActivity in connectionOptions.userActivities {
                self.continueUserActivity(userActivity)
            }
        }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        // The in-app notification center owns attention while Ditto is open.
        // Clear the launcher badge left by background APNs delivery; the next
        // background push carries the authoritative unread count again.
        if #available(iOS 16.0, *) {
            UNUserNotificationCenter.current().setBadgeCount(0)
        } else {
            UIApplication.shared.applicationIconBadgeNumber = 0
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        openURLContexts(URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        continueUserActivity(userActivity)
    }

    private func openURLContexts(_ contexts: Set<UIOpenURLContext>) {
        for context in contexts {
            let url = context.url
            // Allow Firebase Auth / OAuth providers (for example GitHub) to
            // consume their callback URL before Capacitor's generic routing.
            if Auth.auth().canHandle(url) {
                continue
            }
            var options: [UIApplication.OpenURLOptionsKey: Any] = [
                .openInPlace: context.options.openInPlace
            ]
            if let sourceApplication = context.options.sourceApplication {
                options[.sourceApplication] = sourceApplication
            }
            if let annotation = context.options.annotation {
                options[.annotation] = annotation
            }
            _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, open: url, options: options)
        }
    }

    private func continueUserActivity(_ userActivity: NSUserActivity) {
        // Universal Links arrive as browsing-web activities.
        _ = ApplicationDelegateProxy.shared.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
    }
}

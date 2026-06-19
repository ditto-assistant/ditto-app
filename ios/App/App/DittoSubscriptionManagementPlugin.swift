import Capacitor
import Foundation
import StoreKit
import UIKit

@objc(DittoSubscriptionManagementPlugin)
public class DittoSubscriptionManagementPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoSubscriptionManagementPlugin"
    public let jsName = "DittoSubscriptionManagement"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "showManageSubscriptions", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStorefrontCountryCode", returnType: CAPPluginReturnPromise)
    ]

    @objc func showManageSubscriptions(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.reject("In-app subscription management requires iOS 15 or later.")
            return
        }

        Task { @MainActor in
            guard let windowScene = self.activeWindowScene() else {
                call.reject("Unable to find an active window scene.")
                return
            }

            do {
                try await AppStore.showManageSubscriptions(in: windowScene)
                call.resolve()
            } catch {
                call.reject("Unable to show subscription management.", nil, error)
            }
        }
    }

    @objc func getStorefrontCountryCode(_ call: CAPPluginCall) {
        guard #available(iOS 15.0, *) else {
            call.resolve(["countryCode": NSNull()])
            return
        }

        Task { @MainActor in
            let storefront = await Storefront.current
            let countryCode = storefront?.countryCode
            if let countryCode {
                call.resolve(["countryCode": countryCode])
            } else {
                call.resolve(["countryCode": NSNull()])
            }
        }
    }

    @MainActor
    private func activeWindowScene() -> UIWindowScene? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        return scenes.first {
            $0.activationState == .foregroundActive && $0.windows.contains { $0.isKeyWindow }
        } ?? scenes.first {
            $0.activationState == .foregroundActive
        } ?? scenes.first
    }
}

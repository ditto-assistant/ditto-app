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
        CAPPluginMethod(name: "getStorefrontCountryCode", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getStoreEnvironment", returnType: CAPPluginReturnPromise)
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

    @objc func getStoreEnvironment(_ call: CAPPluginCall) {
        Task {
            let environment = await self.detectStoreEnvironment()
            call.resolve(["environment": environment])
        }
    }

    private func detectStoreEnvironment() async -> String {
        if #available(iOS 16.0, *) {
            do {
                let result = try await AppTransaction.shared
                switch result {
                case .verified(let transaction):
                    return normalizeStoreEnvironment(transaction.environment.rawValue)
                case .unverified(let transaction, _):
                    return normalizeStoreEnvironment(transaction.environment.rawValue)
                }
            } catch {
                // Fall through to the receipt URL heuristic below.
            }
        }

        return receiptStoreEnvironment()
    }

    private func normalizeStoreEnvironment(_ value: String) -> String {
        let normalized = value.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if normalized.contains("sandbox") {
            return "sandbox"
        }
        if normalized.contains("xcode") {
            return "xcode"
        }
        if normalized.contains("production") {
            return "production"
        }
        return "unknown"
    }

    private func receiptStoreEnvironment() -> String {
        #if DEBUG
            return "xcode"
        #else
            guard let receiptURL = Bundle.main.appStoreReceiptURL else {
                return "unknown"
            }

            if receiptURL.lastPathComponent == "sandboxReceipt" {
                return "sandbox"
            }

            if FileManager.default.fileExists(atPath: receiptURL.path) {
                return "production"
            }

            return "unknown"
        #endif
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

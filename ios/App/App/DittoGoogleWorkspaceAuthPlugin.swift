import Capacitor
import FirebaseCore
import GoogleSignIn
import UIKit

@objc(DittoGoogleWorkspaceAuthPlugin)
public class DittoGoogleWorkspaceAuthPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoGoogleWorkspaceAuthPlugin"
    public let jsName = "DittoGoogleWorkspaceAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "signIn", returnType: CAPPluginReturnPromise)
    ]

    @objc func signIn(_ call: CAPPluginCall) {
        guard let serverClientId = call.getString("serverClientId"), !serverClientId.isEmpty else {
            call.reject("Google Workspace server client ID is missing.")
            return
        }
        guard let clientId = FirebaseApp.app()?.options.clientID else {
            call.reject("Google client ID is missing from Firebase configuration.")
            return
        }
        guard let controller = bridge?.viewController else {
            call.reject("Unable to find the active view controller.")
            return
        }

        let scopes = call.getArray("scopes", String.self) ?? []
        let config = GIDConfiguration(clientID: clientId, serverClientID: serverClientId)
        GIDSignIn.sharedInstance.configuration = config

        DispatchQueue.main.async {
            GIDSignIn.sharedInstance.signIn(
                withPresenting: controller,
                hint: nil,
                additionalScopes: scopes
            ) { result, error in
                if let error = error {
                    call.reject("Google Workspace sign-in failed.", nil, error)
                    return
                }

                guard let serverAuthCode = result?.serverAuthCode, !serverAuthCode.isEmpty else {
                    call.reject("Google Workspace sign-in did not return an authorization code.")
                    return
                }

                call.resolve(["serverAuthCode": serverAuthCode])
            }
        }
    }
}

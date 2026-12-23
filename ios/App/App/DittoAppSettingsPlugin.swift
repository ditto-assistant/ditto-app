import Capacitor
import UIKit

@objc(DittoAppSettingsPlugin)
public class DittoAppSettingsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "DittoAppSettingsPlugin"
    public let jsName = "DittoAppSettings"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise)
    ]

    @objc func open(_ call: CAPPluginCall) {
        guard let settingsURL = URL(string: UIApplication.openSettingsURLString) else {
            call.resolve(["opened": false])
            return
        }

        DispatchQueue.main.async {
            UIApplication.shared.open(settingsURL) { opened in
                call.resolve(["opened": opened])
            }
        }
    }
}

import Capacitor

class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(DittoNativeHttpStreamPlugin())
        bridge?.registerPluginInstance(DittoSubscriptionManagementPlugin())
    }
}

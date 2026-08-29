import Capacitor

class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()

        // Match native iOS message surfaces: a downward drag in the web view
        // moves the software keyboard with the finger, and reversing the drag
        // restores it without resigning the focused composer textarea. The web
        // document remains viewport-locked; its chat/list elements continue to
        // own content scrolling.
        webView?.scrollView.keyboardDismissMode = .interactive

        bridge?.registerPluginInstance(DittoNativeHttpStreamPlugin())
        bridge?.registerPluginInstance(DittoSubscriptionManagementPlugin())
        bridge?.registerPluginInstance(DittoAppSettingsPlugin())
        bridge?.registerPluginInstance(DittoGoogleWorkspaceAuthPlugin())
        bridge?.registerPluginInstance(DittoLiveActivityPlugin())
    }
}

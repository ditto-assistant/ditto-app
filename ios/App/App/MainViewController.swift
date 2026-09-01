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
        // The outer UIScrollView otherwise holds a touch-down while deciding
        // whether tiny finger movement is a keyboard pan. Deliver the down event
        // to WebKit immediately so ordinary controls receive taps; a real drag
        // can still cancel that touch after it crosses UIKit's pan threshold.
        webView?.scrollView.delaysContentTouches = false
        webView?.scrollView.canCancelContentTouches = true

        bridge?.registerPluginInstance(DittoNativeHttpStreamPlugin())
        bridge?.registerPluginInstance(DittoSubscriptionManagementPlugin())
        bridge?.registerPluginInstance(DittoAppSettingsPlugin())
        bridge?.registerPluginInstance(DittoGoogleWorkspaceAuthPlugin())
        bridge?.registerPluginInstance(DittoLiveActivityPlugin())
    }
}

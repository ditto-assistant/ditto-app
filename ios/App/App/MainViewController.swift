import Capacitor
import UIKit

class MainViewController: CAPBridgeViewController, UIGestureRecognizerDelegate {
    private var keyboardDismissTouchObserver: UITapGestureRecognizer?
    private var keyboardOpeningAnimator: KeyboardOpeningAnimator?
    /// True from keyboardWillShow until keyboardDidShow (FB-29).
    private var keyboardIsOpening = false

    /// FB-29: the tap that focuses the composer can still be on screen, drifting
    /// a point or two, while the keyboard animates in. WebKit makes the page
    /// scrollable by the keyboard's height at the same moment, so an
    /// interactive-dismiss scroll view can turn that drift into a dismiss pan:
    /// the keyboard follows the finger and snaps closed, then the tap reopens
    /// it. Interactive dismissal only means something for a keyboard that is
    /// already up, so it starts once the opening animation has finished.
    private var keyboardDismissMode: UIScrollView.KeyboardDismissMode {
        keyboardIsOpening ? .none : .interactive
    }

    private func configureKeyboardDismissal(in view: UIView) {
        let mode = keyboardDismissMode
        if let scrollView = view as? UIScrollView, scrollView.keyboardDismissMode != mode {
            scrollView.keyboardDismissMode = mode
        }
        for subview in view.subviews {
            configureKeyboardDismissal(in: subview)
        }
    }

    private func installKeyboardDismissTouchObserver() {
        guard keyboardDismissTouchObserver == nil, let webView else { return }
        let observer = UITapGestureRecognizer(target: self, action: #selector(ignoreKeyboardDismissTap))
        observer.delegate = self
        observer.cancelsTouchesInView = false
        observer.delaysTouchesBegan = false
        observer.delaysTouchesEnded = false
        webView.addGestureRecognizer(observer)
        keyboardDismissTouchObserver = observer
    }

    @objc private func ignoreKeyboardDismissTap() {}

    @objc private func keyboardWillShow() {
        guard !keyboardIsOpening else { return }
        keyboardIsOpening = true
        if let webView { configureKeyboardDismissal(in: webView) }
    }

    @objc private func keyboardOpeningEnded() {
        guard keyboardIsOpening else { return }
        keyboardIsOpening = false
        if let webView { configureKeyboardDismissal(in: webView) }
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer === keyboardDismissTouchObserver else { return true }
        // WebKit creates scroll views for overflow regions as they mount. Update
        // them before their first drag, without recognizing or canceling touches.
        if let webView { configureKeyboardDismissal(in: webView) }
        return false
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        keyboardOpeningAnimator?.prepare()
        if let webView { configureKeyboardDismissal(in: webView) }
    }

    override open func capacitorDidLoad() {
        super.capacitorDidLoad()

        if let webView { keyboardOpeningAnimator = KeyboardOpeningAnimator(webView: webView) }
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillShow),
            name: UIResponder.keyboardWillShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardOpeningEnded),
            name: UIResponder.keyboardDidShowNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardOpeningEnded),
            name: UIResponder.keyboardWillHideNotification, object: nil)

        // Message history scrolls in WebKit's descendant scroll views, so the
        // keyboard must follow their drags as well as drags on the outer view.
        if let webView { configureKeyboardDismissal(in: webView) }
        installKeyboardDismissTouchObserver()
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
        bridge?.registerPluginInstance(DittoLiveAudioSessionPlugin())
        bridge?.registerPluginInstance(DittoMobileEgressPlugin())
    }
}

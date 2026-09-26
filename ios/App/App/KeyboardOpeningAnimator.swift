import UIKit
import WebKit

/// WebKit publishes the destination visual viewport before the keyboard gets
/// there. During opening only, follow UIKit's presentation geometry instead.
/// The existing visual-viewport path continues to own interactive dismissal.
final class KeyboardOpeningAnimator: NSObject {
    private weak var webView: WKWebView?
    private let trackingView = UIView()
    private var displayLink: CADisplayLink?
    private var generation = 0
    private var lastHeight: Int?

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        trackingView.isUserInteractionEnabled = false
        trackingView.isAccessibilityElement = false
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(willShow), name: UIResponder.keyboardWillShowNotification, object: nil)
        center.addObserver(self, selector: #selector(cancel), name: UIResponder.keyboardWillHideNotification, object: nil)
        center.addObserver(self, selector: #selector(cancel), name: UIApplication.willResignActiveNotification, object: nil)
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        displayLink?.invalidate()
        trackingView.removeFromSuperview()
    }

    /// Attach outside WKWebView, whose internal layout owns its native children.
    /// Preparing before focus also gives the tracking layer a presentation frame.
    func prepare() {
        guard displayLink == nil, let webView, let window = webView.window else { return }
        if trackingView.superview !== window {
            trackingView.removeFromSuperview()
            window.addSubview(trackingView)
        }
        UIView.performWithoutAnimation {
            trackingView.frame = webView.convert(webView.bounds, to: window)
        }
    }

    @objc private func willShow(_ notification: Notification) {
        guard let webView, let window = webView.window,
              let endFrame = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
              let duration = notification.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double,
              duration > 0 else { return }

        let webFrame = webView.convert(webView.bounds, to: window)
        let keyboardFrame = window.convert(endFrame, from: window.screen.coordinateSpace)
        let overlap = webFrame.intersection(keyboardFrame)
        // Floating/split keyboards do not define a full-width bottom viewport.
        guard !overlap.isNull, overlap.width >= webFrame.width - 1,
              keyboardFrame.maxY >= webFrame.maxY - 1 else { return }

        let endHeight = max(0, overlap.minY - webFrame.minY)
        let beginFrame = (notification.userInfo?[UIResponder.keyboardFrameBeginUserInfoKey] as? CGRect)
            .map { window.convert($0, from: window.screen.coordinateSpace) }
        let startHeight = min(webFrame.height, max(endHeight, (beginFrame?.minY ?? webFrame.maxY) - webFrame.minY))
        guard startHeight > endHeight + 1 else { return }

        cancel()
        prepare()
        let run = generation
        // Notifications arrive inside UIKit's animation transaction. Resetting
        // the start frame with implicit animation would cancel out the opening
        // motion on the second focus, leaving the composer at its destination.
        UIView.performWithoutAnimation {
            trackingView.frame = CGRect(x: webFrame.minX, y: webFrame.minY, width: webFrame.width, height: startHeight)
        }
        publish(height: startHeight)
        displayLink = CADisplayLink(target: self, selector: #selector(sample))
        displayLink?.add(to: .main, forMode: .common)
        let curve = (notification.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? UInt) ?? 0
        UIView.animate(withDuration: duration, delay: 0,
                       options: [.allowUserInteraction, UIView.AnimationOptions(rawValue: curve << 16)]) {
            self.trackingView.frame.size.height = endHeight
        } completion: { [weak self] _ in
            guard let self, self.generation == run else { return }
            self.cancel()
        }
    }

    @objc private func sample() {
        publish(height: (trackingView.layer.presentation()?.frame ?? trackingView.frame).height)
    }

    private func publish(height: CGFloat) {
        let pixels = Int(height.rounded())
        guard pixels != lastHeight, let webView else { return }
        lastHeight = pixels
        webView.evaluateJavaScript("document.documentElement.style.setProperty('--ios-keyboard-opening-height', '\(pixels)px')")
    }

    @objc private func cancel() {
        generation += 1
        displayLink?.invalidate()
        displayLink = nil
        trackingView.layer.removeAllAnimations()
        lastHeight = nil
        prepare()
        webView?.evaluateJavaScript("document.documentElement.style.removeProperty('--ios-keyboard-opening-height')")
    }
}

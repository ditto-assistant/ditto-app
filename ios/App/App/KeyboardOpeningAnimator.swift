import UIKit
import WebKit

private final class KeyboardTrackingView: UIView {
    var geometryChanged: (() -> Void)?

    override func layoutSubviews() {
        super.layoutSubviews()
        geometryChanged?()
    }
}

/// Sends one committed UIKit timeline to the browser compositor for opening,
/// closing and keyboard-height changes. Resizing a WKWebView or sending each
/// presented frame over the JS bridge makes the composer trail the keyboard.
final class KeyboardOpeningAnimator: NSObject {
    private weak var webView: WKWebView?
    private let tracker = KeyboardTrackingView()
    private var lastSize = CGSize.zero
    private var lastWebSize = CGSize.zero
    private var queued = false
    private var displayLink: CADisplayLink?
    private var waitingFrames = 0
    private var keyboardFrames: (begin: CGRect, end: CGRect)?
    private var keyboardFrameTime = 0.0
    private var keyboardIsHidden = true
    private var interactiveHeight: Double?
    private var transitionSource: Double?

    init(webView: WKWebView) {
        self.webView = webView
        super.init()
        tracker.isUserInteractionEnabled = false
        tracker.isAccessibilityElement = false
        tracker.geometryChanged = { [weak self] in self?.geometryChanged() }
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange),
            name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardDidChange),
            name: UIResponder.keyboardDidChangeFrameNotification, object: nil)
    }

    deinit {
        displayLink?.invalidate()
        tracker.removeFromSuperview()
        NotificationCenter.default.removeObserver(self)
    }

    @objc private func keyboardWillChange(_ note: Notification) {
        guard let begin = (note.userInfo?[UIResponder.keyboardFrameBeginUserInfoKey] as? NSValue)?.cgRectValue,
              let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        keyboardFrames = (begin, end)
        keyboardFrameTime = CACurrentMediaTime()
        transitionSource = interactiveHeight
        interactiveHeight = nil
        if let webView, availableHeight(for: end) < webView.bounds.height {
            keyboardIsHidden = false
        }
        geometryChanged(force: true)
    }

    @objc private func keyboardDidChange(_ note: Notification) {
        if let webView, let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue {
            keyboardIsHidden = availableHeight(for: end) == webView.bounds.height
        }
        // The guide can retain the WebKit accessory height after dismissal.
        // Reconcile even when its bounds have not changed again.
        geometryChanged(force: true)
    }

    private func availableHeight(for screenFrame: CGRect) -> Double {
        guard let webView, let screen = webView.window?.screen else { return 0 }
        let frame = webView.convert(screenFrame, from: screen.coordinateSpace)
        // A floating keyboard must not shrink the whole chat surface.
        guard frame.width >= webView.bounds.width - 1,
              frame.maxY >= webView.bounds.maxY - 1 else { return webView.bounds.height }
        return max(0, min(webView.bounds.height, frame.minY - webView.bounds.minY))
    }

    func prepare() {
        guard let webView, webView.window != nil else { return }
        if tracker.superview !== webView {
            tracker.translatesAutoresizingMaskIntoConstraints = false
            webView.addSubview(tracker)
            if #available(iOS 17.0, *) {
                webView.keyboardLayoutGuide.usesBottomSafeArea = false
            }
            NSLayoutConstraint.activate([
                tracker.topAnchor.constraint(equalTo: webView.topAnchor),
                tracker.leftAnchor.constraint(equalTo: webView.leftAnchor),
                tracker.widthAnchor.constraint(equalToConstant: 1),
                tracker.bottomAnchor.constraint(equalTo: webView.keyboardLayoutGuide.topAnchor),
            ])
        }
        geometryChanged()
    }

    private func heightAnimations() -> [CABasicAnimation] {
        (tracker.layer.animationKeys() ?? [])
            .compactMap { tracker.layer.animation(forKey: $0) as? CABasicAnimation }
            .filter { $0.keyPath == "bounds.size" }
    }

    private func geometryChanged(force: Bool = false) {
        guard let webView, tracker.bounds.height > 0 else { return }
        let size = CGSize(width: webView.bounds.width, height: tracker.bounds.height)
        guard !queued, force || size != lastSize || webView.bounds.size != lastWebSize else { return }
        queued = true
        // Keyboard and accessory-bar constraints can change in the same UIKit
        // transaction. Collect all additive animations after that layout pass.
        DispatchQueue.main.async { [weak self] in
            guard let self, let webView = self.webView else { return }
            self.queued = false
            self.lastSize = CGSize(width: webView.bounds.width, height: self.tracker.bounds.height)
            self.lastWebSize = webView.bounds.size
            self.displayLink?.invalidate()
            if self.heightAnimations().isEmpty {
                // Interactive drags and nonanimated changes have no timeline.
                self.publish()
                return
            }
            self.waitingFrames = 0
            let link = CADisplayLink(target: self, selector: #selector(self.animationCommitted))
            self.displayLink = link
            link.add(to: .main, forMode: .common)
        }
    }

    @objc private func animationCommitted() {
        waitingFrames += 1
        // UIKit fills beginTime when the transaction commits, after the earlier
        // keyboard notification. This is the clock shared with the keyboard.
        guard heightAnimations().allSatisfy({ $0.beginTime > 0 }) || waitingFrames >= 3 else { return }
        displayLink?.invalidate()
        displayLink = nil
        publish()
    }

    private func progress(_ animation: CABasicAnimation, at time: Double) -> Double {
        let elapsed = max(0, time - animation.beginTime)
        guard animation.duration > 0, elapsed < animation.duration else { return 1 }
        if let spring = animation as? CASpringAnimation {
            let frequency = sqrt(spring.stiffness / spring.mass)
            let damping = spring.damping / (2 * sqrt(spring.stiffness * spring.mass))
            if damping < 0.999 {
                let damped = frequency * sqrt(1 - damping * damping)
                return 1 - exp(-damping * frequency * elapsed) * (
                    cos(damped * elapsed) + (damping * frequency - spring.initialVelocity)
                        / damped * sin(damped * elapsed))
            }
            if damping > 1.001 {
                let root = sqrt(damping * damping - 1)
                let slow = -frequency * (damping - root)
                let fast = -frequency * (damping + root)
                let coefficient = (-spring.initialVelocity - fast) / (slow - fast)
                // Keep the spring terms separate: older Swift type-checkers
                // time out resolving the combined CGFloat/Double expression.
                let slowTerm: Double = coefficient * exp(slow * elapsed)
                let fastTerm: Double = (1 - coefficient) * exp(fast * elapsed)
                return 1 - slowTerm - fastTerm
            }
            return 1 - (1 + (frequency - spring.initialVelocity) * elapsed) * exp(-frequency * elapsed)
        }
        let fraction = elapsed / animation.duration
        guard let timing = animation.timingFunction else { return fraction }
        var first: [Float] = [0, 0]
        var second: [Float] = [0, 0]
        timing.getControlPoint(at: 1, values: &first)
        timing.getControlPoint(at: 2, values: &second)
        func cubic(_ time: Double, _ a: Float, _ b: Float) -> Double {
            let remaining = 1 - time
            return 3 * remaining * remaining * time * Double(a)
                + 3 * remaining * time * time * Double(b) + time * time * time
        }
        var low = 0.0, high = 1.0
        for _ in 0..<24 {
            let midpoint = (low + high) / 2
            if cubic(midpoint, first[0], second[0]) < fraction { low = midpoint } else { high = midpoint }
        }
        return cubic((low + high) / 2, first[1], second[1])
    }

    private func publish() {
        guard let webView, webView.bounds.width > 0, webView.bounds.height > 0 else { return }
        let now = CACurrentMediaTime()
        let animations = heightAnimations().filter { $0.beginTime > 0 && $0.beginTime + $0.duration > now }
        var end = tracker.bounds.height
        // Before iOS 17 the hidden keyboard guide includes the bottom safe area.
        // The composer already owns that padding, so do not reserve it twice.
        if #unavailable(iOS 17.0), webView.keyboardLayoutGuide.layoutFrame.height <= webView.safeAreaInsets.bottom + 1 {
            end = webView.bounds.height
        }
        let startTime = animations.map(\.beginTime).min() ?? CACurrentMediaTime()
        let endTime = animations.map { $0.beginTime + $0.duration }.max() ?? startTime
        let duration = endTime - startTime
        let count = animations.isEmpty ? 0 : 120
        var heights = (0...count).map { index -> Double in
            let time = startTime + (count > 0 ? duration * Double(index) / Double(count) : 0)
            return animations.reduce(Double(end)) { height, animation in
                let from = (animation.fromValue as? NSValue)?.cgSizeValue.height ?? 0
                let to = (animation.toValue as? NSValue)?.cgSizeValue.height ?? 0
                let value = from + (to - from) * progress(animation, at: time)
                return animation.isAdditive ? height + value : value
            }
        }
        if let frames = keyboardFrames {
            let destination = availableHeight(for: frames.end)
            if let first = heights.first, let last = heights.last,
               abs(first - last) > 1, startTime >= keyboardFrameTime - 0.1 {
                // UIKeyboardLayoutGuide includes WebKit's accessory bookkeeping:
                // it can start opening above the screen bottom and retain that
                // inset after hiding. Use the keyboard's actual screen endpoints,
                // preserving the committed (including additive) UIKit timeline.
                let source = transitionSource ?? availableHeight(for: frames.begin)
                heights = heights.map { destination + ($0 - last) / (first - last) * (source - destination) }
            } else if animations.isEmpty, !keyboardIsHidden,
                      abs(end - destination) > 1 {
                // An interactive drag has no fixed timeline. If released partway
                // through, start its finishing animation at the drag position.
                interactiveHeight = end
            }
        }
        if animations.isEmpty, keyboardIsHidden { heights = [webView.bounds.height] }
        let payload: [String: Any] = [
            "width": webView.bounds.width, "height": webView.bounds.height,
            "heights": heights, "duration": duration * 1000,
            "startedAt": (Date().timeIntervalSince1970 - CACurrentMediaTime() + startTime) * 1000,
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__dittoKeyboardMotion=\(json);window.dispatchEvent(new Event('ditto:native-keyboard-motion'))")
    }
}

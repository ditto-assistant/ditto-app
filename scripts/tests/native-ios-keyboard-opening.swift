// Native regression harness: compile alongside App/KeyboardOpeningAnimator.swift
// with the simulator Capacitor/Cordova frameworks, then install as a test app.
// Pass the running simulator URL as the first launch argument (default :3001).
// An unsent draft is preserved. A failure exits 1; DOM and native dismissal
// must both return the composer to the screen bottom.
import UIKit
import WebKit
import Capacitor

final class KeyboardOpeningProbeController: UIViewController, WKNavigationDelegate {
    private var web: WKWebView!
    private var animator: KeyboardOpeningAnimator!
    private var completed = 0
    private var opening = true
    private let reference = UIView()
    private var probe: CADisplayLink?
    private var probing = false
    private var busy = false
    private var previousHeight = 0.0
    private var nativeSamples = 0
    private var nativeGap = 0.0
    private var keyboardBegin = 0.0
    private var keyboardEnd = 0.0

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.userContentController.addUserScript(WKUserScript(
            source: "window.CapacitorCustomPlatform={name:'ios'};localStorage.setItem('ditto.notifications.ignore-permission-prompt','true');",
            injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        web.capacitor.setKeyboardShouldRequireUserInteraction(false)
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.keyboardDismissMode = .interactive
        web.navigationDelegate = self
        view = web
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardFrameChanged),
            name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        animator = KeyboardOpeningAnimator(webView: web)
        reference.isUserInteractionEnabled = false
        reference.translatesAutoresizingMaskIntoConstraints = false
        web.addSubview(reference)
        if #available(iOS 17.0, *) { web.keyboardLayoutGuide.usesBottomSafeArea = false }
        NSLayoutConstraint.activate([
            reference.topAnchor.constraint(equalTo: web.topAnchor),
            reference.leftAnchor.constraint(equalTo: web.leftAnchor),
            reference.widthAnchor.constraint(equalToConstant: 1),
            reference.bottomAnchor.constraint(equalTo: web.keyboardLayoutGuide.topAnchor),
        ])
        probe = CADisplayLink(target: self, selector: #selector(sampleNative))
        probe?.add(to: .main, forMode: .common)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        animator.prepare()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let url = CommandLine.arguments.dropFirst().first ?? "http://127.0.0.1:3001"
        web.load(URLRequest(url: URL(string: url)!))
        DispatchQueue.main.asyncAfter(deadline: .now() + 60) { self.fail("Timed out waiting for the real app/keyboard") }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { self.open() }
    }

    @objc private func keyboardFrameChanged(_ note: Notification) {
        guard let begin = (note.userInfo?[UIResponder.keyboardFrameBeginUserInfoKey] as? NSValue)?.cgRectValue,
              let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        keyboardBegin = min(web.bounds.height, begin.minY)
        keyboardEnd = min(web.bounds.height, end.minY)
    }

    private func referenceHeight() -> Double {
        let presented = (reference.layer.presentation()?.frame ?? reference.frame).height
        let animations = (reference.layer.animationKeys() ?? [])
            .compactMap { reference.layer.animation(forKey: $0) as? CABasicAnimation }
            .filter { $0.keyPath == "bounds.size" && $0.isAdditive }
        let delta = animations.reduce(0.0) { $0 + ((($1.fromValue as? NSValue)?.cgSizeValue.height) ?? 0) }
        guard abs(delta) > 1 else { return keyboardEnd > 0 ? keyboardEnd : web.bounds.height }
        // Measure UIKit's presentation layer, independently of the sampled JS
        // timeline, but use actual keyboard endpoints rather than the guide's
        // stale accessory inset. The settled screen-bottom assertion below is
        // independent of either animation implementation.
        return keyboardEnd + (presented - reference.bounds.height) / delta * (keyboardBegin - keyboardEnd)
    }

    @objc private func sampleNative() {
        let before = referenceHeight()
        let previous = previousHeight
        previousHeight = before
        guard probing, !busy else { return }
        busy = true
        web.evaluateJavaScript("document.querySelector('.v2-mobile-command-region')?.getBoundingClientRect().bottom") { value, error in
            defer { self.busy = false }
            guard self.probing, error == nil, let bottom = value as? Double else { return }
            let after = self.referenceHeight()
            guard abs(after - previous) > 0.25 else { return }
            let low = min(previous, before, after), high = max(previous, before, after)
            self.nativeSamples += 1
            self.nativeGap = max(self.nativeGap, low - bottom, bottom - high)
        }
    }

    private func fail(_ message: String) -> Never {
        print("KEYBOARD_OPENING_FAIL \(message)")
        fflush(stdout)
        exit(1)
    }

    private func open() {
        if opening {
            // Seed before the settling delay: draft autoresizing is separate
            // from the keyboard transition whose two edges we measure below.
            web.evaluateJavaScript("""
            (() => {
              const input = document.querySelector('.composer-message-box-row textarea');
              input?.blur();
              if (input && \(completed == 0 ? "true" : "false")) {
                input.value = 'Unsent keyboard regression draft';
                input.dispatchEvent(new Event('input', { bubbles: true }));
              }
            })();
            """)
        }
        nativeSamples = 0
        nativeGap = 0
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            self.probing = true
            self.web.evaluateJavaScript("""
            (() => {
              const input = document.querySelector('.composer-message-box-row textarea');
              const footer = document.querySelector('.v2-mobile-command-region');
              if (!input || !footer) throw new Error('Composer must be mounted');
              const start = performance.now();
              window.keyboardOpeningFrames = [];
              const tick = () => {
                window.keyboardOpeningFrames.push({
                  bottom: footer.getBoundingClientRect().bottom,
                  height: footer.getBoundingClientRect().height,
                  viewport: visualViewport.height,
                  focused: document.activeElement === input,
                  ms: performance.now() - start,
                  sameInput: document.querySelector('.composer-message-box-row textarea') === input,
                  draft: input.value
                });
                if (performance.now() - start < 1500) requestAnimationFrame(tick);
              };
              tick();
              setTimeout(() => { \(self.opening ? "input.focus({preventScroll:true})" : self.completed == 0 ? "window.dispatchEvent(new Event('ditto:mobile-keyboard-dismissed')); input.blur()" : "void 0") }, 100);
            })();
            """) { _, error in
                if let error { self.fail(String(describing: error)) }
                if !self.opening, self.completed == 1 {
                    // UIKit dismissal, as used by the native scroll gesture,
                    // can leave the DOM textarea focused after hiding the IME.
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.web.endEditing(true) }
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.check() }
            }
        }
    }

    private func check() {
        probing = false
        web.evaluateJavaScript("window.keyboardOpeningFrames") { value, error in
            guard error == nil, let frames = value as? [[String: Any]],
                  let first = frames.first?["bottom"] as? Double,
                  let last = frames.last?["bottom"] as? Double,
                  let firstHeight = frames.first?["height"] as? Double,
                  let lastHeight = frames.last?["height"] as? Double,
                  abs(first - last) > 150 else { self.fail("A docked keyboard must visibly open/close") }
            var previous = first
            var intermediate = Set<Int>()
            for frame in frames {
                guard let bottom = frame["bottom"] as? Double,
                      let height = frame["height"] as? Double,
                      frame["sameInput"] as? Bool == true,
                      frame["draft"] as? String == "Unsent keyboard regression draft" else { self.fail("Composer remounted or draft changed") }
                if bottom < min(first, last) - 2 || bottom > max(first, last) + 2 { self.fail("Composer overshot keyboard bounds") }
                if self.opening ? bottom > previous + 2 : bottom < previous - 2 { self.fail("Keyboard transition reversed direction") }
                let progress = (bottom - first) / (last - first)
                let expectedHeight = firstHeight + (lastHeight - firstHeight) * progress
                if abs(height - expectedHeight) > 5 {
                    self.fail("Composer height jumps independently of keyboard: height=\(height), expected=\(expectedHeight), progress=\(progress)")
                }
                if bottom < max(first, last) - 2 && bottom > min(first, last) + 2 { intermediate.insert(Int(bottom)) }
                previous = bottom
            }
            guard intermediate.count >= 3 else { self.fail("Composer jumped directly to its destination") }
            if !self.opening, abs(last - self.web.bounds.height) > 1 {
                self.fail("Dismissed composer must reach screen bottom: composer=\(last), screen=\(self.web.bounds.height), guide=\(self.reference.bounds.height)")
            }
            if self.opening || self.completed == 0 {
                guard frames.last?["focused"] as? Bool == self.opening else { self.fail("Unexpected focus state") }
            }
            guard self.nativeSamples >= 5 else { self.fail("Insufficient native keyboard motion samples: \(self.nativeSamples)") }
            guard self.nativeGap <= 8 else { self.fail("Composer trails native keyboard by more than one frame: \(self.nativeGap)pt") }
            if !self.opening { self.completed += 1 }
            print("KEYBOARD_MOTION_PASS opening=\(self.opening) bottom=\(last) nativeSamples=\(self.nativeSamples) excessGap=\(self.nativeGap)")
            if !self.opening { print("KEYBOARD_OPENING_PASS run=\(self.completed) intermediateHeights=\(intermediate.count)") }
            self.opening.toggle()
            fflush(stdout)
            if self.completed == 2 { exit(0) }
            self.open()
        }
    }
}

@main final class KeyboardOpeningProbeApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window!.rootViewController = KeyboardOpeningProbeController()
        window!.makeKeyAndVisible()
        return true
    }
}

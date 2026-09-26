// Native regression harness: compile alongside App/KeyboardOpeningAnimator.swift
// with the simulator Capacitor/Cordova frameworks, then install as a test app.
// Pass the running simulator URL as the first launch argument (default :3001).
// No messages are typed or sent. A failure exits 1; two openings must pass.
import UIKit
import WebKit
import Capacitor

final class KeyboardOpeningProbeController: UIViewController, WKNavigationDelegate {
    private var web: WKWebView!
    private var animator: KeyboardOpeningAnimator!
    private var completed = 0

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
        animator = KeyboardOpeningAnimator(webView: web)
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

    private func fail(_ message: String) -> Never {
        print("KEYBOARD_OPENING_FAIL \(message)")
        fflush(stdout)
        exit(1)
    }

    private func open() {
        web.evaluateJavaScript("document.querySelector('.composer-message-box-row textarea')?.blur()")
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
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
                  viewport: visualViewport.height,
                  focused: document.activeElement === input,
                  ms: performance.now() - start,
                  sameInput: document.querySelector('.composer-message-box-row textarea') === input
                });
                if (performance.now() - start < 1500) requestAnimationFrame(tick);
              };
              tick();
              setTimeout(() => input.focus({preventScroll:true}), 100);
            })();
            """) { _, error in
                if let error { self.fail(String(describing: error)) }
                DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.check() }
            }
        }
    }

    private func check() {
        web.evaluateJavaScript("window.keyboardOpeningFrames") { value, error in
            guard error == nil, let frames = value as? [[String: Any]],
                  let first = frames.first?["bottom"] as? Double,
                  let last = frames.last?["bottom"] as? Double,
                  first - last > 150 else { self.fail("A docked keyboard must visibly open") }
            var previous = first
            var intermediate = Set<Int>()
            for frame in frames {
                guard let bottom = frame["bottom"] as? Double,
                      frame["sameInput"] as? Bool == true else { self.fail("Composer remounted") }
                if bottom < last - 2 { self.fail("Composer overshot the keyboard: \(bottom) < \(last)") }
                if bottom > previous + 2 { self.fail("Opening reversed direction: \(previous) -> \(bottom)") }
                if bottom < first - 2 && bottom > last + 2 { intermediate.insert(Int(bottom)) }
                previous = bottom
            }
            guard intermediate.count >= 3 else { self.fail("Composer jumped directly to its destination") }
            guard frames.last?["focused"] as? Bool == true else { self.fail("Composer lost focus") }
            self.completed += 1
            print("KEYBOARD_OPENING_PASS run=\(self.completed) intermediateHeights=\(intermediate.count)")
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

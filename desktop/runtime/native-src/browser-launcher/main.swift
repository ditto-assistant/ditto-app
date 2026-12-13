import AppKit
import Foundation

// Ditto Browser.app macOS launcher shim (DITTO-3617).
//
// Clicking Ditto Browser.app from Spotlight, Dock, or Applications hands off
// `ditto://open-browser` directly to Ditto Desktop (`ai.omniaura.ditto.desktop`),
// which launches or focuses Ditto's managed Chrome profile through BrowserRuntime.
// No Chrome path or profile discovery is duplicated here.

private let desktopBundleID = "ai.omniaura.ditto.desktop"
private let handoffURL = URL(string: "ditto://open-browser")!

private func showAlert(title: String, message: String) {
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  app.activate()
  let alert = NSAlert()
  alert.alertStyle = .warning
  alert.messageText = title
  alert.informativeText = message
  alert.addButton(withTitle: "OK")
  alert.runModal()
}

private func isDesktopBundle(at url: URL) -> Bool {
  guard FileManager.default.fileExists(atPath: url.path) else {
    return false
  }
  return Bundle(url: url)?.bundleIdentifier == desktopBundleID
}

private func resolveDesktopAppURL() -> URL? {
  if let running = NSRunningApplication.runningApplications(withBundleIdentifier: desktopBundleID).first,
     let url = running.bundleURL {
    return url
  }

  // When launched directly from inside Ditto.app/Contents/Resources/channel-sidecars/Ditto Browser.app
  let parentCandidate = Bundle.main.bundleURL
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
    .deletingLastPathComponent()
  if parentCandidate.pathExtension == "app", isDesktopBundle(at: parentCandidate) {
    return parentCandidate
  }

  if let registered = NSWorkspace.shared.urlForApplication(withBundleIdentifier: desktopBundleID) {
    return registered
  }

  let standardApplicationsURL = URL(fileURLWithPath: "/Applications/Ditto.app")
  if isDesktopBundle(at: standardApplicationsURL) {
    return standardApplicationsURL
  }

  return nil
}

// Internal helper mode used by Ditto Desktop to bring its own managed Chrome
// child PID to the foreground without touching any other Chrome profile or
// requesting Automation/Accessibility TCC permissions.
let arguments = CommandLine.arguments
// Emit only visibility changes, never another application's identity.
// EOF on the parent pipe also covers an unexpected Desktop exit.
if arguments.count == 4, arguments[1] == "--watch-chat" {
  guard let owner = Int32(arguments[2]), let browser = Int32(arguments[3]),
        owner == getppid(), browser > 1 else { exit(64) }
  func updateChat() {
    let pid = NSWorkspace.shared.frontmostApplication?.processIdentifier
    print(pid == owner || pid == browser ? "show" : "hide")
    fflush(stdout)
  }
  let center = NSWorkspace.shared.notificationCenter
  let observer = center.addObserver(forName: NSWorkspace.didActivateApplicationNotification,
                                    object: nil, queue: .main) { _ in updateChat() }
  FileHandle.standardInput.readabilityHandler = { pipe in
    if pipe.availableData.isEmpty { exit(0) }
  }
  updateChat()
  // The expand click activates the shell. Bring just its managed browser
  // back over the shell once, unless the user already switched applications.
  if NSWorkspace.shared.frontmostApplication?.processIdentifier == owner {
    _ = NSRunningApplication(processIdentifier: browser)?.activate(options: [])
  }
  RunLoop.main.run()
  center.removeObserver(observer)
  exit(0)
}

if arguments.count == 3, arguments[1] == "--activate-pid" {
  guard let pid = Int32(arguments[2]), pid > 1 else {
    exit(64)
  }
  if let running = NSRunningApplication(processIdentifier: pid) {
    _ = running.activate(options: [.activateAllWindows])
  }
  exit(0)
}

guard let desktopURL = resolveDesktopAppURL() else {
  showAlert(
    title: "Ditto Desktop is required",
    message: "Install or open Ditto Desktop to launch Ditto Browser."
  )
  exit(1)
}

let config = NSWorkspace.OpenConfiguration()
config.activates = false
config.createsNewApplicationInstance = false
config.promptsUserIfNeeded = true

var didFinish = false
let watchdog = DispatchWorkItem {
  guard !didFinish else { return }
  didFinish = true
  showAlert(
    title: "Could not open Ditto Browser",
    message: "Opening Ditto Desktop timed out. Open Ditto Desktop and try again."
  )
  exit(1)
}
DispatchQueue.main.asyncAfter(deadline: .now() + 10.0, execute: watchdog)

NSWorkspace.shared.open([handoffURL], withApplicationAt: desktopURL, configuration: config) { _, error in
  DispatchQueue.main.async {
    guard !didFinish else { return }
    didFinish = true
    watchdog.cancel()
    if error == nil {
      exit(0)
    }
    showAlert(
      title: "Could not open Ditto Browser",
      message: "Open Ditto Desktop and try again."
    )
    exit(1)
  }
}

RunLoop.main.run()

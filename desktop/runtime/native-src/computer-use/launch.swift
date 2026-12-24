import AppKit
import Foundation

// Emit only a pulse, never a key value, cursor location or event payload.
// Keep ordinary pointer motion independent of the agent's virtual cursor.
if CommandLine.arguments == [CommandLine.arguments[0], "--watch-input"] {
  let app = NSApplication.shared
  app.setActivationPolicy(.prohibited)
  let events: NSEvent.EventTypeMask = [.keyDown, .leftMouseDown, .rightMouseDown, .otherMouseDown, .scrollWheel]
  guard let monitor = NSEvent.addGlobalMonitorForEvents(matching: events, handler: { event in
    guard let cg = event.cgEvent, cg.getIntegerValueField(.eventSourceUnixProcessID) == 0 else { return }
    FileHandle.standardOutput.write(Data([1]))
  }) else { exit(1) }
  FileHandle.standardInput.readabilityHandler = { handle in
    if handle.availableData.isEmpty { exit(0) }
  }
  withExtendedLifetime(monitor) { app.run() }
  exit(0)
}

if CommandLine.arguments.count == 4, CommandLine.arguments[1] == "--highlight" {
  let app = NSApplication.shared
  app.setActivationPolicy(.prohibited)
  guard let x = Double(CommandLine.arguments[2]), let y = Double(CommandLine.arguments[3]),
        let primary = NSScreen.screens.first else { exit(64) }
  let center = NSPoint(x: x, y: primary.frame.maxY - y)
  guard NSScreen.screens.contains(where: { $0.frame.contains(center) }) else { exit(64) }
  let panel = NSPanel(contentRect: NSRect(x: center.x - 26, y: center.y - 26, width: 52, height: 52),
                      styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
  panel.isOpaque = false
  panel.backgroundColor = .clear
  panel.ignoresMouseEvents = true
  panel.hidesOnDeactivate = false
  panel.level = .floating
  panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
  panel.contentView?.wantsLayer = true
  guard let layer = panel.contentView?.layer else { exit(1) }
  layer.cornerRadius = 26
  layer.borderColor = NSColor.systemOrange.cgColor
  layer.borderWidth = 4
  panel.orderFrontRegardless()
  FileHandle.standardOutput.write(Data([1]))
  DispatchQueue.main.asyncAfter(deadline: .now() + 4) { exit(0) }
  withExtendedLifetime(panel) { app.run() }
  exit(0)
}

// LaunchServices gives the helper its own TCC identity. Credentials arrive on
// stdin rather than argv, and only the helper is restarted after a grant.
let input = FileHandle.standardInput.readDataToEndOfFile()
guard let value = try? JSONSerialization.jsonObject(with: input) as? [String: Any],
      let appPath = value["app"] as? String,
      let arguments = value["arguments"] as? [String],
      let environment = value["environment"] as? [String: String] else { exit(64) }
let config = NSWorkspace.OpenConfiguration()
config.activates = false
config.createsNewApplicationInstance = true
config.promptsUserIfNeeded = false
config.arguments = arguments
config.environment = environment
NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: appPath), configuration: config) { app, error in
  if let app {
    let data = try! JSONSerialization.data(withJSONObject: ["pid": app.processIdentifier])
    FileHandle.standardOutput.write(data)
    exit(0)
  }
  FileHandle.standardError.write(Data("Ditto Computer Use could not launch.\n".utf8))
  exit(1)
}
RunLoop.main.run()

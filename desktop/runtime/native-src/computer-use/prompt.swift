import AppKit
import ApplicationServices
import Carbon.HIToolbox

// Puts a message into an app's open conversation and sends it, for the
// launcher. It answers with one word (see PROBLEMS in desktop/launcher/claude.ts)
// and presses Return only after reading its own text back from the message box.
// Keys go to that one process, so they can never land in another app.

private func waitFor<T>(_ seconds: Double, _ check: () -> T?) -> T? {
  let end = Date().addingTimeInterval(seconds)
  repeat {
    if let found = check() { return found }
    Thread.sleep(forTimeInterval: 0.05)
  } while Date() < end
  return nil
}

private func element(_ parent: AXUIElement, _ name: String) -> AXUIElement? {
  guard let value = attribute(parent, name) else { return nil }
  let reference = value as CFTypeRef
  return CFGetTypeID(reference) == AXUIElementGetTypeID() ? (reference as! AXUIElement) : nil
}

private func frame(_ box: AXUIElement) -> CGRect {
  var origin = CGPoint.zero
  var size = CGSize.zero
  if let value = attribute(box, kAXPositionAttribute) {
    AXValueGetValue(value as! AXValue, .cgPoint, &origin)
  }
  if let value = attribute(box, kAXSizeAttribute) {
    AXValueGetValue(value as! AXValue, .cgSize, &size)
  }
  return CGRect(origin: origin, size: size)
}

private func written(_ box: AXUIElement) -> String {
  let text = attribute(box, kAXValueAttribute) as? String ?? ""
  let blank = CharacterSet.whitespacesAndNewlines
    .union(CharacterSet(charactersIn: "\u{200B}\u{FEFF}\u{FFFC}"))
  let trimmed = text.trimmingCharacters(in: blank)
  return trimmed == attribute(box, kAXPlaceholderValueAttribute) as? String ? "" : trimmed
}

/// The message box sits at the bottom of the window, below any other text area.
private func composer(_ window: AXUIElement) -> AXUIElement? {
  var queue = [window]
  var next = 0
  var best: (box: AXUIElement, bottom: CGFloat)?
  while next < queue.count, next < 12000 {
    let current = queue[next]
    next += 1
    if attribute(current, kAXRoleAttribute) as? String == kAXTextAreaRole {
      let area = frame(current)
      if area.width >= 200, area.maxY > (best?.bottom ?? -.infinity) {
        best = (current, area.maxY)
      }
      continue
    }
    queue.append(contentsOf: children(current))
  }
  return best?.box
}

private func press(_ key: Int, _ flags: CGEventFlags, _ pid: pid_t) {
  for down in [true, false] {
    let event = CGEvent(keyboardEventSource: nil, virtualKey: CGKeyCode(key), keyDown: down)
    event?.flags = flags
    event?.postToPid(pid)
  }
}

/// Letters only: the box may turn "- " or "1." into a real list.
private func letters(_ text: String) -> String {
  String(String.UnicodeScalarView(text.unicodeScalars.filter(CharacterSet.letters.contains)))
}

/// Pastes, then gives the clipboard back as it was.
private func paste(_ text: String, _ pid: pid_t, until arrived: () -> Bool) -> Bool {
  let board = NSPasteboard.general
  let kept = (board.pasteboardItems ?? []).map { item in
    let copy = NSPasteboardItem()
    for type in item.types {
      if let data = item.data(forType: type) { copy.setData(data, forType: type) }
    }
    return copy
  }
  board.clearContents()
  let item = NSPasteboardItem()
  item.setString(text, forType: .string)
  // Clipboard managers skip what is marked like this.
  item.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.TransientType"))
  item.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
  board.writeObjects([item])
  let mine = board.changeCount
  press(kVK_ANSI_V, .maskCommand, pid)
  let done = waitFor(2) { arrived() ? true : nil } ?? false
  if board.changeCount == mine {
    board.clearContents()
    if !kept.isEmpty { board.writeObjects(kept) }
  }
  return done
}

func sendPrompt(_ bundleId: String, _ text: String) -> String {
  guard let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundleId).first
  else { return "not-running" }
  let pid = app.processIdentifier
  let root = AXUIElementCreateApplication(pid)
  AXUIElementSetMessagingTimeout(root, 2)

  func inFront() -> Bool { attribute(root, kAXFrontmostAttribute) as? Bool ?? false }
  app.unhide()
  app.activate(options: [])
  // macOS may ignore a request to activate from an app that isn't in front.
  if waitFor(0.3, { inFront() ? true : nil }) == nil {
    AXUIElementSetAttributeValue(root, kAXFrontmostAttribute as CFString, kCFBooleanTrue)
  }
  guard waitFor(1.5, { inFront() ? true : nil }) != nil else { return "lost-focus" }

  guard let window = waitFor(1, {
    element(root, kAXFocusedWindowAttribute) ?? element(root, kAXMainWindowAttribute)
      ?? windows(root).first
  }) else { return "no-composer" }
  if attribute(window, kAXMinimizedAttribute) as? Bool == true {
    AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
  }

  // Electron describes its page only when asked, and it costs the app time, so
  // it is asked only when needed and told to stop afterwards.
  var found = composer(window)
  let manual = "AXManualAccessibility" as CFString
  let asked = found == nil
  if asked {
    AXUIElementSetAttributeValue(root, manual, kCFBooleanTrue)
    found = waitFor(3) { composer(window) }
  }
  defer { if asked { AXUIElementSetAttributeValue(root, manual, kCFBooleanFalse) } }
  guard let box = found else { return "no-composer" }
  // Someone's half-written message is never sent along, or replaced.
  guard written(box).isEmpty else { return "draft" }

  func ready() -> Bool { inFront() && attribute(box, kAXFocusedAttribute) as? Bool == true }
  AXUIElementSetAttributeValue(box, kAXFocusedAttribute as CFString, kCFBooleanTrue)
  guard waitFor(1, { ready() ? true : nil }) != nil else { return "lost-focus" }

  let start = String(letters(text).prefix(40))
  let arrived = paste(text, pid) {
    let now = written(box)
    return !now.isEmpty && letters(now).contains(start)
  }
  // A long paste can become an attachment, which can't be read back.
  guard arrived, ready() else { return "unsure" }
  press(kVK_Return, [], pid)
  return waitFor(3) { written(box).isEmpty ? true : nil } == nil ? "unsure" : "sent"
}

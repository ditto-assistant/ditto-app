import AppKit

// Says where the System Settings window is, one JSON line per change, until
// stdin closes. An empty line of data means it can't be seen right now. Window
// positions need no permission, which matters: this runs to ask for one.
func followSettingsWindow() -> Never {
  Thread.detachNewThread {
    while readLine() != nil {}
    exit(0)
  }
  var settings: Set<pid_t> = []
  var others: Set<pid_t> = []
  var last: [String: Double]?
  var told = false
  while true {
    let listed = CGWindowListCopyWindowInfo(
      [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    var found: CGRect?
    for window in listed {
      guard let pid = window[kCGWindowOwnerPID as String] as? pid_t,
            window[kCGWindowLayer as String] as? Int == 0,
            let bounds = window[kCGWindowBounds as String] as? NSDictionary,
            let frame = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { continue }
      if !settings.contains(pid) && !others.contains(pid) {
        let id = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier
        if id == "com.apple.systempreferences" { settings.insert(pid) } else { others.insert(pid) }
      }
      // Its alerts are windows too; the main one is the largest.
      if settings.contains(pid), frame.width * frame.height > (found?.width ?? 0) * (found?.height ?? 0) {
        found = frame
      }
    }
    let now = found.map {
      ["x": Double($0.minX), "y": Double($0.minY), "width": Double($0.width), "height": Double($0.height)]
    }
    if !told || now != last {
      output(now ?? [:])
      FileHandle.standardOutput.write(Data([10]))
      last = now
      told = true
    }
    Thread.sleep(forTimeInterval: 0.1)
  }
}

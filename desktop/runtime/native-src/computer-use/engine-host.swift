import AppKit
import ApplicationServices
import Foundation

// Main executable of Ditto Computer Use.app. LaunchServices starts it, so it
// owns the app's Accessibility and Screen Recording identity. It checks Ditto's
// private tokens on a same-user socket and relays to the pinned cua-driver
// engine, a child process reachable only through pipes. The engine loads
// engine-policy.yaml from this sealed bundle and exits when its pipe closes.

setvbuf(stdout, nil, _IOLBF, 0)
signal(SIGPIPE, SIG_IGN)

func argument(_ name: String) -> String? {
  let all = CommandLine.arguments
  guard let index = all.firstIndex(of: name), index + 1 < all.count else { return nil }
  return all[index + 1]
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(1)
}

typealias JSON = [String: Any]
struct Failure: Error { let message: String }

func readLine(_ fd: Int32, _ buffer: inout Data, limit: Int) -> Data? {
  var chunk = [UInt8](repeating: 0, count: 65536)
  while true {
    if let end = buffer.firstIndex(of: 10) {
      let line = Data(buffer[buffer.startIndex..<end])
      buffer = Data(buffer[buffer.index(after: end)...])
      return line
    }
    if buffer.count > limit { return nil }
    let count = read(fd, &chunk, chunk.count)
    if count < 0 && errno == EINTR { continue }
    if count <= 0 { return nil }
    buffer.append(contentsOf: chunk[0..<count])
  }
}

func writeAll(_ fd: Int32, _ data: Data) -> Bool {
  data.withUnsafeBytes { raw in
    var sent = 0
    while sent < raw.count {
      let count = write(fd, raw.baseAddress! + sent, raw.count - sent)
      if count < 0 && errno == EINTR { continue }
      if count <= 0 { return false }
      sent += count
    }
    return true
  }
}

func encode(_ value: JSON) -> Data {
  ((try? JSONSerialization.data(withJSONObject: value)) ?? Data("{\"ok\":false}".utf8)) + Data([10])
}

// One request at a time, in order: the engine handles its pipe serially.
final class Engine {
  private let process = Process()
  private let input = Pipe()
  private let output = Pipe()
  private let generation = UUID().uuidString
  private let lock = NSLock()
  private var nextID = 0
  private var buffer = Data()

  func start() throws {
    let contents = Bundle.main.bundleURL.appendingPathComponent("Contents")
    let inherited = ProcessInfo.processInfo.environment
    var environment: [String: String] = [:]
    // An allowlist, so no engine override (such as brief foreground input) can
    // arrive from the user's shell or from Ditto's own environment.
    for key in ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "__CF_USER_TEXT_ENCODING"] {
      environment[key] = inherited[key]
    }
    environment["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
    environment["CUA_DRIVER_MANAGED_POLICY_FILE"] =
      contents.appendingPathComponent("Resources/engine-policy.yaml").path
    environment["CUA_DRIVER_RS_TELEMETRY_ENABLED"] = "false"
    environment["CUA_TELEMETRY_ENABLED"] = "false"
    environment["CUA_DRIVER_RS_UPDATE_CHECK"] = "false"
    process.executableURL = contents.appendingPathComponent("Helpers/cua-driver")
    process.arguments = ["__private-worker", "--generation", generation]
    process.environment = environment
    process.standardInput = input
    process.standardOutput = output
    process.standardError = FileHandle.nullDevice
    process.terminationHandler = { _ in exit(1) }
    try process.run()
    _ = try send("initialize", arguments: [
      "host_bundle_id": Bundle.main.bundleIdentifier ?? "ai.heyditto.computer-use",
      "configured_driver": ["authorization": [
        "allowed_modes": ["standard"],
        "compatibility_mode": "standard",
        "compatibility_capability_manifest_path": NSNull(),
        "unrestricted_acknowledged": false,
        "max_session_ttl_seconds": 86400,
        "max_idle_ttl_seconds": 86400,
      ]],
    ])
  }

  func send(_ operation: String, name: String? = nil, arguments: JSON? = nil) throws -> Any {
    lock.lock()
    defer { lock.unlock() }
    let id = nextID
    nextID += 1
    var request: JSON = [
      "protocol_version": 1, "request_id": id, "generation": generation, "operation": operation,
    ]
    if let name { request["name"] = name }
    if let arguments { request["arguments"] = arguments }
    // A lost or mismatched reply means the pipe is out of step: never guess.
    guard writeAll(input.fileHandleForWriting.fileDescriptor, encode(request)),
          let line = readLine(output.fileHandleForReading.fileDescriptor, &buffer, limit: 64 << 20),
          let reply = (try? JSONSerialization.jsonObject(with: line)) as? JSON,
          reply["request_id"] as? Int == id, reply["generation"] as? String == generation
    else {
      kill()
      fail("The computer-use engine stopped responding.")
    }
    guard reply["ok"] as? Bool == true, let result = reply["result"] else {
      let error = reply["error"] as? JSON
      throw Failure(message: error?["message"] as? String ?? "The computer-use engine refused the request.")
    }
    return result
  }

  // Queued input must not outlive Stop, so do not wait for the current action.
  func kill() {
    if process.isRunning { Darwin.kill(process.processIdentifier, SIGKILL) }
  }
}

func sameToken(_ given: Any?, _ expected: String) -> Bool {
  guard let given = given as? String else { return false }
  let left = Array(given.utf8), right = Array(expected.utf8)
  guard left.count == right.count, !right.isEmpty else { return false }
  return zip(left, right).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0
}

guard CommandLine.arguments.dropFirst().first == "serve",
      let socketPath = argument("--socket"),
      let owner = argument("--owner-pid").flatMap({ pid_t($0) }), owner > 1,
      let toolToken = ProcessInfo.processInfo.environment["DITTO_CU_TOOL_TOKEN"], toolToken.count >= 32,
      let hostToken = ProcessInfo.processInfo.environment["DITTO_CU_HOST_TOKEN"], hostToken.count >= 32,
      toolToken != hostToken
else { fail("Ditto Computer Use is started by Ditto Desktop.") }
unsetenv("DITTO_CU_TOOL_TOKEN")
unsetenv("DITTO_CU_HOST_TOKEN")

let engine = Engine()

@Sendable func handle(_ envelope: JSON, session: inout String?) throws -> Any {
  guard sameToken(envelope["auth_token"], toolToken), let request = envelope["request"] as? JSON
  else { throw Failure(message: "Not authorized.") }
  func requireHost() throws {
    guard sameToken(envelope["host_auth_token"], hostToken) else { throw Failure(message: "Not authorized.") }
  }
  switch request["method"] as? String {
  case "permissions_status":
    // Answered here so a long action cannot delay it. The engine inherits
    // these grants from this app, its responsible process.
    try requireHost()
    return ["accessibility": AXIsProcessTrusted(), "screen_recording": CGPreflightScreenCaptureAccess()]
  case "describe_page":
    // Chromium describes a page only to assistive apps. The engine asks the
    // apps it knows; ChatGPT renamed its framework, so it needs the older way.
    // Ditto turns it off again, because it can change how windows move.
    try requireHost()
    guard let pid = request["pid"] as? Int32, pid > 1, let on = request["on"] as? Bool
    else { throw Failure(message: "Invalid request.") }
    let result = AXUIElementSetAttributeValue(
      AXUIElementCreateApplication(pid), "AXEnhancedUserInterface" as CFString,
      (on ? kCFBooleanTrue : kCFBooleanFalse)!)
    return ["described": result == .success]
  case "list":
    return try engine.send("list")
  case "session_begin":
    guard session == nil, let id = request["session_id"] as? String, !id.isEmpty
    else { throw Failure(message: "Invalid session.") }
    let started = try engine.send("call", name: "start_session", arguments: [
      "session": id, "cursor_badge": ["show_session_label": false],
    ])
    if (started as? JSON)?["isError"] as? Bool == true { throw Failure(message: "Could not start a session.") }
    session = id
    return ["session_begin": true]
  case "call":
    guard let name = request["name"] as? String, let arguments = request["args"] as? JSON
    else { throw Failure(message: "Invalid call.") }
    if ["start_session", "end_session"].contains(name) { try requireHost() }
    return try engine.send("call", name: name, arguments: arguments)
  default:
    throw Failure(message: "Unknown method.")
  }
}

func serve(_ client: Int32) {
  var buffer = Data()
  var session: String?
  defer {
    close(client)
    // Closing the session connection is what removes its virtual pointer.
    if let session { _ = try? engine.send("call", name: "end_session", arguments: ["session": session]) }
  }
  while let line = readLine(client, &buffer, limit: 1 << 20) {
    var reply: JSON
    do {
      guard let envelope = (try? JSONSerialization.jsonObject(with: line)) as? JSON
      else { throw Failure(message: "Invalid request.") }
      reply = ["ok": true, "result": try handle(envelope, session: &session)]
    } catch {
      reply = ["ok": false, "error": (error as? Failure)?.message ?? "Request failed."]
    }
    if !writeAll(client, encode(reply)) { return }
  }
}

func stop(_ status: Int32) -> Never {
  engine.kill()
  unlink(socketPath)
  exit(status)
}

// The owner pid is Ditto Desktop. Never outlive it, even after a crash.
let ownerExit = DispatchSource.makeProcessSource(identifier: owner, eventMask: .exit, queue: .global())
ownerExit.setEventHandler { stop(0) }
ownerExit.resume()
if kill(owner, 0) != 0 && errno == ESRCH { exit(0) }
signal(SIGTERM, SIG_IGN)
let terminated = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .global())
terminated.setEventHandler { stop(0) }
terminated.resume()

do { try engine.start() } catch { fail("The computer-use engine could not start.") }

let listener = socket(AF_UNIX, SOCK_STREAM, 0)
var address = sockaddr_un()
address.sun_family = sa_family_t(AF_UNIX)
let pathBytes = Array(socketPath.utf8)
guard listener >= 0, pathBytes.count < MemoryLayout.size(ofValue: address.sun_path) else {
  engine.kill()
  fail("Invalid socket path.")
}
withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: pathBytes) }
umask(0o077)
let bound = withUnsafePointer(to: &address) {
  $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
    bind(listener, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
  }
}
guard bound == 0, listen(listener, 16) == 0 else {
  engine.kill()
  fail("Could not open the control socket.")
}

Thread.detachNewThread {
  while true {
    let client = accept(listener, nil, nil)
    if client < 0 {
      if errno == EINTR || errno == ECONNABORTED { continue }
      stop(1)
    }
    var uid: uid_t = 0
    var gid: gid_t = 0
    guard getpeereid(client, &uid, &gid) == 0, uid == getuid() else {
      close(client)
      continue
    }
    _ = fcntl(client, F_SETFD, FD_CLOEXEC)
    Thread.detachNewThread { serve(client) }
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
app.run()

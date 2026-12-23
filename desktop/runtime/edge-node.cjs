// Ditto Edge node for the ditto-app desktop shell (SN-481): opt-in, off by
// default, shadow only. Nothing pays and nothing here knows about earnings,
// wallets or TAO.
//
// When the person turns it on, this computer holds content-addressed public
// objects that Ditto's Platform assigns to it (at most DEFAULT_QUOTA_BYTES),
// answers Platform's challenges from the bytes on disk and acknowledges what it
// holds. It only makes outbound HTTPS requests to Platform and opens no port.
// The protocol is ./src/edge-protocol.cjs, a port of the reference node.
//
// - The opt-in is kept in `<userData>/edge-node.json` (0600), beside the other
//   per-feature settings files such as computer-live.json. An opted-in node
//   resumes on launch.
// - The device key (`edge/device.key`, 0600) and the object cache
//   (`edge/objects/`) live under the app's user data directory.
// - While Platform's lane is off, every node request answers 503 with error
//   code 6001. That means the shadow test has not opened yet: the choice is
//   kept, the status says so, and the node retries with exponential backoff
//   capped at five minutes.
// - Turning it off tells Platform the node left (best effort), stops the loop
//   and deletes the cache. The device key stays, so turning it on again comes
//   back as the same node.
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const edge = require("./src/edge-protocol.cjs")

const OPERATIONS = Object.freeze(["status", "set-enabled"])
const SETTINGS_FILE = "edge-node.json"
const DEFAULT_API_BASE = "https://platform-api.heyditto.ai"
const DEFAULT_QUOTA_BYTES = 2 * edge.GIB
const FIRST_RETRY_SECONDS = 5
const MAX_RETRY_SECONDS = 300
// Platform's own poll interval bounds; a response outside them is clamped.
const MIN_POLL_SECONDS = 5
const MAX_POLL_SECONDS = 3600
const LEAVE_TIMEOUT_MS = 10_000
const LEAVE_REASON = "turned off in Ditto Desktop"
const CLIENT_NAME = "ditto-desktop"
const INVALID = Object.freeze({ ok: false, code: "invalid-operation" })

function readSettings(file) {
  try {
    const info = fs.lstatSync(file)
    if (!info.isFile() || info.size > 64 * 1024) return {}
    const value = JSON.parse(fs.readFileSync(file, "utf8"))
    return value && typeof value === "object" && !Array.isArray(value)
      ? value
      : {}
  } catch {
    return {}
  }
}

async function writeSettings(file, value) {
  const temporary = `${file}.${randomUUID()}.tmp`
  try {
    await fsp.writeFile(temporary, `${JSON.stringify(value)}\n`, {
      mode: 0o600,
    })
    await fsp.rename(temporary, file)
  } finally {
    await fsp.rm(temporary, { force: true })
  }
}

/** What the node reports about this machine: shown to operators, never scored. */
function machinePlatform() {
  const arch = typeof os.machine === "function" ? os.machine() : os.arch()
  return {
    os: os.type().slice(0, 32),
    arch: arch.slice(0, 16),
    model: "",
    memory_gb: Math.min(4096, Math.floor(os.totalmem() / edge.GIB)),
  }
}

function errorSummary(error) {
  if (error instanceof edge.TransportError)
    return `${error.status}:${error.errorCode ?? ""}`
  return error instanceof Error ? `${error.name}:${error.message}` : "unknown"
}

function createEdgeNodeHost({
  userDataDir,
  apiBase = DEFAULT_API_BASE,
  version = "0",
  emit = () => {},
  logError = () => {},
  quotaBytes = DEFAULT_QUOTA_BYTES,
  platform = machinePlatform(),
  // Test seams.
  fetch = globalThis.fetch,
  now = () => Date.now(),
  setTimer = (callback, ms) => setTimeout(callback, ms),
  clearTimer = (timer) => clearTimeout(timer),
}) {
  edge.platformOrigin(apiBase)
  const settingsFile = path.join(userDataDir, SETTINGS_FILE)
  const edgeDir = path.join(userDataDir, "edge")
  const keyFile = path.join(edgeDir, "device.key")
  const objectsDir = path.join(edgeDir, "objects")
  const clock = () => now() / 1000
  const client = {
    name: CLIENT_NAME,
    version: String(version).slice(0, 32) || "0",
  }
  const nodeConfig = (key) => ({
    publicKeyHex: key.publicKeyHex,
    quotaBytes,
    client,
    platform,
  })

  // The host is the settings file's only writer: it keeps the record here and
  // writes the latest copy in order, so no update can undo another.
  let settings = readSettings(settingsFile)
  let saving = Promise.resolve()
  function saveSettings(patch) {
    settings = { ...settings, ...patch }
    const write = saving.then(() => writeSettings(settingsFile, settings))
    saving = write.catch(() => {})
    return write
  }

  let closed = false
  let run = null
  let state = "off"
  let lastPollAt = null
  let nextAttemptAt = null
  let held = { objects: 0, bytes: 0 }
  let reportedError = null
  // Turning the node on or off runs one change at a time.
  let queue = Promise.resolve()
  const serialize = (work) => {
    const result = queue.then(work)
    queue = result.catch(() => {})
    return result
  }

  function status() {
    const enabled = run !== null
    return {
      enabled,
      state: enabled ? state : "off",
      nodeId: run?.key.nodeId ?? null,
      heldObjects: held.objects,
      heldBytes: held.bytes,
      quotaBytes,
      lastPollAt,
      nextAttemptAt: enabled ? nextAttemptAt : null,
    }
  }

  function publish() {
    try {
      emit(status())
    } catch (error) {
      logError("Ditto Edge status could not be sent", error)
    }
  }

  async function refreshHeld(store) {
    try {
      held = await store.stats()
    } catch (error) {
      logError("Ditto Edge could not read its cache", error)
    }
  }

  const stopped = (current) =>
    closed || run !== current || current.controller.signal.aborted

  function schedule(current, seconds) {
    if (stopped(current)) return
    nextAttemptAt = now() + seconds * 1000
    current.timer = setTimer(() => {
      current.timer = null
      current.attempt = attempt(current)
        .catch((error) => logError("Ditto Edge poll crashed", error))
        .finally(() => {
          current.attempt = null
        })
    }, seconds * 1000)
    current.timer?.unref?.()
  }

  // One turn of the reference node's run loop: enroll if needed, then one
  // step; back off on any failure, doubling up to MAX_RETRY_SECONDS.
  async function attempt(current) {
    let wait
    try {
      if (current.node.nodeId === null) {
        await current.node.enroll()
        await saveSettings({ enrolledNodeId: current.key.nodeId })
      }
      const report = await current.node.step()
      current.retrySeconds = FIRST_RETRY_SECONDS
      wait = Math.min(
        MAX_POLL_SECONDS,
        Math.max(MIN_POLL_SECONDS, report.nextPollSeconds)
      )
      state = "running"
      lastPollAt = now()
      reportedError = null
    } catch (error) {
      if (stopped(current)) return
      wait = current.retrySeconds
      current.retrySeconds = Math.min(
        current.retrySeconds * 2,
        MAX_RETRY_SECONDS
      )
      if (edge.isLaneOff(error)) {
        // The shadow test is closed; this is not a failure. Revocations cannot
        // reach this node meanwhile, so it holds nothing: the key and the
        // opt-in stay. (A lane-off poll already dropped it; an enroll did not.)
        state = "waiting_for_lane"
        await current.node.dropCache().catch((cause) => {
          logError("Ditto Edge could not clear its cache", cause)
        })
      } else {
        state = "error"
        if (
          error instanceof edge.TransportError &&
          (error.status === 401 || error.status === 403)
        ) {
          // Platform does not know this node or has retired it. Enrolling is
          // idempotent, so enroll again and acknowledge everything afresh.
          current.node.nodeId = null
          current.node.acked.clear()
        }
        const summary = errorSummary(error)
        if (summary !== reportedError) {
          reportedError = summary
          logError("Ditto Edge poll failed; it will retry", error)
        }
      }
    }
    if (stopped(current)) return
    await refreshHeld(current.store)
    schedule(current, wait)
    publish()
  }

  async function startRun() {
    const key = edge.DeviceKey.loadOrCreate(keyFile)
    const store = await edge.DirectoryStore.open(objectsDir)
    if (closed) return
    const controller = new AbortController()
    const transport = new edge.HttpTransport({
      apiUrl: apiBase,
      key,
      fetch,
      clock,
      signal: controller.signal,
    })
    const node = new edge.EdgeNode({
      transport,
      store,
      clock,
      config: nodeConfig(key),
      warn: (message) => logError(`Ditto Edge: ${message}`),
    })
    run = {
      key,
      store,
      node,
      controller,
      timer: null,
      attempt: null,
      retrySeconds: FIRST_RETRY_SECONDS,
    }
    state = "running"
    lastPollAt = null
    reportedError = null
    await refreshHeld(store)
    schedule(run, 0)
    publish()
  }

  async function stopRun() {
    const current = run
    if (!current) return null
    run = null
    if (current.timer !== null) clearTimer(current.timer)
    current.timer = null
    current.controller.abort()
    await current.attempt
    return current
  }

  function existingKey() {
    if (!fs.existsSync(keyFile)) return null
    try {
      return edge.DeviceKey.load(keyFile)
    } catch (error) {
      logError("Ditto Edge device key is unreadable", error)
      return null
    }
  }

  // Tells Platform the node left, when it ever enrolled (best effort), then
  // deletes every cached object, finished or partial.
  async function leaveAndWipe(current) {
    const enrolled = settings.enrolledNodeId
    const key =
      typeof enrolled === "string" ? (current?.key ?? existingKey()) : null
    if (key && key.nodeId === enrolled) {
      // The loop's requests were aborted; leaving gets its own transport.
      const transport = new edge.HttpTransport({
        apiUrl: apiBase,
        key,
        fetch,
        clock,
        timeoutMs: LEAVE_TIMEOUT_MS,
      })
      try {
        const store =
          current?.store ?? (await edge.DirectoryStore.open(objectsDir))
        await new edge.EdgeNode({
          transport,
          store,
          clock,
          config: nodeConfig(key),
        }).leave(LEAVE_REASON)
      } catch (error) {
        logError(
          "Ditto Edge could not tell Platform it left; its cache is deleted anyway",
          error
        )
      }
    }
    await fsp.rm(objectsDir, { recursive: true, force: true })
    held = { objects: 0, bytes: 0 }
    lastPollAt = null
    await saveSettings({ enrolledNodeId: null })
  }

  async function enable() {
    if (run) return status()
    await saveSettings({ enabled: true })
    try {
      await startRun()
    } catch (error) {
      await stopRun()
      await saveSettings({ enabled: false })
      throw error
    }
    return status()
  }

  async function disable() {
    // Persist first, so a crash part-way never resumes the node.
    await saveSettings({ enabled: false })
    const current = await stopRun()
    state = "off"
    nextAttemptAt = null
    await leaveAndWipe(current)
    publish()
    return status()
  }

  // On launch: resume an opted-in node, or finish a turn-off that a crash
  // interrupted. Nothing runs for anyone who never turned it on.
  async function start() {
    if (closed) return status()
    if (settings.enabled === true) {
      if (!run)
        await startRun().catch((error) =>
          logError("Ditto Edge could not start", error)
        )
    } else if (
      typeof settings.enrolledNodeId === "string" ||
      fs.existsSync(objectsDir)
    ) {
      await leaveAndWipe(null)
    }
    return status()
  }

  async function handle(operation, ...args) {
    if (closed) return { ok: false, code: "closed" }
    if (!OPERATIONS.includes(operation)) return INVALID
    if (operation === "status") return { ok: true, value: status() }
    if (typeof args[0] !== "boolean") return INVALID
    const enabled = args[0]
    return {
      ok: true,
      value: await serialize(() => (enabled ? enable() : disable())),
    }
  }

  return {
    handle,
    status,
    start: () => serialize(start),
    // Quitting stops the loop and keeps the choice and the cache.
    async close() {
      if (closed) return
      closed = true
      await stopRun()
      await saving
    },
  }
}

module.exports = {
  createEdgeNodeHost,
  OPERATIONS,
  SETTINGS_FILE,
  DEFAULT_API_BASE,
  DEFAULT_QUOTA_BYTES,
  FIRST_RETRY_SECONDS,
  MAX_RETRY_SECONDS,
}

// Test-only Desktop peer. The normal channel relay, SQLite cache and send
// claims run unchanged. Google, keychain, real sockets and downloads do not.
const { randomUUID } = require("node:crypto")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { createInterface } = require("node:readline")
const { ChannelRuntime } = require("../../channel-host.cjs")
const { ChannelRelay } = require("../../src/channel-relay.cjs")

const modes = ["paired", "ambiguous", "unpaired", "revoked", "unavailable", "queued", "lost-receipt"]
const service = "googlemessages"
const defaultThreads = [
  { threadId: "gm-direct-1", threadName: "Theo", threadKind: "dm" },
  { threadId: "gm-group-1", threadName: "Book club", threadKind: "group" },
]

async function googleMessagesSimulator({
  mode = "paired",
  threads = defaultThreads,
  onFrame = () => {},
  onOutbox = () => {},
} = {}) {
  if (!modes.includes(mode)) throw new Error("Invalid simulation mode")
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-gm-sim-"))
  const account = { accountId: "gm-device-1", displayName: "Maya", session: "simulation" }
  const directory = [...threads]
  if (mode === "ambiguous") directory.push({ ...threads[0], threadId: "gm-direct-2" })
  // Existing conversation, with no travel facts or routing instructions.
  const history = directory.map((thread, index) => ({
    ...thread,
    messageId: "fixture-" + index,
    text: "Sounds good!",
    timestamp: "2026-01-01T12:00:00Z",
    senderName: thread.threadName,
    senderId: "fixture-contact-" + index,
    isFromSelf: false,
  }))
  const state = {
    paired: mode !== "unpaired",
    granted: mode !== "revoked",
    attempts: 0,
    outbox: [],
  }
  const sidecar = {
    async ensureRunning() {
      if (mode === "unavailable") throw new Error("Simulated bridge unavailable.")
    },
    async request(endpoint, body) {
      if (!state.paired || body.credentials.session !== account.session) throw new Error("Unpaired")
      if (endpoint === "/v1/sync") return { threads: directory, messages: history }
      const thread = directory.find((item) => item.threadId === body.threadId)
      if (!thread) throw new Error("Unknown simulated thread.")
      if (endpoint === "/v1/thread-messages") {
        const messages = [...history, ...state.outbox].filter((row) => row.threadId === thread.threadId)
        return { thread, messages }
      }
      if (endpoint !== "/v1/send" || body.attachments) throw new Error("Expected a text message.")
      state.attempts++
      const message = {
        ...thread,
        text: body.text,
        messageId: "sim-" + randomUUID(),
        timestamp: new Date().toISOString(),
        isFromSelf: true,
        senderId: "self",
      }
      if (mode === "queued") return { queued: true, message }
      state.outbox.push({ ...message })
      onOutbox(message)
      if (mode === "lost-receipt") throw new Error("Simulated response lost after dispatch.")
      return { message }
    },
  }

  class Port extends EventEmitter {
    static OPEN = 1
    readyState = Port.OPEN
    constructor() {
      super()
      queueMicrotask(() => this.emit("message", JSON.stringify({ type: "ready", leaseID: randomUUID() })))
    }
    send(data) { onFrame(JSON.parse(data)) }
    ping() { this.emit("pong") }
    terminate() { this.readyState = 3; this.emit("close") }
  }
  class OfflineRelay extends ChannelRelay {
    constructor(options) {
      super({
        ...options,
        services: [service],
        WebSocketImpl: Port,
        skipJwtClaimCheck: true,
        fetchImpl: async () => { throw new Error("Simulator downloads disabled.") },
      })
    }
    advertisedCapabilities() { return [] }
  }

  const host = new ChannelRuntime({
    home,
    binaryDir: home,
    localSlack: false,
    allowLocal: true,
    Relay: OfflineRelay,
    connectorAccess: {
      enabled: () => true,
      isGranted: (provider, uid) => provider === service && uid === "fixture" && state.granted,
      activeUid: () => "fixture",
    },
    googleMessagesDeps: {
      sidecar,
      vault: { read: () => state.paired ? { ...account } : null },
    },
  })
  const close = async () => {
    await host.close()
    fs.rmSync(home, { recursive: true, force: true })
  }
  try {
    await host.relayCall("link", "fixture", "simulation", "http://127.0.0.1")
    return {
      host, state, sidecar, close,
      handle: (frame) => host.relay.handle(host.relay.socket, frame),
    }
  } catch (error) {
    await close()
    throw error
  }
}

// One JSON relay frame per line for authenticated preview QA. Only RPC data
// crosses this boundary. The workstation owns the actual WebSocket and auth.
async function run(mode) {
  const sim = await googleMessagesSimulator({
    mode,
    onFrame: (frame) => process.stdout.write(JSON.stringify(frame) + "\n"),
    onOutbox: (message) => process.stdout.write(JSON.stringify({ type: "simulated_outbox", message }) + "\n"),
  })
  try {
    for await (const line of createInterface({ input: process.stdin })) {
      await sim.handle(JSON.parse(line))
    }
  } finally {
    await sim.close()
  }
}

if (require.main === module) {
  run(process.argv[2]).catch(() => {
    process.stderr.write("Google Messages simulation stopped unexpectedly.\n")
    process.exitCode = 1
  })
}

module.exports = { googleMessagesSimulator, modes }

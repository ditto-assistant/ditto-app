const WebSocket = require("ws")
const { relayURL } = require("./omnisynth-relay.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const TOOLS = new Set([
  "vaults",
  "list_files",
  "read_note",
  "write_note",
  "edit_note",
  "manage_file",
  "daily_note",
  "search",
  "tags",
  "properties",
  "links",
  "tasks",
  "outline_wordcount",
  "templates",
  "bookmarks_and_bases",
  "history",
  "obsidian_cli",
])

class ObsidianRelay {
  constructor({
    obsidian,
    enabled,
    getConfig = () => ({ customVaults: [], mode: "auto" }),
    onChange = () => {},
    WebSocketImpl = WebSocket,
    allowLocal = false,
  }) {
    Object.assign(this, {
      obsidian,
      enabled,
      getConfig,
      onChange,
      WebSocket: WebSocketImpl,
      allowLocal,
    })
    this.turns = new Map()
    this.seen = new Map()
    this.pending = new Set()
    this.leaseID = ""
    this.uid = ""
    this.token = ""
  }

  status() {
    return { leaseID: this.leaseID, connected: Boolean(this.leaseID) }
  }

  pruneSeen() {
    const now = Date.now()
    for (const [id, deadline] of this.seen) {
      if (deadline * 1000 < now) this.seen.delete(id)
    }
    if (this.seen.size > 4096) this.seen.clear()
  }

  stop({ clearSeen = false } = {}) {
    const socket = this.socket
    const changed = Boolean(socket || this.leaseID)
    this.socket = null
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.turns.clear()
    if (clearSeen) this.seen.clear()
    else this.pruneSeen()
    this.pending.clear()
    clearInterval(this.heartbeat)
    socket?.terminate()
    if (changed) this.onChange(this.status())
    return this.status()
  }

  async link(uid, token, base) {
    if (!this.enabled()) return this.stop()
    let claims
    try {
      claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString())
    } catch {
      throw new Error("Sign in again to connect local Obsidian.")
    }
    if (
      !claims ||
      typeof claims !== "object" ||
      Array.isArray(claims) ||
      (claims.sub || claims.user_id) !== uid ||
      claims.exp * 1000 <= Date.now() ||
      !Number.isFinite(claims.exp)
    ) {
      throw new Error("Sign in again to connect local Obsidian.")
    }
    const url = relayURL(base, this.allowLocal)
    if (
      this.socket?.readyState === this.WebSocket.OPEN &&
      this.leaseID &&
      this.base === base &&
      this.uid === uid &&
      this.token === token
    ) {
      return this.status()
    }
    const switchedUser = Boolean(this.seenUid && this.seenUid !== uid)
    this.stop({ clearSeen: switchedUser })
    this.seenUid = uid
    this.base = base
    this.uid = uid
    this.token = token
    const socket = new this.WebSocket(url, {
      headers: { Authorization: `Bearer ${token}` },
      maxPayload: 128 * 1024,
      handshakeTimeout: 10000,
    })
    this.socket = socket
    let pong = Date.now()
    socket.on("pong", () => {
      pong = Date.now()
    })
    this.heartbeat = setInterval(() => {
      if (Date.now() - pong > 60000) socket.terminate()
      else if (socket.readyState === this.WebSocket.OPEN) socket.ping()
    }, 20000)
    this.heartbeat.unref()
    return new Promise((resolve, reject) => {
      let ready = false
      const timeout = setTimeout(() => socket.terminate(), 10000)
      const disconnected = () => {
        clearTimeout(timeout)
        if (this.socket === socket) this.stop()
        if (!ready) reject(new Error("Local Obsidian cloud relay is disconnected."))
      }
      socket.on("error", disconnected)
      socket.on("close", disconnected)
      socket.on("message", (data) => {
        if (this.socket !== socket || !this.enabled()) return
        let frame
        try {
          frame = JSON.parse(data.toString())
        } catch {
          socket.terminate()
          return
        }
        if (!ready) {
          if (frame?.type !== "ready" || !UUID.test(frame.leaseID)) {
            socket.terminate()
            return
          }
          clearTimeout(timeout)
          this.leaseID = frame.leaseID
          ready = true
          this.onChange(this.status())
          resolve(this.status())
        } else {
          void this.handle(socket, frame)
        }
      })
    })
  }

  async handle(socket, frame) {
    if (
      !frame ||
      !UUID.test(frame.id) ||
      !UUID.test(frame.turnID) ||
      !Number.isFinite(frame.deadline) ||
      frame.deadline * 1000 < Date.now() ||
      frame.deadline * 1000 > Date.now() + 125000 ||
      this.pending.has(frame.id) ||
      this.seen.has(frame.id)
    ) {
      return
    }
    if (this.pending.size >= 8) {
      if (socket.readyState === this.WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            id: frame.id,
            result: { ok: false, retryable: true, error: "Local Obsidian is busy; retry in a moment." },
          })
        )
      }
      return
    }
    this.pending.add(frame.id)
    const lease = this.leaseID
    let result
    let reserved = false
    try {
      for (const [turn, expiry] of this.turns) if (expiry < Date.now()) this.turns.delete(turn)
      if (frame.method === "open") {
        const alreadyActive = this.turns.has(frame.turnID)
        if (this.turns.size >= 6 && !alreadyActive) {
          throw new Error("Too many active Obsidian turns.")
        }
        if (!alreadyActive) {
          this.turns.set(frame.turnID, Date.now() + 120000)
          reserved = true
        }
        const cfg = this.getConfig()
        const vaults = this.obsidian.listVaults(cfg.customVaults)
        if (vaults.length === 0) {
          if (reserved) this.turns.delete(frame.turnID)
          throw new Error("No local Obsidian vaults are available.")
        }
        if (this.socket !== socket || !this.enabled()) {
          if (reserved) this.turns.delete(frame.turnID)
          return
        }
        this.turns.set(frame.turnID, Date.now() + 120000)
        result = { ok: true }
      } else if (frame.method === "close") {
        this.turns.delete(frame.turnID)
        result = { ok: true }
      } else if (frame.method === "call") {
        if (!this.turns.has(frame.turnID) || !TOOLS.has(frame.params?.name)) {
          throw new Error("Local Obsidian tool is unavailable for this turn.")
        }
        const { name, arguments: args = {} } = frame.params
        if (!args || typeof args !== "object" || Array.isArray(args)) {
          throw new Error("Invalid local Obsidian tool arguments.")
        }
        this.turns.set(frame.turnID, Date.now() + 120000)
        const cfg = this.getConfig()
        const value = await this.obsidian.callTool(name, args, cfg)
        result = { ok: true, result: value }
      } else {
        throw new Error("Unsupported local Obsidian operation.")
      }
    } catch (error) {
      if (reserved && this.socket === socket && this.leaseID === lease) this.turns.delete(frame.turnID)
      result = {
        ok: false,
        retryable: false,
        error: String(error?.message || "Local Obsidian could not complete the call.").slice(0, 800),
      }
    } finally {
      if (this.socket === socket && this.leaseID === lease) {
        this.pending.delete(frame.id)
        this.seen.set(frame.id, frame.deadline)
        for (const [id, deadline] of this.seen) if (deadline * 1000 < Date.now()) this.seen.delete(id)
        while (this.seen.size > 4096) {
          const oldest = this.seen.keys().next().value
          if (oldest === undefined) break
          this.seen.delete(oldest)
        }
      }
    }
    if (this.socket !== socket || this.leaseID !== lease || !this.enabled()) return
    let response = JSON.stringify({ id: frame.id, result })
    if (Buffer.byteLength(response) > 128 * 1024) {
      response = JSON.stringify({
        id: frame.id,
        result: {
          ok: false,
          retryable: false,
          error: "Obsidian result exceeded 128 KiB limit. Narrow your search or folder filter.",
        },
      })
    }
    if (socket.readyState === this.WebSocket.OPEN) socket.send(response)
  }
}

module.exports = { ObsidianRelay, OBSIDIAN_RELAY_TOOLS: TOOLS }

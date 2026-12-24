"use strict"

const WebSocket = require("ws")
const { relayURL } = require("./omnisynth-relay.cjs")
const { LOCAL_HARNESS_RELAY_ACTIONS } = require("./local-harness.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const TOOLS = new Set(LOCAL_HARNESS_RELAY_ACTIONS)
const MAX_FRAME_BYTES = 128 * 1024
const MAX_DEADLINE_WINDOW_MS = 125_000

/**
 * Opt-in outbound WebSocket relay exposing bounded local Turso memory search
 * and local model execution (Ollama / MLX / OpenAI-compatible) over Ditto's
 * `/api/v5/desktop/tools/ws` relay, matching the turn-scoped security model of
 * `ObsidianRelay` and `OmniSynthRelay`.
 */
class LocalHarnessRelay {
  constructor({
    localHarness,
    enabled,
    getPolicy = () => ({ memorySearch: true, modelRun: false }),
    onChange = () => {},
    WebSocketImpl = WebSocket,
    allowLocal = false,
    now = () => Date.now(),
  }) {
    Object.assign(this, {
      localHarness,
      enabled,
      getPolicy,
      onChange,
      WebSocket: WebSocketImpl,
      allowLocal,
      now,
    })
    this.turns = new Map()
    this.seen = new Map()
    this.pending = new Set()
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
  }

  status() {
    return {
      leaseID: this.leaseID,
      connected: Boolean(this.leaseID),
    }
  }

  pruneSeen() {
    const nowMs = this.now()
    for (const [id, deadline] of this.seen) {
      if (deadline * 1000 < nowMs) this.seen.delete(id)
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
    this.base = ""
    this.turns.clear()
    if (clearSeen) this.seen.clear()
    else this.pruneSeen()
    this.pending.clear()
    clearInterval(this.heartbeat)
    this.heartbeat = null
    socket?.terminate()
    if (changed) this.onChange(this.status())
    return this.status()
  }

  async link(uid, token, base) {
    if (!this.enabled()) return this.stop()
    let claims
    try {
      claims = JSON.parse(
        Buffer.from(String(token).split(".")[1], "base64url").toString()
      )
    } catch {
      throw new Error("Sign in again to connect local harness tools.")
    }
    if (
      !claims ||
      typeof claims !== "object" ||
      Array.isArray(claims) ||
      (claims.sub || claims.user_id) !== uid ||
      !Number.isFinite(claims.exp) ||
      claims.exp * 1000 <= this.now()
    ) {
      throw new Error("Sign in again to connect local harness tools.")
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
      maxPayload: MAX_FRAME_BYTES,
      handshakeTimeout: 10_000,
    })
    this.socket = socket
    let pong = this.now()
    socket.on("pong", () => {
      pong = this.now()
    })
    this.heartbeat = setInterval(() => {
      if (this.now() - pong > 60_000) socket.terminate()
      else if (socket.readyState === this.WebSocket.OPEN) socket.ping()
    }, 20_000)
    if (typeof this.heartbeat.unref === "function") this.heartbeat.unref()
    return new Promise((resolve, reject) => {
      let ready = false
      const timeout = setTimeout(() => socket.terminate(), 10_000)
      const disconnected = () => {
        clearTimeout(timeout)
        if (this.socket === socket) this.stop()
        if (!ready) {
          reject(new Error("Local harness cloud relay is disconnected."))
        }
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
    const nowMs = this.now()
    if (
      !frame ||
      !UUID.test(frame.id) ||
      !UUID.test(frame.turnID) ||
      !Number.isFinite(frame.deadline) ||
      frame.deadline * 1000 < nowMs ||
      frame.deadline * 1000 > nowMs + MAX_DEADLINE_WINDOW_MS ||
      this.pending.has(frame.id) ||
      this.seen.has(frame.id)
    ) {
      return
    }
    if (this.pending.size >= 6) {
      if (socket.readyState === this.WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            id: frame.id,
            result: {
              ok: false,
              retryable: true,
              error: "Local harness is busy; retry in a moment.",
            },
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
      for (const [turn, expiry] of this.turns) {
        if (expiry < this.now()) this.turns.delete(turn)
      }
      if (frame.method === "open") {
        const alreadyActive = this.turns.has(frame.turnID)
        if (this.turns.size >= 6 && !alreadyActive) {
          throw new Error("Too many active local harness turns.")
        }
        if (!alreadyActive) {
          this.turns.set(frame.turnID, this.now() + 120_000)
          reserved = true
        }
        if (this.socket !== socket || !this.enabled()) {
          if (reserved) this.turns.delete(frame.turnID)
          return
        }
        this.turns.set(frame.turnID, this.now() + 120_000)
        result = { ok: true }
      } else if (frame.method === "close") {
        this.turns.delete(frame.turnID)
        result = { ok: true }
      } else if (frame.method === "call") {
        if (!this.turns.has(frame.turnID) || !TOOLS.has(frame.params?.name)) {
          throw new Error("Local harness tool is unavailable for this turn.")
        }
        const { name, arguments: args = {} } = frame.params
        if (!args || typeof args !== "object" || Array.isArray(args)) {
          throw new Error("Invalid local harness tool arguments.")
        }
        this.turns.set(frame.turnID, this.now() + 120_000)
        const policy = this.getPolicy() || {}
        const value = await this.localHarness.dispatchRelayAction(name, args, {
          deadlineMs: frame.deadline * 1000,
          allowMemorySearch: policy.memorySearch !== false,
          allowModelRun: policy.modelRun === true,
        })
        result = { ok: true, result: value }
      } else {
        throw new Error("Unsupported local harness operation.")
      }
    } catch (error) {
      if (reserved && this.socket === socket && this.leaseID === lease) {
        this.turns.delete(frame.turnID)
      }
      result = {
        ok: false,
        retryable: false,
        error: String(
          error?.message || "Local harness could not complete the call."
        ).slice(0, 800),
      }
    } finally {
      this.pending.delete(frame.id)
      this.seen.set(frame.id, frame.deadline)
      this.pruneSeen()
    }
    if (this.socket !== socket || this.leaseID !== lease || !this.enabled()) {
      return
    }
    let response = JSON.stringify({ id: frame.id, result })
    if (Buffer.byteLength(response) > MAX_FRAME_BYTES) {
      response = JSON.stringify({
        id: frame.id,
        result: {
          ok: false,
          retryable: false,
          error:
            "Local harness result exceeded 128 KiB limit. Request a smaller limit or maxTokens.",
        },
      })
    }
    if (socket.readyState === this.WebSocket.OPEN) {
      socket.send(response)
    }
  }
}

module.exports = { LocalHarnessRelay, LOCAL_HARNESS_RELAY_TOOLS: TOOLS }

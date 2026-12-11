"use strict"

const WebSocket = require("ws")
const { relayURL } = require("./omnisynth-relay.cjs")
const { CODING_JOB_RELAY_ACTIONS } = require("./coding-jobs.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const TOOLS = new Set(CODING_JOB_RELAY_ACTIONS)
const MAX_FRAME_BYTES = 128 * 1024
const MAX_DEADLINE_WINDOW_MS = 125_000
const MAX_PENDING = 8
const MAX_TURNS = 8
const TURN_TTL_MS = 120_000
const MAX_ERROR_CHARS = 800
const SIGN_IN_AGAIN = "Sign in again to run Ditto coding jobs on this computer."

/** A relay-level refusal, shaped like CodingJobError for the reply. */
function relayError(message, code, retryable = false) {
  return Object.assign(new Error(message), { code, retryable })
}

/**
 * Opt-in outbound WebSocket that lets Ditto's workflow engine reach this
 * computer's coding-job dispatcher (`coding-jobs.cjs`) over Ditto's
 * `/api/v5/desktop/tools/ws` relay, advertised as `coding_jobs`.
 *
 * Same turn-scoped security model as `LocalHarnessRelay`: the token's claims
 * must name the linked account and be unexpired, frames need UUID ids inside
 * a short deadline window, ids are never replayed, calls need an open turn,
 * frames and replies are capped at 128 KiB, and only the dispatcher's relay
 * actions are reachable. The connection exists only while `enabled(uid)`;
 * `allowDispatch()` (default: the same opt-in) gates starting new work.
 */
class CodingJobsRelay {
  constructor({
    dispatcher,
    enabled,
    allowDispatch,
    accountKey,
    onChange = () => {},
    WebSocketImpl = WebSocket,
    allowLocal = false,
    now = () => Date.now(),
  }) {
    if (!dispatcher || typeof dispatcher.dispatchRelayAction !== "function")
      throw new Error("Coding jobs relay needs a dispatcher.")
    if (typeof enabled !== "function")
      throw new Error("Coding jobs relay needs an opt-in check.")
    Object.assign(this, {
      dispatcher,
      enabled,
      onChange,
      WebSocket: WebSocketImpl,
      allowLocal,
      now,
    })
    this.allowDispatch = allowDispatch ?? (() => this.enabled(this.uid))
    // Tags each job with an opaque key for the linked account, so one Ditto
    // account's relay never reads or cancels another account's jobs.
    this.accountKey = typeof accountKey === "function" ? accountKey : null
    this.turns = new Map()
    this.seen = new Map()
    this.pending = new Set()
    this.socket = null
    this.heartbeat = null
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.seenUid = ""
  }

  status() {
    return { leaseID: this.leaseID, connected: Boolean(this.leaseID) }
  }

  /** True while this relay may answer for its linked account. */
  active(socket) {
    return this.socket === socket && Boolean(this.uid) && this.enabled(this.uid)
  }

  pruneSeen() {
    const nowMs = this.now()
    for (const [id, deadline] of this.seen) {
      if (deadline * 1000 < nowMs) this.seen.delete(id)
    }
    if (this.seen.size > 4096) this.seen.clear()
  }

  /**
   * Disconnects and forgets the link. `clearSeen` also drops replay
   * protection; use it for sign-out and opt-out, when nothing from the old
   * link may be answered again.
   */
  stop({ clearSeen = false } = {}) {
    const socket = this.socket
    const changed = Boolean(socket || this.leaseID)
    this.socket = null
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.turns.clear()
    if (clearSeen) {
      this.seen.clear()
      this.seenUid = ""
    } else {
      this.pruneSeen()
    }
    this.pending.clear()
    clearInterval(this.heartbeat)
    this.heartbeat = null
    socket?.terminate()
    if (changed) this.onChange(this.status())
    return this.status()
  }

  async link(uid, token, base) {
    if (typeof uid !== "string" || !uid || !this.enabled(uid))
      return this.stop({ clearSeen: true })
    let claims
    try {
      claims = JSON.parse(
        Buffer.from(String(token).split(".")[1], "base64url").toString()
      )
    } catch {
      throw new Error(SIGN_IN_AGAIN)
    }
    // Binds the local opt-in to the token's account. The API verifies the
    // signature; a decoded claim alone grants nothing.
    if (
      !claims ||
      typeof claims !== "object" ||
      Array.isArray(claims) ||
      (claims.sub || claims.user_id) !== uid ||
      !Number.isFinite(claims.exp) ||
      claims.exp * 1000 <= this.now()
    ) {
      throw new Error(SIGN_IN_AGAIN)
    }
    const url = relayURL(base, this.allowLocal)
    // relayURL refuses a base with a query, so the advertisement is added here.
    url.searchParams.set("advertise", "coding_jobs")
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
      if (typeof timeout.unref === "function") timeout.unref()
      const disconnected = () => {
        clearTimeout(timeout)
        if (this.socket === socket) this.stop()
        if (!ready) {
          ready = true
          reject(new Error("Ditto coding jobs relay is disconnected."))
        }
      }
      socket.on("error", disconnected)
      socket.on("close", disconnected)
      socket.on("message", (data) => {
        if (!this.active(socket)) return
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

  reply(socket, id, result) {
    let response = JSON.stringify({ id, result })
    if (Buffer.byteLength(response) > MAX_FRAME_BYTES) {
      response = JSON.stringify({
        id,
        result: {
          ok: false,
          retryable: false,
          error: "The coding job result exceeded 128 KiB. Ask for the job again.",
          code: "too_large",
        },
      })
    }
    if (socket.readyState === this.WebSocket.OPEN) socket.send(response)
  }

  async handle(socket, frame) {
    const nowMs = this.now()
    if (
      !frame ||
      typeof frame !== "object" ||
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
    if (this.pending.size >= MAX_PENDING) {
      this.reply(socket, frame.id, {
        ok: false,
        retryable: true,
        error: "Ditto Desktop is busy with coding job requests; retry in a moment.",
        code: "busy",
      })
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
        if (this.turns.size >= MAX_TURNS && !alreadyActive)
          throw relayError("Too many active coding job turns.", "busy", true)
        reserved = !alreadyActive
        this.turns.set(frame.turnID, this.now() + TURN_TTL_MS)
        result = { ok: true }
      } else if (frame.method === "close") {
        this.turns.delete(frame.turnID)
        result = { ok: true }
      } else if (frame.method === "call") {
        if (!this.turns.has(frame.turnID) || !TOOLS.has(frame.params?.name))
          throw relayError("Coding jobs are unavailable for this turn.", "unavailable")
        const { name, arguments: args = {} } = frame.params
        if (!args || typeof args !== "object" || Array.isArray(args))
          throw relayError("Invalid coding job arguments.", "invalid_request")
        this.turns.set(frame.turnID, this.now() + TURN_TTL_MS)
        const value = await this.dispatcher.dispatchRelayAction(name, args, {
          allowDispatch: Boolean(this.allowDispatch()),
          apiBase: this.base,
          account: this.accountKey ? this.accountKey(this.uid) : undefined,
        })
        result = { ok: true, result: value }
      } else {
        throw relayError("Unsupported coding job operation.", "unsupported")
      }
    } catch (error) {
      if (reserved && this.socket === socket && this.leaseID === lease)
        this.turns.delete(frame.turnID)
      result = {
        ok: false,
        retryable: Boolean(error?.retryable),
        error: String(error?.message || "The coding job request failed.").slice(
          0,
          MAX_ERROR_CHARS
        ),
        code: typeof error?.code === "string" ? error.code : undefined,
      }
    } finally {
      this.pending.delete(frame.id)
      this.seen.set(frame.id, frame.deadline)
      this.pruneSeen()
    }
    if (this.leaseID !== lease || !this.active(socket)) return
    this.reply(socket, frame.id, result)
  }
}

module.exports = { CodingJobsRelay, CODING_JOBS_RELAY_TOOLS: TOOLS }

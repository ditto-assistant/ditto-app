"use strict"

const WebSocket = require("ws")
const policy = require("./egress-policy.cjs")
const proto = require("./egress-protocol.cjs")
const { collectBrowserEnvironment } = require("./egress-env.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const VALID_DEVICE_KINDS = Object.freeze(new Set(["desktop", "ios", "android", "egressd"]))
const DEFAULT_IDLE_TIMEOUT_MS = 120_000
const HEARTBEAT_INTERVAL_MS = 20_000
const DEFAULT_REGISTRY_HEARTBEAT_SEC = 30
const DEFAULT_LEASE_TTL_SEC = 90
const PONG_STALE_MS = 60_000
const ENV_REFRESH_INTERVAL_MS = 60_000
const CLOSE_CODE_REPLACED = 4409
const CLOSE_CODE_REVOKED = 4403
const DEFAULT_MAX_OPENS_PER_HOST = 30
const DEFAULT_HOST_RATE_WINDOW_MS = 10_000
const MAX_HOST_RATE_KEYS = 256

function sanitizeDeviceKind(raw) {
  const clean = typeof raw === "string" ? raw.trim().toLowerCase() : ""
  return VALID_DEVICE_KINDS.has(clean) ? clean : "desktop"
}

function sanitizeDeviceName(raw) {
  if (typeof raw !== "string") return ""
  let out = ""
  for (let i = 0; i < raw.length && out.length < 128; i++) {
    const code = raw.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) continue
    out += raw[i]
  }
  return out.trim()
}

function egressRelayURL(base, allowLocal = false) {
  const url = new URL(base)
  const trusted =
    url.protocol === "https:" &&
    /^(?:api|staging-api|(?:pr|be|br)-\d+-api)\.heyditto\.ai$/.test(url.hostname)
  const local =
    allowLocal &&
    url.protocol === "http:" &&
    ["127.0.0.1", "localhost"].includes(url.hostname)
  if (
    (!trusted && !local) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (trusted && url.port)
  ) {
    throw new Error("Unsupported Ditto API.")
  }
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/api/v5/desktop/egress/ws"
  return url
}

function validateJwtClaimsForUid(token, uid) {
  if (typeof token !== "string" || typeof uid !== "string" || !uid) return false
  const parts = token.split(".")
  if (parts.length !== 3) return false
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))
    if (!claims || typeof claims !== "object" || Array.isArray(claims)) return false
    if ((claims.sub || claims.user_id) !== uid) return false
    if (!Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) return false
    return true
  } catch {
    return false
  }
}

class EgressTunnelClient {
  constructor({
    deviceId = "",
    deviceKind = "desktop",
    deviceName = "",
    getEnv = () => collectBrowserEnvironment(),
    signChallenge = null,
    onRevoked = () => {},
    onChange = () => {},
    WebSocketImpl = WebSocket,
    allowLocal = false,
    skipJwtClaimCheck = false,
    dial = policy.safeDial,
    allowedPorts = policy.DEFAULT_ALLOWED_PORTS,
    maxStreams = proto.MAX_CONCURRENT_STREAMS,
    connectTimeoutMs = policy.DEFAULT_CONNECT_TIMEOUT_MS,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    maxOpensPerHost = DEFAULT_MAX_OPENS_PER_HOST,
    hostRateWindowMs = DEFAULT_HOST_RATE_WINDOW_MS,
    envRefreshIntervalMs = ENV_REFRESH_INTERVAL_MS,
    registryHeartbeatIntervalMs = null,
    now = () => Date.now(),
  } = {}) {
    this.deviceId = typeof deviceId === "string" ? deviceId.trim().slice(0, 64) : ""
    this.deviceKind = sanitizeDeviceKind(deviceKind)
    this.deviceName = sanitizeDeviceName(deviceName)
    this.getEnv = getEnv
    this.signChallenge = typeof signChallenge === "function" ? signChallenge : null
    this.onRevoked = typeof onRevoked === "function" ? onRevoked : () => {}
    this.onChange = onChange
    this.WebSocket = WebSocketImpl
    this.allowLocal = allowLocal
    this.skipJwtClaimCheck = skipJwtClaimCheck
    this.dial = dial
    this.allowedPorts = allowedPorts
    this.configuredMaxStreams = maxStreams
    this.maxStreams = maxStreams
    this.connectTimeoutMs = connectTimeoutMs
    this.idleTimeoutMs = idleTimeoutMs
    this.maxOpensPerHost = maxOpensPerHost
    this.hostRateWindowMs = hostRateWindowMs
    this.envRefreshIntervalMs = envRefreshIntervalMs
    this.registryHeartbeatIntervalMs =
      typeof registryHeartbeatIntervalMs === "number" &&
      Number.isFinite(registryHeartbeatIntervalMs) &&
      registryHeartbeatIntervalMs > 0
        ? registryHeartbeatIntervalMs
        : null
    this.now = now

    this.socket = null
    this.heartbeat = null
    this.registryHeartbeat = null
    this.envRefreshTimer = null
    this._connectPromise = null
    this._connectingKey = ""
    this.leaseID = ""
    this.leaseExpiresAt = ""
    this.leaseTtlSec = DEFAULT_LEASE_TTL_SEC
    this.heartbeatIntervalSec = DEFAULT_REGISTRY_HEARTBEAT_SEC
    this.uid = ""
    this.token = ""
    this.base = ""
    this.state = "disconnected" // "disconnected" | "connecting" | "connected"
    this.replaced = false
    this.revoked = false
    this.authFailed = false
    this.lastCloseCode = 0
    this.streams = new Map() // streamId -> { sock, sendWindow, unackedRx, opening, pendingWrites, pendingBytes, pendingEof, idleTimer, closed }
    this.hostRateBuckets = new Map() // host -> number[] timestamps
    this.totalStreams = 0
    this.bytesSent = 0
    this.bytesReceived = 0
    this.env = this.getEnv()
    this._lastSentEnvJSON = ""
    this._statusSeq = 0
  }

  _emitChange() {
    this._statusSeq += 1
    this.onChange(this.status())
  }

  status() {
    return {
      seq: this._statusSeq,
      connected: Boolean(this.leaseID && this.socket?.readyState === this.WebSocket.OPEN),
      state: this.state,
      replaced: this.replaced,
      revoked: this.revoked,
      authFailed: this.authFailed,
      closeCode: this.lastCloseCode,
      leaseID: this.leaseID,
      leaseExpiresAt: this.leaseExpiresAt,
      deviceKind: this.deviceKind,
      activeStreams: this.streams.size,
      totalStreams: this.totalStreams,
      bytesSent: this.bytesSent,
      bytesReceived: this.bytesReceived,
      env: {
        platform: this.env?.platform || "",
        locale: this.env?.locale || "",
        timezone: this.env?.timezone || "",
      },
    }
  }

  refreshEnv() {
    const next = this.getEnv()
    const nextJSON = JSON.stringify(next || {})
    this.env = next
    if (
      this.socket?.readyState === this.WebSocket.OPEN &&
      this.leaseID &&
      nextJSON !== this._lastSentEnvJSON
    ) {
      this._lastSentEnvJSON = nextJSON
      this._sendText(this.socket, { type: "env_update", env: next })
      this._emitChange()
      return true
    }
    return false
  }

  _allowHostDial(rawHost) {
    if (this.maxOpensPerHost <= 0 || this.hostRateWindowMs <= 0) return true
    const host = String(rawHost || "").trim().toLowerCase()
    if (!host) return true
    const now = this.now()
    const cutoff = now - this.hostRateWindowMs
    if (!this.hostRateBuckets.has(host) && this.hostRateBuckets.size >= MAX_HOST_RATE_KEYS) {
      for (const [k, list] of this.hostRateBuckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.hostRateBuckets.delete(k)
        }
      }
      if (this.hostRateBuckets.size >= MAX_HOST_RATE_KEYS) {
        const firstKey = this.hostRateBuckets.keys().next().value
        if (firstKey !== undefined) this.hostRateBuckets.delete(firstKey)
      }
    }
    const prev = this.hostRateBuckets.get(host) || []
    const kept = prev.filter((ts) => ts > cutoff)
    if (kept.length >= this.maxOpensPerHost) {
      this.hostRateBuckets.set(host, kept)
      return false
    }
    kept.push(now)
    this.hostRateBuckets.set(host, kept)
    return true
  }

  stop(options = {}) {
    const replaced = Boolean(options.replaced)
    const revoked = Boolean(options.revoked)
    const authFailed = Boolean(options.authFailed)
    const closeCode = Number.isFinite(options.closeCode) ? options.closeCode : 0
    const hadState = Boolean(
      this.socket ||
        this.leaseID ||
        this.state !== "disconnected" ||
        this.replaced !== replaced ||
        this.revoked !== revoked ||
        this.authFailed !== authFailed
    )
    const socket = this.socket
    this.socket = null
    this._connectPromise = null
    this._connectingKey = ""
    this.maxStreams = this.configuredMaxStreams
    this.leaseID = ""
    this.leaseExpiresAt = ""
    this.leaseTtlSec = DEFAULT_LEASE_TTL_SEC
    this.heartbeatIntervalSec = DEFAULT_REGISTRY_HEARTBEAT_SEC
    this.uid = ""
    this.token = ""
    this.base = ""
    this.state = "disconnected"
    this.replaced = replaced
    this.revoked = revoked
    this.authFailed = authFailed
    this.lastCloseCode = closeCode
    this._lastSentEnvJSON = ""
    if (this.heartbeat) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
    if (this.registryHeartbeat) {
      clearInterval(this.registryHeartbeat)
      this.registryHeartbeat = null
    }
    if (this.envRefreshTimer) {
      clearInterval(this.envRefreshTimer)
      this.envRefreshTimer = null
    }
    for (const sid of [...this.streams.keys()]) {
      this._closeStream(sid, false)
    }
    this.streams.clear()
    try {
      socket?.terminate?.()
    } catch {
      // Ignore teardown errors.
    }
    if (hadState) this._emitChange()
    return this.status()
  }

  async link(uid, token, base) {
    if (!this.skipJwtClaimCheck && !validateJwtClaimsForUid(token, uid)) {
      throw new Error("Sign in again to connect residential egress.")
    }
    const url = egressRelayURL(base, this.allowLocal)
    if (
      this.socket?.readyState === this.WebSocket.OPEN &&
      this.leaseID &&
      this.base === base &&
      this.uid === uid &&
      this.token === token
    ) {
      return this.status()
    }
    const credKey = `${uid}\0${base}\0${token}`
    if (
      this._connectPromise &&
      this._connectingKey === credKey &&
      this.state === "connecting" &&
      this.socket &&
      (this.socket.readyState === this.WebSocket.CONNECTING ||
        this.socket.readyState === this.WebSocket.OPEN)
    ) {
      return this._connectPromise
    }
    this.stop()
    this.base = base
    this.uid = uid
    this.token = token
    this.state = "connecting"
    this._connectingKey = credKey
    this.maxStreams = this.configuredMaxStreams
    this.env = this.getEnv()
    this._emitChange()

    const socket = new this.WebSocket(url, {
      headers: { Authorization: `Bearer ${token}` },
      maxPayload: proto.FRAME_HEADER_LEN + proto.MAX_CHUNK_BYTES + 1024,
      handshakeTimeout: 10_000,
    })
    this.socket = socket

    let lastPong = Date.now()
    socket.on("pong", () => {
      lastPong = Date.now()
    })
    this.heartbeat = setInterval(() => {
      if (Date.now() - lastPong > PONG_STALE_MS) {
        socket.terminate()
      } else if (socket.readyState === this.WebSocket.OPEN) {
        socket.ping()
      }
    }, HEARTBEAT_INTERVAL_MS)
    this.heartbeat.unref?.()

    const connectPromise = new Promise((resolve, reject) => {
      let ready = false
      const timer = setTimeout(() => socket.terminate(), 10_000)
      timer.unref?.()

      const clearPending = () => {
        if (this._connectPromise === connectPromise) {
          this._connectPromise = null
          this._connectingKey = ""
        }
      }

      const disconnected = (code) => {
        clearTimeout(timer)
        clearPending()
        const numericCode = typeof code === "number" ? code : 0
        const wasReplaced = numericCode === CLOSE_CODE_REPLACED
        const wasRevoked = numericCode === CLOSE_CODE_REVOKED
        const currentUid = uid
        if (this.socket === socket) {
          this.stop({ replaced: wasReplaced, revoked: wasRevoked, closeCode: numericCode })
          if (wasRevoked) {
            try {
              this.onRevoked(currentUid)
            } catch {
              // Ignore callback errors.
            }
          }
        }
        if (!ready) {
          reject(
            new Error(
              wasRevoked
                ? "This computer has been revoked."
                : "Residential egress tunnel disconnected."
            )
          )
        }
      }

      socket.on("error", () => disconnected(0))
      socket.on("close", (code) => disconnected(code))
      socket.on("message", (data, isBinary) => {
        if (this.socket !== socket) return
        if (!isBinary) {
          let msg
          try {
            msg = JSON.parse(data.toString("utf8"))
          } catch {
            socket.terminate()
            return
          }
          const handleAuthChallenge = () => {
            const failSigning = () => {
              if (this.socket !== socket) return
              this.stop({ authFailed: true, closeCode: 4401 })
            }
            if (!this.signChallenge) {
              failSigning()
              return
            }
            const challengeUid = uid
            Promise.resolve()
              .then(() => this.signChallenge(challengeUid, msg.challenge))
              .then((signature) => {
                if (this.socket !== socket) return
                if (typeof signature !== "string" || !signature) {
                  failSigning()
                  return
                }
                this._sendText(socket, {
                  type: "auth.response",
                  ...(typeof msg.hostId === "string" ? { hostId: msg.hostId } : {}),
                  ...(typeof msg.nonce === "string" ? { nonce: msg.nonce } : {}),
                  signature,
                })
              })
              .catch(() => {
                failSigning()
              })
          }
          if (msg?.type === "auth.challenge" && typeof msg.challenge === "string") {
            handleAuthChallenge()
            return
          }
          if (!ready) {
            if (msg?.type !== "ready" || !UUID.test(msg.leaseId || "")) {
              socket.terminate()
              return
            }
            clearTimeout(timer)
            ready = true
            clearPending()
            this.leaseID = msg.leaseId
            this.leaseExpiresAt =
              typeof msg.leaseExpiresAt === "string" ? msg.leaseExpiresAt : ""
            this.leaseTtlSec =
              typeof msg.leaseTtlSec === "number" &&
              Number.isFinite(msg.leaseTtlSec) &&
              msg.leaseTtlSec > 0
                ? msg.leaseTtlSec
                : DEFAULT_LEASE_TTL_SEC
            this.heartbeatIntervalSec =
              typeof msg.heartbeatIntervalSec === "number" &&
              Number.isFinite(msg.heartbeatIntervalSec) &&
              msg.heartbeatIntervalSec >= 5 &&
              msg.heartbeatIntervalSec <= 300
                ? msg.heartbeatIntervalSec
                : DEFAULT_REGISTRY_HEARTBEAT_SEC
            this.state = "connected"
            this.replaced = false
            this.lastCloseCode = 0
            this.maxStreams =
              typeof msg.maxStreams === "number" && msg.maxStreams > 0
                ? Math.min(this.configuredMaxStreams, msg.maxStreams)
                : this.configuredMaxStreams
            this.env = this.getEnv()
            this._lastSentEnvJSON = JSON.stringify(this.env || {})
            this._sendText(socket, {
              type: "hello",
              ...(this.deviceId ? { deviceId: this.deviceId } : {}),
              deviceKind: this.deviceKind,
              ...(this.deviceName ? { deviceName: this.deviceName } : {}),
              env: this.env,
            })
            const registryHbMs =
              this.registryHeartbeatIntervalMs ?? this.heartbeatIntervalSec * 1000
            if (registryHbMs > 0) {
              this.registryHeartbeat = setInterval(() => {
                if (
                  this.socket === socket &&
                  socket.readyState === this.WebSocket.OPEN &&
                  this.leaseID
                ) {
                  this._sendText(socket, {
                    type: "heartbeat",
                    ts: this.now(),
                    activeStreams: this.streams.size,
                  })
                }
              }, registryHbMs)
              this.registryHeartbeat.unref?.()
            }
            if (this.envRefreshIntervalMs > 0) {
              this.envRefreshTimer = setInterval(() => {
                if (this.socket === socket) this.refreshEnv()
              }, this.envRefreshIntervalMs)
              this.envRefreshTimer.unref?.()
            }
            this._emitChange()
            resolve(this.status())
            return
          }
          if (msg?.type === "heartbeat.ack") {
            lastPong = Date.now()
            if (typeof msg.leaseExpiresAt === "string" && msg.leaseExpiresAt) {
              this.leaseExpiresAt = msg.leaseExpiresAt
            }
            if (
              typeof msg.leaseTtlSec === "number" &&
              Number.isFinite(msg.leaseTtlSec) &&
              msg.leaseTtlSec > 0
            ) {
              this.leaseTtlSec = msg.leaseTtlSec
            }
            return
          }
          if (msg?.type === "ping") {
            this._sendText(socket, { type: "pong" })
          }
          return
        }

        if (!ready) return
        this._handleBinaryFrame(socket, data)
      })
    })
    this._connectPromise = connectPromise
    return connectPromise
  }

  _sendText(socket, obj) {
    if (this.socket === socket && socket.readyState === this.WebSocket.OPEN) {
      socket.send(JSON.stringify(obj))
    }
  }

  _sendBinary(socket, buf) {
    if (this.socket === socket && socket.readyState === this.WebSocket.OPEN) {
      socket.send(buf, { binary: true })
    }
  }

  _touchIdle(streamId, entry) {
    if (entry.idleTimer) clearTimeout(entry.idleTimer)
    entry.idleTimer = setTimeout(() => {
      this._closeStream(streamId, true)
    }, this.idleTimeoutMs)
    entry.idleTimer.unref?.()
  }

  _closeStream(streamId, notifyBackend) {
    const entry = this.streams.get(streamId)
    if (!entry) return
    this.streams.delete(streamId)
    entry.closed = true
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer)
      entry.idleTimer = null
    }
    try {
      entry.sock?.destroy?.()
    } catch {
      // Ignore socket close errors.
    }
    if (notifyBackend && this.socket) {
      this._sendBinary(this.socket, proto.encodeFrame(proto.FRAME_CLOSE, streamId))
    }
    this._emitChange()
  }

  _writeToStream(socket, streamId, entry, payload) {
    this.bytesSent += payload.length
    const flushed = entry.sock.write(payload, () => {
      if (entry.closed) return
      entry.unackedRx += payload.length
      if (entry.unackedRx >= proto.WINDOW_REFILL_THRESHOLD) {
        const delta = entry.unackedRx
        entry.unackedRx = 0
        this._sendBinary(socket, proto.encodeWindow(streamId, delta))
      }
    })
    if (!flushed) {
      entry.sock.once("drain", () => {
        if (entry.closed || entry.unackedRx === 0) return
        const delta = entry.unackedRx
        entry.unackedRx = 0
        this._sendBinary(socket, proto.encodeWindow(streamId, delta))
      })
    }
  }

  _handleBinaryFrame(socket, raw) {
    const frame = proto.decodeFrame(raw)
    if (!frame || frame.streamId === 0) return
    const { type, streamId, payload } = frame

    if (type === proto.FRAME_OPEN) {
      void this._handleOpen(socket, streamId, payload)
      return
    }

    const entry = this.streams.get(streamId)
    if (!entry || entry.closed) return

    if (type === proto.FRAME_DATA) {
      if (payload.length > proto.MAX_CHUNK_BYTES) {
        this._closeStream(streamId, true)
        return
      }
      this._touchIdle(streamId, entry)
      if (!entry.sock || entry.opening) {
        if (entry.pendingBytes + payload.length > proto.INITIAL_STREAM_WINDOW) {
          this._closeStream(streamId, true)
          return
        }
        entry.pendingWrites.push(Buffer.from(payload))
        entry.pendingBytes += payload.length
        return
      }
      this._writeToStream(socket, streamId, entry, payload)
      return
    }

    if (type === proto.FRAME_WINDOW) {
      if (payload.length >= 4) {
        const delta = payload.readUInt32BE(0)
        entry.sendWindow += delta
        if (entry.sendWindow > 0 && entry.sock?.isPaused?.()) {
          entry.sock.resume()
        }
      }
      return
    }

    if (type === proto.FRAME_EOF) {
      if (!entry.sock || entry.opening) {
        entry.pendingEof = true
        return
      }
      entry.sock.end()
      return
    }

    if (type === proto.FRAME_CLOSE) {
      this._closeStream(streamId, false)
    }
  }

  async _handleOpen(socket, streamId, payload) {
    if (this.streams.has(streamId)) {
      this._sendBinary(socket, proto.encodeOpenErr(streamId, "invalid", "duplicate stream id"))
      return
    }
    if (this.streams.size >= this.maxStreams) {
      this._sendBinary(
        socket,
        proto.encodeOpenErr(streamId, "limit_exceeded", "too many concurrent streams")
      )
      return
    }
    let req
    try {
      req = JSON.parse(payload.toString("utf8"))
    } catch {
      this._sendBinary(socket, proto.encodeOpenErr(streamId, "invalid", "malformed open frame"))
      return
    }
    if (!this._allowHostDial(req?.host)) {
      this._sendBinary(
        socket,
        proto.encodeOpenErr(streamId, "rate_limited", "too many connections to destination host")
      )
      return
    }

    const entry = {
      sock: null,
      sendWindow: proto.INITIAL_STREAM_WINDOW,
      unackedRx: 0,
      opening: true,
      pendingWrites: [],
      pendingBytes: 0,
      pendingEof: false,
      idleTimer: null,
      closed: false,
    }
    this.streams.set(streamId, entry)
    this.totalStreams++
    this._touchIdle(streamId, entry)
    this._emitChange()

    let sock
    try {
      sock = await this.dial({
        host: req?.host,
        port: req?.port,
        allowedPorts: this.allowedPorts,
        connectTimeoutMs: this.connectTimeoutMs,
      })
    } catch (err) {
      const code =
        err && typeof err.code === "string" ? err.code : "connect_failed"
      this.streams.delete(streamId)
      if (entry.idleTimer) clearTimeout(entry.idleTimer)
      this._sendBinary(socket, proto.encodeOpenErr(streamId, code, err?.message || "dial failed"))
      this._emitChange()
      return
    }

    if (entry.closed || this.socket !== socket || socket.readyState !== this.WebSocket.OPEN) {
      sock.destroy()
      this.streams.delete(streamId)
      if (entry.idleTimer) clearTimeout(entry.idleTimer)
      return
    }

    entry.sock = sock
    entry.opening = false
    this._sendBinary(socket, proto.encodeFrame(proto.FRAME_OPEN_OK, streamId))

    if (entry.pendingWrites.length > 0) {
      const queued = entry.pendingWrites
      entry.pendingWrites = []
      entry.pendingBytes = 0
      for (const chunk of queued) {
        if (entry.closed) break
        this._writeToStream(socket, streamId, entry, chunk)
      }
    }
    if (entry.pendingEof && !entry.closed) {
      entry.pendingEof = false
      sock.end()
    }

    sock.on("data", (chunk) => {
      if (entry.closed || this.socket !== socket) return
      this._touchIdle(streamId, entry)
      for (let off = 0; off < chunk.length; off += proto.MAX_CHUNK_BYTES) {
        const slice = chunk.subarray(off, off + proto.MAX_CHUNK_BYTES)
        this.bytesReceived += slice.length
        entry.sendWindow -= slice.length
        this._sendBinary(socket, proto.encodeFrame(proto.FRAME_DATA, streamId, slice))
      }
      if (entry.sendWindow <= 0) {
        sock.pause()
      }
    })

    sock.on("end", () => {
      if (entry.closed || this.socket !== socket) return
      this._sendBinary(socket, proto.encodeFrame(proto.FRAME_EOF, streamId))
    })

    sock.on("error", () => {
      this._closeStream(streamId, true)
    })

    sock.on("close", () => {
      this._closeStream(streamId, true)
    })
  }
}

module.exports = {
  EgressTunnelClient,
  egressRelayURL,
  validateJwtClaimsForUid,
  CLOSE_CODE_REPLACED,
  CLOSE_CODE_REVOKED,
}

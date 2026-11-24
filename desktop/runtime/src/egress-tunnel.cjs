"use strict"

const WebSocket = require("ws")
const policy = require("./egress-policy.cjs")
const proto = require("./egress-protocol.cjs")
const { collectBrowserEnvironment } = require("./egress-env.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const DEFAULT_IDLE_TIMEOUT_MS = 120_000
const HEARTBEAT_INTERVAL_MS = 20_000
const PONG_STALE_MS = 60_000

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
    getEnv = () => collectBrowserEnvironment(),
    onChange = () => {},
    WebSocketImpl = WebSocket,
    allowLocal = false,
    skipJwtClaimCheck = false,
    dial = policy.safeDial,
    allowedPorts = policy.DEFAULT_ALLOWED_PORTS,
    maxStreams = proto.MAX_CONCURRENT_STREAMS,
    connectTimeoutMs = policy.DEFAULT_CONNECT_TIMEOUT_MS,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  } = {}) {
    this.getEnv = getEnv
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

    this.socket = null
    this.heartbeat = null
    this._connectPromise = null
    this._connectingKey = ""
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.state = "disconnected" // "disconnected" | "connecting" | "connected"
    this.streams = new Map() // streamId -> { sock, sendWindow, unackedRx, opening, pendingWrites, pendingBytes, pendingEof, idleTimer, closed }
    this.totalStreams = 0
    this.bytesSent = 0
    this.bytesReceived = 0
    this.env = this.getEnv()
  }

  status() {
    return {
      connected: Boolean(this.leaseID && this.socket?.readyState === this.WebSocket.OPEN),
      state: this.state,
      leaseID: this.leaseID,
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

  stop() {
    const hadState = Boolean(this.socket || this.leaseID || this.state !== "disconnected")
    const socket = this.socket
    this.socket = null
    this._connectPromise = null
    this._connectingKey = ""
    this.maxStreams = this.configuredMaxStreams
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.state = "disconnected"
    if (this.heartbeat) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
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
    if (hadState) this.onChange(this.status())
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
    this.onChange(this.status())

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

      const disconnected = () => {
        clearTimeout(timer)
        clearPending()
        if (this.socket === socket) this.stop()
        if (!ready) reject(new Error("Residential egress tunnel disconnected."))
      }

      socket.on("error", disconnected)
      socket.on("close", disconnected)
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
          if (!ready) {
            if (msg?.type !== "ready" || !UUID.test(msg.leaseId || "")) {
              socket.terminate()
              return
            }
            clearTimeout(timer)
            ready = true
            clearPending()
            this.leaseID = msg.leaseId
            this.state = "connected"
            this.maxStreams =
              typeof msg.maxStreams === "number" && msg.maxStreams > 0
                ? Math.min(this.configuredMaxStreams, msg.maxStreams)
                : this.configuredMaxStreams
            this.env = this.getEnv()
            this._sendText(socket, { type: "hello", env: this.env })
            this.onChange(this.status())
            resolve(this.status())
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
    this.onChange(this.status())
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
    this.onChange(this.status())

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
      this.onChange(this.status())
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
}

"use strict"

const { WebSocket } = require("./ws.cjs")
const policy = require("./security-key-policy.cjs")
const { validateJwtClaimsForUid } = require("./egress-tunnel.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const HEARTBEAT_INTERVAL_MS = 20_000
const PONG_STALE_MS = 60_000
const MAX_PAYLOAD_BYTES = 128 * 1024

function securityKeyRelayURL(base, allowLocal = false) {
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
  url.pathname = "/api/v5/desktop/security-keys/ws"
  return url
}

class SecurityKeyBridgeClient {
  constructor({
    platform = process.platform,
    allowLocal = false,
    skipJwtClaimCheck = false,
    WebSocketImpl = WebSocket,
    onChange = () => {},
    onRequest = null,
    onCancel = () => {},
    onDrop = () => {},
  } = {}) {
    this.platform = platform
    this.allowLocal = allowLocal
    this.skipJwtClaimCheck = skipJwtClaimCheck
    this.WebSocket = WebSocketImpl
    this.onChange = onChange
    this.onRequest = onRequest
    this.onCancel = onCancel
    this.onDrop = onDrop

    this.socket = null
    this.heartbeat = null
    this._connectPromise = null
    this._connectingKey = ""
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.state = "disconnected" // "disconnected" | "connecting" | "connected"
    this.activeRequestId = null
  }

  status() {
    return {
      connected: Boolean(
        this.leaseID && this.socket?.readyState === this.WebSocket.OPEN
      ),
      state: this.state,
      leaseID: this.leaseID,
      platform: policy.platformName(this.platform),
      supported: policy.isPlatformSupported(this.platform),
      busy: Boolean(this.activeRequestId),
    }
  }

  stop() {
    const hadState = Boolean(
      this.socket || this.leaseID || this.state !== "disconnected" || this.activeRequestId
    )
    const socket = this.socket
    const activeId = this.activeRequestId
    this.socket = null
    this._connectPromise = null
    this._connectingKey = ""
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.state = "disconnected"
    this.activeRequestId = null
    if (this.heartbeat) {
      clearInterval(this.heartbeat)
      this.heartbeat = null
    }
    if (activeId) {
      try {
        this.onCancel(activeId, "disconnected")
      } catch {
        // ignore cancel handler error
      }
    }
    try {
      socket?.terminate?.()
    } catch {
      // ignore teardown errors
    }
    if (hadState) this.onChange(this.status())
    return this.status()
  }

  async link(uid, token, base) {
    if (!policy.isPlatformSupported(this.platform)) {
      return this.status()
    }
    if (!this.skipJwtClaimCheck && !validateJwtClaimsForUid(token, uid)) {
      throw new Error("Sign in again to connect hardware security key passthrough.")
    }
    const url = securityKeyRelayURL(base, this.allowLocal)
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
    this.onChange(this.status())

    const socket = new this.WebSocket(url, {
      headers: { Authorization: `Bearer ${token}` },
      maxPayload: MAX_PAYLOAD_BYTES,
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
        const wasCurrent = this.socket === socket
        if (wasCurrent) this.stop()
        if (!ready) {
          reject(new Error("Security key bridge disconnected."))
        } else if (wasCurrent) {
          try {
            this.onDrop()
          } catch {
            // ignore
          }
        }
      }

      socket.on("error", disconnected)
      socket.on("close", disconnected)
      socket.on("message", (data, isBinary) => {
        if (this.socket !== socket || isBinary) return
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
          this._sendJSON(socket, {
            type: "hello",
            platform: policy.platformName(this.platform),
            supported: policy.isPlatformSupported(this.platform),
          })
          this.onChange(this.status())
          resolve(this.status())
          return
        }
        if (msg?.type === "ping") {
          this._sendJSON(socket, { type: "pong" })
          return
        }
        if (msg?.type === "webauthn_cancel") {
          const rid = typeof msg.requestId === "string" ? msg.requestId : ""
          if (rid && this.activeRequestId === rid) {
            // Keep activeRequestId set until _handleRequest's finally block settles
            // so a back-to-back request cannot overlap while teardown finishes.
            try {
              this.onCancel(rid, msg.reason || "cancelled")
            } catch {
              // ignore
            }
          }
          return
        }
        if (msg?.type === "webauthn_request") {
          void this._handleRequest(socket, msg)
        }
      })
    })
    this._connectPromise = connectPromise
    return connectPromise
  }

  _sendJSON(socket, obj) {
    if (this.socket === socket && socket.readyState === this.WebSocket.OPEN) {
      socket.send(JSON.stringify(obj))
      return true
    }
    return false
  }

  async _handleRequest(socket, rawMsg) {
    const validated = policy.validateWebAuthnRequest(rawMsg)
    if (!validated.ok) {
      this._sendJSON(socket, {
        type: "webauthn_response",
        requestId: typeof rawMsg?.requestId === "string" ? rawMsg.requestId : "",
        ok: false,
        errorName: "SecurityError",
        errorCode: "policy_denied",
        error: validated.error,
      })
      return
    }
    const req = validated.value
    if (this.activeRequestId) {
      this._sendJSON(socket, {
        type: "webauthn_response",
        requestId: req.requestId,
        ok: false,
        errorName: "NotAllowedError",
        errorCode: "request_in_progress",
        error: "Another security key request is already pending approval.",
      })
      return
    }
    if (typeof this.onRequest !== "function") {
      this._sendJSON(socket, {
        type: "webauthn_response",
        requestId: req.requestId,
        ok: false,
        errorName: "NotSupportedError",
        errorCode: "no_handler",
        error: "Hardware security key handler is not configured.",
      })
      return
    }

    this.activeRequestId = req.requestId
    this.onChange(this.status())
    let response
    try {
      response = await this.onRequest(req)
    } catch (err) {
      response = {
        ok: false,
        errorName: err?.errorName || "NotAllowedError",
        errorCode: err?.errorCode || "authenticator_error",
        error: err?.message || "Hardware security key ceremony failed.",
      }
    } finally {
      if (this.activeRequestId === req.requestId) {
        this.activeRequestId = null
        this.onChange(this.status())
      }
    }

    const { onDelivery, ...result } = response && typeof response === "object"
      ? response
      : { ok: false, errorName: "NotAllowedError", errorCode: "unknown",
          error: "Security key request did not produce a credential." }
    let queued = false
    try {
      queued = this._sendJSON(socket, {
        type: "webauthn_response",
        requestId: req.requestId,
        ...result,
      })
    } catch {
      // A disconnected socket cannot accept this ceremony.
    } finally {
      if (typeof onDelivery === "function") onDelivery(queued && result.ok === true)
    }
  }
}

module.exports = {
  SecurityKeyBridgeClient,
  securityKeyRelayURL,
}

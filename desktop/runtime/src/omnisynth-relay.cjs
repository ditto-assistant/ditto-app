const WebSocket = require("ws")
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const TOOLS = new Set(["state", "evaluate_strudel", "strudel_status", "stop"])

function relayURL(base, allowLocal = false) {
  const url = new URL(base)
  const trusted = url.protocol === "https:" && /^(?:api|staging-api|(?:pr|be|br)-\d+-api)\.heyditto\.ai$/.test(url.hostname)
  const local = allowLocal && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname)
  if ((!trusted && !local) || url.username || url.password || url.search || url.hash || (trusted && url.port)) throw new Error("Unsupported Ditto API.")
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/api/v5/desktop/tools/ws"
  return url
}

class OmniSynthRelay {
  constructor({ omnisynth, enabled, onChange = () => {}, WebSocketImpl = WebSocket, allowLocal = false }) {
    Object.assign(this, { omnisynth, enabled, onChange, WebSocket: WebSocketImpl, allowLocal })
    this.turns = new Map()
    this.seen = new Map()
    this.pending = new Set()
    this.leaseID = ""
    this.uid = ""
    this.token = ""
  }
  status() { return { leaseID: this.leaseID, connected: Boolean(this.leaseID) } }
  stop() {
    const socket = this.socket
    const changed = Boolean(socket || this.leaseID)
    this.socket = null
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.turns.clear()
    this.seen.clear()
    this.pending.clear()
    clearInterval(this.heartbeat)
    socket?.terminate()
    if (changed) this.onChange(this.status())
    return this.status()
  }
  async link(uid, token, base) {
    if (!this.enabled()) return this.stop()
    let claims
    try { claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) } catch { throw new Error("Sign in again to connect OmniSynth.") }
    // This check binds local account settings to the token. The API verifies
    // the signature and trusted owner; a decoded claim alone grants nothing.
    if (!claims || typeof claims !== "object" || Array.isArray(claims) || (claims.sub || claims.user_id) !== uid || claims.exp * 1000 <= Date.now() || !Number.isFinite(claims.exp)) throw new Error("Sign in again to connect OmniSynth.")
    const url = relayURL(base, this.allowLocal)
    if (this.socket?.readyState === this.WebSocket.OPEN && this.leaseID && this.base === base && this.uid === uid && this.token === token) return this.status()
    this.stop()
    this.base = base
    this.uid = uid
    this.token = token
    const socket = new this.WebSocket(url, { headers: { Authorization: `Bearer ${token}` }, maxPayload: 128 * 1024, handshakeTimeout: 10000 })
    this.socket = socket
    let pong = Date.now()
    socket.on("pong", () => { pong = Date.now() })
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
        if (!ready) reject(new Error("OmniSynth cloud tools are disconnected."))
      }
      socket.on("error", disconnected)
      socket.on("close", disconnected)
      socket.on("message", (data) => {
        if (this.socket !== socket || !this.enabled()) return
        let frame
        try { frame = JSON.parse(data.toString()) } catch { socket.terminate(); return }
        if (!ready) {
          if (frame?.type !== "ready" || !UUID.test(frame.leaseID)) { socket.terminate(); return }
          clearTimeout(timeout)
          this.leaseID = frame.leaseID
          ready = true
          this.onChange(this.status())
          resolve(this.status())
        } else void this.handle(socket, frame)
      })
    })
  }
  async handle(socket, frame) {
    if (!frame || !UUID.test(frame.id) || !UUID.test(frame.turnID) || !Number.isFinite(frame.deadline) || frame.deadline * 1000 < Date.now() || frame.deadline * 1000 > Date.now() + 125000 || this.pending.has(frame.id) || this.seen.has(frame.id)) return
    if (this.pending.size >= 8) {
      if (socket.readyState === this.WebSocket.OPEN) socket.send(JSON.stringify({ id: frame.id, result: { ok: false, retryable: true, error: "OmniSynth is busy; retry in a moment." } }))
      return
    }
    this.pending.add(frame.id)
    const lease = this.leaseID
    let result
    let reserved = false
    try {
      for (const [turn, expiry] of this.turns) if (expiry < Date.now()) this.turns.delete(turn)
      if (frame.method === "open") {
        if (this.turns.size >= 4 || this.turns.has(frame.turnID)) throw new Error("Too many active music turns.")
        this.turns.set(frame.turnID, Date.now() + 120000)
        reserved = true
        if (!(await this.omnisynth.status({ includeTools: false })).running) { this.turns.delete(frame.turnID); throw new Error("Open OmniSynth first.") }
        if (this.socket !== socket || !this.enabled()) return
        if (!this.turns.has(frame.turnID)) throw new Error("Music turn was closed while opening.")
        this.turns.set(frame.turnID, Date.now() + 120000)
        result = { ok: true }
      } else if (frame.method === "close") {
        this.turns.delete(frame.turnID)
        result = { ok: true }
      } else if (frame.method === "call") {
        if (!this.turns.has(frame.turnID) || !TOOLS.has(frame.params?.name)) throw new Error("Local tool is unavailable for this turn.")
        const { name, arguments: args = {} } = frame.params
        if (!args || typeof args !== "object" || Array.isArray(args) || Object.keys(args).some((key) => name !== "evaluate_strudel" || key !== "code")) throw new Error("Invalid local tool arguments.")
        if (name === "evaluate_strudel" && (typeof args.code !== "string" || args.code.length > 32000)) throw new Error("Provide Strudel code under 32,000 characters.")
        this.turns.set(frame.turnID, Date.now() + 120000)
        const value = name === "state" ? await this.omnisynth.state() : await this.omnisynth.callTool(name, args)
        result = { ok: true, result: value }
      } else throw new Error("Unsupported local operation.")
    } catch (error) {
      if (reserved && this.socket === socket && this.leaseID === lease) this.turns.delete(frame.turnID)
      result = { ok: false, retryable: false, error: String(error.message || "OmniSynth could not complete the call.").slice(0, 800) }
    } finally {
      if (this.socket === socket && this.leaseID === lease) {
        this.pending.delete(frame.id)
        this.seen.set(frame.id, frame.deadline)
        for (const [id, deadline] of this.seen) if (deadline * 1000 < Date.now()) this.seen.delete(id)
        if (this.seen.size > 4096) this.stop()
      }
    }
    if (this.socket !== socket || this.leaseID !== lease || !this.enabled()) return
    let response = JSON.stringify({ id: frame.id, result })
    if (Buffer.byteLength(response) > 128 * 1024) response = JSON.stringify({ id: frame.id, result: { ok: false, retryable: false, error: "OmniSynth's result is too large. Request a smaller project result before continuing." } })
    if (socket.readyState === this.WebSocket.OPEN) socket.send(response)
  }
}

module.exports = { OmniSynthRelay, relayURL }

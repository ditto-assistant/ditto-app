"use strict"

const WebSocket = require("ws")
const { normalizeAccounts, resolveTargetAccount } = require("./account-mux.cjs")
const {
  formatDiscordMessageForCloud,
  safeHttpsUrl,
} = require("./discord-format.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const SUPPORTED_SERVICES = new Set(["discord"])
const MAX_FRAME_BYTES = 256 * 1024
const HEARTBEAT_INTERVAL_MS = 20_000
const PONG_STALE_MS = 60_000

function channelRelayURL(base, allowLocal = false) {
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
  url.pathname = "/api/v5/desktop/channels/ws"
  return url
}

function validateJwtForUid(token, uid) {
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

/**
 * Authenticated outbound WebSocket relay for Ditto Desktop local chat services
 * (starting with Discord as-yourself). Allows Ditto cloud agents (Main Ditto
 * and custom agents across Desktop, Web, and Mobile) to read live channels and
 * send Ditto-approved messages through the local encrypted sidecar without
 * credentials ever leaving the Mac.
 */
class ChannelRelay {
  constructor({
    channelRuntime,
    services = ["discord"],
    onChange = () => {},
    WebSocketImpl = WebSocket,
    allowLocal = false,
    skipJwtClaimCheck = false,
    maxSeen = 4096,
    now = () => Date.now(),
  }) {
    if (!channelRuntime) {
      throw new Error("ChannelRuntime is required for ChannelRelay.")
    }
    this.channelRuntime = channelRuntime
    this.services = services.filter((s) => SUPPORTED_SERVICES.has(s))
    this.onChange = onChange
    this.WebSocket = WebSocketImpl
    this.allowLocal = Boolean(allowLocal)
    this.skipJwtClaimCheck = Boolean(skipJwtClaimCheck)
    this.maxSeen = Number.isSafeInteger(maxSeen) && maxSeen > 0 ? maxSeen : 4096
    this.now = typeof now === "function" ? now : () => Date.now()
    this.socket = null
    this.heartbeat = null
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.seen = new Map()
    this.pending = new Set()
    this.presenceTimer = null
  }

  status() {
    return {
      connected: Boolean(
        this.leaseID && this.socket?.readyState === this.WebSocket.OPEN,
      ),
      leaseID: this.leaseID,
    }
  }

  stop() {
    const socket = this.socket
    const changed = Boolean(socket || this.leaseID)
    this.socket = null
    this.leaseID = ""
    this.uid = ""
    this.token = ""
    this.base = ""
    this.seen.clear()
    this.pending.clear()
    clearInterval(this.heartbeat)
    this.heartbeat = null
    clearTimeout(this.presenceTimer)
    this.presenceTimer = null
    socket?.terminate()
    if (changed) this.onChange(this.status())
    return this.status()
  }

  async readSanitizedAccounts() {
    const accounts = []
    for (const service of this.services) {
      try {
        const status = await this.channelRuntime.call("status", service)
        for (const acct of normalizeAccounts(service, status)) {
          accounts.push({
            service: acct.service,
            accountId: acct.accountId,
            displayName: acct.displayName,
            handle: acct.handle,
            connected: Boolean(acct.connected),
          })
        }
      } catch {
        // Sidecar may not be configured yet; report empty list rather than crashing relay.
      }
    }
    return accounts
  }

  async pushPresence(socket = this.socket, lease = this.leaseID) {
    if (
      !socket ||
      this.socket !== socket ||
      !lease ||
      this.leaseID !== lease ||
      socket.readyState !== this.WebSocket.OPEN
    ) {
      return
    }
    const accounts = await this.readSanitizedAccounts()
    if (
      this.socket !== socket ||
      this.leaseID !== lease ||
      socket.readyState !== this.WebSocket.OPEN
    ) {
      return
    }
    socket.send(JSON.stringify({ type: "presence", accounts }))
  }

  refreshPresence() {
    if (!this.leaseID || this.socket?.readyState !== this.WebSocket.OPEN) return
    clearTimeout(this.presenceTimer)
    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null
      void this.pushPresence()
    }, 150)
    if (typeof this.presenceTimer.unref === "function") {
      this.presenceTimer.unref()
    }
  }

  async link(uid, token, base) {
    if (!this.skipJwtClaimCheck && !validateJwtForUid(token, uid)) {
      throw new Error("Sign in again to connect local Discord tools.")
    }
    const url = channelRelayURL(base, this.allowLocal)
    if (
      this.socket?.readyState === this.WebSocket.OPEN &&
      this.leaseID &&
      this.base === base &&
      this.uid === uid &&
      this.token === token
    ) {
      void this.pushPresence()
      return this.status()
    }
    this.stop()
    this.base = base
    this.uid = uid
    this.token = token

    const socket = new this.WebSocket(url, {
      headers: { Authorization: `Bearer ${token}` },
      maxPayload: MAX_FRAME_BYTES,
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
    if (typeof this.heartbeat.unref === "function") {
      this.heartbeat.unref()
    }

    return new Promise((resolve, reject) => {
      let ready = false
      const timeout = setTimeout(() => socket.terminate(), 10_000)
      const disconnected = () => {
        clearTimeout(timeout)
        if (this.socket === socket) this.stop()
        if (!ready) reject(new Error("Local Discord cloud relay disconnected."))
      }
      socket.on("error", disconnected)
      socket.on("close", disconnected)
      socket.on("message", (data) => {
        if (this.socket !== socket) return
        let frame
        try {
          frame = JSON.parse(data.toString())
        } catch {
          socket.terminate()
          return
        }
        if (!frame || typeof frame !== "object" || Array.isArray(frame)) {
          socket.terminate()
          return
        }
        if (!ready) {
          if (frame.type !== "ready" || !UUID.test(frame.leaseID)) {
            socket.terminate()
            return
          }
          clearTimeout(timeout)
          this.leaseID = frame.leaseID
          ready = true
          this.onChange(this.status())
          void this.pushPresence(socket, this.leaseID)
          resolve(this.status())
          return
        }
        void this.handle(socket, frame)
      })
    })
  }

  async handle(socket, frame) {
    const nowMs = this.now()
    for (const [id, deadline] of this.seen) {
      if (deadline * 1000 < nowMs) this.seen.delete(id)
    }
    if (
      !frame ||
      !UUID.test(frame.id) ||
      !Number.isFinite(frame.deadline) ||
      frame.deadline * 1000 < nowMs ||
      frame.deadline * 1000 > nowMs + 125_000 ||
      this.pending.has(frame.id) ||
      this.seen.has(frame.id)
    ) {
      return
    }
    if (this.pending.size >= 8 || this.seen.size + this.pending.size >= this.maxSeen) {
      if (socket.readyState === this.WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            id: frame.id,
            error: "Ditto Desktop local chat bridge is busy; retry shortly.",
          }),
        )
      }
      return
    }

    this.pending.add(frame.id)
    const lease = this.leaseID
    let result
    let errorMessage = ""

    try {
      const service = typeof frame.service === "string" ? frame.service : ""
      if (!SUPPORTED_SERVICES.has(service) || !this.services.includes(service)) {
        throw new Error(`Unsupported local chat service: ${service}`)
      }
      const params =
        frame.params && typeof frame.params === "object" && !Array.isArray(frame.params)
          ? frame.params
          : {}
      result = await this.dispatch(service, frame.action, params, frame.id)
    } catch (error) {
      errorMessage = String(
        error instanceof Error ? error.message : error || "Local Discord call failed.",
      ).slice(0, 800)
    } finally {
      if (this.socket === socket && this.leaseID === lease) {
        this.pending.delete(frame.id)
        this.seen.set(frame.id, frame.deadline)
        const doneMs = this.now()
        for (const [id, deadline] of this.seen) {
          if (deadline * 1000 < doneMs) this.seen.delete(id)
        }
      }
    }

    if (this.socket !== socket || this.leaseID !== lease) return
    let response = JSON.stringify(
      errorMessage ? { id: frame.id, error: errorMessage } : { id: frame.id, result },
    )
    if (Buffer.byteLength(response) > MAX_FRAME_BYTES) {
      response = JSON.stringify({
        id: frame.id,
        error: "Discord result exceeded maximum relay size; request a smaller limit.",
      })
    }
    if (socket.readyState === this.WebSocket.OPEN) {
      socket.send(response)
    }
  }

  async dispatch(service, action, params, frameId) {
    switch (action) {
      case "list_accounts": {
        const status = await this.channelRuntime.call("status", service)
        const accounts = normalizeAccounts(service, status).map((acct) => ({
          service: acct.service,
          accountId: acct.accountId,
          displayName: acct.displayName,
          handle: acct.handle,
          connected: Boolean(acct.connected),
        }))
        return {
          service,
          accounts,
          requiresExplicitAccountId: accounts.filter((a) => a.connected).length > 1,
        }
      }
      case "list_conversations": {
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        const all = await this.channelRuntime.call(
          "conversations",
          service,
          target.accountId,
        )
        const query =
          typeof params.query === "string" ? params.query.trim().toLowerCase() : ""
        const limit =
          Number.isSafeInteger(params.limit) && params.limit >= 1 && params.limit <= 100
            ? params.limit
            : 40
        const filtered = (Array.isArray(all) ? all : []).filter((conv) => {
          if (!query) return true
          const hay =
            `${conv.title || ""} ${conv.guildName || ""} ${conv.topic || ""}`.toLowerCase()
          return hay.includes(query)
        })
        return {
          service,
          accountId: target.accountId,
          conversations: filtered.slice(0, limit).map((conv) => ({
            id: conv.id,
            title: conv.title,
            kind: conv.kind,
            guildId: conv.guildId || "",
            guildName: conv.guildName || "",
            hasUnread: Boolean(conv.hasUnread),
            latestMessageAt: conv.latestMessageAt || "",
          })),
          total: filtered.length,
        }
      }
      case "read_messages": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        if (!channelId) {
          throw new Error("channelId is required.")
        }
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        if (
          params.forCloudSync === true &&
          this.uid &&
          typeof this.channelRuntime.sync?.isChatExcluded === "function" &&
          this.channelRuntime.sync.isChatExcluded(
            this.uid,
            service,
            target.accountId,
            channelId,
          )
        ) {
          throw new Error("This chat is excluded from cloud sync on Ditto Desktop.")
        }
        const limit =
          Number.isSafeInteger(params.limit) && params.limit >= 1 && params.limit <= 100
            ? params.limit
            : 30
        const beforeId = typeof params.beforeId === "string" ? params.beforeId : ""
        const messages = await this.channelRuntime.call(
          "messages",
          service,
          channelId,
          limit,
          beforeId,
          target.accountId,
        )
        return {
          service,
          accountId: target.accountId,
          channelId,
          messages: (Array.isArray(messages) ? messages : []).map((msg) => {
            const formatted = formatDiscordMessageForCloud(msg)
            return {
              id: msg.id,
              channelId: msg.channelId || channelId,
              content: formatted.text,
              timestamp: msg.timestamp || "",
              ...(msg.editedAt ? { editedAt: msg.editedAt } : {}),
              replyToId: msg.replyToId || "",
              author: msg.author
                ? {
                    id: msg.author.id || "",
                    displayName: msg.author.displayName || "",
                    handle: msg.author.handle || "",
                    ...(safeHttpsUrl(msg.author.avatarUrl)
                      ? { avatarUrl: safeHttpsUrl(msg.author.avatarUrl) }
                      : {}),
                    isSelf: Boolean(msg.author.isSelf),
                  }
                : null,
              attachments: formatted.attachments,
              reactions: (Array.isArray(msg.reactions) ? msg.reactions : [])
                .filter((r) => r && Number.isFinite(Number(r.count)) && Number(r.count) > 0)
                .slice(0, 30)
                .map((r) => ({
                  emoji: typeof r.emoji === "string" ? r.emoji.slice(0, 64) : "",
                  ...(typeof r.customEmojiId === "string" && r.customEmojiId
                    ? { customEmojiId: r.customEmojiId.slice(0, 128) }
                    : {}),
                  count: Math.trunc(Number(r.count)),
                  byMe: Boolean(r.byMe),
                })),
            }
          }),
        }
      }
      case "send_message": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        if (!channelId) throw new Error("channelId is required.")
        const content = typeof params.content === "string" ? params.content.trim() : ""
        if (!content) throw new Error("Message content is required.")
        if (content.length > 4000) {
          throw new Error("Message content must be under 4,000 characters.")
        }
        const guildId = typeof params.guildId === "string" ? params.guildId.trim() : ""
        const replyToId =
          typeof params.replyToId === "string" ? params.replyToId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        const actionId =
          typeof params.actionId === "string" && UUID.test(params.actionId)
            ? params.actionId
            : frameId
        const sent = await this.channelRuntime.call(
          "send",
          service,
          channelId,
          content,
          actionId,
          target.accountId,
          undefined,
          {
            ...(guildId ? { guildId } : {}),
            ...(replyToId ? { replyToId } : {}),
          },
        )
        return {
          sent: true,
          service,
          accountId: target.accountId,
          channelId,
          message: sent,
        }
      }
      case "react_message": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        const messageId =
          typeof params.messageId === "string" ? params.messageId.trim() : ""
        const emoji = typeof params.emoji === "string" ? params.emoji.trim() : ""
        if (!channelId || !messageId || !emoji) {
          throw new Error("channelId, messageId, and emoji are required.")
        }
        const remove = Boolean(params.remove)
        const guildId = typeof params.guildId === "string" ? params.guildId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        await this.channelRuntime.call(
          "react",
          service,
          channelId,
          messageId,
          emoji,
          remove,
          target.accountId,
          guildId,
        )
        return {
          ok: true,
          service,
          accountId: target.accountId,
          channelId,
          messageId,
          emoji,
          removed: remove,
        }
      }
      case "edit_message": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        const messageId =
          typeof params.messageId === "string" ? params.messageId.trim() : ""
        const content = typeof params.content === "string" ? params.content : ""
        if (!channelId || !messageId || !content.trim()) {
          throw new Error("channelId, messageId, and content are required.")
        }
        if (content.length > 4000) {
          throw new Error("Message content must be under 4,000 characters.")
        }
        const guildId = typeof params.guildId === "string" ? params.guildId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        const edited = await this.channelRuntime.call(
          "edit",
          service,
          channelId,
          messageId,
          content,
          target.accountId,
          guildId,
        )
        return {
          ok: true,
          service,
          accountId: target.accountId,
          channelId,
          messageId,
          editedAt:
            typeof edited?.editedAt === "string" && edited.editedAt
              ? edited.editedAt
              : new Date().toISOString(),
        }
      }
      case "delete_message": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        const messageId =
          typeof params.messageId === "string" ? params.messageId.trim() : ""
        if (!channelId || !messageId) {
          throw new Error("channelId and messageId are required.")
        }
        const guildId = typeof params.guildId === "string" ? params.guildId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        await this.channelRuntime.call(
          "delete",
          service,
          channelId,
          messageId,
          target.accountId,
          guildId,
        )
        return {
          deleted: true,
          service,
          accountId: target.accountId,
          channelId,
          messageId,
        }
      }
      case "send_typing": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        if (!channelId) {
          throw new Error("channelId is required.")
        }
        const guildId = typeof params.guildId === "string" ? params.guildId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        await this.channelRuntime.call(
          "typing",
          service,
          channelId,
          target.accountId,
          guildId,
        )
        return {
          ok: true,
          service,
          accountId: target.accountId,
          channelId,
        }
      }
      case "refresh_attachments": {
        const urls = Array.isArray(params.urls)
          ? params.urls
              .filter((u) => typeof u === "string" && safeHttpsUrl(u))
              .slice(0, 10)
          : []
        if (urls.length === 0) {
          throw new Error("At least one attachment URL is required.")
        }
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        const messageId =
          typeof params.messageId === "string" ? params.messageId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveTargetAccount(service, params.accountId, status)
        const refreshed = await this.channelRuntime.call(
          "refresh-attachments",
          service,
          urls,
          target.accountId,
          channelId,
          messageId,
        )
        const entries = Array.isArray(refreshed?.refreshedUrls)
          ? refreshed.refreshedUrls
              .filter(
                (entry) =>
                  entry &&
                  typeof entry.original === "string" &&
                  safeHttpsUrl(entry.refreshed),
              )
              .map((entry) => ({
                original: entry.original,
                refreshed: entry.refreshed,
              }))
          : []
        return {
          service,
          accountId: target.accountId,
          refreshedUrls: entries,
        }
      }
      default:
        throw new Error("Unsupported local chat relay action.")
    }
  }
}

module.exports = { ChannelRelay, channelRelayURL }

"use strict"

const WebSocket = require("ws")
const {
  agentAccounts,
  resolveAgentAccount,
} = require("./google-messages-web-channel.cjs")
const {
  formatDiscordMessageForCloud,
  safeHttpsUrl,
} = require("./discord-format.cjs")

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const SUPPORTED_SERVICES = new Set(["discord", "googlemessages", "linkedin"])
const ATTACHMENT_SUPPORTED_SERVICES = new Set(["discord", "googlemessages"])
const RELAY_CAPABILITIES = ["send_attachments"]
// Actions with an external effect. Every other action only reads, so its
// result is withheld if the grant is revoked while it runs.
const WRITE_ACTIONS = new Set([
  "send_message",
  "react_message",
  "edit_message",
  "delete_message",
  "send_typing",
])
const MAX_FRAME_BYTES = 256 * 1024
const MAX_DEADLINE_WINDOW_MS = 365_000
const MAX_SEND_ATTACHMENTS = 10
const MAX_SEND_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_SEND_TOTAL_BYTES = 100 * 1024 * 1024
const MAX_GOOGLE_MESSAGES_SEND_ATTACHMENTS = 5
const MAX_GOOGLE_MESSAGES_SEND_ATTACHMENT_BYTES = 10 * 1024 * 1024
const MAX_GOOGLE_MESSAGES_SEND_TOTAL_BYTES = 25 * 1024 * 1024
const MAX_CONCURRENT_ATTACHMENT_SENDS = 2
const ATTACHMENT_FETCH_TIMEOUT_MS = 60_000
const HEARTBEAT_INTERVAL_MS = 20_000
const PONG_STALE_MS = 60_000

function serviceDisplayName(service) {
  if (service === "googlemessages") return "Google Messages"
  if (service === "discord") return "Discord"
  if (service === "linkedin") return "LinkedIn"
  return "local chat"
}

function attachmentLimitsForService(service) {
  if (service === "googlemessages") {
    return {
      maxFiles: MAX_GOOGLE_MESSAGES_SEND_ATTACHMENTS,
      maxFileBytes: MAX_GOOGLE_MESSAGES_SEND_ATTACHMENT_BYTES,
      maxTotalBytes: MAX_GOOGLE_MESSAGES_SEND_TOTAL_BYTES,
      maxTotalLabel: "25 MB",
    }
  }
  return {
    maxFiles: MAX_SEND_ATTACHMENTS,
    maxFileBytes: MAX_SEND_ATTACHMENT_BYTES,
    maxTotalBytes: MAX_SEND_TOTAL_BYTES,
    maxTotalLabel: "100 MB",
  }
}

function trustedDittoApiURL(base, allowLocal = false) {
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
  return url
}

function channelRelayURL(base, allowLocal = false) {
  const url = trustedDittoApiURL(base, allowLocal)
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
  url.pathname = "/api/v5/desktop/channels/ws"
  return url
}

function channelAttachmentURL(base, transferId, allowLocal = false) {
  if (typeof transferId !== "string" || !UUID.test(transferId.trim())) {
    throw new Error("Invalid attachment transfer ID.")
  }
  const url = trustedDittoApiURL(base, allowLocal)
  url.pathname = `/api/v5/desktop/channels/attachments/${transferId.trim().toLowerCase()}`
  return url
}

function parseRelayReactionEmoji(raw) {
  let trimmed = typeof raw === "string" ? raw.trim() : ""
  if (!trimmed) return { emoji: "", customEmojiId: "" }
  if (trimmed.startsWith("<") && trimmed.endsWith(">")) {
    trimmed = trimmed.slice(1, -1)
    if (trimmed.startsWith(":")) trimmed = trimmed.slice(1)
  }
  const customMatch =
    /^(?:discord:)?(a:)?([a-zA-Z0-9_-]{1,64}):(\d{15,22})$/.exec(trimmed)
  if (customMatch) {
    const animated = Boolean(customMatch[1])
    const name = customMatch[2]
    const id = customMatch[3]
    return {
      emoji: `:${name}:`,
      customEmojiId: `${animated ? "discord:a:" : "discord:"}${name}:${id}`,
    }
  }
  return { emoji: trimmed, customEmojiId: "" }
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
function discordIdentities(rows) {
  if (!Array.isArray(rows)) return []
  return rows
    .filter((person) => typeof person?.id === "string" && person.id)
    .map(({ id, displayName, handle, isSelf }) => ({
      id,
      displayName: typeof displayName === "string" ? displayName : "",
      handle: typeof handle === "string" ? handle : "",
      isSelf: Boolean(isSelf),
    }))
}

class ChannelRelay {
  constructor({
    channelRuntime,
    services = ["discord", "googlemessages", "linkedin"],
    localHarness = null,
    localHarnessPolicy = null,
    onChange = () => {},
    emit = () => {},
    WebSocketImpl = WebSocket,
    fetchImpl = null,
    allowLocal = false,
    skipJwtClaimCheck = false,
    maxSeen = 4096,
    now = () => Date.now(),
    canUseService = null,
  }) {
    if (!channelRuntime) {
      throw new Error("ChannelRuntime is required for ChannelRelay.")
    }
    this.channelRuntime = channelRuntime
    this.services = services.filter((s) => SUPPORTED_SERVICES.has(s))
    // Machine-level connectors (desktop_machine_chat_connectors): the runtime
    // decides whether this relay's Ditto account holds a grant for a service.
    // Checked when presence is built, when a request arrives, and again before
    // its result is sent, so a revoke applies to requests already in flight.
    this.canUseService =
      typeof canUseService === "function" ? canUseService : () => true
    this.localHarness = localHarness
    this.localHarnessPolicy =
      typeof localHarnessPolicy === "function" ? localHarnessPolicy : null
    this.onChange = onChange
    this.emit = typeof emit === "function" ? emit : () => {}
    this.WebSocket = WebSocketImpl
    this.fetchImpl = typeof fetchImpl === "function" ? fetchImpl : null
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
    this.pendingAttachmentSends = 0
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
      if (!this.serviceAllowed(service)) continue
      try {
        const status = await this.channelRuntime.call("status", service)
        for (const acct of agentAccounts(service, status)) {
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

  serviceAllowed(service) {
    try {
      return this.canUseService(service, this.uid) === true
    } catch {
      return false
    }
  }

  assertServiceAllowed(service) {
    if (!this.serviceAllowed(service)) {
      throw new Error(
        `${serviceDisplayName(service)} on Ditto Desktop is not shared with this Ditto account.`,
      )
    }
  }

  resolveLocalHarness() {
    if (typeof this.localHarness === "function") {
      if (!this.uid) return null
      return this.localHarness(this.uid) || null
    }
    return this.localHarness || null
  }

  readLocalHarnessPolicy() {
    if (!this.resolveLocalHarness()) {
      return { enabled: false, memorySearch: false, modelRun: false }
    }
    if (!this.localHarnessPolicy) {
      return { enabled: false, memorySearch: false, modelRun: false }
    }
    const raw = this.localHarnessPolicy(this.uid) || {}
    const enabled = raw.enabled === true
    return {
      enabled,
      memorySearch: enabled && raw.memorySearch !== false,
      modelRun: enabled && raw.modelRun === true,
    }
  }

  advertisedCapabilities() {
    const supportsAttachments = this.services.some((s) =>
      ATTACHMENT_SUPPORTED_SERVICES.has(s),
    )
    const capabilities = supportsAttachments ? [...RELAY_CAPABILITIES] : []
    const policy = this.readLocalHarnessPolicy()
    if (policy.enabled) {
      capabilities.push("local_harness_status")
      if (policy.memorySearch) capabilities.push("local_memory_search")
      if (policy.modelRun) capabilities.push("local_model_run")
    }
    return capabilities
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
    socket.send(
      JSON.stringify({
        type: "presence",
        accounts,
        capabilities: this.advertisedCapabilities(),
      }),
    )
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
      throw new Error("Sign in again to connect local chat tools.")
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
        if (!ready) reject(new Error("Local chat cloud relay disconnected."))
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
      frame.deadline * 1000 > nowMs + MAX_DEADLINE_WINDOW_MS ||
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
      const params =
        frame.params && typeof frame.params === "object" && !Array.isArray(frame.params)
          ? frame.params
          : {}
      if (service === "local_harness") {
        const harness = this.resolveLocalHarness()
        const policy = this.readLocalHarnessPolicy()
        if (!harness || !policy.enabled) {
          throw new Error("Local harness remote access is not enabled on Ditto Desktop.")
        }
        result = await harness.dispatchRelayAction(frame.action, params, {
          deadlineMs: Number.isFinite(frame.deadline) ? frame.deadline * 1000 : null,
          allowMemorySearch: policy.memorySearch,
          allowModelRun: policy.modelRun,
        })
      } else {
        if (!SUPPORTED_SERVICES.has(service) || !this.services.includes(service)) {
          throw new Error(`Unsupported local chat service: ${service}`)
        }
        this.assertServiceAllowed(service)
        result = await this.dispatch(
          service,
          frame.action,
          params,
          frame.id,
          frame.deadline,
        )
        // A grant revoked while a read ran must not deliver what it read.
        // Writes already happened; their receipt is still reported honestly.
        if (!WRITE_ACTIONS.has(frame.action)) this.assertServiceAllowed(service)
      }
    } catch (error) {
      errorMessage = String(
        error instanceof Error ? error.message : error || "Local chat call failed.",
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
        error: "Result exceeded maximum relay size; request a smaller limit.",
      })
    }
    if (socket.readyState === this.WebSocket.OPEN) {
      socket.send(response)
    }
  }

  emitLocalEvent(event) {
    try {
      this.emit(event)
    } catch {
      // Renderer listeners must never break the relay RPC reply.
    }
  }

  async downloadStagedAttachments(service, rawAttachments, deadlineSec) {
    if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) return []
    const label = serviceDisplayName(service)
    const limits = attachmentLimitsForService(service)
    if (rawAttachments.length > limits.maxFiles) {
      throw new Error(
        `${label} messages support at most ${limits.maxFiles} attachments.`,
      )
    }
    if (!this.base || !this.token) {
      throw new Error("Local chat cloud relay is not authenticated.")
    }
    const fetchFn = this.fetchImpl || globalThis.fetch
    if (typeof fetchFn !== "function") {
      throw new Error("Attachment download is unavailable in this runtime.")
    }

    const remainingDeadlineMs = () =>
      Number.isFinite(deadlineSec)
        ? deadlineSec * 1000 - this.now()
        : ATTACHMENT_FETCH_TIMEOUT_MS

    const out = []
    let totalBytes = 0
    for (let i = 0; i < rawAttachments.length; i += 1) {
      const budgetMs = remainingDeadlineMs()
      if (budgetMs <= 0) {
        throw new Error("Attachment download timed out before sending.")
      }
      const item = rawAttachments[i]
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error("Invalid staged attachment descriptor.")
      }
      const transferId = typeof item.id === "string" ? item.id.trim() : ""
      const url = channelAttachmentURL(this.base, transferId, this.allowLocal)
      const name =
        typeof item.name === "string" && item.name.trim()
          ? item.name.trim().slice(0, 120)
          : `attachment-${i + 1}`
      const contentType =
        typeof item.contentType === "string"
          ? item.contentType.split(";")[0].trim().toLowerCase().slice(0, 128)
          : ""
      const remaining = limits.maxTotalBytes - totalBytes
      const cap = Math.min(limits.maxFileBytes, remaining)
      if (cap <= 0) {
        throw new Error(
          `Attachments exceed the ${limits.maxTotalLabel} ${label} upload limit.`,
        )
      }
      if (
        Number.isFinite(Number(item.size)) &&
        Number(item.size) > cap
      ) {
        throw new Error(`"${name}" exceeds the ${label} upload size limit.`)
      }

      const controller = new AbortController()
      const requestTimeoutMs = Math.max(
        1,
        Math.min(ATTACHMENT_FETCH_TIMEOUT_MS, budgetMs),
      )
      const timer = setTimeout(() => {
        controller.abort(new Error("Attachment download timed out."))
      }, requestTimeoutMs)
      if (typeof timer.unref === "function") timer.unref()
      let response
      try {
        response = await fetchFn(url.toString(), {
          method: "GET",
          headers: { Authorization: `Bearer ${this.token}` },
          redirect: "manual",
          signal: controller.signal,
        })
      } finally {
        clearTimeout(timer)
      }
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel?.().catch(() => {})
        throw new Error("Unexpected redirect while fetching staged attachment.")
      }
      if (!response.ok) {
        await response.body?.cancel?.().catch(() => {})
        throw new Error(
          `Failed to download staged attachment (HTTP ${response.status}).`,
        )
      }
      const declared = Number(response.headers?.get?.("content-length") || 0)
      if (Number.isFinite(declared) && declared > cap) {
        await response.body?.cancel?.().catch(() => {})
        throw new Error(`"${name}" exceeds the ${label} upload size limit.`)
      }

      let bytes
      if (response.body && typeof response.body[Symbol.asyncIterator] === "function") {
        const chunks = []
        let size = 0
        let idleTimer = null
        const resetIdle = () => {
          if (idleTimer) clearTimeout(idleTimer)
          const bodyBudgetMs = remainingDeadlineMs()
          if (bodyBudgetMs <= 0) {
            controller.abort(new Error("Attachment download timed out."))
            return
          }
          idleTimer = setTimeout(() => {
            controller.abort(new Error("Attachment download stalled."))
          }, Math.max(1, Math.min(ATTACHMENT_FETCH_TIMEOUT_MS, bodyBudgetMs)))
          if (typeof idleTimer.unref === "function") idleTimer.unref()
        }
        resetIdle()
        try {
          for await (const chunk of response.body) {
            resetIdle()
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            size += buf.byteLength
            if (size > cap) {
              await response.body.cancel?.().catch(() => {})
              throw new Error(`"${name}" exceeds the ${label} upload size limit.`)
            }
            chunks.push(buf)
          }
        } finally {
          if (idleTimer) clearTimeout(idleTimer)
        }
        bytes = new Uint8Array(Buffer.concat(chunks, size))
      } else {
        const bodyBudgetMs = remainingDeadlineMs()
        if (bodyBudgetMs <= 0) {
          controller.abort(new Error("Attachment download timed out."))
          throw new Error("Attachment download timed out.")
        }
        let bodyTimer = null
        let arrBuf
        try {
          arrBuf = await Promise.race([
            response.arrayBuffer(),
            new Promise((_, reject) => {
              bodyTimer = setTimeout(() => {
                const timeoutErr = new Error("Attachment download timed out.")
                controller.abort(timeoutErr)
                reject(timeoutErr)
              }, Math.max(1, Math.min(ATTACHMENT_FETCH_TIMEOUT_MS, bodyBudgetMs)))
              if (typeof bodyTimer.unref === "function") bodyTimer.unref()
            }),
          ])
        } finally {
          if (bodyTimer) clearTimeout(bodyTimer)
        }
        if (arrBuf.byteLength > cap) {
          throw new Error(`"${name}" exceeds the ${label} upload size limit.`)
        }
        bytes = new Uint8Array(arrBuf)
      }
      const declaredSize = Number(item.size)
      if (
        bytes.byteLength === 0 &&
        (!Number.isFinite(declaredSize) || declaredSize !== 0)
      ) {
        throw new Error(`Staged attachment "${name}" is empty.`)
      }
      totalBytes += bytes.byteLength
      out.push({
        name,
        ...(contentType ? { contentType } : {}),
        bytes,
      })
    }
    return out
  }

  async dispatch(service, action, params, frameId, deadlineSec) {
    switch (action) {
      case "list_accounts": {
        const status = await this.channelRuntime.call("status", service)
        const accounts = agentAccounts(service, status).map((acct) => ({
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
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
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
          if (!query || (service === "discord" && conv.id === query)) return true
          const hay =
            `${conv.title || ""} ${conv.guildName || ""} ${conv.topic || ""}`.toLowerCase()
          return hay.includes(query)
        })
        const offset =
          Number.isSafeInteger(params.offset) && params.offset >= 0
            ? Math.min(params.offset, filtered.length)
            : 0
        const page = filtered.slice(offset, offset + limit)
        return {
          service,
          accountId: target.accountId,
          conversations: page.map((conv) => ({
            id: conv.id,
            title: conv.title,
            ...(service === "discord" && query === conv.id
              ? { participants: discordIdentities(conv.participants) }
              : {}),
            kind: conv.kind,
            guildId: conv.guildId || "",
            guildName: conv.guildName || "",
            hasUnread: Boolean(conv.hasUnread),
            latestMessageAt: conv.latestMessageAt || "",
          })),
          total: filtered.length,
          offset,
          hasMore: offset + page.length < filtered.length,
        }
      }
      case "read_messages": {
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        if (!channelId) {
          throw new Error("channelId is required.")
        }
        const status = await this.channelRuntime.call("status", service)
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status, {
          background: params.forCloudSync === true,
        })
        if (service === "googlemessages" && target.accountId.startsWith("gm-web-") && params.accountId !== target.accountId)
          throw new Error("Specify the paired Google Messages accountId from list_conversations.")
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
            const formatted =
              service === "discord"
                ? formatDiscordMessageForCloud(msg)
                : {
                    text: typeof msg.content === "string" ? msg.content : "",
                    attachments: (Array.isArray(msg.attachments) ? msg.attachments : [])
                      .slice(0, 10)
                      .map((att) => ({
                        type:
                          typeof att.contentType === "string" && att.contentType.startsWith("image/")
                            ? "image"
                            : typeof att.contentType === "string" && att.contentType.startsWith("video/")
                              ? "video"
                              : typeof att.contentType === "string" && att.contentType.startsWith("audio/")
                                ? "audio"
                                : "file",
                        name: typeof att.filename === "string" && att.filename ? att.filename : "Attachment",
                        ...(safeHttpsUrl(att.url) ? { url: safeHttpsUrl(att.url) } : {}),
                        ...(typeof att.id === "string" && att.id ? { sourceId: att.id } : {}),
                        ...(typeof att.contentType === "string" && att.contentType ? { contentType: att.contentType } : {}),
                        ...(typeof att.size === "number" && att.size > 0 ? { size: Math.trunc(att.size) } : {}),
                        ...(typeof att.width === "number" && att.width > 0 ? { width: Math.trunc(att.width) } : {}),
                        ...(typeof att.height === "number" && att.height > 0 ? { height: Math.trunc(att.height) } : {}),
                      })),
                  }
            return {
              id: msg.id,
              channelId: msg.channelId || channelId,
              content: formatted.text,
              ...(service === "discord"
                ? {
                    mentions: discordIdentities(msg.mentions),
                    pinned: Boolean(msg.pinned),
                    ...(msg.threadId ? { threadId: msg.threadId } : {}),
                  }
                : {}),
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
        const lease = this.leaseID
        const channelId =
          typeof params.channelId === "string" ? params.channelId.trim() : ""
        if (!channelId) throw new Error("channelId is required.")
        const content = typeof params.content === "string" ? params.content.trim() : ""
        const rawAttachments = Array.isArray(params.attachments) ? params.attachments : []
        if (!content && rawAttachments.length === 0) {
          throw new Error("Message content or attachment is required.")
        }
        if (content.length > 4000) {
          throw new Error("Message content must be under 4,000 characters.")
        }
        const guildId = typeof params.guildId === "string" ? params.guildId.trim() : ""
        const replyToId =
          typeof params.replyToId === "string" ? params.replyToId.trim() : ""
        const status = await this.channelRuntime.call("status", service)
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
        const label = serviceDisplayName(service)
        const hasAttachments = rawAttachments.length > 0
        if (service === "googlemessages" && target.accountId.startsWith("gm-web-")) {
          if (params.accountId !== target.accountId)
            throw new Error("Specify the paired Google Messages accountId from list_conversations.")
          if (hasAttachments || guildId || replyToId || (params.attachments != null && !Array.isArray(params.attachments)))
            throw new Error("This Google Messages session supports text only.")
          if (typeof params.actionId !== "string" || !UUID.test(params.actionId))
            throw new Error("Provide a stable actionId for Google Messages and reuse it on retries.")
        }
        if (hasAttachments && !ATTACHMENT_SUPPORTED_SERVICES.has(service)) {
          throw new Error(`${label} DMs do not support attachments yet.`)
        }
        if (hasAttachments) {
          if (this.pendingAttachmentSends >= MAX_CONCURRENT_ATTACHMENT_SENDS) {
            throw new Error(
              `Ditto Desktop is already uploading ${label} attachments; retry shortly.`,
            )
          }
          this.pendingAttachmentSends += 1
        }
        let sent
        try {
          const attachments = hasAttachments
            ? await this.downloadStagedAttachments(service, rawAttachments, deadlineSec)
            : []
          if (Number.isFinite(deadlineSec) && this.now() >= deadlineSec * 1000) {
            throw new Error(`Timed out before sending to ${label}.`)
          }
          const actionId =
            typeof params.actionId === "string" && UUID.test(params.actionId)
              ? params.actionId
              : frameId
          sent = await this.channelRuntime.call(
            "send",
            service,
            channelId,
            content,
            actionId,
            target.accountId,
            undefined,
            {
              // Bind a queued send to the requesting relay even if the
              // computer changes grants or reconnects before dispatch.
              ...(service === "googlemessages" || service === "linkedin" ? {
                beforeSend: () => {
                  if (this.leaseID !== lease) throw new Error("Local chat cloud relay disconnected.")
                  this.assertServiceAllowed(service)
                  if (Number.isFinite(deadlineSec) && this.now() >= deadlineSec * 1000)
                    throw new Error(`Timed out before sending to ${label}.`)
                },
              } : {}),
              ...(guildId ? { guildId } : {}),
              ...(replyToId ? { replyToId } : {}),
              ...(attachments.length > 0 ? { attachments } : {}),
            },
          )
        } finally {
          if (hasAttachments) {
            this.pendingAttachmentSends = Math.max(
              0,
              this.pendingAttachmentSends - 1,
            )
          }
        }
        this.channelRuntime.channels?.clearConversationCache?.(
          service,
          target.accountId,
        )
        if (sent && typeof sent === "object" && sent.id) {
          this.emitLocalEvent({
            service,
            event: "message.created",
            accountId: target.accountId,
            data: {
              ...sent,
              accountId: sent.accountId || target.accountId,
              channelId: sent.channelId || channelId,
              ...(guildId && !sent.guildId ? { guildId } : {}),
              timestamp:
                typeof sent.timestamp === "string" && sent.timestamp
                  ? sent.timestamp
                  : new Date().toISOString(),
              author: sent.author
                ? {
                    ...sent.author,
                    id: sent.author.id || target.accountId,
                    isSelf: true,
                  }
                : {
                    id: target.accountId,
                    displayName: target.displayName || "You",
                    handle: target.handle || "",
                    isSelf: true,
                  },
            },
          })
        }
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
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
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
        const parsedReaction = parseRelayReactionEmoji(emoji)
        this.emitLocalEvent({
          service,
          event: remove ? "message.reaction.removed" : "message.reaction.added",
          accountId: target.accountId,
          data: {
            accountId: target.accountId,
            channelId,
            messageId,
            emoji: parsedReaction.emoji,
            ...(parsedReaction.customEmojiId
              ? { customEmojiId: parsedReaction.customEmojiId }
              : {}),
            isSelf: true,
          },
        })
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
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
        const edited = await this.channelRuntime.call(
          "edit",
          service,
          channelId,
          messageId,
          content,
          target.accountId,
          guildId,
        )
        const editedAt =
          typeof edited?.editedAt === "string" && edited.editedAt
            ? edited.editedAt
            : new Date().toISOString()
        this.emitLocalEvent({
          service,
          event: "message.updated",
          accountId: target.accountId,
          data: {
            ...(edited && typeof edited === "object" ? edited : {}),
            id: messageId,
            accountId: target.accountId,
            channelId,
            content,
            editedAt,
          },
        })
        return {
          ok: true,
          service,
          accountId: target.accountId,
          channelId,
          messageId,
          editedAt,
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
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
        await this.channelRuntime.call(
          "delete",
          service,
          channelId,
          messageId,
          target.accountId,
          guildId,
        )
        this.emitLocalEvent({
          service,
          event: "message.deleted",
          accountId: target.accountId,
          data: {
            id: messageId,
            accountId: target.accountId,
            channelId,
          },
        })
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
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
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
        const target = resolveAgentAccount(this.channelRuntime, service, params.accountId, status)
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

module.exports = { ChannelRelay, channelRelayURL, channelAttachmentURL }

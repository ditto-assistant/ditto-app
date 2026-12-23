const fs = require("node:fs")
const { once } = require("node:events")
const path = require("node:path")
const { createHash } = require("node:crypto")
const { SendClaims } = require("./send-claims.cjs")
const { LocalChannels } = require("./src/channels.cjs")
const { ChannelRelay } = require("./src/channel-relay.cjs")
const { DesktopChatSync } = require("./src/chat-sync.cjs")
const { createKnowledgePacket } = require("./src/packets.cjs")
const {
  ChatAccountMultiplexer,
  serviceCapability,
  validateAccountId,
} = require("./src/account-mux.cjs")

const MAX_ATTACHMENTS = 10
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_TOTAL_UPLOAD_BYTES = 100 * 1024 * 1024
const GM_MAX_ATTACHMENTS = 5
const GM_MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
const GM_MAX_TOTAL_UPLOAD_BYTES = 25 * 1024 * 1024
const MAX_DOWNLOAD_ATTACHMENT_BYTES = 100 * 1024 * 1024
const MAX_REFRESH_ATTACHMENT_URLS = 25
const DISCORD_CDN_HOSTS = new Set([
  "cdn.discordapp.com",
  "media.discordapp.net",
])
const SAFE_MIME_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i
const GM_LOCAL_MEDIA_PREFIX = "local-media://googlemessages/"

function parseGoogleMessagesLocalMediaUrl(raw) {
  if (
    typeof raw !== "string" ||
    !raw.startsWith(GM_LOCAL_MEDIA_PREFIX) ||
    raw.length > 2048
  ) {
    throw new Error("Only local Google Messages attachment URLs are supported.")
  }
  const rest = raw.slice(GM_LOCAL_MEDIA_PREFIX.length)
  const parts = rest.split("/")
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new Error("Invalid local Google Messages attachment URL.")
  }
  let channelId
  let messageId
  let attachmentId
  try {
    channelId = decodeURIComponent(parts[0])
    messageId = decodeURIComponent(parts[1])
    attachmentId = decodeURIComponent(parts[2])
  } catch {
    throw new Error("Invalid local Google Messages attachment URL.")
  }
  if (
    !channelId ||
    channelId.length > 150 ||
    !messageId ||
    messageId.length > 150 ||
    !attachmentId ||
    attachmentId.length > 200
  ) {
    throw new Error("Invalid local Google Messages attachment URL.")
  }
  return { channelId, messageId, attachmentId }
}

const services = new Set([
  "discord",
  "telegram",
  "googlemessages",
  "linkedin",
  ...(process.platform === "darwin"
    ? ["imessage", "slack"]
    : process.platform === "win32"
      ? ["slack"]
      : []),
])
// Messages on this Mac has no per-account identity; the local database is the account.
const IMESSAGE_ACCOUNT = "this-mac"
// Discord and Telegram Go helpers implement provider-side read-only receipt
// lookup by idempotency key. iMessage and Google Messages have no upstream
// client-nonce receipt API, so their uncertain sends stay fenced to prevent
// duplicate delivery.
const receiptServices = new Set(["discord", "telegram"])
// Chat connectors whose sessions belong to the computer when
// desktop_machine_chat_connectors is on; Ditto accounts use them by grant.
// iMessage and Slack are read-only readers of OS/app data with no Ditto-held
// session, so they keep following the active account as before.
const MACHINE_CONNECTOR_SERVICES = new Set([
  "discord",
  "googlemessages",
  "telegram",
  "linkedin",
])
// Methods an account without a grant may still call. `status` is redacted;
// `login` is refused while the computer already holds a session.
const UNGRANTED_METHODS = new Set(["status", "login", "cancel-login"])
// Renderer events an ungranted active account may see: enough to follow its
// own first sign-in, never message content or account details.
// (Sign-in events follow the sign-in's owner instead; see
// eventVisibilityForActiveAccount.)
const UNGRANTED_EVENTS = new Set(["connection.status"])
class ConnectorNotSharedError extends Error {
  constructor(service) {
    const name =
      service === "googlemessages"
        ? "Google Messages"
        : service === "discord"
          ? "Discord"
          : service === "telegram"
            ? "Telegram"
            : service === "linkedin"
              ? "LinkedIn"
              : "This chat app"
    super(`${name} on this computer is not shared with this Ditto account.`)
    this.code = "connector-not-shared"
  }
}
const conversation = (value) => {
  if (typeof value !== "string" || !value || value.length > 150)
    throw new Error("Choose a conversation.")
  return value
}
const optionalId = (value, max = 150) => {
  if (value === undefined || value === null || value === "") return ""
  if (typeof value !== "string" || value.length > max)
    throw new Error("Invalid identifier.")
  return value
}
const requiredMessageId = (value) => {
  if (typeof value !== "string" || !value || value.length > 150)
    throw new Error("Choose a message.")
  return value
}
const optionalSyncFailureDetail = (value) => {
  if (value === undefined || value === null) return undefined
  if (typeof value === "string") {
    const reason = value.trim().slice(0, 280)
    return reason ? { reason } : undefined
  }
  if (typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid sync failure detail.")
  const detail = {}
  if (typeof value.reason === "string" && value.reason.trim())
    detail.reason = value.reason.trim().slice(0, 280)
  if (typeof value.code === "string" && /^[a-z0-9_.-]{1,64}$/i.test(value.code))
    detail.code = value.code
  if (
    Number.isSafeInteger(value.status) &&
    value.status >= 100 &&
    value.status <= 599
  )
    detail.status = value.status
  return Object.keys(detail).length > 0 ? detail : undefined
}
const safeAttachmentFilename = (name, index) => {
  const base = path
    .basename(String(name || "attachment"))
    .replace(/[^\w. -]/g, "_")
  const trimmed = base.replace(/^[.\s]+/, "")
  if (!trimmed) return `attachment-${index + 1}`
  if (trimmed.length <= 120) return trimmed
  const ext = path.extname(trimmed)
  if (ext && ext.length <= 20 && ext.length < trimmed.length) {
    const stem = trimmed.slice(0, 120 - ext.length).replace(/[.\s]+$/, "")
    return `${stem || `attachment-${index + 1}`}${ext}`
  }
  return trimmed.slice(0, 120)
}
const safeAttachmentContentType = (value) => {
  if (typeof value !== "string") return ""
  const base = value.split(";")[0].trim().toLowerCase()
  return base.length <= 128 && SAFE_MIME_PATTERN.test(base) ? base : ""
}
const validateDiscordCdnUrl = (raw) => {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 4096)
    throw new Error("Only Discord attachment URLs are supported.")
  let parsed
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw new Error("Only Discord attachment URLs are supported.")
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    !DISCORD_CDN_HOSTS.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error("Only Discord attachment URLs are supported.")
  }
  return parsed.toString()
}
async function downloadDiscordCdnUrl(rawUrl, maxBytes) {
  const validUrl = validateDiscordCdnUrl(rawUrl)
  const controller = new AbortController()
  const headerTimer = setTimeout(() => {
    controller.abort(new Error("Attachment download timed out."))
  }, 60000)
  let response
  try {
    response = await fetch(validUrl, {
      redirect: "manual",
      signal: controller.signal,
    })
  } finally {
    clearTimeout(headerTimer)
  }
  if (response.status === 403 || response.status === 404) {
    await response.body?.cancel().catch(() => {})
    const err = new Error(
      `Attachment expired or unavailable (HTTP ${response.status}).`
    )
    err.httpStatus = response.status
    throw err
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => {})
    const err = new Error(`Attachment host returned HTTP ${response.status}.`)
    err.httpStatus = response.status
    throw err
  }
  const declared = Number(response.headers.get("content-length") || 0)
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body.cancel().catch(() => {})
    throw new Error("Attachment exceeds the 100 MB download safety limit.")
  }
  const chunks = []
  let total = 0
  let idleTimer = null
  const resetIdleTimer = () => {
    if (idleTimer) clearTimeout(idleTimer)
    idleTimer = setTimeout(() => {
      controller.abort(new Error("Attachment download stalled."))
    }, 60000)
  }
  resetIdleTimer()
  try {
    for await (const chunk of response.body) {
      resetIdleTimer()
      const buf = Buffer.from(chunk)
      total += buf.byteLength
      if (total > maxBytes) {
        await response.body.cancel().catch(() => {})
        throw new Error("Attachment exceeds the 100 MB download safety limit.")
      }
      chunks.push(buf)
    }
  } finally {
    if (idleTimer) clearTimeout(idleTimer)
  }
  const parsed = new URL(validUrl)
  const rawBase = path.basename(parsed.pathname) || "attachment"
  let urlBase = rawBase
  try {
    urlBase = decodeURIComponent(rawBase)
  } catch {
    // Keep literal basename when percent escapes are malformed.
  }
  return {
    bytes: new Uint8Array(Buffer.concat(chunks, total)),
    contentType: safeAttachmentContentType(
      response.headers.get("content-type") || ""
    ),
    filename: safeAttachmentFilename(urlBase, 0),
    url: validUrl,
  }
}
const toUploadBuffer = (bytes) => {
  if (Buffer.isBuffer(bytes)) return bytes
  if (bytes instanceof Uint8Array)
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes)
  throw new Error("Attachment data is invalid.")
}

function writeTailAccountArg(method, args) {
  switch (method) {
    case "send":
      return args[3]
    case "edit":
      return args[3]
    case "delete":
      return args[2]
    case "react":
      return args[4]
    case "pin":
      return args[3]
    case "ack":
      return args[2]
    case "open-dm":
      return args[1]
    case "create-thread":
      return args[3]
    case "logout":
      return args[0]
    default:
      return ""
  }
}

// Only named channel operations cross IPC. Provider credentials remain in the
// encrypted native credential store; no token or arbitrary process/file API is exposed.
const READ_STATUS_CACHE_TTL_MS = 2000
const STATUS_INVALIDATING_EVENTS = new Set([
  "connection.status",
  "connection.ready",
  "login.completed",
  "login.failed",
  "connection.error",
  "access.changed",
])

class ChannelRuntime {
  constructor({
    home,
    binaryDir,
    emit = () => {},
    Channels = LocalChannels,
    Sync = DesktopChatSync,
    Relay = ChannelRelay,
    allowLocal = false,
    multiAccountEnabled = false,
    isSessionPersistenceEnabled = () => false,
    discordDeps = undefined,
    googleMessages = undefined,
    googleMessagesDeps = undefined,
    linkedin = undefined,
    linkedinDeps = undefined,
    localSlack = undefined,
    slackDataDirs = undefined,
    slackDownloadDirs = undefined,
    localHarness = null,
    localHarnessPolicy = null,
    connectorAccess = null,
    now = () => Date.now(),
  }) {
    this.now = typeof now === "function" ? now : () => Date.now()
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    this.home = fs.realpathSync(home)
    for (const entry of fs.readdirSync(this.home)) {
      const match = /^\.upload-(\d+)-/.exec(entry)
      if (!match) continue
      const ownerPid = Number(match[1])
      if (!Number.isSafeInteger(ownerPid) || ownerPid <= 0) continue
      let alive = true
      try {
        process.kill(ownerPid, 0)
      } catch (err) {
        if (err && err.code === "ESRCH") alive = false
      }
      if (!alive)
        fs.rmSync(path.join(this.home, entry), { recursive: true, force: true })
    }
    this.mux = new ChatAccountMultiplexer()
    this.multiAccountEnabled = Boolean(multiAccountEnabled)
    // { enabled(): boolean, isGranted(service, uid), claim(service, uid),
    //   grant(service, uid), activeUid(): string|null } — machine-level
    // connectors. Absent or disabled means the legacy single-account behavior.
    this.access = connectorAccess
    // service -> uid of the Ditto account that started the current sign-in.
    this.pendingLoginUid = new Map()
    // Services with a login call queued behind other operations or still
    // running (at most one per service): the connector may not report a
    // pending sign-in yet.
    this.loginInFlight = new Set()
    this.relayOptions = { allowLocal, localHarness, localHarnessPolicy }
    this.extraRelays = new Map()
    this.renderEmit = emit
    this.readStatusCache = new Map()
    this.readStatusGen = new Map()
    const forwardEmit = (event) => {
      if (event?.service && STATUS_INVALIDATING_EVENTS.has(event.event)) {
        this.invalidateReadStatus(event.service)
      }
      const machineConnector =
        event && MACHINE_CONNECTOR_SERVICES.has(event.service)
      // Decide visibility before the pending sign-in is consumed, so the
      // account that started it still receives its completion or failure.
      const visibility = this.eventVisibilityForActiveAccount(event)
      if (machineConnector && event.event === "login.completed") {
        this.grantPendingLogin(event.service)
      } else if (machineConnector && event.event === "login.failed") {
        this.pendingLoginUid.delete(event.service)
      }
      if (visibility === "full") emit(event)
      else if (visibility === "hint")
        emit({ service: event.service, event: event.event })
      if (
        event &&
        (event.service === "discord" ||
          event.service === "googlemessages" ||
          event.service === "linkedin") &&
        [
          "login.completed",
          "connection.ready",
          "connection.status",
          "directory.changed",
        ].includes(event.event)
      ) {
        this.refreshAllPresence()
      }
    }
    this.channels = new Channels(binaryDir, this.home, forwardEmit, {
      isSessionPersistenceEnabled,
      discordDeps,
      googleMessages,
      googleMessagesDeps,
      linkedin,
      linkedinDeps,
      localSlack,
      slackDataDirs,
      slackDownloadDirs,
    })
    this.supportedServices = new Set([
      ...services,
      ...(localSlack || slackDataDirs ? ["slack"] : []),
    ])
    if (localSlack === false) {
      this.supportedServices.delete("slack")
    }
    this.sync = new Sync(this.home, this.channels, {
      canUseProvider: (uid, provider) => this.accountMayUse(provider, uid),
    })
    this.forwardEmit = forwardEmit
    this.Relay = Relay
    this.relay = this.createRelay()
    this.sends = new SendClaims(path.join(this.home, "send-claims.sqlite"))
    this.tails = new Map()
    this.operations = new Set()
    this.closing = false
  }
  createRelay() {
    const relay = new this.Relay({
      channelRuntime: this,
      allowLocal: this.relayOptions.allowLocal,
      emit: this.forwardEmit,
      localHarness: this.relayOptions.localHarness,
      localHarnessPolicy: this.relayOptions.localHarnessPolicy,
      canUseService: (service, uid) => this.accountMayUse(service, uid),
    })
    return relay
  }
  allRelays() {
    return [this.relay, ...this.extraRelays.values()].filter(Boolean)
  }
  relayForUid(uid) {
    return this.allRelays().find((relay) => relay.uid && relay.uid === uid)
  }
  refreshAllPresence() {
    for (const relay of this.allRelays()) relay.refreshPresence?.()
  }
  machineMode() {
    try {
      return Boolean(this.access && this.access.enabled() === true)
    } catch {
      return false
    }
  }
  /**
   * Whether Ditto account `uid` may use `service` on this computer. Always
   * true outside machine mode and for services that are not machine-level.
   */
  accountMayUse(service, uid) {
    if (!this.machineMode() || !MACHINE_CONNECTOR_SERVICES.has(service))
      return true
    if (typeof uid !== "string" || !uid) return false
    try {
      return this.access.isGranted(service, uid) === true
    } catch {
      return false
    }
  }
  activeUid() {
    try {
      const uid = this.access?.activeUid?.()
      return typeof uid === "string" && uid ? uid : null
    } catch {
      return null
    }
  }
  /** "full", "hint" (event name only, no data) or "none". */
  eventVisibilityForActiveAccount(event) {
    if (!event || !MACHINE_CONNECTOR_SERVICES.has(event.service)) return "full"
    if (!this.machineMode()) return "full"
    const uid = this.activeUid()
    const loginOwner = this.pendingLoginUid.get(event.service)
    // Sign-in progress (QR codes, captchas) belongs to whoever started it,
    // even when the active account also holds a grant.
    if (event.event.startsWith("login.") && loginOwner)
      return uid && loginOwner === uid ? "full" : "none"
    if (this.accountMayUse(event.service, uid)) return "full"
    if (!UNGRANTED_EVENTS.has(event.event)) return "none"
    if (event.event.startsWith("login.")) return "none"
    // Connection status is reduced to a "something changed" hint with no
    // account details.
    return "hint"
  }
  grantPendingLogin(service) {
    const uid = this.pendingLoginUid.get(service)
    this.pendingLoginUid.delete(service)
    if (!uid || !this.machineMode()) return
    try {
      this.access.grant(service, uid)
    } catch {
      // Persisting failed; the account can share it again from settings.
    }
  }
  /**
   * Starts a sign-in owned by `uid`; refuses while another account's is
   * open. The claim is released if the call itself rejects (a failure that
   * arrives later as `login.failed` releases it in forwardEmit).
   */
  async loginAs(uid, service, args) {
    const current = await this.livePendingOwner(service)
    // Re-read after the await: another account may have claimed it meanwhile.
    const owner = current ?? this.pendingLoginUid.get(service)
    if (owner && owner !== uid)
      throw new Error("Another Ditto account is signing in to this chat app.")
    // One login call per service at a time, whoever starts it, so settling
    // one call can never release a claim or guard another still relies on.
    if (this.loginInFlight.has(service))
      throw new Error("A sign-in to this chat app is already in progress.")
    this.pendingLoginUid.set(service, uid)
    this.loginInFlight.add(service)
    try {
      return await this.call("login", service, ...args)
    } catch (error) {
      if (this.pendingLoginUid.get(service) === uid)
        this.pendingLoginUid.delete(service)
      throw error
    } finally {
      this.loginInFlight.delete(service)
    }
  }
  /**
   * The account that owns the sign-in still running for `service`, if any.
   * A claim whose sign-in ended without a terminal event (a sidecar that
   * died, say) is released here, so it cannot block other accounts forever;
   * a claim is never dropped while the connector still reports a pending
   * sign-in.
   */
  async livePendingOwner(service) {
    const owner = this.pendingLoginUid.get(service)
    if (!owner) return undefined
    // A queued or running login call owns its claim whatever status says.
    if (this.loginInFlight.has(service)) return owner
    let pending = true
    try {
      const status = await this.call("status", service)
      pending = Boolean(status?.loginPending)
    } catch {
      // Unknown: keep the claim rather than guess.
    }
    // Decide on the claim as it is now: another account may have replaced
    // the one read before the await.
    if (!pending && !this.loginInFlight.has(service)) {
      if (this.pendingLoginUid.get(service) === owner)
        this.pendingLoginUid.delete(service)
    }
    return this.pendingLoginUid.get(service)
  }
  /**
   * Re-evaluates every running consumer after a grant changes or the active
   * account switches: relay presence is rebuilt from grants, and the renderer
   * is told to re-read connector status.
   */
  invalidateReadStatus(service) {
    if (service) {
      this.readStatusCache.delete(service)
      this.readStatusGen.set(
        service,
        (this.readStatusGen.get(service) || 0) + 1
      )
      return
    }
    this.readStatusCache.clear()
    for (const key of this.supportedServices || []) {
      this.readStatusGen.set(key, (this.readStatusGen.get(key) || 0) + 1)
    }
    for (const key of this.readStatusGen.keys()) {
      this.readStatusGen.set(key, (this.readStatusGen.get(key) || 0) + 1)
    }
  }
  setMessagesPermission(kind, enabled) {
    this.channels.setMessagesPermission(kind, enabled)
    this.invalidateReadStatus("imessage")
    this.renderEmit({ service: "imessage", event: "access.changed" })
  }
  onAccessChanged() {
    this.invalidateReadStatus()
    this.refreshAllPresence()
    for (const service of MACHINE_CONNECTOR_SERVICES) {
      try {
        this.renderEmit({ service, event: "access.changed" })
      } catch {
        // Renderer listeners must never break access changes.
      }
    }
  }
  /**
   * Local IPC entry point for the active Ditto account. Outside machine mode
   * this is exactly `call`. In machine mode an account without a grant sees a
   * redacted status, may sign in only when the computer holds no session yet
   * (the grant follows on completion), and is refused everything else.
   */
  async callAs(uid, method, service, ...args) {
    if (
      method === "set-multi-account" ||
      !this.machineMode() ||
      !MACHINE_CONNECTOR_SERVICES.has(service)
    ) {
      return this.call(method, service, ...args)
    }
    const account = typeof uid === "string" && uid ? uid : null
    if (
      account &&
      !this.accountMayUse(service, account) &&
      !this.access.isClaimed?.(service) &&
      // Never claim a session another account is signing in right now, and
      // never through `login`, which must stay refused over a live session.
      method !== "login" &&
      !(await this.livePendingOwner(service))
    ) {
      // A session that predates machine mode goes to the first account that
      // uses it while it is connected; once claimed this never runs again.
      const current = await this.call("status", service)
      if (current && current.connected === true) {
        try {
          if (this.access.claim(service, account)) this.onAccessChanged()
        } catch {
          // Treated as ungranted below.
        }
      }
    }
    if (account && this.accountMayUse(service, account)) {
      if (method === "login") return this.loginAs(account, service, args)
      if (method === "send" && service === "googlemessages") {
        const beforeSend = args[5]?.beforeSend
        args[5] = {
          ...args[5],
          beforeSend: () => {
            if (!this.accountMayUse(service, account))
              throw new ConnectorNotSharedError(service)
            if (typeof beforeSend === "function") beforeSend()
          },
        }
      }
      if (method === "cancel-login") {
        const owner = await this.livePendingOwner(service)
        // Only the account that started a sign-in may cancel it.
        if (owner && owner !== account)
          throw new Error(
            "Another Ditto account is signing in to this chat app."
          )
        return this.cancelLoginAs(account, service, args)
      }
      const result = await this.call(method, service, ...args)
      if (
        service === "googlemessages" &&
        ["conversations", "messages", "fetch-attachment"].includes(method) &&
        !this.accountMayUse(service, account)
      )
        throw new ConnectorNotSharedError(service)
      return result
    }
    if (!account || !UNGRANTED_METHODS.has(method))
      throw new ConnectorNotSharedError(service)
    if (method === "status") {
      const current = await this.call("status", service)
      const ownLogin = this.pendingLoginUid.get(service) === account
      if (ownLogin) {
        if (service !== "linkedin") return current
        // A previous account's metadata can outlive its browser session.
        return {
          connected: false,
          loginPending: Boolean(current?.loginPending),
          accounts: [],
        }
      }
      const signedIn = Boolean(current?.connected)
      const otherSignIn = !signedIn && Boolean(current?.loginPending)
      return {
        connected: false,
        configured: current?.configured,
        loginPending: false,
        grantRequired: signedIn,
        multiAccountSupported: current?.multiAccountSupported,
        multiAccountEnabled: current?.multiAccountEnabled,
        accounts: [],
        ...(signedIn
          ? {
              detail:
                "Signed in on this computer. Share it with this Ditto account to use it here.",
            }
          : otherSignIn
            ? {
                detail:
                  "Another Ditto account on this computer is signing in to it.",
              }
            : {}),
      }
    }
    if (method === "login") {
      const current = await this.call("status", service)
      if (current?.loginPending) throw new ConnectorNotSharedError(service)
      if (
        service === "linkedin"
          ? !(await this.channels.linkedin?.confirmSignedOutForLogin?.())
          : current?.connected
      )
        throw new ConnectorNotSharedError(service)
      return this.loginAs(account, service, args)
    }
    // cancel-login: only the account that started the sign-in.
    if (this.pendingLoginUid.get(service) !== account)
      throw new ConnectorNotSharedError(service)
    return this.cancelLoginAs(account, service, args)
  }
  /** Releases the sign-in's owner only once the cancel has gone through. */
  async cancelLoginAs(uid, service, args) {
    const result = await this.call("cancel-login", service, ...args)
    if (this.pendingLoginUid.get(service) === uid)
      this.pendingLoginUid.delete(service)
    return result
  }
  setLocalHarnessBridge({
    localHarness = null,
    localHarnessPolicy = null,
  } = {}) {
    this.relayOptions.localHarness = localHarness
    this.relayOptions.localHarnessPolicy =
      typeof localHarnessPolicy === "function" ? localHarnessPolicy : null
    for (const relay of this.allRelays()) {
      relay.localHarness = localHarness
      relay.localHarnessPolicy = this.relayOptions.localHarnessPolicy
      if (typeof relay.pushPresence === "function") {
        void relay.pushPresence().catch(() => {})
      }
    }
  }
  setMultiAccountEnabled(enabled) {
    this.multiAccountEnabled = Boolean(enabled)
    this.invalidateReadStatus()
    return { multiAccountEnabled: this.multiAccountEnabled }
  }
  track(promise) {
    this.operations.add(promise)
    const done = () => this.operations.delete(promise)
    promise.then(done, done)
    return promise
  }
  call(method, service, ...args) {
    let operation
    if (
      [
        "send",
        "edit",
        "delete",
        "react",
        "pin",
        "ack",
        "open-dm",
        "create-thread",
        "login",
        "logout",
        "cancel-login",
      ].includes(method)
    ) {
      let tailKey = service
      const rawAcctArg = writeTailAccountArg(method, args)
      if (
        rawAcctArg !== undefined &&
        rawAcctArg !== null &&
        rawAcctArg !== ""
      ) {
        let safeAcctArg
        try {
          safeAcctArg = validateAccountId(rawAcctArg)
        } catch (error) {
          return this.track(Promise.reject(error))
        }
        if (safeAcctArg) tailKey = this.mux.writeTailKey(service, safeAcctArg)
      }
      const waits =
        tailKey === service
          ? [...this.tails.entries()]
              .filter(([k]) => k === service || k.startsWith(`${service}:`))
              .map(([, p]) => p)
          : [this.tails.get(tailKey), this.tails.get(service)].filter(Boolean)
      operation = Promise.allSettled(waits).then(() =>
        this.perform(method, service, ...args)
      )
      this.tails.set(tailKey, operation)
      const done = () => {
        if (this.tails.get(tailKey) === operation) this.tails.delete(tailKey)
      }
      operation.then(done, done)
    } else operation = this.perform(method, service, ...args)
    return this.track(operation)
  }
  async verifyAccount(service, accountId) {
    if (typeof accountId !== "string" || !accountId || accountId.length > 256)
      throw new Error("Refresh this local account before acting.")
    const status = await this.status(service)
    const matched = this.mux.resolve(service, accountId, status, {
      requireExplicit: true,
    })
    return { status, account: matched }
  }
  async resolveReadAccount(service, requestedAccountId) {
    const safeRequested = validateAccountId(requestedAccountId)
    const cached = this.readStatusCache.get(service)
    let status = null
    if (cached && this.now() - cached.at < READ_STATUS_CACHE_TTL_MS) {
      const cachedConnected = this.mux.listConnected(service, cached.status)
      if (
        cachedConnected.length > 0 &&
        (!safeRequested ||
          cachedConnected.some((acct) => acct.accountId === safeRequested))
      ) {
        status = cached.status
      }
    }
    if (!status) {
      status = await this.status(service)
    }
    const connected = this.mux.listConnected(service, status)
    if (connected.length === 0) {
      if (safeRequested) {
        // Fail closed when caller requested a specific accountId while none are connected.
        this.mux.resolve(service, safeRequested, status)
      }
      return ""
    }
    if (connected.length > 1 || safeRequested) {
      const target = this.mux.resolve(service, safeRequested, status)
      return target.accountId
    }
    return connected[0].accountId
  }
  stageAttachments(attachments, service = "discord") {
    if (!Array.isArray(attachments) || attachments.length === 0)
      return { dir: null, paths: [], items: [], hashes: [] }
    const isGoogleMessages = service === "googlemessages"
    const maxCount = isGoogleMessages ? GM_MAX_ATTACHMENTS : MAX_ATTACHMENTS
    const maxBytes = isGoogleMessages
      ? GM_MAX_ATTACHMENT_BYTES
      : MAX_ATTACHMENT_BYTES
    const maxTotal = isGoogleMessages
      ? GM_MAX_TOTAL_UPLOAD_BYTES
      : MAX_TOTAL_UPLOAD_BYTES
    const serviceLabel = isGoogleMessages ? "Google Messages" : "Discord"
    if (attachments.length > maxCount)
      throw new Error(
        `${serviceLabel} messages support at most ${maxCount} attachments.`
      )
    const dir = fs.mkdtempSync(path.join(this.home, `.upload-${process.pid}-`))
    fs.chmodSync(dir, 0o700)
    const paths = []
    const items = []
    const hashes = []
    let total = 0
    try {
      for (let i = 0; i < attachments.length; i += 1) {
        const item = attachments[i]
        if (!item || typeof item !== "object")
          throw new Error("Attachment data is invalid.")
        const name = safeAttachmentFilename(item.name, i)
        const buffer = toUploadBuffer(item.bytes)
        if (buffer.byteLength === 0) throw new Error(`"${name}" is empty.`)
        if (buffer.byteLength > maxBytes)
          throw new Error(
            `"${name}" exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB local safety limit.`
          )
        total += buffer.byteLength
        if (total > maxTotal)
          throw new Error(
            `Attachments exceed the ${Math.round(maxTotal / (1024 * 1024))} MB local safety limit.`
          )
        const contentType = safeAttachmentContentType(item.contentType)
        const subdir = path.join(dir, String(i))
        fs.mkdirSync(subdir, { mode: 0o700 })
        const target = path.join(subdir, name)
        fs.writeFileSync(target, buffer, { mode: 0o600 })
        paths.push(target)
        items.push({
          path: target,
          filename: name,
          ...(contentType ? { contentType } : {}),
        })
        hashes.push(
          `${name}:${buffer.byteLength}:${createHash("sha256").update(buffer).digest("hex")}`
        )
      }
      return { dir, paths, items, hashes }
    } catch (error) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw error
    }
  }
  async perform(method, service, ...args) {
    if (this.closing) throw new Error("Local chats are closing.")
    if (method === "set-multi-account") {
      return this.setMultiAccountEnabled(Boolean(service))
    }
    if (!this.supportedServices.has(service))
      throw new Error("Choose a local chat service.")
    switch (method) {
      case "status":
        return this.status(service)
      case "accounts": {
        const status = await this.status(service)
        return this.mux.listConnected(service, status)
      }
      case "conversations": {
        const accountId = await this.resolveReadAccount(service, args[0])
        return this.channels.conversations(
          service,
          service === "discord" ||
            service === "googlemessages" ||
            service === "slack"
            ? accountId
            : undefined
        )
      }
      case "login": {
        if (
          serviceCapability(service)?.readOnly ||
          serviceCapability(service)?.loginMethod === "system"
        ) {
          throw new Error(
            service === "slack"
              ? "Local Slack reads Slack Desktop data directly via macOS permissions and does not require sign-in."
              : `${service} uses system permissions and does not support manual sign-in.`
          )
        }
        const options = args[0] && typeof args[0] === "object" ? args[0] : {}
        const addAccount = Boolean(options.addAccount)
        if (
          service === "googlemessages" &&
          options.method !== undefined &&
          options.method !== "web" &&
          options.method !== "qr" &&
          options.method !== "google"
        ) {
          throw new Error("Unsupported Google Messages sign-in method.")
        }
        const method =
          options.method === "web" ||
          options.method === "qr" ||
          options.method === "google"
            ? options.method
            : undefined
        if (addAccount) {
          if (!this.multiAccountEnabled) {
            throw new Error(
              "Multi-account chat login is not enabled for this account."
            )
          }
          if (!this.mux.supportsMultiAccount(service)) {
            throw new Error(
              `Multi-account login is not yet supported for ${service}.`
            )
          }
        }
        const loginOpts =
          service === "googlemessages"
            ? {
                ...(addAccount ? { addAccount: true } : {}),
                ...(method ? { method } : {}),
              }
            : addAccount
              ? { addAccount: true }
              : undefined
        this.invalidateReadStatus(service)
        try {
          return await this.channels.startLogin(service, loginOpts)
        } finally {
          this.invalidateReadStatus(service)
        }
      }
      case "cancel-login": {
        this.invalidateReadStatus(service)
        try {
          return await this.channels.cancelLogin(service)
        } finally {
          this.invalidateReadStatus(service)
        }
      }
      case "logout": {
        this.invalidateReadStatus(service)
        try {
          const requested = validateAccountId(args[0])
          if (service === "discord") {
            const status = await this.status(service)
            const connected = this.mux.listConnected(service, status)
            if (requested) {
              this.mux.resolve(service, requested, status, {
                requireExplicit: true,
              })
            } else if (connected.length > 1) {
              this.mux.resolve(service, "", status)
            }
          }
          const loggedOut = await this.channels.logout(
            service,
            requested || undefined
          )
          if (service === "discord" || service === "googlemessages")
            this.relay?.refreshPresence()
          return loggedOut
        } finally {
          this.invalidateReadStatus(service)
        }
      }
      case "messages": {
        const id = conversation(args[0])
        const limit = args[1] ?? 80
        const beforeId = optionalId(args[2])
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
          throw new Error("Choose a supported history page size.")
        const accountId = await this.resolveReadAccount(service, args[3])
        return this.channels.messages(
          service,
          id,
          limit,
          beforeId,
          service === "discord" ||
            service === "googlemessages" ||
            service === "slack"
            ? accountId
            : undefined
        )
      }
      case "search": {
        if (service !== "slack")
          throw new Error(
            "Local message search is supported only for local Slack."
          )
        const query =
          typeof args[0] === "string" ? args[0].trim().slice(0, 500) : ""
        if (!query) return []
        const rawOpts = args[1] && typeof args[1] === "object" ? args[1] : {}
        const accountId = optionalId(rawOpts.accountId, 256)
        const channelId = optionalId(rawOpts.channelId, 150)
        const limit =
          Number.isSafeInteger(rawOpts.limit) &&
          rawOpts.limit >= 1 &&
          rawOpts.limit <= 100
            ? rawOpts.limit
            : 30
        return this.channels.searchMessages(service, query, {
          accountId,
          channelId,
          limit,
        })
      }
      case "files": {
        if (service !== "slack")
          throw new Error(
            "Local file listing is supported only for local Slack."
          )
        const rawOpts = args[0] && typeof args[0] === "object" ? args[0] : {}
        const accountId = optionalId(rawOpts.accountId, 256)
        const channelId = optionalId(rawOpts.channelId, 150)
        const downloadedOnly = Boolean(rawOpts.downloadedOnly)
        const limit =
          Number.isSafeInteger(rawOpts.limit) &&
          rawOpts.limit >= 1 &&
          rawOpts.limit <= 200
            ? rawOpts.limit
            : 50
        return this.channels.listFiles(service, {
          accountId,
          channelId,
          downloadedOnly,
          limit,
        })
      }
      case "send": {
        if (serviceCapability(service)?.readOnly)
          throw new Error(
            "Local Slack access is read-only. Send messages in Slack Desktop or connect Slack via Ditto Cloud."
          )
        const id = conversation(args[0])
        const content = args[1]
        const actionId = args[2]
        const accountId = args[3]
        const handle = args[4]
        const options = args[5] && typeof args[5] === "object" ? args[5] : {}
        const guildId = optionalId(options.guildId)
        const replyToId = optionalId(options.replyToId)
        const rawAttachments = Array.isArray(options.attachments)
          ? options.attachments
          : []
        if (
          rawAttachments.length > 0 &&
          service !== "discord" &&
          service !== "googlemessages"
        )
          throw new Error(
            "Attachments are only supported for local Discord and Google Messages."
          )
        if (replyToId && service !== "discord")
          throw new Error("Replies are only supported for local Discord.")
        const text = typeof content === "string" ? content : ""
        const maxLen = service === "discord" ? 4000 : 8000
        if (
          (!text.trim() && rawAttachments.length === 0) ||
          text.length > maxLen
        )
          throw new Error(
            service === "discord"
              ? "Enter a message under 4,000 characters."
              : "Enter a message under 8,000 characters."
          )
        if (typeof actionId !== "string" || !/^[a-f0-9-]{36}$/i.test(actionId))
          throw new Error("A local send needs a stable intent identity.")
        if (
          typeof accountId !== "string" ||
          !accountId ||
          accountId.length > 256
        )
          throw new Error("Refresh this local account before sending.")
        if (
          service === "imessage" &&
          (typeof handle !== "string" || !handle || handle.length > 100)
        )
          throw new Error("This iMessage chat needs a verified recipient.")
        const status = await this.status(service)
        this.mux.resolve(service, accountId, status, { requireExplicit: true })
        if (service === "googlemessages") {
          if (!this.channels.googleMessages) {
            throw new Error(
              "Local Google Messages bridge is not configured in this build."
            )
          }
          // Verify the local sidecar is installed and healthy BEFORE recording
          // a SendClaims intent so pre-send startup failures stay retryable.
          await this.channels.googleMessages.ensureReadyForSend(
            accountId,
            rawAttachments.length > 0,
            id
          )
          // The machine grant can change while waiting behind another send
          // or starting the bridge. Refuse before claiming this intent.
          if (typeof options.beforeSend === "function") options.beforeSend()
        }
        const staged = this.stageAttachments(rawAttachments, service)
        try {
          return await this.sends.run(
            {
              service,
              actionId,
              accountId,
              conversationId: id,
              text,
              replyToId,
              attachmentHashes: staged.hashes,
            },
            () =>
              this.channels.send(
                service,
                id,
                text,
                service === "imessage" ? handle : undefined,
                actionId,
                service === "discord" || service === "googlemessages"
                  ? {
                      accountId,
                      ...(service === "discord"
                        ? { guildId, replyToId }
                        : { beforeSend: options.beforeSend }),
                      attachmentPaths: staged.paths,
                      attachments: staged.items,
                    }
                  : undefined
              ),
            async () =>
              receiptServices.has(service)
                ? typeof this.channels.receiptLookup === "function"
                  ? await this.channels.receiptLookup(
                      service,
                      id,
                      actionId,
                      accountId
                    )
                  : (
                      await this.channels
                        .sidecar(service)
                        .request("message.receipt", {
                          channelId: id,
                          idempotencyKey: actionId,
                          ...(service === "discord" ? { accountId } : {}),
                        })
                    )?.receipt
                : null
          )
        } finally {
          if (staged.dir)
            fs.rmSync(staged.dir, { recursive: true, force: true })
        }
      }
      case "edit": {
        if (service !== "discord")
          throw new Error("Editing is supported only for local Discord.")
        const id = conversation(args[0])
        const messageId = requiredMessageId(args[1])
        const content = args[2]
        const accountId = args[3]
        const guildId = optionalId(args[4])
        if (
          typeof content !== "string" ||
          !content.trim() ||
          content.length > 4000
        )
          throw new Error("Enter a message under 4,000 characters.")
        await this.verifyAccount(service, accountId)
        return this.channels.editMessage(
          service,
          id,
          messageId,
          content,
          guildId,
          accountId
        )
      }
      case "delete": {
        if (service !== "discord")
          throw new Error("Deleting is supported only for local Discord.")
        const id = conversation(args[0])
        const messageId = requiredMessageId(args[1])
        const accountId = args[2]
        const guildId = optionalId(args[3])
        await this.verifyAccount(service, accountId)
        return this.channels.deleteMessage(
          service,
          id,
          messageId,
          guildId,
          accountId
        )
      }
      case "react": {
        if (service !== "discord")
          throw new Error("Reactions are supported only for local Discord.")
        const id = conversation(args[0])
        const messageId = requiredMessageId(args[1])
        const emoji = args[2]
        const remove = Boolean(args[3])
        const accountId = args[4]
        const guildId = optionalId(args[5])
        if (typeof emoji !== "string" || !emoji.trim() || emoji.length > 128)
          throw new Error("Choose a reaction.")
        await this.verifyAccount(service, accountId)
        return this.channels.reactMessage(
          service,
          id,
          messageId,
          emoji.trim(),
          remove,
          guildId,
          accountId
        )
      }
      case "pins": {
        if (service !== "discord")
          throw new Error(
            "Pinned messages are supported only for local Discord."
          )
        const accountId = await this.resolveReadAccount(service, args[1])
        return this.channels.listPins(service, conversation(args[0]), accountId)
      }
      case "pin": {
        if (service !== "discord")
          throw new Error(
            "Pinning messages is supported only for local Discord."
          )
        const id = conversation(args[0])
        const messageId = requiredMessageId(args[1])
        const pinned = Boolean(args[2])
        const accountId = args[3]
        const guildId = optionalId(args[4])
        await this.verifyAccount(service, accountId)
        return this.channels.pinMessage(
          service,
          id,
          messageId,
          pinned,
          guildId,
          accountId
        )
      }
      case "typing": {
        if (service !== "discord")
          throw new Error(
            "Typing indicators are supported only for local Discord."
          )
        const id = conversation(args[0])
        const accountId = args[1]
        const guildId = optionalId(args[2])
        await this.verifyAccount(service, accountId)
        return this.channels.sendTyping(service, id, guildId, accountId)
      }
      case "ack": {
        if (service !== "discord")
          throw new Error("Read receipts are supported only for local Discord.")
        const id = conversation(args[0])
        const messageId = requiredMessageId(args[1])
        const accountId = args[2]
        await this.verifyAccount(service, accountId)
        return this.channels.ackChannel(service, id, messageId, accountId)
      }
      case "members": {
        if (service !== "discord")
          throw new Error("Member lookup is supported only for local Discord.")
        const id = optionalId(args[0])
        const guildId = optionalId(args[1])
        const query = typeof args[2] === "string" ? args[2].slice(0, 100) : ""
        const limit =
          Number.isSafeInteger(args[3]) && args[3] >= 1 && args[3] <= 100
            ? args[3]
            : 50
        if (!id && !guildId) throw new Error("Choose a conversation or server.")
        const accountId = await this.resolveReadAccount(service, args[4])
        return this.channels.listMembers(
          service,
          id,
          guildId,
          query,
          limit,
          accountId
        )
      }
      case "friends": {
        if (service !== "discord")
          throw new Error("Friends list is supported only for local Discord.")
        const accountId = await this.resolveReadAccount(service, args[0])
        return this.channels.listFriends(service, accountId)
      }
      case "open-dm": {
        if (service !== "discord")
          throw new Error("Opening DMs is supported only for local Discord.")
        const userId = requiredMessageId(args[0])
        const accountId = args[1]
        await this.verifyAccount(service, accountId)
        return this.channels.openDm(service, userId, accountId)
      }
      case "create-thread": {
        if (service !== "discord")
          throw new Error(
            "Creating threads is supported only for local Discord."
          )
        const id = conversation(args[0])
        const name = args[1]
        const messageId = optionalId(args[2])
        const accountId = args[3]
        const guildId = optionalId(args[4])
        if (
          typeof name !== "string" ||
          !name.trim() ||
          name.trim().length > 100
        )
          throw new Error("Enter a thread name under 100 characters.")
        await this.verifyAccount(service, accountId)
        return this.channels.createThread(
          service,
          id,
          name.trim(),
          messageId,
          guildId,
          accountId
        )
      }
      case "emojis": {
        if (service !== "discord")
          throw new Error("Custom emojis are supported only for local Discord.")
        const accountId = await this.resolveReadAccount(service, args[1])
        return this.channels.listEmojis(service, optionalId(args[0]), accountId)
      }
      case "refresh-attachments": {
        if (service !== "discord")
          throw new Error(
            "Attachment refresh is supported only for local Discord."
          )
        const rawUrls = Array.isArray(args[0]) ? args[0] : []
        if (
          rawUrls.length === 0 ||
          rawUrls.length > MAX_REFRESH_ATTACHMENT_URLS
        )
          throw new Error(
            `Choose between 1 and ${MAX_REFRESH_ATTACHMENT_URLS} attachments to refresh.`
          )
        const urls = rawUrls.map((u) => validateDiscordCdnUrl(u))
        const accountId = await this.resolveReadAccount(service, args[1])
        const channelId = optionalId(args[2])
        const messageId = optionalId(args[3])
        return this.channels.refreshAttachments(
          service,
          urls,
          accountId,
          channelId,
          messageId
        )
      }
      case "fetch-attachment": {
        if (service === "googlemessages") {
          const parsed = parseGoogleMessagesLocalMediaUrl(args[0])
          const accountId = await this.resolveReadAccount(service, args[1])
          const downloaded = await this.channels.fetchAttachment(
            service,
            parsed.channelId,
            parsed.messageId,
            parsed.attachmentId,
            accountId
          )
          return { ...downloaded, url: args[0], refreshed: false }
        }
        if (service !== "discord")
          throw new Error(
            "Attachment downloads are supported only for local Discord and Google Messages."
          )
        const targetUrl = validateDiscordCdnUrl(args[0])
        const accountId = await this.resolveReadAccount(service, args[1])
        const channelId = optionalId(args[2])
        const messageId = optionalId(args[3])
        try {
          const downloaded = await downloadDiscordCdnUrl(
            targetUrl,
            MAX_DOWNLOAD_ATTACHMENT_BYTES
          )
          return { ...downloaded, refreshed: false }
        } catch (error) {
          if (
            (error?.httpStatus === 403 || error?.httpStatus === 404) &&
            typeof this.channels.refreshAttachments === "function"
          ) {
            let refreshed
            try {
              refreshed = await this.channels.refreshAttachments(
                service,
                [targetUrl],
                accountId,
                channelId,
                messageId
              )
            } catch {
              throw error
            }
            const freshUrl = refreshed?.refreshedUrls?.find(
              (entry) => entry && entry.refreshed
            )?.refreshed
            if (freshUrl) {
              const downloaded = await downloadDiscordCdnUrl(
                freshUrl,
                MAX_DOWNLOAD_ATTACHMENT_BYTES
              )
              return { ...downloaded, refreshed: true }
            }
          }
          throw error
        }
      }
      case "packet": {
        const accountId = await this.resolveReadAccount(service, args[1])
        return createKnowledgePacket(
          this.home,
          this.channels,
          service,
          conversation(args[0]),
          service === "discord" ||
            service === "googlemessages" ||
            service === "slack"
            ? accountId
            : undefined
        )
      }
      default:
        throw new Error("Unsupported local chat operation.")
    }
  }
  async status(service) {
    const gen = this.readStatusGen.get(service) || 0
    const status = await this.channels.status(service)
    let normalized
    if (service === "imessage" && status.connected) {
      const user = { id: IMESSAGE_ACCOUNT, displayName: "This Mac" }
      normalized = {
        ...status,
        user,
        accounts: [{ accountId: IMESSAGE_ACCOUNT, connected: true, user }],
      }
    } else {
      const accounts = this.mux.listConnected(service, status)
      normalized = {
        ...status,
        multiAccountSupported: this.mux.supportsMultiAccount(service),
        multiAccountEnabled:
          this.multiAccountEnabled && this.mux.supportsMultiAccount(service),
        accounts: accounts.map((acct) => ({
          accountId: acct.accountId,
          connected: acct.connected,
          user: {
            id: acct.accountId,
            displayName: acct.displayName,
            handle: acct.handle,
            avatarUrl: acct.avatarUrl,
          },
          detail: acct.detail,
        })),
      }
    }
    if (
      !this.closing &&
      (this.readStatusGen.get(service) || 0) === gen &&
      normalized.connected === true &&
      !normalized.loginPending &&
      !normalized.restoring
    ) {
      this.readStatusCache.set(service, { status: normalized, at: this.now() })
    } else {
      this.readStatusCache.delete(service)
    }
    return normalized
  }
  syncCall(method, uid, ...args) {
    return this.track(this.performSync(method, uid, ...args))
  }
  async performSync(method, uid, ...args) {
    if (this.closing) throw new Error("Local chats are closing.")
    if (typeof uid !== "string" || !uid || uid.length > 256)
      throw new Error("Sign in with Ditto first.")
    if (
      ["select", "account", "touch"].includes(method) &&
      !this.accountMayUse(args[0], uid)
    )
      throw new ConnectorNotSharedError(args[0])
    switch (method) {
      case "status":
        return this.sync.status(uid)
      case "prepare":
        return this.sync.prepare(uid)
      case "select":
        if (
          !["discord", "googlemessages"].includes(args[0]) ||
          typeof args[2] !== "boolean"
        )
          throw new Error("Unsupported local sync selection.")
        return this.sync.select(
          uid,
          args[0],
          conversation(args[1]),
          args[2],
          optionalId(args[3], 256)
        )
      case "account":
        if (
          !["discord", "googlemessages"].includes(args[0]) ||
          typeof args[2] !== "boolean"
        )
          throw new Error(
            "Account-level cloud sync is supported only for Discord and Google Messages."
          )
        return this.sync.setAccountSync(
          uid,
          args[0],
          optionalId(args[1], 256),
          args[2]
        )
      case "touch":
        if (!["discord", "googlemessages"].includes(args[0]))
          throw new Error(
            "On-demand sync touch is supported only for Discord and Google Messages."
          )
        return this.sync.touchChat(
          uid,
          args[0],
          conversation(args[1]),
          optionalId(args[2], 256),
          args[3] && typeof args[3] === "object"
            ? {
                refreshCatalog: Boolean(args[3].refreshCatalog),
                force: Boolean(args[3].force),
              }
            : {}
        )
      case "catalog-ack":
        return this.sync.catalogAcked(uid, args[0], optionalId(args[1], 256))
      case "registered":
        return this.sync.registered(uid, args[0], args[1])
      case "ack":
        return this.sync.acknowledge(uid, args[0], args[1])
      case "paused":
        return this.sync.paused(uid, args[0])
      case "failed":
        return this.sync.failed(
          uid,
          args[0],
          optionalSyncFailureDetail(args[1])
        )
      default:
        throw new Error("Unsupported local sync operation.")
    }
  }
  relayCall(method, ...args) {
    return this.track(this.performRelay(method, ...args))
  }
  async performRelay(method, ...args) {
    if (this.closing) throw new Error("Local chats are closing.")
    switch (method) {
      case "status": {
        const uid = typeof args[0] === "string" ? args[0] : ""
        if (!uid) return this.relay.status()
        // Never report another account's relay for an unknown uid.
        return (
          this.relayForUid(uid)?.status() ?? { connected: false, leaseID: "" }
        )
      }
      case "link": {
        const [uid, token, apiBase] = args
        if (
          typeof uid !== "string" ||
          typeof token !== "string" ||
          typeof apiBase !== "string"
        ) {
          throw new Error("Invalid local chat relay link arguments.")
        }
        if (!this.machineMode()) {
          // Legacy: one relay, for the active account only.
          this.stopExtraRelays()
          return this.relay.link(uid, token, apiBase)
        }
        // Machine mode: one relay per Ditto account, each answering only for
        // the connectors that account has been granted.
        let relay = this.relayForUid(uid) ?? this.extraRelays.get(uid)
        let created = false
        if (!relay) {
          if (!this.relay.uid) relay = this.relay
          else {
            if (this.extraRelays.size >= 16)
              throw new Error("Too many Ditto accounts linked to local chats.")
            relay = this.createRelay()
            this.extraRelays.set(uid, relay)
            created = true
          }
        }
        try {
          return await relay.link(uid, token, apiBase)
        } catch (error) {
          // A failed link must not hold one of the per-account relay slots.
          // Only a relay this call created; an existing one may still hold
          // its live connection and must stay reachable for unlink.
          if (created && this.extraRelays.get(uid) === relay)
            this.extraRelays.delete(uid)
          throw error
        }
      }
      case "unlink": {
        const uid = typeof args[0] === "string" ? args[0] : ""
        if (!uid) {
          this.stopExtraRelays()
          return this.relay.stop()
        }
        const relay = this.relayForUid(uid) ?? this.extraRelays.get(uid)
        if (!relay) return { connected: false, leaseID: "" }
        for (const [key, value] of this.extraRelays)
          if (value === relay) this.extraRelays.delete(key)
        return relay.stop()
      }
      default:
        throw new Error("Unsupported local chat relay operation.")
    }
  }
  getActiveWorkReasons() {
    const reasons = []
    if (this.operations && this.operations.size > 0) {
      reasons.push(`Native chat operations in flight (${this.operations.size})`)
    }
    const activeLogins = new Set(
      this.loginInFlight ? Array.from(this.loginInFlight) : []
    )
    if (this.pendingLoginUid) {
      for (const service of Array.from(this.pendingLoginUid.keys())) {
        if (activeLogins.has(service)) continue
        const client = this.channels?.clients?.[service]
        const child = client?.child
        if (child && (child.exitCode !== null || child.signalCode !== null)) {
          this.pendingLoginUid.delete(service)
          continue
        }
        activeLogins.add(service)
        if (!this._pendingLoginProbes) this._pendingLoginProbes = new Set()
        if (
          typeof this.livePendingOwner === "function" &&
          !this._pendingLoginProbes.has(service)
        ) {
          this._pendingLoginProbes.add(service)
          void Promise.resolve(this.livePendingOwner(service))
            .catch(() => {})
            .finally(() => {
              this._pendingLoginProbes?.delete(service)
            })
        }
      }
    }
    for (const service of activeLogins) {
      reasons.push(`Native chat sign-in or pairing active (${service})`)
    }
    return reasons
  }
  hasActiveWork() {
    return this.getActiveWorkReasons().length > 0
  }
  stopExtraRelays() {
    for (const relay of this.extraRelays.values()) relay.stop()
    this.extraRelays.clear()
  }
  stopRelayForSuspend() {
    this.stopExtraRelays()
    this.relay?.stop()
  }
  async stopGoogleMessagesSidecar() {
    await this.channels.stopGoogleMessagesSidecar?.()
  }
  close() {
    if (this.closed) return this.closed
    this.closing = true
    this.invalidateReadStatus()
    this.stopExtraRelays()
    this.relay?.stop()
    const children = Object.values(this.channels.clients)
      .map((client) => client.child)
      .filter(Boolean)
    const exits = children.map((child) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : once(child, "exit").catch(() => {})
    )
    const channelsClosed = Promise.resolve().then(() => this.channels.close())
    this.closed = Promise.allSettled([
      ...exits,
      ...this.operations,
      channelsClosed,
    ]).then(() => {
      this.sync.close()
      this.sends.close()
    })
    const timer = setTimeout(() => {
      for (const child of children)
        if (child.exitCode === null && child.signalCode === null)
          child.kill("SIGKILL")
    }, 4000)
    this.closed.finally(() => clearTimeout(timer))
    return this.closed
  }
}

module.exports = { ChannelRuntime }

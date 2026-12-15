"use strict"

const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")

const LINKEDIN_WEB_ORIGIN = "https://www.linkedin.com"
const LINKEDIN_LOGIN_URL = "https://www.linkedin.com/login"
const ALLOWED_LINKEDIN_HOSTS = new Set(["linkedin.com", "www.linkedin.com"])
const FORBIDDEN_SIGNUP_PATH_PREFIXES = ["/signup", "/reg/"]
const FORBIDDEN_METADATA_KEYS = new Set([
  "li_at",
  "jsessionid",
  "cookie",
  "cookies",
  "token",
  "access_token",
  "refresh_token",
  "password",
  "authorization",
  "csrf",
  "csrftoken",
  "session",
  "secret",
])

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const MAX_MESSAGE_CHARS = 4000
const MAX_LEDGER_ENTRIES = 500

function assertAllowedLinkedInUrl(rawUrl) {
  let parsed
  try {
    parsed = new URL(String(rawUrl || ""))
  } catch {
    throw new Error("Invalid LinkedIn URL.")
  }
  if (parsed.protocol !== "https:") {
    throw new Error("LinkedIn local sessions only allow HTTPS URLs.")
  }
  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_LINKEDIN_HOSTS.has(host)) {
    throw new Error(`Disallowed LinkedIn host: ${host}`)
  }
  const pathname = parsed.pathname.toLowerCase()
  for (const prefix of FORBIDDEN_SIGNUP_PATH_PREFIXES) {
    if (pathname === prefix || pathname.startsWith(prefix)) {
      throw new Error("Automated LinkedIn account signup is forbidden.")
    }
  }
  return parsed.toString()
}

function assertNoForbiddenKeys(obj, seen = new Set()) {
  if (!obj || typeof obj !== "object") return
  if (seen.has(obj)) return
  seen.add(obj)
  if (Array.isArray(obj)) {
    for (const item of obj) assertNoForbiddenKeys(item, seen)
    return
  }
  for (const [key, val] of Object.entries(obj)) {
    const lower = String(key).trim().toLowerCase()
    if (FORBIDDEN_METADATA_KEYS.has(lower)) {
      throw new Error(`Refusing to persist forbidden credential key: ${key}`)
    }
    assertNoForbiddenKeys(val, seen)
  }
}

function deriveLinkedInAccountId(handleOrName) {
  const cleaned = String(handleOrName || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
  const suffix = crypto
    .createHash("sha256")
    .update(String(handleOrName || "linkedin"))
    .digest("hex")
    .slice(0, 12)
  return cleaned ? `li-${cleaned}-${suffix}` : `li-${suffix}`
}

function writePrivateJsonAtomic(filePath, payload) {
  assertNoForbiddenKeys(payload)
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    const st = fs.lstatSync(filePath)
    if (st.isSymbolicLink()) {
      throw new Error("Refusing to overwrite symlinked LinkedIn state file.")
    }
  } catch (err) {
    if (!err || err.code !== "ENOENT") throw err
  }
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
  fs.writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(tmpPath, filePath)
}

function readPrivateJson(filePath) {
  try {
    const st = fs.lstatSync(filePath)
    if (st.isSymbolicLink()) {
      throw new Error("Refusing to read symlinked LinkedIn state file.")
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"))
    assertNoForbiddenKeys(parsed)
    return parsed
  } catch (err) {
    if (err && err.code === "ENOENT") return null
    throw err
  }
}

/**
 * Local-first LinkedIn DM channel for Ditto Desktop.
 *
 * Security invariants:
 * - Zero credential or cookie custody outside Ditto Desktop's local Chrome
 *   profile (`https://www.linkedin.com`). Never reads or stores `li_at`,
 *   `JSESSIONID`, passwords, or OAuth tokens.
 * - Human-only sign-in: opens `https://www.linkedin.com/login` in the local
 *   browser profile and refuses signup URLs.
 * - On-demand reads and explicitly approved sends routed through the
 *   authenticated outbound Ditto Desktop channel relay (`desktopchannels.Hub`).
 * - Durable local send ledger keyed by UUIDv4 `actionId` prevents duplicate
 *   sends on timeout, disconnect, or retry.
 */
class LinkedInChannel {
  constructor({ stateDir, driver = null, onEvent = () => {}, now = () => Date.now() } = {}) {
    if (!stateDir) throw new Error("LinkedInChannel requires stateDir.")
    this.stateDir = path.join(stateDir, "linkedin-local")
    this.stateFile = path.join(this.stateDir, "linkedin-state.json")
    this.ledgerFile = path.join(this.stateDir, "linkedin-send-ledger.json")
    this.driver = driver
    this.onEvent = onEvent
    this.now = now
    this.loginPending = false
    this.closed = false
    this.activeAbort = null
  }

  readAccountMetadata() {
    const raw = readPrivateJson(this.stateFile)
    if (!raw || typeof raw !== "object" || !raw.accountId) return null
    return {
      service: "linkedin",
      accountId: String(raw.accountId),
      displayName: String(raw.displayName || raw.handle || raw.accountId),
      handle: String(raw.handle || ""),
      connectedAt: String(raw.connectedAt || ""),
      connected: true,
    }
  }

  writeAccountMetadata(account) {
    const accountId = String(
      account.accountId ||
        deriveLinkedInAccountId(account.handle || account.displayName),
    )
    const previous = this.readAccountMetadata()
    const clean = {
      accountId,
      displayName: String(
        account.displayName || account.handle || "LinkedIn",
      ).slice(0, 256),
      handle: String(account.handle || "").slice(0, 128),
      connectedAt:
        previous?.accountId === accountId && previous.connectedAt
          ? previous.connectedAt
          : new Date(this.now()).toISOString(),
    }
    writePrivateJsonAtomic(this.stateFile, clean)
    return {
      service: "linkedin",
      ...clean,
      connected: true,
    }
  }

  readLedger() {
    const raw = readPrivateJson(this.ledgerFile)
    if (!raw || typeof raw !== "object" || !raw.entries || typeof raw.entries !== "object") {
      return {}
    }
    return { ...raw.entries }
  }

  writeLedger(entries) {
    const keys = Object.keys(entries)
    if (keys.length > MAX_LEDGER_ENTRIES) {
      const overflow = keys.length - MAX_LEDGER_ENTRIES
      keys
        .filter((k) => entries[k]?.status === "succeeded")
        .sort((a, b) => (entries[a]?.updatedAt || 0) - (entries[b]?.updatedAt || 0))
        .slice(0, overflow)
        .forEach((k) => delete entries[k])
    }
    writePrivateJsonAtomic(this.ledgerFile, { v: 1, entries })
  }

  async status() {
    const meta = this.readAccountMetadata()
    if (!this.driver) {
      return {
        connected: Boolean(meta),
        configured: Boolean(meta),
        loginPending: this.loginPending,
        storageBackend: "local_chrome_profile",
        accounts: meta ? [meta] : [],
        detail: meta
          ? "LinkedIn session is stored only in Ditto Desktop's local Chrome profile."
          : "Sign into LinkedIn in Ditto Desktop's local Chrome profile to enable private on-demand DMs.",
      }
    }
    const probe = await this.driver.probeSession()
    if (!probe || !probe.signedIn) {
      return {
        connected: false,
        configured: true,
        loginPending: this.loginPending,
        storageBackend: "local_chrome_profile",
        accounts: [],
        detail: "Not signed into LinkedIn in Ditto Desktop.",
      }
    }
    const saved = this.writeAccountMetadata({
      accountId: probe.accountId || meta?.accountId || deriveLinkedInAccountId(probe.handle || probe.displayName),
      displayName: probe.displayName || probe.handle || "LinkedIn",
      handle: probe.handle || "",
    })
    return {
      connected: true,
      configured: true,
      loginPending: false,
      storageBackend: "local_chrome_profile",
      accounts: [saved],
    }
  }

  async startLogin(options = {}) {
    if (!this.driver) {
      throw new Error("Local LinkedIn Chrome driver is not configured in this build.")
    }
    const loginUrl = assertAllowedLinkedInUrl(options.loginUrl || LINKEDIN_LOGIN_URL)
    this.loginPending = true
    const ac = new AbortController()
    this.activeAbort = ac
    try {
      const probe = await this.driver.openHumanLogin(loginUrl, { signal: ac.signal })
      if (!probe || !probe.signedIn) {
        return { connected: false, loginPending: false }
      }
      const saved = this.writeAccountMetadata({
        accountId: probe.accountId || deriveLinkedInAccountId(probe.handle || probe.displayName),
        displayName: probe.displayName || probe.handle || "LinkedIn",
        handle: probe.handle || "",
      })
      this.loginPending = false
      this.onEvent({
        service: "linkedin",
        event: "login.completed",
        accountId: saved.accountId,
        data: { accountId: saved.accountId, displayName: saved.displayName, connected: true },
      })
      return { connected: true, loginPending: false, accounts: [saved] }
    } finally {
      this.loginPending = false
      if (this.activeAbort === ac) this.activeAbort = null
    }
  }

  async cancelLogin() {
    this.loginPending = false
    if (this.activeAbort) {
      this.activeAbort.abort()
      this.activeAbort = null
    }
    if (this.driver?.cancelLogin) {
      await this.driver.cancelLogin()
    }
    return { connected: false, loginPending: false }
  }

  async logout() {
    await this.cancelLogin()
    if (this.driver?.clearOriginData) {
      await this.driver.clearOriginData(LINKEDIN_WEB_ORIGIN)
    }
    try {
      fs.rmSync(this.stateFile, { force: true })
    } catch {
      // Ignore cleanup errors on missing file.
    }
    this.onEvent({
      service: "linkedin",
      event: "connection.status",
      data: { connected: false },
    })
    return { connected: false, accounts: [] }
  }

  requireAccount(accountId = "") {
    const meta = this.readAccountMetadata()
    if (!meta) {
      throw new Error("No connected LinkedIn account on Ditto Desktop. Sign into LinkedIn in Ditto Desktop first.")
    }
    if (accountId && accountId !== meta.accountId) {
      throw new Error(`LinkedIn account ${accountId} is not connected on Ditto Desktop.`)
    }
    return meta
  }

  async conversations(accountId = "") {
    if (!this.driver) {
      throw new Error("Local LinkedIn Chrome driver is not configured in this build.")
    }
    const acct = this.requireAccount(accountId)
    const rows = await this.driver.listConversations(acct.accountId)
    if (!Array.isArray(rows)) return []
    return rows.map((row) => ({
      id: String(row.id || ""),
      accountId: acct.accountId,
      title: String(row.title || "LinkedIn Conversation"),
      kind: row.kind === "group" ? "group" : "direct",
      hasUnread: Boolean(row.hasUnread),
      latestMessageAt: row.latestMessageAt ? String(row.latestMessageAt) : "",
    })).filter((row) => row.id)
  }

  async messages(conversationId, limit = 50, beforeId = "", accountId = "") {
    if (!this.driver) {
      throw new Error("Local LinkedIn Chrome driver is not configured in this build.")
    }
    const channelId = String(conversationId || "").trim()
    if (!channelId || channelId.length > 150) {
      throw new Error("Choose a valid LinkedIn conversation.")
    }
    const acct = this.requireAccount(accountId)
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(Number(limit) || 50)))
    const rows = await this.driver.readMessages(acct.accountId, channelId, safeLimit, String(beforeId || ""))
    if (!Array.isArray(rows)) return []
    return rows.map((row) => ({
      id: String(row.id || ""),
      accountId: acct.accountId,
      channelId,
      content: String(row.content || ""),
      timestamp: row.timestamp ? String(row.timestamp) : "",
      author: {
        id: row.author?.id ? String(row.author.id) : "",
        displayName: row.author?.displayName ? String(row.author.displayName) : "Unknown",
        handle: row.author?.handle ? String(row.author.handle) : "",
        isSelf: Boolean(row.author?.isSelf),
      },
      attachments: [],
    })).filter((row) => row.id)
  }

  async send(conversationId, text, actionId, options = {}) {
    if (!this.driver) {
      throw new Error("Local LinkedIn Chrome driver is not configured in this build.")
    }
    const channelId = String(conversationId || "").trim()
    if (!channelId || channelId.length > 150) {
      throw new Error("Choose a valid LinkedIn conversation.")
    }
    if (typeof actionId !== "string" || !UUID_RE.test(actionId.trim())) {
      throw new Error("A local LinkedIn send needs a stable UUIDv4 operation_id.")
    }
    const normalizedActionId = actionId.trim().toLowerCase()
    const body = typeof text === "string" ? text.trim() : ""
    if (!body || body.length > MAX_MESSAGE_CHARS) {
      throw new Error(`Enter a LinkedIn message between 1 and ${MAX_MESSAGE_CHARS} characters.`)
    }

    const acct = this.requireAccount(options.accountId || "")
    const payloadHash = crypto
      .createHash("sha256")
      .update(`${acct.accountId}\0${channelId}\0${body}`)
      .digest("hex")

    const ledger = this.readLedger()
    const existing = ledger[normalizedActionId]
    if (existing) {
      if (existing.payloadHash !== payloadHash) {
        throw new Error("operation_id already exists with different LinkedIn destination or message text.")
      }
      if (existing.status === "succeeded" && existing.receipt) {
        return existing.receipt
      }
      throw new Error(
        "LinkedIn send operation is already pending or uncertain. Inspect the conversation before retrying and never resend under a new operation_id.",
      )
    }

    // Re-verify relay lease, machine grant, and deadline right before dispatch.
    if (typeof options.beforeSend === "function") {
      options.beforeSend()
    }

    // Fence as pending before touching the browser so crashes recover as uncertain.
    ledger[normalizedActionId] = {
      status: "pending",
      accountId: acct.accountId,
      channelId,
      payloadHash,
      updatedAt: this.now(),
    }
    this.writeLedger(ledger)

    let sent
    try {
      sent = await this.driver.sendMessage(acct.accountId, channelId, body, normalizedActionId)
    } catch (err) {
      const updated = this.readLedger()
      const error = err instanceof Error ? err.message : String(err)
      const definitelyNotSent =
        /composer could not send message \((?:composer_not_found|send_button_unavailable)\)|session is signed out|timed out waiting for linkedin page navigation/i.test(
          error,
        )
      if (definitelyNotSent) {
        delete updated[normalizedActionId]
      } else {
        updated[normalizedActionId] = {
          ...updated[normalizedActionId],
          status: "uncertain",
          error,
          updatedAt: this.now(),
        }
      }
      this.writeLedger(updated)
      throw err
    }

    const messageId = sent && typeof sent.id === "string" ? sent.id.trim() : ""
    if (!messageId) {
      const updated = this.readLedger()
      updated[normalizedActionId] = {
        ...updated[normalizedActionId],
        status: "uncertain",
        error: "missing message id in send receipt",
        updatedAt: this.now(),
      }
      this.writeLedger(updated)
      throw new Error("LinkedIn send returned an unconfirmed receipt.")
    }

    const receipt = {
      id: messageId,
      accountId: acct.accountId,
      channelId,
      content: body,
      nonce: normalizedActionId,
      timestamp: sent.timestamp ? String(sent.timestamp) : new Date(this.now()).toISOString(),
      author: {
        id: acct.accountId,
        displayName: acct.displayName,
        handle: acct.handle,
        isSelf: true,
      },
    }
    const updated = this.readLedger()
    updated[normalizedActionId] = {
      status: "succeeded",
      accountId: acct.accountId,
      channelId,
      payloadHash,
      receipt,
      updatedAt: this.now(),
    }
    this.writeLedger(updated)
    return receipt
  }

  async close() {
    this.closed = true
    await this.cancelLogin()
  }
}

module.exports = {
  LinkedInChannel,
  LINKEDIN_WEB_ORIGIN,
  LINKEDIN_LOGIN_URL,
  assertAllowedLinkedInUrl,
  assertNoForbiddenKeys,
  deriveLinkedInAccountId,
}

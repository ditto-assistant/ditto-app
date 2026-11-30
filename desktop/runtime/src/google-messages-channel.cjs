"use strict"

const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const { DatabaseSync } = require("node:sqlite")
const QRCode = require("qrcode")

const DEFAULT_POLL_INTERVAL_MS = 1800
const DEFAULT_SYNC_MIN_INTERVAL_MS = 5000
const PAIRING_TTL_MS = 5 * 60 * 1000
const SYNC_BATCH_LIMIT = 500

function deriveAccountId(displayName, session) {
  const cleaned = String(displayName || "")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
  const suffix = crypto
    .createHash("sha256")
    .update(String(displayName || session || "googlemessages"))
    .digest("hex")
    .slice(0, 12)
  return cleaned ? `gm-${cleaned}-${suffix}` : `gm-${suffix}`
}

function normalizeTimestamp(value) {
  if (typeof value === "string" && Number.isFinite(Date.parse(value))) {
    return new Date(value).toISOString()
  }
  return ""
}

function normalizeBridgeMessage(raw, fallbackThreadId = "") {
  const id = String(raw?.messageId || raw?.id || "").trim()
  const channelId = String(raw?.threadId || fallbackThreadId || "").trim()
  const timestamp = normalizeTimestamp(raw?.timestamp)
  if (!id || !channelId || !timestamp) return null
  const isSelf = raw?.isFromSelf === true
  const senderName =
    String(raw?.senderName || "").trim() || (isSelf ? "You" : "Unknown")
  const senderId = String(raw?.senderId || "").trim()
  const attachments = Array.isArray(raw?.attachments)
    ? raw.attachments.map((att, idx) => ({
        id: `${id}-att-${idx}`,
        filename: typeof att?.name === "string" && att.name ? att.name : "Attachment",
        contentType:
          att?.type === "image"
            ? "image/*"
            : att?.type === "video"
              ? "video/*"
              : att?.type === "audio"
                ? "audio/*"
                : "application/octet-stream",
        ...(typeof att?.url === "string" && att.url ? { url: att.url } : {}),
      }))
    : []
  return {
    id,
    channelId,
    content: typeof raw?.text === "string" ? raw.text : "",
    timestamp,
    author: {
      ...(senderId ? { id: senderId } : {}),
      displayName: senderName,
      isSelf,
    },
    attachments,
  }
}

/**
 * Local channel adapter for Google Messages backed by the on-demand loopback
 * `google-messages-bridge` sidecar, Electron safeStorage vault, isolated
 * Chrome Google Account sign-in, and a private local SQLite message cache.
 */
class GoogleMessagesChannel {
  constructor({
    stateDir,
    sidecar,
    vault,
    signIn,
    cancelSignIn = () => {},
    onEvent = () => {},
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    syncMinIntervalMs = DEFAULT_SYNC_MIN_INTERVAL_MS,
    now = () => Date.now(),
  }) {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 })
    const dbPath = path.join(stateDir, "googlemessages-cache.sqlite")
    this.db = new DatabaseSync(dbPath)
    try {
      fs.chmodSync(dbPath, 0o600)
    } catch {
      // POSIX mode bits are not enforced on Windows.
    }
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS meta(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conversations(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        latest_message_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages(
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        content TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        is_from_self INTEGER NOT NULL,
        attachments_json TEXT NOT NULL,
        client_action_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_gm_messages_conv_ts
        ON messages(conversation_id, timestamp DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_gm_messages_action
        ON messages(conversation_id, client_action_id);
    `)
    for (const suffix of ["-wal", "-shm"]) {
      try {
        fs.chmodSync(`${dbPath}${suffix}`, 0o600)
      } catch {
        // Sidecar files may not exist yet or POSIX mode bits are not enforced on Windows.
      }
    }

    this.sidecar = sidecar
    this.vault = vault
    this.signIn = signIn
    this.cancelSignIn = cancelSignIn
    this.onEvent = onEvent
    this.pollIntervalMs = pollIntervalMs
    this.syncMinIntervalMs = syncMinIntervalMs
    this.now = now

    this.pendingLogin = null
    this.pollTimer = null
    this.loginGeneration = 0
    this.sessionGeneration = 0
    this.syncFlight = null
    this.lastSyncAt = 0
    this.closed = false
  }

  getMeta(key) {
    const row = this.db.prepare("SELECT value FROM meta WHERE key=?").get(key)
    return row ? row.value : ""
  }

  setMeta(key, value) {
    this.db
      .prepare(
        "INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(key, String(value))
  }

  clearCache() {
    this.db.exec("DELETE FROM messages; DELETE FROM conversations; DELETE FROM meta;")
    this.lastSyncAt = 0
  }

  isConfigured() {
    return Boolean(
      this.sidecar &&
        this.vault &&
        (typeof this.sidecar.isConfigured !== "function" || this.sidecar.isConfigured()),
    )
  }

  async status() {
    if (this.pendingLogin) {
      const p = this.pendingLogin
      return {
        connected: false,
        configured: true,
        loginPending: true,
        ...(p.downloading ? { downloading: true } : {}),
        ...(p.method ? { pairingMethod: p.method } : {}),
        ...(p.emoji ? { pairingEmoji: p.emoji } : {}),
        ...(p.qrUrl ? { qrUrl: p.qrUrl } : {}),
        ...(p.qrDataUrl ? { qrDataUrl: p.qrDataUrl } : {}),
        ...(p.expiresAt ? { qrExpiresAt: new Date(p.expiresAt).toISOString() } : {}),
        detail: p.detail,
      }
    }

    const saved = this.vault?.read?.() || null
    if (saved) {
      return {
        connected: true,
        configured: true,
        loginPending: false,
        user: {
          id: saved.accountId,
          displayName: saved.displayName,
        },
        detail: "Connected locally on this computer.",
      }
    }

    if (!this.isConfigured()) {
      return {
        connected: false,
        configured: false,
        loginPending: false,
        detail:
          "Local Google Messages bridge is not configured for this platform yet.",
      }
    }
    if (typeof this.vault?.available === "function" && !this.vault.available()) {
      return {
        connected: false,
        configured: false,
        loginPending: false,
        detail:
          "OS keychain encryption is required to store Google Messages sessions locally.",
      }
    }
    return {
      connected: false,
      configured: true,
      loginPending: false,
      detail:
        "Connect your Google Messages account locally. Your Google cookies and session stay on this computer.",
    }
  }

  async startLogin(options = {}) {
    if (this.closed) throw new Error("Local chats are closing.")
    const method = options?.method === "qr" ? "qr" : "google"
    if (!this.isConfigured()) {
      throw new Error(
        "Local Google Messages bridge release checksums are not configured for this platform yet.",
      )
    }
    if (typeof this.vault?.available === "function" && !this.vault.available()) {
      throw new Error(
        "This computer's keychain encryption is unavailable. Cannot store Google Messages session securely.",
      )
    }

    this.abortPendingLogin()
    const generation = ++this.loginGeneration

    this.pendingLogin = {
      method,
      downloading: true,
      detail: "Downloading and verifying local Google Messages bridge…",
      expiresAt: this.now() + PAIRING_TTL_MS,
    }
    this.onEvent({
      event: "connection.status",
      data: { connected: false, loginPending: true },
    })

    try {
      await this.sidecar.ensureRunning()
      if (generation !== this.loginGeneration || this.closed) {
        return this.status()
      }

      let connectCredentials
      if (method === "google") {
        if (typeof this.signIn !== "function") {
          throw new Error("Google Account sign-in is unavailable in this build.")
        }
        this.pendingLogin = {
          method,
          downloading: false,
          detail:
            "Sign in to Google in the window that opened, using the same account as Google Messages on your phone.",
          expiresAt: this.now() + PAIRING_TTL_MS,
        }
        this.onEvent({
          event: "connection.status",
          data: { connected: false, loginPending: true },
        })

        const signInOutcome = await this.signIn()
        if (generation !== this.loginGeneration || this.closed) {
          return this.status()
        }
        if (!signInOutcome || !signInOutcome.ok) {
          this.pendingLogin = null
          const code = signInOutcome?.code || "failed"
          if (code === "closed" || code === "superseded") {
            this.onEvent({
              event: "connection.status",
              data: { connected: false, loginPending: false },
            })
            return this.status()
          }
          throw new Error(
            code === "timeout"
              ? "Google sign-in timed out. Try again."
              : "Couldn't complete Google sign-in. Try again.",
          )
        }
        connectCredentials = {
          method: "google",
          cookies: JSON.stringify(signInOutcome.cookies),
        }
      } else {
        connectCredentials = {
          method: "qr",
          start: "1",
        }
      }

      this.pendingLogin = {
        method,
        downloading: false,
        detail: "Starting Google Messages pairing…",
        expiresAt: this.now() + PAIRING_TTL_MS,
      }
      const response = await this.sidecar.request("/v1/connect", {
        credentials: connectCredentials,
      })
      if (generation !== this.loginGeneration || this.closed) {
        return this.status()
      }

      if (response?.credentials?.session) {
        await this.completePairing(
          response.credentials.session,
          response.displayName || "Android phone",
        )
        return this.status()
      }

      const challenge = response?.challenge
      const flowID = challenge?.state?.flowID
      if (!challenge || !flowID) {
        throw new Error("Local Google Messages bridge did not return a pairing challenge.")
      }

      const applied = await this.applyChallenge(
        generation,
        method,
        flowID,
        challenge,
        true,
      )
      if (!applied || generation !== this.loginGeneration || this.closed) {
        return this.status()
      }
      this.schedulePairingPoll(generation, flowID, method)
      const current = await this.status()
      return { ...current, expiresInSeconds: Math.floor(PAIRING_TTL_MS / 1000) }
    } catch (error) {
      if (generation === this.loginGeneration) {
        this.pendingLogin = null
        this.onEvent({
          event: "login.failed",
          data: { message: error instanceof Error ? error.message : String(error) },
        })
      }
      throw error
    }
  }

  async applyChallenge(
    generation,
    method,
    flowID,
    challenge,
  ) {
    if (generation !== this.loginGeneration || this.closed) return false
    const expiresAt = this.now() + PAIRING_TTL_MS
    if (challenge.kind === "qr" && challenge.prompt) {
      const qrDataUrl = await QRCode.toDataURL(challenge.prompt, {
        width: 220,
        margin: 1,
      })
      if (generation !== this.loginGeneration || this.closed) return false
      this.pendingLogin = {
        method,
        flowID,
        qrUrl: challenge.prompt,
        qrDataUrl,
        expiresAt,
        consecutivePollErrors: 0,
        detail:
          "On your Android phone, open Google Messages → profile picture → Device pairing → QR code scanner.",
      }
    } else {
      this.pendingLogin = {
        method,
        flowID,
        emoji: challenge.prompt || "",
        expiresAt,
        consecutivePollErrors: 0,
        detail:
          "Tap the matching emoji in Google Messages on your Android phone to finish pairing.",
      }
    }
    this.onEvent({
      event: "connection.status",
      data: { connected: false, loginPending: true },
    })
    return true
  }

  schedulePairingPoll(generation, flowID, method) {
    if (generation !== this.loginGeneration || this.closed) return
    clearTimeout(this.pollTimer)
    this.pollTimer = setTimeout(() => {
      void this.pollPairingOnce(generation, flowID, method)
    }, this.pollIntervalMs)
    if (typeof this.pollTimer.unref === "function") this.pollTimer.unref()
  }

  async pollPairingOnce(generation, flowID, method) {
    if (generation !== this.loginGeneration || this.closed || !this.pendingLogin) {
      return
    }
    if (this.now() >= this.pendingLogin.expiresAt) {
      this.pendingLogin = null
      this.onEvent({
        event: "login.failed",
        data: { message: "Pairing expired; start again." },
      })
      return
    }
    try {
      const response = await this.sidecar.request("/v1/connect", {
        credentials: { poll: "1", flowID },
      })
      if (generation !== this.loginGeneration || this.closed) return
      if (this.pendingLogin) {
        this.pendingLogin.consecutivePollErrors = 0
      }
      if (response?.credentials?.session) {
        await this.completePairing(
          response.credentials.session,
          response.displayName || "Android phone",
        )
        return
      }
      if (response?.challenge) {
        const prevPrompt =
          response.challenge.kind === "qr"
            ? this.pendingLogin?.qrUrl
            : this.pendingLogin?.emoji
        if (response.challenge.prompt !== prevPrompt) {
          const applied = await this.applyChallenge(
            generation,
            method,
            flowID,
            response.challenge,
            false,
          )
          if (!applied) return
        }
      }
      this.schedulePairingPoll(generation, flowID, method)
    } catch (error) {
      if (generation !== this.loginGeneration || this.closed || !this.pendingLogin) {
        return
      }
      const httpStatus =
        error && typeof error === "object" && typeof error.httpStatus === "number"
          ? error.httpStatus
          : 0
      const isTerminal =
        httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429
      const nextErrors = (this.pendingLogin.consecutivePollErrors || 0) + 1
      if (!isTerminal && nextErrors <= 10 && this.now() < this.pendingLogin.expiresAt) {
        this.pendingLogin.consecutivePollErrors = nextErrors
        this.schedulePairingPoll(generation, flowID, method)
        return
      }
      this.pendingLogin = null
      this.onEvent({
        event: "login.failed",
        data: {
          message:
            error instanceof Error
              ? error.message
              : "Pairing was rejected or expired; start again.",
        },
      })
    }
  }

  async completePairing(session, displayName) {
    const accountId = deriveAccountId(displayName, session)
    // Save the new sealed session first so a keychain write failure never
    // wipes an existing local cache.
    this.vault.save({
      accountId,
      displayName: String(displayName || "Android phone").trim(),
      session,
    })
    ++this.sessionGeneration
    this.syncFlight = null
    this.clearCache()
    this.setMeta("account_id", accountId)
    this.pendingLogin = null
    clearTimeout(this.pollTimer)
    this.pollTimer = null
    try {
      await this.syncNow({ force: true })
    } catch {
      // Initial sync may be retried on conversation list load if phone is temporarily asleep.
    }
    this.onEvent({
      event: "login.completed",
      accountId,
      data: { connected: true, accountId, displayName },
    })
  }

  abortPendingLogin() {
    ++this.loginGeneration
    clearTimeout(this.pollTimer)
    this.pollTimer = null
    this.pendingLogin = null
    try {
      this.cancelSignIn()
    } catch {
      // Best-effort cancellation.
    }
  }

  async cancelLogin() {
    this.abortPendingLogin()
    this.onEvent({
      event: "connection.status",
      data: { connected: Boolean(this.vault?.read?.()), loginPending: false },
    })
    return this.status()
  }

  async logout() {
    this.abortPendingLogin()
    ++this.sessionGeneration
    this.syncFlight = null
    this.vault?.clear?.()
    this.clearCache()
    await this.sidecar?.stop?.()
    this.onEvent({
      event: "connection.status",
      data: { connected: false, loginPending: false },
    })
    return { connected: false }
  }

  async syncNow({ force = false } = {}) {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved = this.vault?.read?.()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    const elapsed = this.now() - this.lastSyncAt
    if (!force && this.lastSyncAt > 0 && elapsed < this.syncMinIntervalMs) {
      return { synced: false }
    }
    if (this.syncFlight) return this.syncFlight

    const sessionGen = this.sessionGeneration
    const accountId = saved.accountId
    const run = (async () => {
      const cursor = this.getMeta("sync_cursor")
      const response = await this.sidecar.request("/v1/sync", {
        credentials: { session: saved.session },
        cursor,
        limit: SYNC_BATCH_LIMIT,
      })
      // If logout, re-pairing, or close happened while /v1/sync was in flight,
      // discard the stale payload so signed-out data never repopulates SQLite.
      if (
        this.closed ||
        sessionGen !== this.sessionGeneration ||
        this.vault?.read?.()?.accountId !== accountId
      ) {
        return { synced: false }
      }

      const threads = Array.isArray(response?.threads) ? response.threads : []
      const rawMessages = Array.isArray(response?.messages)
        ? response.messages
        : []
      const nextCursor =
        typeof response?.nextCursor === "string" ? response.nextCursor : cursor

      const insertedMessages = []
      let threadsChanged = false

      const getConv = this.db.prepare(
        "SELECT title, kind, latest_message_at FROM conversations WHERE id = ?",
      )
      const upsertConv = this.db.prepare(`
        INSERT INTO conversations(id, title, kind, latest_message_at)
        VALUES(?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE conversations.title END,
          kind = excluded.kind,
          latest_message_at = CASE
            WHEN excluded.latest_message_at > conversations.latest_message_at
            THEN excluded.latest_message_at
            ELSE conversations.latest_message_at
          END
      `)
      const checkMsg = this.db.prepare("SELECT 1 FROM messages WHERE id = ?")
      const upsertMsg = this.db.prepare(`
        INSERT INTO messages(
          id, conversation_id, content, timestamp, sender_id, sender_name,
          is_from_self, attachments_json, client_action_id
        )
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, NULL)
        ON CONFLICT(id) DO UPDATE SET
          content = excluded.content,
          timestamp = excluded.timestamp,
          sender_id = excluded.sender_id,
          sender_name = excluded.sender_name,
          is_from_self = excluded.is_from_self,
          attachments_json = excluded.attachments_json
      `)

      this.db.exec("BEGIN IMMEDIATE")
      try {
        for (const thread of threads) {
          const tid = String(thread?.threadId || "").trim()
          if (!tid) continue
          const title = String(thread?.threadName || "").trim()
          const kind = thread?.threadKind === "group" ? "group" : "direct"
          const latestAt = normalizeTimestamp(thread?.lastMessageAt)
          const existing = getConv.get(tid)
          upsertConv.run(tid, title, kind, latestAt)
          const effectiveTitle = title || existing?.title || ""
          const effectiveLatest =
            existing && existing.latest_message_at > latestAt
              ? existing.latest_message_at
              : latestAt
          if (
            !existing ||
            existing.title !== effectiveTitle ||
            existing.kind !== kind ||
            existing.latest_message_at !== effectiveLatest
          ) {
            threadsChanged = true
          }
        }

        for (const raw of rawMessages) {
          const normalized = normalizeBridgeMessage(raw)
          if (!normalized) {
            throw new Error(
              "Bridge returned a message without an id, thread, or readable timestamp.",
            )
          }
          const existed = Boolean(checkMsg.get(normalized.id))
          upsertMsg.run(
            normalized.id,
            normalized.channelId,
            normalized.content,
            normalized.timestamp,
            normalized.author.id || "",
            normalized.author.displayName || "Unknown",
            normalized.author.isSelf ? 1 : 0,
            JSON.stringify(normalized.attachments),
          )
          // Ensure a conversation row exists even if threads[] omitted it.
          // Pass empty title when raw.threadName is absent so the CASE guard
          // never overwrites an existing contact/group title with a raw ID.
          const fallbackTitle = String(raw?.threadName || "").trim()
          const fallbackKind = raw?.threadKind === "group" ? "group" : "direct"
          const existingConv = getConv.get(normalized.channelId)
          upsertConv.run(
            normalized.channelId,
            fallbackTitle,
            fallbackKind,
            normalized.timestamp,
          )
          if (!existingConv) threadsChanged = true
          if (!existed) insertedMessages.push(normalized)
        }

        if (nextCursor) this.setMeta("sync_cursor", nextCursor)
        this.setMeta("last_synced_at", new Date(this.now()).toISOString())
        this.db.exec("COMMIT")
      } catch (error) {
        this.db.exec("ROLLBACK")
        throw error
      }

      this.lastSyncAt = this.now()
      if (threadsChanged) {
        this.onEvent({
          event: "directory.changed",
          accountId: saved.accountId,
          data: { accountId: saved.accountId },
        })
      }
      for (const msg of insertedMessages.slice(-20)) {
        this.onEvent({
          event: "message.created",
          accountId: saved.accountId,
          data: { ...msg, accountId: saved.accountId },
        })
      }
      return {
        synced: true,
        threadCount: threads.length,
        messageCount: rawMessages.length,
        nextCursor,
      }
    })()

    this.syncFlight = run
    try {
      return await run
    } finally {
      if (this.syncFlight === run) this.syncFlight = null
    }
  }

  async conversations(expectedAccountId = "") {
    const saved = this.vault?.read?.()
    if (!saved) {
      if (expectedAccountId) {
        throw new Error(
          "This local account changed or is not connected. Refresh before continuing.",
        )
      }
      return []
    }
    if (expectedAccountId && saved.accountId !== expectedAccountId) {
      throw new Error(
        "This local account changed or is not connected. Refresh before continuing.",
      )
    }
    const existingCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM conversations")
      .get().count
    try {
      await this.syncNow({ force: existingCount === 0 })
    } catch (error) {
      if (existingCount === 0) throw error
    }
    const current = this.vault?.read?.()
    if (!current || current.accountId !== saved.accountId) {
      throw new Error(
        "This local account changed or is not connected. Refresh before continuing.",
      )
    }
    const rows = this.db
      .prepare(
        "SELECT id, title, kind, latest_message_at FROM conversations ORDER BY latest_message_at DESC, id ASC LIMIT 200",
      )
      .all()
    return rows.map((row) => ({
      id: row.id,
      accountId: saved.accountId,
      title: row.title || row.id,
      kind: row.kind === "group" ? "group" : "direct",
      latestMessageAt: row.latest_message_at,
    }))
  }

  async messages(conversationId, limit = 80, beforeId = "", expectedAccountId = "") {
    const saved = this.vault?.read?.()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    if (expectedAccountId && saved.accountId !== expectedAccountId) {
      throw new Error(
        "This local account changed or is not connected. Refresh before continuing.",
      )
    }
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)))
    if (!beforeId) {
      const existingCount = this.db
        .prepare("SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ?")
        .get(conversationId).count
      try {
        await this.syncNow({ force: existingCount === 0 })
      } catch (error) {
        if (existingCount === 0) throw error
      }
    }
    const current = this.vault?.read?.()
    if (!current || current.accountId !== saved.accountId) {
      throw new Error(
        "This local account changed or is not connected. Refresh before continuing.",
      )
    }

    let rows
    if (beforeId) {
      const anchor = this.db
        .prepare(
          "SELECT timestamp, id FROM messages WHERE conversation_id = ? AND id = ?",
        )
        .get(conversationId, beforeId)
      if (!anchor) return []
      rows = this.db
        .prepare(
          `SELECT id, conversation_id, content, timestamp, sender_id, sender_name,
                  is_from_self, attachments_json, client_action_id
           FROM messages
           WHERE conversation_id = ?
             AND (timestamp < ? OR (timestamp = ? AND id < ?))
           ORDER BY timestamp DESC, id DESC
           LIMIT ?`,
        )
        .all(conversationId, anchor.timestamp, anchor.timestamp, anchor.id, safeLimit)
    } else {
      rows = this.db
        .prepare(
          `SELECT id, conversation_id, content, timestamp, sender_id, sender_name,
                  is_from_self, attachments_json, client_action_id
           FROM messages
           WHERE conversation_id = ?
           ORDER BY timestamp DESC, id DESC
           LIMIT ?`,
        )
        .all(conversationId, safeLimit)
    }

    return rows.reverse().map((row) => this.rowToLocalMessage(row, saved.accountId))
  }

  rowToLocalMessage(row, accountId) {
    let attachments = []
    try {
      const parsed = JSON.parse(row.attachments_json || "[]")
      if (Array.isArray(parsed)) attachments = parsed
    } catch {
      attachments = []
    }
    return {
      id: row.id,
      ...(accountId ? { accountId } : {}),
      channelId: row.conversation_id,
      content: row.content,
      timestamp: row.timestamp,
      ...(row.client_action_id ? { nonce: row.client_action_id } : {}),
      author: {
        ...(row.sender_id ? { id: row.sender_id } : {}),
        displayName: row.sender_name || (row.is_from_self ? "You" : "Unknown"),
        isSelf: Boolean(row.is_from_self),
      },
      attachments,
    }
  }

  /**
   * Ensures a sealed session exists and the loopback bridge process is healthy
   * before SendClaims records an intent, so guaranteed pre-send failures remain
   * retryable with the same actionId.
   */
  async ensureReadyForSend() {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved = this.vault?.read?.()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    if (typeof this.sidecar?.ensureRunning === "function") {
      await this.sidecar.ensureRunning()
    }
  }

  async send(conversationId, text, actionId) {
    const saved = this.vault?.read?.()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    const sessionGen = this.sessionGeneration
    const accountId = saved.accountId
    const response = await this.sidecar.request("/v1/send", {
      credentials: { session: saved.session },
      threadId: conversationId,
      text,
    })
    if (
      this.closed ||
      sessionGen !== this.sessionGeneration ||
      this.vault?.read?.()?.accountId !== accountId
    ) {
      throw new Error(
        "Local chats connection changed; the send result was discarded.",
      )
    }
    const normalized = normalizeBridgeMessage(response?.message, conversationId)
    if (!normalized) {
      throw new Error(
        "Delivery is uncertain. Check the latest messages before retrying.",
      )
    }
    normalized.author = {
      ...normalized.author,
      displayName: "You",
      isSelf: true,
    }

    this.db.exec("BEGIN IMMEDIATE")
    try {
      this.db
        .prepare(
          `INSERT INTO messages(
            id, conversation_id, content, timestamp, sender_id, sender_name,
            is_from_self, attachments_json, client_action_id
          )
          VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            content = excluded.content,
            timestamp = excluded.timestamp,
            client_action_id = COALESCE(messages.client_action_id, excluded.client_action_id)`,
        )
        .run(
          normalized.id,
          normalized.channelId,
          normalized.content,
          normalized.timestamp,
          normalized.author.id || "",
          normalized.author.displayName || "You",
          1,
          JSON.stringify(normalized.attachments),
          actionId || null,
        )
      this.db
        .prepare(
          `INSERT INTO conversations(id, title, kind, latest_message_at)
           VALUES(?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             latest_message_at = CASE
               WHEN excluded.latest_message_at > conversations.latest_message_at
               THEN excluded.latest_message_at
               ELSE conversations.latest_message_at
             END`,
        )
        .run(
          conversationId,
          String(response?.message?.threadName || conversationId),
          response?.message?.threadKind === "group" ? "group" : "direct",
          normalized.timestamp,
        )
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }

    const result = {
      ...normalized,
      accountId: saved.accountId,
      ...(actionId ? { nonce: actionId } : {}),
    }
    this.onEvent({
      event: "message.created",
      accountId: saved.accountId,
      data: result,
    })
    return result
  }

  async stopSidecar() {
    this.abortPendingLogin()
    await this.sidecar?.stop?.()
  }

  async close() {
    if (this.closed) return
    this.closed = true
    ++this.sessionGeneration
    this.syncFlight = null
    this.abortPendingLogin()
    try {
      await this.sidecar?.close?.()
    } finally {
      try {
        this.db.close()
      } catch {
        // Ignore double-close.
      }
    }
  }
}

module.exports = { GoogleMessagesChannel, deriveAccountId }

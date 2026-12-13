"use strict"

const fs = require("node:fs")
const path = require("node:path")
const crypto = require("node:crypto")
const { DatabaseSync } = require("node:sqlite")
const QRCode = require("qrcode")

const DEFAULT_POLL_INTERVAL_MS = 1800
const DEFAULT_SYNC_MIN_INTERVAL_MS = 5000
const DEFAULT_THREAD_FETCH_MIN_INTERVAL_MS = 5000
const DEFAULT_BACKGROUND_SYNC_INTERVAL_MS = 20_000
const MAX_SYNC_BACKOFF_MS = 5 * 60 * 1000
const MIN_RATE_LIMIT_COOLDOWN_MS = 15_000
const MAX_RATE_LIMIT_COOLDOWN_MS = 60 * 60 * 1000
const PAIRING_TTL_MS = 5 * 60 * 1000
const SYNC_BATCH_LIMIT = 500
const DEFAULT_THREAD_PAGE_LIMIT = 50
const MAX_UPLOAD_ATTACHMENTS = 5
const MAX_UPLOAD_ATTACHMENT_BYTES = 10 * 1024 * 1024
const MAX_UPLOAD_TOTAL_BYTES = 25 * 1024 * 1024
const MEDIA_DOWNLOAD_TIMEOUT_MS = 90_000
const MEDIA_UPLOAD_TIMEOUT_MS = 120_000
const DEFAULT_MAX_MEDIA_CACHE_BYTES = 200 * 1024 * 1024
const DEFAULT_MAX_MEDIA_CACHE_FILES = 500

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

function inferAttachmentContentType(att) {
  if (typeof att?.contentType === "string" && att.contentType.trim()) {
    return att.contentType.trim().split(";")[0].trim().toLowerCase()
  }
  if (att?.type === "image") return "image/*"
  if (att?.type === "video") return "video/*"
  if (att?.type === "audio") return "audio/*"
  return "application/octet-stream"
}

function buildLocalMediaUrl(conversationId, messageId, attachmentId) {
  return `local-media://googlemessages/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/${encodeURIComponent(attachmentId)}`
}

function isConcreteMimeType(value) {
  return (
    typeof value === "string" &&
    value.includes("/") &&
    !value.endsWith("/*") &&
    value.toLowerCase() !== "application/octet-stream"
  )
}

function isSyntheticAttachmentId(id, messageId) {
  if (typeof id !== "string" || !id) return true
  if (messageId && id.startsWith(`${messageId}-att-`)) {
    return /^\d+$/.test(id.slice(`${messageId}-att-`.length))
  }
  return false
}

function normalizedAttachmentFilename(att) {
  const raw =
    typeof att?.filename === "string" && att.filename.trim()
      ? att.filename.trim()
      : typeof att?.name === "string" && att.name.trim()
        ? att.name.trim()
        : ""
  return raw.toLowerCase()
}

function mergePreservedLocalAttachments(existingJson, incomingAttachments, messageId = "") {
  const incoming = Array.isArray(incomingAttachments) ? incomingAttachments : []
  if (!existingJson) return incoming
  let existing = []
  try {
    const parsed = JSON.parse(existingJson)
    if (Array.isArray(parsed)) existing = parsed
  } catch {
    return incoming
  }
  if (existing.length === 0) return incoming
  const hasLocalOnlyBytes = (att) =>
    Boolean(att && (att.localCached === true || (typeof att.inlineData === "string" && att.inlineData)))
  if (incoming.length === 0) {
    return existing.some(hasLocalOnlyBytes) ? existing : incoming
  }
  const usedExisting = new Set()
  const findMatchingExisting = (att) => {
    const attHasRealId = !isSyntheticAttachmentId(att?.id, messageId)
    if (attHasRealId) {
      const idx = existing.findIndex(
        (entry, i) =>
          !usedExisting.has(i) &&
          entry &&
          !isSyntheticAttachmentId(entry.id, messageId) &&
          entry.id === att.id,
      )
      if (idx >= 0) {
        usedExisting.add(idx)
        return existing[idx]
      }
    }
    const attName = normalizedAttachmentFilename(att)
    if (!attName) return null
    const attSize =
      typeof att?.size === "number" && Number.isFinite(att.size) && att.size > 0
        ? Math.trunc(att.size)
        : 0
    const attMediaId = typeof att?.mediaId === "string" ? att.mediaId.trim() : ""
    const idx = existing.findIndex((entry, i) => {
      if (usedExisting.has(i) || !entry) return false
      if (normalizedAttachmentFilename(entry) !== attName) return false
      const entrySize =
        typeof entry.size === "number" && Number.isFinite(entry.size) && entry.size > 0
          ? Math.trunc(entry.size)
          : 0
      if (attSize > 0 && entrySize > 0 && attSize !== entrySize) return false
      const entryMediaId =
        typeof entry.mediaId === "string" ? entry.mediaId.trim() : ""
      if (attMediaId && entryMediaId && attMediaId !== entryMediaId) return false
      return true
    })
    if (idx >= 0) {
      usedExisting.add(idx)
      return existing[idx]
    }
    return null
  }
  return incoming.map((att) => {
    const prev = findMatchingExisting(att)
    if (!prev) return att
    const incomingHasKeys = Boolean(att.mediaId && att.decryptionKey)
    const next = { ...att }
    if (!incomingHasKeys) {
      if (prev.localCached === true && !next.localCached) {
        next.localCached = true
        if (typeof prev.id === "string" && prev.id.trim()) {
          next.id = prev.id.trim()
        }
      }
      if (typeof prev.inlineData === "string" && prev.inlineData && !next.inlineData) {
        next.inlineData = prev.inlineData
      }
    }
    if (!isConcreteMimeType(next.contentType) && isConcreteMimeType(prev.contentType)) {
      next.contentType = prev.contentType
    }
    return next
  })
}

function sanitizeAttachmentsForClient(
  conversationId,
  messageId,
  rawAttachments,
  hasCachedFile = null,
) {
  if (!Array.isArray(rawAttachments)) return []
  return rawAttachments.map((att, idx) => {
    const id =
      typeof att?.id === "string" && att.id.trim()
        ? att.id.trim()
        : `${messageId}-att-${idx}`
    const filename =
      typeof att?.filename === "string" && att.filename
        ? att.filename
        : typeof att?.name === "string" && att.name
          ? att.name
          : "Attachment"
    const contentType = inferAttachmentContentType(att)
    const hasHttpsUrl =
      typeof att?.url === "string" && /^https:\/\//i.test(att.url.trim())
    const localCachedAvailable =
      att?.localCached === true &&
      typeof hasCachedFile === "function" &&
      Boolean(hasCachedFile(id))
    const downloadable = Boolean(
      (typeof att?.mediaId === "string" &&
        att.mediaId &&
        typeof att?.decryptionKey === "string" &&
        att.decryptionKey) ||
        (typeof att?.thumbnailMediaId === "string" &&
          att.thumbnailMediaId &&
          typeof att?.thumbnailDecryptionKey === "string" &&
          att.thumbnailDecryptionKey) ||
        (typeof att?.inlineData === "string" && att.inlineData) ||
        localCachedAvailable,
    )
    const url = hasHttpsUrl
      ? att.url.trim()
      : downloadable
        ? buildLocalMediaUrl(conversationId, messageId, id)
        : ""
    return {
      id,
      filename,
      contentType,
      ...(url ? { url } : {}),
      ...(typeof att?.size === "number" && Number.isFinite(att.size) && att.size > 0
        ? { size: Math.trunc(att.size) }
        : {}),
      ...(typeof att?.width === "number" && Number.isFinite(att.width) && att.width > 0
        ? { width: Math.trunc(att.width) }
        : {}),
      ...(typeof att?.height === "number" && Number.isFinite(att.height) && att.height > 0
        ? { height: Math.trunc(att.height) }
        : {}),
    }
  })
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
  const replyToId = String(raw?.replyToMessageId || raw?.replyToId || "").trim()
  const attachments = Array.isArray(raw?.attachments)
    ? raw.attachments.map((att, idx) => ({
        id: `${id}-att-${idx}`,
        filename: typeof att?.name === "string" && att.name ? att.name : "Attachment",
        contentType: inferAttachmentContentType(att),
        ...(typeof att?.url === "string" && att.url ? { url: att.url } : {}),
        ...(typeof att?.size === "number" && Number.isFinite(att.size) && att.size > 0
          ? { size: Math.trunc(att.size) }
          : {}),
        ...(typeof att?.width === "number" && Number.isFinite(att.width) && att.width > 0
          ? { width: Math.trunc(att.width) }
          : {}),
        ...(typeof att?.height === "number" && Number.isFinite(att.height) && att.height > 0
          ? { height: Math.trunc(att.height) }
          : {}),
        ...(typeof att?.mediaId === "string" && att.mediaId ? { mediaId: att.mediaId } : {}),
        ...(typeof att?.decryptionKey === "string" && att.decryptionKey
          ? { decryptionKey: att.decryptionKey }
          : {}),
        ...(typeof att?.thumbnailMediaId === "string" && att.thumbnailMediaId
          ? { thumbnailMediaId: att.thumbnailMediaId }
          : {}),
        ...(typeof att?.thumbnailDecryptionKey === "string" && att.thumbnailDecryptionKey
          ? { thumbnailDecryptionKey: att.thumbnailDecryptionKey }
          : {}),
        ...(typeof att?.inlineData === "string" && att.inlineData
          ? { inlineData: att.inlineData }
          : {}),
      }))
    : []
  return {
    id,
    channelId,
    content: typeof raw?.text === "string" ? raw.text : "",
    timestamp,
    ...(replyToId ? { replyToId } : {}),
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
    threadFetchMinIntervalMs = DEFAULT_THREAD_FETCH_MIN_INTERVAL_MS,
    backgroundSyncIntervalMs = DEFAULT_BACKGROUND_SYNC_INTERVAL_MS,
    maxMediaCacheBytes = DEFAULT_MAX_MEDIA_CACHE_BYTES,
    maxMediaCacheFiles = DEFAULT_MAX_MEDIA_CACHE_FILES,
    isSessionPersistenceEnabled = () => false,
    getOwnerAccountHash = () => null,
    getAppVersion = () => "",
    now = () => Date.now(),
  }) {
    this.stateDir = stateDir
    this.mediaCacheDir = path.join(stateDir, "gm-media-cache")
    this.maxMediaCacheBytes =
      Number.isFinite(maxMediaCacheBytes) && maxMediaCacheBytes > 0
        ? Math.trunc(maxMediaCacheBytes)
        : DEFAULT_MAX_MEDIA_CACHE_BYTES
    this.maxMediaCacheFiles =
      Number.isFinite(maxMediaCacheFiles) && maxMediaCacheFiles > 0
        ? Math.trunc(maxMediaCacheFiles)
        : DEFAULT_MAX_MEDIA_CACHE_FILES
    this.dbPath = path.join(stateDir, "googlemessages-cache.sqlite")
    this._db = null

    this.sidecar = sidecar
    this.vault = vault
    this.signIn = signIn
    this.cancelSignIn = cancelSignIn
    this.onEvent = onEvent
    this.pollIntervalMs = pollIntervalMs
    this.syncMinIntervalMs = syncMinIntervalMs
    this.threadFetchMinIntervalMs = threadFetchMinIntervalMs
    this.backgroundSyncIntervalMs = backgroundSyncIntervalMs
    this.isSessionPersistenceEnabled =
      typeof isSessionPersistenceEnabled === "function"
        ? isSessionPersistenceEnabled
        : () => Boolean(isSessionPersistenceEnabled)
    this.getOwnerAccountHash =
      typeof getOwnerAccountHash === "function" ? getOwnerAccountHash : () => null
    this.getAppVersion =
      typeof getAppVersion === "function" ? getAppVersion : () => ""
    this.now = now

    this.pendingLogin = null
    this.pairingFailure = ""
    this.sessionInvalidated = null
    this.pollTimer = null
    this.bgSyncTimer = null
    this.loginGeneration = 0
    this.sessionGeneration = 0
    this.syncFlight = null
    this.threadFlights = new Map()
    this.lastSyncAt = 0
    this.rateLimitedUntil = 0
    this.syncBackoffMs = 0
    this.lastSyncError = ""
    this.closed = false
  }

  get db() {
    if (this.closed) throw new Error("Local chats are closing.")
    if (this._db) return this._db
    fs.mkdirSync(this.stateDir, { recursive: true, mode: 0o700 })
    const db = new DatabaseSync(this.dbPath)
    try {
      fs.chmodSync(this.dbPath, 0o600)
    } catch {
      // POSIX mode bits are not enforced on Windows.
    }
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS meta(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS conversations(
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        latest_message_at TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0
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
        client_action_id TEXT,
        reply_to_id TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS thread_sync(
        conversation_id TEXT PRIMARY KEY,
        older_cursor TEXT NOT NULL DEFAULT '',
        exhausted INTEGER NOT NULL DEFAULT 0,
        last_fetched_at INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS media_cache(
        cache_key TEXT PRIMARY KEY,
        content_type TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_gm_conversations_latest
        ON conversations(latest_message_at DESC, id ASC);
      CREATE INDEX IF NOT EXISTS idx_gm_messages_conv_ts
        ON messages(conversation_id, timestamp DESC, id DESC);
      CREATE INDEX IF NOT EXISTS idx_gm_messages_action
        ON messages(conversation_id, client_action_id);
    `)
    const convCols = new Set(
      db
        .prepare("PRAGMA table_info(conversations)")
        .all()
        .map((r) => r.name),
    )
    if (!convCols.has("archived")) {
      db.exec(
        "ALTER TABLE conversations ADD COLUMN archived INTEGER NOT NULL DEFAULT 0",
      )
    }
    const msgCols = new Set(
      db
        .prepare("PRAGMA table_info(messages)")
        .all()
        .map((r) => r.name),
    )
    if (!msgCols.has("reply_to_id")) {
      db.exec(
        "ALTER TABLE messages ADD COLUMN reply_to_id TEXT NOT NULL DEFAULT ''",
      )
    }
    for (const suffix of ["-wal", "-shm"]) {
      try {
        fs.chmodSync(`${this.dbPath}${suffix}`, 0o600)
      } catch {
        // Sidecar files may not exist yet or POSIX mode bits are not enforced on Windows.
      }
    }
    this._db = db
    return db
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
    if (this._db) {
      this._db.exec(
        "DELETE FROM messages; DELETE FROM conversations; DELETE FROM thread_sync; DELETE FROM meta; DELETE FROM media_cache;",
      )
    } else if (fs.existsSync(this.dbPath)) {
      if (this.closed) {
        for (const p of [this.dbPath, `${this.dbPath}-wal`, `${this.dbPath}-shm`]) {
          try {
            fs.rmSync(p, { force: true })
          } catch {
            // Best-effort cleanup of closed SQLite cache files.
          }
        }
      } else {
        this.db.exec(
          "DELETE FROM messages; DELETE FROM conversations; DELETE FROM thread_sync; DELETE FROM meta; DELETE FROM media_cache;",
        )
      }
    }
    try {
      fs.rmSync(this.mediaCacheDir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup of decrypted media cache.
    }
    this.lastSyncAt = 0
    this.rateLimitedUntil = 0
    this.syncBackoffMs = 0
    this.lastSyncError = ""
  }

  readSavedSession() {
    if (!this.vault) return null
    if (this.isSessionPersistenceEnabled()) {
      const expectedOwnerAccountHash = this.getOwnerAccountHash() || undefined
      if (typeof this.vault.inspect === "function") {
        const inspected = this.vault.inspect({ expectedOwnerAccountHash })
        return inspected && inspected.state === "valid" ? inspected.record : null
      }
      if (typeof this.vault.read === "function") {
        return this.vault.read({ expectedOwnerAccountHash }) || null
      }
      return null
    }
    return typeof this.vault.read === "function" ? this.vault.read() || null : null
  }

  isAuthInvalidationError(error) {
    const httpStatus =
      error && typeof error === "object" && typeof error.httpStatus === "number"
        ? error.httpStatus
        : 0
    if (httpStatus === 401) return true
    const code =
      error && typeof error === "object" && typeof error.code === "string"
        ? error.code.trim().toLowerCase()
        : ""
    if (
      [
        "authentication_failed",
        "session_expired",
        "invalid_session",
        "unpaired",
        "not_paired",
      ].includes(code)
    ) {
      return true
    }
    return false
  }

  vaultInvalidDetail(reason) {
    switch (reason) {
      case "keychain_unavailable":
        return "OS keychain encryption is unavailable, so your saved Google Messages session could not be unlocked. Unlock your OS keychain or reconnect Google Messages."
      case "decryption_failed":
        return "Your saved Google Messages session could not be unlocked after this update. Reconnect Google Messages to continue syncing. Other connected chat apps are unaffected."
      case "owner_mismatch":
        return "Your saved Google Messages session belongs to a different Ditto account. Reconnect Google Messages for this account."
      case "io_error":
        return "Your saved Google Messages session file could not be read due to a local file permission or disk error. Check file access or reconnect Google Messages."
      case "unsafe_path":
        return "Refused to read the Google Messages session file because its path is not a regular file. Check the local-channels directory before reconnecting."
      default:
        return "Your saved Google Messages session is no longer valid. Reconnect Google Messages to continue syncing. Other connected chat apps are unaffected."
    }
  }

  recordSyncError(error, sessionGen = undefined) {
    const httpStatus =
      error && typeof error === "object" && typeof error.httpStatus === "number"
        ? error.httpStatus
        : 0
    const retryAfterSeconds =
      error &&
      typeof error === "object" &&
      typeof error.retryAfterSeconds === "number" &&
      Number.isFinite(error.retryAfterSeconds) &&
      error.retryAfterSeconds > 0
        ? error.retryAfterSeconds
        : 0
    const msg = error instanceof Error ? error.message : String(error || "")
    const staleGeneration =
      typeof sessionGen === "number" && sessionGen !== this.sessionGeneration
    if (
      !staleGeneration &&
      this.isSessionPersistenceEnabled() &&
      this.isAuthInvalidationError(error)
    ) {
      const detail =
        "Your Google Messages session expired or was unpaired. Reconnect Google Messages to resume syncing. Other connected chat apps are unaffected."
      const wasInvalidated = Boolean(this.sessionInvalidated)
      this.pairingFailure = ""
      this.sessionInvalidated = {
        reason: "session_expired",
        detail,
      }
      this.stopBackgroundSync()
      this.lastSyncError = detail
      if (!wasInvalidated) {
        this.onEvent({
          event: "connection.status",
          data: {
            connected: false,
            loginPending: false,
            reconnectRequired: true,
            reconnectReason: "session_expired",
            detail,
          },
        })
      }
      return
    }
    const isRateLimit =
      httpStatus === 429 ||
      retryAfterSeconds > 0 ||
      /rate[- ]limit|too many requests|HTTP 429/i.test(msg)
    if (isRateLimit) {
      const cooldownMs = Math.max(
        MIN_RATE_LIMIT_COOLDOWN_MS,
        Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, (retryAfterSeconds || 60) * 1000),
      )
      this.rateLimitedUntil = Math.max(this.rateLimitedUntil, this.now() + cooldownMs)
      this.syncBackoffMs = Math.min(
        MAX_SYNC_BACKOFF_MS,
        Math.max(cooldownMs, this.syncBackoffMs || cooldownMs),
      )
      this.lastSyncError =
        "Google Messages is temporarily rate-limiting requests; retrying shortly."
      return
    }
    this.syncBackoffMs = Math.min(
      MAX_SYNC_BACKOFF_MS,
      Math.max(15_000, (this.syncBackoffMs || 10_000) * 2),
    )
    this.lastSyncError = msg.slice(0, 200)
  }

  clearSyncError() {
    this.rateLimitedUntil = 0
    this.syncBackoffMs = 0
    this.lastSyncError = ""
    this.sessionInvalidated = null
  }

  stopBackgroundSync() {
    if (this.bgSyncTimer) {
      clearTimeout(this.bgSyncTimer)
      this.bgSyncTimer = null
    }
  }

  ensureBackgroundSyncScheduled(savedSession) {
    if (
      this.closed ||
      this.bgSyncTimer ||
      (this.isSessionPersistenceEnabled() && this.sessionInvalidated) ||
      !this.backgroundSyncIntervalMs ||
      this.backgroundSyncIntervalMs <= 0
    ) {
      return
    }
    const saved =
      savedSession !== undefined ? savedSession : this.readSavedSession()
    if (!saved) return
    const rateLimitDelay = Math.max(0, this.rateLimitedUntil - this.now())
    const delay = Math.max(
      this.backgroundSyncIntervalMs,
      this.syncBackoffMs || 0,
      rateLimitDelay,
    )
    const sessionGen = this.sessionGeneration
    this.bgSyncTimer = setTimeout(() => {
      this.bgSyncTimer = null
      if (this.closed || sessionGen !== this.sessionGeneration) return
      if (!this.readSavedSession()) return
      // Yield to any active P0 tap-to-fetch request so user-opened threads win bandwidth.
      if (this.threadFlights.size > 0) {
        this.ensureBackgroundSyncScheduled()
        return
      }
      const hasConversations = Boolean(
        this.db.prepare("SELECT 1 FROM conversations LIMIT 1").get(),
      )
      void this.syncNow({ mode: hasConversations ? "live" : "catalog" })
        .catch(() => {})
        .finally(() => {
          if (!this.closed && sessionGen === this.sessionGeneration) {
            this.ensureBackgroundSyncScheduled()
          }
        })
    }, delay)
    if (typeof this.bgSyncTimer.unref === "function") this.bgSyncTimer.unref()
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

    const persistenceEnabled = this.isSessionPersistenceEnabled()
    const expectedOwnerAccountHash = persistenceEnabled
      ? this.getOwnerAccountHash() || undefined
      : undefined
    const inspection =
      persistenceEnabled && typeof this.vault?.inspect === "function"
        ? this.vault.inspect({ expectedOwnerAccountHash })
        : null

    const vaultAvailable =
      typeof this.vault?.available !== "function" || this.vault.available()
    const bridgeConfigured = this.isConfigured() && vaultAvailable

    if (persistenceEnabled && this.sessionInvalidated) {
      const staleRecord =
        inspection && inspection.state === "valid"
          ? inspection.record
          : this.readSavedSession() || null
      return {
        connected: false,
        configured: bridgeConfigured,
        loginPending: false,
        reconnectRequired: true,
        reconnectReason: this.sessionInvalidated.reason,
        ...(staleRecord
          ? {
              user: {
                id: staleRecord.accountId,
                displayName: staleRecord.displayName,
              },
            }
          : {}),
        detail: this.pairingFailure || this.sessionInvalidated.detail,
      }
    }

    if (persistenceEnabled && inspection && inspection.state === "invalid") {
      return {
        connected: false,
        configured:
          bridgeConfigured &&
          inspection.reason !== "keychain_unavailable" &&
          inspection.reason !== "unsafe_path",
        loginPending: false,
        reconnectRequired: inspection.reason !== "unsafe_path",
        reconnectReason: inspection.reason,
        ...(inspection.accountId || inspection.displayName
          ? {
              user: {
                ...(inspection.accountId ? { id: inspection.accountId } : {}),
                ...(inspection.displayName
                  ? { displayName: inspection.displayName }
                  : {}),
              },
            }
          : {}),
        detail: this.vaultInvalidDetail(inspection.reason),
      }
    }

    const saved =
      inspection && inspection.state === "valid"
        ? inspection.record
        : inspection &&
            (inspection.state === "absent" || inspection.state === "empty")
          ? null
          : this.readSavedSession() || null
    if (saved) {
      const rateLimited = this.rateLimitedUntil > this.now()
      return {
        connected: true,
        configured: true,
        loginPending: false,
        user: {
          id: saved.accountId,
          displayName: saved.displayName,
        },
        detail: rateLimited
          ? "Connected locally (temporarily rate-limited; retrying shortly)."
          : "Connected locally on this computer.",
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
      detail: this.pairingFailure ||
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
        this.pairingFailure = error?.code === "pairing_failed" ? error.message : ""
        this.onEvent({
          event: "login.failed",
          data: { message: this.pairingFailure || "Google Messages sign-in failed." },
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
      this.pairingFailure = "Pairing expired. Sign in again."
      this.onEvent({
        event: "login.failed",
        data: { message: this.pairingFailure },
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
        error?.code === "pairing_failed" ||
        (httpStatus >= 400 && httpStatus < 500 && httpStatus !== 429)
      const nextErrors = (this.pendingLogin.consecutivePollErrors || 0) + 1
      if (!isTerminal && nextErrors <= 10 && this.now() < this.pendingLogin.expiresAt) {
        this.pendingLogin.consecutivePollErrors = nextErrors
        this.schedulePairingPoll(generation, flowID, method)
        return
      }
      this.pendingLogin = null
      this.pairingFailure = error?.code === "pairing_failed"
        ? error.message
        : "Couldn’t confirm pairing. Check Google Messages on your phone before signing in again."
      this.onEvent({
        event: "login.failed",
        data: { message: this.pairingFailure },
      })
    }
  }

  async completePairing(session, displayName) {
    const accountId = deriveAccountId(displayName, session)
    // Save the new sealed session first so a keychain write failure never
    // wipes an existing local cache.
    const record = {
      accountId,
      displayName: String(displayName || "Android phone").trim(),
      session,
    }
    if (this.isSessionPersistenceEnabled()) {
      const ownerAccountHash = this.getOwnerAccountHash() || undefined
      const appVersion = this.getAppVersion() || undefined
      this.vault.save(record, {
        ...(ownerAccountHash ? { ownerAccountHash } : {}),
        ...(appVersion ? { appVersion } : {}),
      })
    } else {
      this.vault.save(record)
    }
    this.sessionInvalidated = null
    ++this.sessionGeneration
    this.stopBackgroundSync()
    this.syncFlight = null
    this.threadFlights.clear()
    this.clearCache()
    this.setMeta("account_id", accountId)
    this.pendingLogin = null
    clearTimeout(this.pollTimer)
    this.pollTimer = null
    try {
      await this.syncNow({ force: true, mode: "catalog" })
    } catch {
      // Initial sync may be retried on conversation list load if phone is temporarily asleep.
    }
    this.ensureBackgroundSyncScheduled()
    this.onEvent({
      event: "login.completed",
      accountId,
      data: { connected: true, accountId, displayName },
    })
  }

  abortPendingLogin() {
    this.pairingFailure = ""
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
    const status = await this.status()
    this.onEvent({
      event: "connection.status",
      data: status,
    })
    return status
  }

  async logout() {
    this.abortPendingLogin()
    this.stopBackgroundSync()
    this.sessionInvalidated = null
    ++this.sessionGeneration
    this.syncFlight = null
    this.threadFlights.clear()
    this.vault?.clear?.()
    this.clearCache()
    await this.sidecar?.stop?.()
    this.onEvent({
      event: "connection.status",
      data: { connected: false, loginPending: false },
    })
    return { connected: false }
  }

  async syncNow({ force = false, mode = "", savedSession } = {}) {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved =
      savedSession !== undefined ? savedSession : this.readSavedSession()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    if (!force && this.rateLimitedUntil > this.now()) {
      return { synced: false, rateLimited: true }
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
      let response
      try {
        try {
          response = await this.sidecar.request("/v1/sync", {
            credentials: { session: saved.session },
            cursor,
            limit: SYNC_BATCH_LIMIT,
            ...(mode ? { mode } : {}),
          })
        } catch (firstError) {
          if (this.closed || sessionGen !== this.sessionGeneration) {
            return { synced: false }
          }
          // Fall back cleanly only when talking to an older bridge that rejects `mode`.
          const errMsg = String(firstError?.message || "").toLowerCase()
          if (
            mode &&
            (firstError?.httpStatus === 400 || firstError?.httpStatus === 422) &&
            errMsg.includes("mode")
          ) {
            response = await this.sidecar.request("/v1/sync", {
              credentials: { session: saved.session },
              cursor,
              limit: SYNC_BATCH_LIMIT,
            })
          } else {
            throw firstError
          }
        }
      } catch (error) {
        this.recordSyncError(error, sessionGen)
        throw error
      }
      // If logout, re-pairing, or close happened while /v1/sync was in flight,
      // discard the stale payload so signed-out data never repopulates SQLite.
      if (
        this.closed ||
        sessionGen !== this.sessionGeneration ||
        this.readSavedSession()?.accountId !== accountId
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
      const syncedChannelsNeedingRefresh = new Set()
      let threadsChanged = false

      const getConv = this.db.prepare(
        "SELECT title, kind, latest_message_at, archived FROM conversations WHERE id = ?",
      )
      const upsertConv = this.db.prepare(`
        INSERT INTO conversations(id, title, kind, latest_message_at, archived)
        VALUES(?, ?, ?, ?, COALESCE(?, 0))
        ON CONFLICT(id) DO UPDATE SET
          title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE conversations.title END,
          kind = excluded.kind,
          latest_message_at = CASE
            WHEN excluded.latest_message_at > conversations.latest_message_at
            THEN excluded.latest_message_at
            ELSE conversations.latest_message_at
          END,
          archived = CASE WHEN ? IS NOT NULL THEN ? ELSE conversations.archived END
      `)
      const checkMsg = this.db.prepare(
        `SELECT content, timestamp, sender_id, sender_name, is_from_self, attachments_json, reply_to_id
         FROM messages WHERE id = ?`,
      )
      const upsertMsg = this.db.prepare(`
        INSERT INTO messages(
          id, conversation_id, content, timestamp, sender_id, sender_name,
          is_from_self, attachments_json, client_action_id, reply_to_id
        )
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
        ON CONFLICT(id) DO UPDATE SET
          content = excluded.content,
          timestamp = excluded.timestamp,
          sender_id = excluded.sender_id,
          sender_name = excluded.sender_name,
          is_from_self = excluded.is_from_self,
          attachments_json = excluded.attachments_json,
          reply_to_id = CASE WHEN excluded.reply_to_id <> '' THEN excluded.reply_to_id ELSE messages.reply_to_id END
      `)

      this.db.exec("BEGIN IMMEDIATE")
      try {
        for (const thread of threads) {
          const tid = String(thread?.threadId || "").trim()
          if (!tid) continue
          const title = String(thread?.threadName || "").trim()
          const kind = thread?.threadKind === "group" ? "group" : "direct"
          const latestAt = normalizeTimestamp(thread?.lastMessageAt)
          const archivedVal =
            typeof thread?.archived === "boolean" ? (thread.archived ? 1 : 0) : null
          const existing = getConv.get(tid)
          upsertConv.run(tid, title, kind, latestAt, archivedVal, archivedVal, archivedVal)
          const effectiveTitle = title || existing?.title || ""
          const effectiveLatest =
            existing && existing.latest_message_at > latestAt
              ? existing.latest_message_at
              : latestAt
          const effectiveArchived =
            archivedVal !== null ? archivedVal : existing ? existing.archived : 0
          if (
            !existing ||
            existing.title !== effectiveTitle ||
            existing.kind !== kind ||
            existing.latest_message_at !== effectiveLatest ||
            existing.archived !== effectiveArchived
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
          const existingMsg = checkMsg.get(normalized.id)
          const existed = Boolean(existingMsg)
          const mergedAttachments = mergePreservedLocalAttachments(
            existingMsg?.attachments_json,
            normalized.attachments,
            normalized.id,
          )
          normalized.attachments = mergedAttachments
          const serializedAttachments = JSON.stringify(mergedAttachments)
          const nextSenderId = normalized.author.id || ""
          const nextSenderName = normalized.author.displayName || "Unknown"
          const nextIsFromSelf = normalized.author.isSelf ? 1 : 0
          const nextReplyToId = normalized.replyToId || ""
          if (existed) {
            const effectiveReplyToId = nextReplyToId || existingMsg.reply_to_id || ""
            if (
              existingMsg.content !== normalized.content ||
              existingMsg.timestamp !== normalized.timestamp ||
              existingMsg.sender_id !== nextSenderId ||
              existingMsg.sender_name !== nextSenderName ||
              existingMsg.is_from_self !== nextIsFromSelf ||
              existingMsg.attachments_json !== serializedAttachments ||
              (existingMsg.reply_to_id || "") !== effectiveReplyToId
            ) {
              syncedChannelsNeedingRefresh.add(normalized.channelId)
            }
          }
          upsertMsg.run(
            normalized.id,
            normalized.channelId,
            normalized.content,
            normalized.timestamp,
            nextSenderId,
            nextSenderName,
            nextIsFromSelf,
            serializedAttachments,
            nextReplyToId,
          )
          // Ensure a conversation row exists even if threads[] omitted it.
          // Pass empty title when raw.threadName is absent so the CASE guard
          // never overwrites an existing contact/group title with a raw ID.
          const fallbackTitle = String(raw?.threadName || "").trim()
          const fallbackKind = raw?.threadKind === "group" ? "group" : "direct"
          const fallbackArchived =
            typeof raw?.threadArchived === "boolean" ? (raw.threadArchived ? 1 : 0) : null
          const existingConv = getConv.get(normalized.channelId)
          upsertConv.run(
            normalized.channelId,
            fallbackTitle,
            fallbackKind,
            normalized.timestamp,
            fallbackArchived,
            fallbackArchived,
            fallbackArchived,
          )
          if (
            !existingConv ||
            (fallbackTitle && !existingConv.title) ||
            normalized.timestamp > existingConv.latest_message_at ||
            (fallbackArchived !== null && existingConv.archived !== fallbackArchived)
          ) {
            threadsChanged = true
          }
          if (!existed) {
            insertedMessages.push(
              this.sanitizeMessageForClient(normalized, saved.accountId),
            )
          }
        }

        if (nextCursor) this.setMeta("sync_cursor", nextCursor)
        this.setMeta("last_synced_at", new Date(this.now()).toISOString())
        this.db.exec("COMMIT")
      } catch (error) {
        this.db.exec("ROLLBACK")
        throw error
      }

      this.lastSyncAt = this.now()
      this.clearSyncError()
      if (threadsChanged) {
        this.onEvent({
          event: "directory.changed",
          accountId: saved.accountId,
          data: { accountId: saved.accountId },
        })
      }
      if (insertedMessages.length > 20) {
        for (const omitted of insertedMessages.slice(0, -20)) {
          syncedChannelsNeedingRefresh.add(omitted.channelId)
        }
      }
      for (const msg of insertedMessages.slice(-20)) {
        this.onEvent({
          event: "message.created",
          accountId: saved.accountId,
          data: { ...msg, accountId: saved.accountId },
        })
      }
      for (const channelId of syncedChannelsNeedingRefresh) {
        this.onEvent({
          event: "channel.synced",
          accountId: saved.accountId,
          data: { channelId, accountId: saved.accountId },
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

  async fetchThreadMessages(
    conversationId,
    {
      cursor = "",
      limit = DEFAULT_THREAD_PAGE_LIMIT,
      force = false,
      savedSession,
    } = {},
  ) {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved =
      savedSession !== undefined ? savedSession : this.readSavedSession()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    if (this.rateLimitedUntil > this.now()) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((this.rateLimitedUntil - this.now()) / 1000),
      )
      if (cursor) {
        const err = new Error(
          `Google Messages is temporarily rate-limiting requests. Retry in ${retryAfterSeconds}s.`,
        )
        err.httpStatus = 429
        err.retryAfterSeconds = retryAfterSeconds
        throw err
      }
      return { fetched: false, rateLimited: true, retryAfterSeconds }
    }
    const existingSync = this.db
      .prepare(
        "SELECT older_cursor, exhausted, last_fetched_at FROM thread_sync WHERE conversation_id = ?",
      )
      .get(conversationId)
    if (
      !cursor &&
      !force &&
      existingSync &&
      existingSync.last_fetched_at > 0 &&
      this.now() - existingSync.last_fetched_at < this.threadFetchMinIntervalMs
    ) {
      return { fetched: false }
    }

    const flightKey = `${conversationId}\0${cursor}`
    if (this.threadFlights.has(flightKey)) {
      return this.threadFlights.get(flightKey)
    }

    const sessionGen = this.sessionGeneration
    const accountId = saved.accountId
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)))
    const run = (async () => {
      let response
      try {
        response = await this.sidecar.request("/v1/thread-messages", {
          credentials: { session: saved.session },
          threadId: conversationId,
          ...(cursor ? { cursor } : {}),
          limit: safeLimit,
        })
      } catch (error) {
        // Older v0.1.0 sidecar or test stub without /v1/thread-messages: fall back cleanly.
        if (error?.httpStatus === 404) {
          if (!cursor) {
            return this.syncNow({ force })
          }
          return { fetched: false, unsupported: true }
        }
        this.recordSyncError(error, sessionGen)
        throw error
      }

      if (
        this.closed ||
        sessionGen !== this.sessionGeneration ||
        this.readSavedSession()?.accountId !== accountId
      ) {
        return { fetched: false }
      }

      const rawMessages = Array.isArray(response?.messages)
        ? response.messages
        : []
      const thread =
        response?.thread && typeof response.thread === "object"
          ? response.thread
          : null
      const nextCursor =
        typeof response?.nextCursor === "string" ? response.nextCursor : ""
      const hasMore = response?.hasMore === true && Boolean(nextCursor)

      const insertedMessages = []
      let updatedExistingMessages = false
      let backfilledOlder = false
      let threadSyncChanged = false
      let threadsChanged = false

      const getConv = this.db.prepare(
        "SELECT title, kind, latest_message_at, archived FROM conversations WHERE id = ?",
      )
      const upsertConv = this.db.prepare(`
        INSERT INTO conversations(id, title, kind, latest_message_at, archived)
        VALUES(?, ?, ?, ?, COALESCE(?, 0))
        ON CONFLICT(id) DO UPDATE SET
          title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE conversations.title END,
          kind = excluded.kind,
          latest_message_at = CASE
            WHEN excluded.latest_message_at > conversations.latest_message_at
            THEN excluded.latest_message_at
            ELSE conversations.latest_message_at
          END,
          archived = CASE WHEN ? IS NOT NULL THEN ? ELSE conversations.archived END
      `)
      const checkMsg = this.db.prepare(
        `SELECT content, timestamp, sender_id, sender_name, is_from_self, attachments_json, reply_to_id
         FROM messages WHERE id = ?`,
      )
      const upsertMsg = this.db.prepare(`
        INSERT INTO messages(
          id, conversation_id, content, timestamp, sender_id, sender_name,
          is_from_self, attachments_json, client_action_id, reply_to_id
        )
        VALUES(?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
        ON CONFLICT(id) DO UPDATE SET
          content = excluded.content,
          timestamp = excluded.timestamp,
          sender_id = excluded.sender_id,
          sender_name = excluded.sender_name,
          is_from_self = excluded.is_from_self,
          attachments_json = excluded.attachments_json,
          reply_to_id = CASE WHEN excluded.reply_to_id <> '' THEN excluded.reply_to_id ELSE messages.reply_to_id END
      `)
      const getThreadSync = this.db.prepare(
        "SELECT older_cursor, exhausted, last_fetched_at FROM thread_sync WHERE conversation_id = ?",
      )
      const upsertThreadSync = this.db.prepare(`
        INSERT INTO thread_sync(conversation_id, older_cursor, exhausted, last_fetched_at)
        VALUES(?, ?, ?, ?)
        ON CONFLICT(conversation_id) DO UPDATE SET
          older_cursor = excluded.older_cursor,
          exhausted = excluded.exhausted,
          last_fetched_at = excluded.last_fetched_at
      `)

      this.db.exec("BEGIN IMMEDIATE")
      try {
        const prevMinTs =
          this.db
            .prepare(
              "SELECT MIN(timestamp) AS min_ts FROM messages WHERE conversation_id = ?",
            )
            .get(conversationId)?.min_ts || ""
        if (thread) {
          const tid = String(thread.threadId || conversationId).trim()
          const title = String(thread.threadName || "").trim()
          const kind = thread.threadKind === "group" ? "group" : "direct"
          const latestAt = normalizeTimestamp(thread.lastMessageAt)
          const archivedVal =
            typeof thread.archived === "boolean" ? (thread.archived ? 1 : 0) : null
          const existing = getConv.get(tid)
          upsertConv.run(tid, title, kind, latestAt, archivedVal, archivedVal, archivedVal)
          const effectiveTitle = title || existing?.title || ""
          const effectiveLatest =
            existing && existing.latest_message_at > latestAt
              ? existing.latest_message_at
              : latestAt
          const effectiveArchived =
            archivedVal !== null ? archivedVal : existing ? existing.archived : 0
          if (
            !existing ||
            existing.title !== effectiveTitle ||
            existing.kind !== kind ||
            existing.latest_message_at !== effectiveLatest ||
            existing.archived !== effectiveArchived
          ) {
            threadsChanged = true
          }
        }

        for (const raw of rawMessages) {
          const normalized = normalizeBridgeMessage(raw, conversationId)
          if (!normalized) {
            throw new Error(
              "Bridge returned a message without an id, thread, or readable timestamp.",
            )
          }
          const existingMsg = checkMsg.get(normalized.id)
          const existed = Boolean(existingMsg)
          const mergedAttachments = mergePreservedLocalAttachments(
            existingMsg?.attachments_json,
            normalized.attachments,
            normalized.id,
          )
          normalized.attachments = mergedAttachments
          const serializedAttachments = JSON.stringify(mergedAttachments)
          const nextSenderId = normalized.author.id || ""
          const nextSenderName = normalized.author.displayName || "Unknown"
          const nextIsFromSelf = normalized.author.isSelf ? 1 : 0
          const nextReplyToId = normalized.replyToId || ""
          if (existed) {
            const effectiveReplyToId = nextReplyToId || existingMsg.reply_to_id || ""
            if (
              existingMsg.content !== normalized.content ||
              existingMsg.timestamp !== normalized.timestamp ||
              existingMsg.sender_id !== nextSenderId ||
              existingMsg.sender_name !== nextSenderName ||
              existingMsg.is_from_self !== nextIsFromSelf ||
              existingMsg.attachments_json !== serializedAttachments ||
              (existingMsg.reply_to_id || "") !== effectiveReplyToId
            ) {
              updatedExistingMessages = true
            }
          } else if (prevMinTs && normalized.timestamp <= prevMinTs) {
            backfilledOlder = true
          }
          upsertMsg.run(
            normalized.id,
            normalized.channelId,
            normalized.content,
            normalized.timestamp,
            nextSenderId,
            nextSenderName,
            nextIsFromSelf,
            serializedAttachments,
            nextReplyToId,
          )
          const fallbackTitle = String(raw?.threadName || "").trim()
          const fallbackKind = raw?.threadKind === "group" ? "group" : "direct"
          const fallbackArchived =
            typeof raw?.threadArchived === "boolean" ? (raw.threadArchived ? 1 : 0) : null
          const existingConv = getConv.get(normalized.channelId)
          upsertConv.run(
            normalized.channelId,
            fallbackTitle,
            fallbackKind,
            normalized.timestamp,
            fallbackArchived,
            fallbackArchived,
            fallbackArchived,
          )
          if (
            !existingConv ||
            (fallbackTitle && !existingConv.title) ||
            normalized.timestamp > existingConv.latest_message_at ||
            (fallbackArchived !== null && existingConv.archived !== fallbackArchived)
          ) {
            threadsChanged = true
          }
          if (!existed) {
            insertedMessages.push(
              this.sanitizeMessageForClient(normalized, saved.accountId),
            )
          }
        }

        const nowMs = this.now()
        const priorSync = getThreadSync.get(conversationId)
        const prevHasMore = Boolean(
          priorSync && !priorSync.exhausted && priorSync.older_cursor,
        )
        let nextOlderCursor
        let nextExhausted
        if (cursor) {
          // Explicit older-page fetch advances the stored pagination cursor.
          nextOlderCursor = hasMore ? nextCursor : ""
          nextExhausted = hasMore ? 0 : 1
        } else if (!priorSync || !priorSync.older_cursor) {
          // Initialize or recover pagination cursor when no scroll-up cursor is stored,
          // without clobbering an already-advanced scroll-up cursor on later refreshes.
          nextOlderCursor = hasMore ? nextCursor : ""
          nextExhausted = hasMore ? 0 : 1
        } else {
          nextOlderCursor = priorSync.older_cursor
          nextExhausted = priorSync.exhausted
        }
        const nextHasMore = Boolean(!nextExhausted && nextOlderCursor)
        if (prevHasMore !== nextHasMore) {
          threadSyncChanged = true
        }
        upsertThreadSync.run(conversationId, nextOlderCursor, nextExhausted, nowMs)

        this.db.exec("COMMIT")
      } catch (error) {
        this.db.exec("ROLLBACK")
        throw error
      }

      this.clearSyncError()
      if (threadsChanged) {
        this.onEvent({
          event: "directory.changed",
          accountId: saved.accountId,
          data: { accountId: saved.accountId },
        })
      }
      if (!cursor) {
        for (const msg of insertedMessages.slice(-20)) {
          this.onEvent({
            event: "message.created",
            accountId: saved.accountId,
            data: { ...msg, accountId: saved.accountId },
          })
        }
        if (
          insertedMessages.length > 20 ||
          updatedExistingMessages ||
          backfilledOlder ||
          threadSyncChanged
        ) {
          this.onEvent({
            event: "channel.synced",
            accountId: saved.accountId,
            data: {
              channelId: conversationId,
              accountId: saved.accountId,
            },
          })
        }
      }
      return {
        fetched: true,
        messageCount: rawMessages.length,
        hasMore,
        nextCursor,
      }
    })()

    this.threadFlights.set(flightKey, run)
    try {
      return await run
    } finally {
      if (this.threadFlights.get(flightKey) === run) {
        this.threadFlights.delete(flightKey)
      }
    }
  }

  async conversations(expectedAccountId = "") {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved = this.readSavedSession()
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
    this.ensureBackgroundSyncScheduled(saved)
    const existingCount = this.db
      .prepare("SELECT COUNT(*) AS count FROM conversations")
      .get().count
    if (existingCount > 0) {
      // Serve locally synced conversations immediately and refresh in the background
      // so opening Ditto Desktop never blocks on sidecar startup or network sync.
      void this.syncNow({
        force: false,
        mode: "live",
        savedSession: saved,
      }).catch(() => {})
    } else {
      await this.syncNow({
        force: true,
        mode: "catalog",
        savedSession: saved,
      })
      const current = this.readSavedSession()
      if (!current || current.accountId !== saved.accountId) {
        throw new Error(
          "This local account changed or is not connected. Refresh before continuing.",
        )
      }
    }
    const rows = this.db
      .prepare(
        "SELECT id, title, kind, latest_message_at, archived FROM conversations ORDER BY latest_message_at DESC, id ASC LIMIT 200",
      )
      .all()
    return rows.map((row) => ({
      id: row.id,
      accountId: saved.accountId,
      title: row.title || row.id,
      kind: row.kind === "group" ? "group" : "direct",
      latestMessageAt: row.latest_message_at,
      archived: Boolean(row.archived),
    }))
  }

  async messages(conversationId, limit = 80, beforeId = "", expectedAccountId = "") {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved = this.readSavedSession()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    if (expectedAccountId && saved.accountId !== expectedAccountId) {
      throw new Error(
        "This local account changed or is not connected. Refresh before continuing.",
      )
    }
    this.ensureBackgroundSyncScheduled(saved)
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)))
    let awaitedSync = false
    if (!beforeId) {
      const existingCount = this.db
        .prepare("SELECT COUNT(*) AS count FROM messages WHERE conversation_id = ?")
        .get(conversationId).count
      if (existingCount > 0) {
        // Serve locally synced messages immediately and refresh in the background
        // so opening a cached conversation never blocks on sidecar or network RTT.
        void this.fetchThreadMessages(conversationId, {
          limit: Math.max(DEFAULT_THREAD_PAGE_LIMIT, Math.min(100, safeLimit)),
          force: false,
          savedSession: saved,
        }).catch(() => {})
      } else {
        awaitedSync = true
        const fetchResult = await this.fetchThreadMessages(conversationId, {
          limit: Math.max(DEFAULT_THREAD_PAGE_LIMIT, Math.min(100, safeLimit)),
          force: true,
          savedSession: saved,
        })
        if (fetchResult?.rateLimited) {
          const err = new Error(
            `Google Messages is temporarily rate-limiting requests. Retry in ${fetchResult.retryAfterSeconds || 60}s.`,
          )
          err.httpStatus = 429
          err.retryAfterSeconds = fetchResult.retryAfterSeconds || 60
          throw err
        }
      }
    }
    if (awaitedSync) {
      const current = this.readSavedSession()
      if (!current || current.accountId !== saved.accountId) {
        throw new Error(
          "This local account changed or is not connected. Refresh before continuing.",
        )
      }
    }

    const queryOlder = (anchor) =>
      this.db
        .prepare(
          `SELECT id, conversation_id, content, timestamp, sender_id, sender_name,
                  is_from_self, attachments_json, client_action_id, reply_to_id
           FROM messages
           WHERE conversation_id = ?
             AND (timestamp < ? OR (timestamp = ? AND id < ?))
           ORDER BY timestamp DESC, id DESC
           LIMIT ?`,
        )
        .all(conversationId, anchor.timestamp, anchor.timestamp, anchor.id, safeLimit)

    let rows
    if (beforeId) {
      const anchor = this.db
        .prepare(
          "SELECT timestamp, id FROM messages WHERE conversation_id = ? AND id = ?",
        )
        .get(conversationId, beforeId)
      if (!anchor) {
        const missingSync = this.db
          .prepare(
            "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
          )
          .get(conversationId)
        if (missingSync && !missingSync.exhausted && missingSync.older_cursor) {
          throw new Error(
            "Could not locate message anchor for pagination; refresh and try again.",
          )
        }
        return []
      }
      rows = queryOlder(anchor)
      const maxPagesWithRows = 4
      const maxEmptyPages = 10
      let pagesFetched = 0
      while (
        rows.length < safeLimit &&
        pagesFetched < (rows.length === 0 ? maxEmptyPages : maxPagesWithRows)
      ) {
        const threadSync = this.db
          .prepare(
            "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
          )
          .get(conversationId)
        if (!threadSync || threadSync.exhausted || !threadSync.older_cursor) {
          break
        }
        const cursorBefore = threadSync.older_cursor
        try {
          const res = await this.fetchThreadMessages(conversationId, {
            cursor: cursorBefore,
            limit: Math.min(100, safeLimit),
            force: true,
          })
          const after = this.readSavedSession()
          if (!after || after.accountId !== saved.accountId) {
            throw new Error(
              "This local account changed or is not connected. Refresh before continuing.",
            )
          }
          pagesFetched += 1
          rows = queryOlder(anchor)
          if (!res?.fetched) {
            break
          }
          const updatedSync = this.db
            .prepare(
              "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
            )
            .get(conversationId)
          if (
            !updatedSync ||
            updatedSync.exhausted ||
            !updatedSync.older_cursor ||
            updatedSync.older_cursor === cursorBefore
          ) {
            break
          }
        } catch (error) {
          const after = this.readSavedSession()
          if (
            !after ||
            after.accountId !== saved.accountId ||
            (error instanceof Error &&
              error.message.includes("local account changed"))
          ) {
            throw new Error(
              "This local account changed or is not connected. Refresh before continuing.",
            )
          }
          // Rethrow when no cached older rows exist so callers do not treat a
          // transient failure or 429 as end-of-history.
          if (rows.length === 0) {
            throw error
          }
          break
        }
      }
      if (rows.length === 0 && pagesFetched >= maxEmptyPages) {
        const remainingSync = this.db
          .prepare(
            "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
          )
          .get(conversationId)
        if (remainingSync && !remainingSync.exhausted && remainingSync.older_cursor) {
          throw new Error(
            "Still scanning older Google Messages history; scroll up again to continue.",
          )
        }
      }
    } else {
      const queryLatest = () =>
        this.db
          .prepare(
            `SELECT id, conversation_id, content, timestamp, sender_id, sender_name,
                    is_from_self, attachments_json, client_action_id, reply_to_id
             FROM messages
             WHERE conversation_id = ?
             ORDER BY timestamp DESC, id DESC
             LIMIT ?`,
          )
          .all(conversationId, safeLimit)
      rows = queryLatest()
      if (safeLimit > 100 && rows.length < safeLimit) {
        const maxExtraPages = 2
        for (let page = 0; page < maxExtraPages && rows.length < safeLimit; page += 1) {
          const threadSync = this.db
            .prepare(
              "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
            )
            .get(conversationId)
          if (!threadSync || threadSync.exhausted || !threadSync.older_cursor) {
            break
          }
          const cursorBefore = threadSync.older_cursor
          try {
            const res = await this.fetchThreadMessages(conversationId, {
              cursor: cursorBefore,
              limit: Math.min(100, safeLimit - rows.length),
              force: true,
            })
            const after = this.readSavedSession()
            if (!after || after.accountId !== saved.accountId) {
              throw new Error(
                "This local account changed or is not connected. Refresh before continuing.",
              )
            }
            rows = queryLatest()
            if (!res?.fetched) break
            const updatedSync = this.db
              .prepare(
                "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
              )
              .get(conversationId)
            if (
              !updatedSync ||
              updatedSync.exhausted ||
              !updatedSync.older_cursor ||
              updatedSync.older_cursor === cursorBefore
            ) {
              break
            }
          } catch (error) {
            const after = this.readSavedSession()
            if (
              !after ||
              after.accountId !== saved.accountId ||
              (error instanceof Error &&
                error.message.includes("local account changed"))
            ) {
              throw new Error(
                "This local account changed or is not connected. Refresh before continuing.",
              )
            }
            break
          }
        }
      }
    }

    const mapped = rows
      .reverse()
      .map((row) => this.rowToLocalMessage(row, saved.accountId))
    if (mapped.length > 0) {
      const oldest = mapped[0]
      const hasOlderCached = Boolean(
        this.db
          .prepare(
            `SELECT 1 FROM messages
             WHERE conversation_id = ?
               AND (timestamp < ? OR (timestamp = ? AND id < ?))
             LIMIT 1`,
          )
          .get(conversationId, oldest.timestamp, oldest.timestamp, oldest.id),
      )
      const threadSync = this.db
        .prepare(
          "SELECT older_cursor, exhausted FROM thread_sync WHERE conversation_id = ?",
        )
        .get(conversationId)
      oldest.hasMoreOlder =
        hasOlderCached ||
        Boolean(threadSync && !threadSync.exhausted && threadSync.older_cursor)
    }
    return mapped
  }

  sanitizeMessageForClient(message, accountId) {
    return {
      id: message.id,
      ...(accountId ? { accountId } : {}),
      channelId: message.channelId,
      content: message.content,
      timestamp: message.timestamp,
      ...(message.replyToId ? { replyToId: message.replyToId } : {}),
      ...(message.nonce ? { nonce: message.nonce } : {}),
      author: message.author,
      attachments: sanitizeAttachmentsForClient(
        message.channelId,
        message.id,
        message.attachments,
        accountId
          ? (attId) =>
              fs.existsSync(
                this.mediaCachePath(accountId, message.channelId, message.id, attId),
              )
          : null,
      ),
    }
  }

  rowToLocalMessage(row, accountId) {
    let rawAttachments = []
    try {
      const parsed = JSON.parse(row.attachments_json || "[]")
      if (Array.isArray(parsed)) rawAttachments = parsed
    } catch {
      rawAttachments = []
    }
    return {
      id: row.id,
      ...(accountId ? { accountId } : {}),
      channelId: row.conversation_id,
      content: row.content,
      timestamp: row.timestamp,
      ...(row.reply_to_id ? { replyToId: row.reply_to_id } : {}),
      ...(row.client_action_id ? { nonce: row.client_action_id } : {}),
      author: {
        ...(row.sender_id ? { id: row.sender_id } : {}),
        displayName: row.sender_name || (row.is_from_self ? "You" : "Unknown"),
        isSelf: Boolean(row.is_from_self),
      },
      attachments: sanitizeAttachmentsForClient(
        row.conversation_id,
        row.id,
        rawAttachments,
        accountId
          ? (attId) =>
              fs.existsSync(
                this.mediaCachePath(accountId, row.conversation_id, row.id, attId),
              )
          : null,
      ),
    }
  }

  mediaCachePath(accountId, conversationId, messageId, attachmentId) {
    const hash = crypto
      .createHash("sha256")
      .update(`${accountId}\0${conversationId}\0${messageId}\0${attachmentId}`)
      .digest("hex")
    return path.join(this.mediaCacheDir, hash)
  }

  writeMediaCache(cachePath, buf, contentType = "") {
    if (!buf || buf.byteLength === 0 || buf.byteLength > this.maxMediaCacheBytes) {
      return false
    }
    try {
      fs.mkdirSync(this.mediaCacheDir, { recursive: true, mode: 0o700 })
      fs.writeFileSync(cachePath, buf, { mode: 0o600 })
      const cacheKey = path.basename(cachePath)
      if (isConcreteMimeType(contentType)) {
        try {
          this.db
            .prepare(
              `INSERT INTO media_cache(cache_key, content_type) VALUES(?, ?)
               ON CONFLICT(cache_key) DO UPDATE SET content_type = excluded.content_type`,
            )
            .run(cacheKey, contentType.split(";")[0].trim().toLowerCase())
        } catch {
          // Metadata write failure must not block viewing media.
        }
      }
      this.pruneMediaCache(cachePath)
      return true
    } catch {
      // Cache write failures must not block viewing media.
      return false
    }
  }

  readCachedMediaContentType(cachePath) {
    try {
      const row = this.db
        .prepare("SELECT content_type FROM media_cache WHERE cache_key = ?")
        .get(path.basename(cachePath))
      return row && isConcreteMimeType(row.content_type) ? row.content_type : ""
    } catch {
      return ""
    }
  }

  pruneMediaCache(keepPath = "") {
    try {
      const keepName = keepPath ? path.basename(keepPath) : ""
      const names = fs.readdirSync(this.mediaCacheDir)
      const entries = []
      let totalBytes = 0
      for (const name of names) {
        const fullPath = path.join(this.mediaCacheDir, name)
        try {
          const st = fs.statSync(fullPath)
          if (!st.isFile()) continue
          totalBytes += st.size
          entries.push({ name, fullPath, size: st.size, mtimeMs: st.mtimeMs })
        } catch {
          // Ignore racing deletes.
        }
      }
      if (
        totalBytes <= this.maxMediaCacheBytes &&
        entries.length <= this.maxMediaCacheFiles
      ) {
        return
      }
      entries.sort((a, b) => a.mtimeMs - b.mtimeMs)
      let remainingFiles = entries.length
      for (const entry of entries) {
        if (
          totalBytes <= this.maxMediaCacheBytes &&
          remainingFiles <= this.maxMediaCacheFiles
        ) {
          break
        }
        if (keepName && entry.name === keepName) continue
        try {
          fs.unlinkSync(entry.fullPath)
          totalBytes -= entry.size
          remainingFiles -= 1
          try {
            this.db
              .prepare("DELETE FROM media_cache WHERE cache_key = ?")
              .run(entry.name)
          } catch {
            // Best-effort metadata cleanup.
          }
        } catch {
          // Ignore racing deletes.
        }
      }
    } catch {
      // Cache eviction failures must not block viewing media.
    }
  }

  async fetchAttachment(conversationId, messageId, attachmentId, expectedAccountId = "") {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved = this.readSavedSession()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    if (expectedAccountId && saved.accountId !== expectedAccountId) {
      throw new Error(
        "This local account changed or is not connected. Refresh before continuing.",
      )
    }
    const row = this.db
      .prepare(
        "SELECT attachments_json FROM messages WHERE conversation_id = ? AND id = ?",
      )
      .get(conversationId, messageId)
    if (!row) {
      throw new Error("Attachment message was not found in local cache.")
    }
    let parsed = []
    try {
      const raw = JSON.parse(row.attachments_json || "[]")
      if (Array.isArray(raw)) parsed = raw
    } catch {
      parsed = []
    }
    const att = parsed.find((entry) => entry && entry.id === attachmentId)
    if (!att) {
      throw new Error("Attachment was not found on this message.")
    }
    const filename =
      typeof att.filename === "string" && att.filename ? att.filename : "Attachment"
    const fallbackContentType = inferAttachmentContentType(att)
    const cachePath = this.mediaCachePath(
      saved.accountId,
      conversationId,
      messageId,
      attachmentId,
    )
    try {
      if (fs.existsSync(cachePath)) {
        const cached = fs.readFileSync(cachePath)
        if (cached.byteLength > 0) {
          try {
            const now = new Date()
            fs.utimesSync(cachePath, now, now)
          } catch {
            // Touching mtime is best-effort for LRU ordering.
          }
          return {
            bytes: new Uint8Array(cached),
            contentType:
              this.readCachedMediaContentType(cachePath) || fallbackContentType,
            filename,
          }
        }
      }
    } catch {
      // Ignore corrupt/unreadable cache entry and re-fetch.
    }
    if (typeof att.inlineData === "string" && att.inlineData) {
      const decoded = Buffer.from(att.inlineData, "base64")
      if (decoded.byteLength > 0) {
        this.writeMediaCache(cachePath, decoded)
        return {
          bytes: new Uint8Array(decoded),
          contentType: fallbackContentType,
          filename,
        }
      }
    }
    if (typeof this.sidecar?.requestBinary !== "function") {
      throw new Error(
        "Update Ditto Desktop to download encrypted Google Messages attachments.",
      )
    }
    const downloadWithKeys = async (mediaId, decryptionKey, cacheResult = true) => {
      const result = await this.sidecar.requestBinary(
        "/v1/media/download",
        {
          credentials: { session: saved.session },
          mediaId,
          decryptionKey,
          ...(fallbackContentType && !fallbackContentType.endsWith("/*")
            ? { contentType: fallbackContentType }
            : {}),
        },
        { timeoutMs: MEDIA_DOWNLOAD_TIMEOUT_MS },
      )
      if (!result || !result.bytes || result.bytes.byteLength === 0) {
        throw new Error("Downloaded attachment was empty.")
      }
      const buf = Buffer.isBuffer(result.bytes)
        ? result.bytes
        : Buffer.from(result.bytes)
      const resolvedContentType = result.contentType || fallbackContentType
      if (cacheResult) this.writeMediaCache(cachePath, buf, resolvedContentType)
      return {
        bytes: new Uint8Array(buf),
        contentType: resolvedContentType,
        filename,
      }
    }
    if (att.mediaId && att.decryptionKey) {
      try {
        return await downloadWithKeys(att.mediaId, att.decryptionKey, true)
      } catch (primaryErr) {
        if (att.thumbnailMediaId && att.thumbnailDecryptionKey) {
          return downloadWithKeys(
            att.thumbnailMediaId,
            att.thumbnailDecryptionKey,
            false,
          )
        }
        throw primaryErr
      }
    }
    if (att.thumbnailMediaId && att.thumbnailDecryptionKey) {
      return downloadWithKeys(
        att.thumbnailMediaId,
        att.thumbnailDecryptionKey,
        false,
      )
    }
    throw new Error("Attachment media is not downloadable on this computer.")
  }

  /**
   * Ensures a sealed session exists and the loopback bridge process is healthy
   * before SendClaims records an intent, so guaranteed pre-send failures remain
   * retryable with the same actionId.
   */
  async ensureReadyForSend(expectedAccountId) {
    if (this.closed) throw new Error("Local chats are closing.")
    const saved = this.readSavedSession()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    const generation = this.sessionGeneration
    if (typeof this.sidecar?.ensureRunning === "function") {
      await this.sidecar.ensureRunning()
    }
    if (
      this.closed ||
      this.sessionInvalidated ||
      generation !== this.sessionGeneration ||
      (expectedAccountId && saved.accountId !== expectedAccountId) ||
      this.readSavedSession()?.accountId !== saved.accountId
    ) {
      throw new Error("This local account changed or is not connected. Refresh before continuing.")
    }
  }

  async send(conversationId, text, actionId, options = {}) {
    const saved = this.readSavedSession()
    if (!saved) {
      throw new Error("No connected Google Messages account. Sign in first.")
    }
    const rawItems = Array.isArray(options?.attachments) ? options.attachments : []
    const encodedAttachments = []
    const uploadBuffers = []
    let totalUploadBytes = 0
    if (rawItems.length > MAX_UPLOAD_ATTACHMENTS) {
      throw new Error(
        `Google Messages supports at most ${MAX_UPLOAD_ATTACHMENTS} attachments per message.`,
      )
    }
    for (let i = 0; i < rawItems.length; i += 1) {
      const item = rawItems[i]
      let buf
      if (item && typeof item.path === "string" && item.path) {
        buf = fs.readFileSync(item.path)
      } else if (item && item.bytes) {
        buf = Buffer.isBuffer(item.bytes) ? item.bytes : Buffer.from(item.bytes)
      } else {
        throw new Error("Attachment data is invalid.")
      }
      if (buf.byteLength === 0) {
        throw new Error("Attachment is empty.")
      }
      if (buf.byteLength > MAX_UPLOAD_ATTACHMENT_BYTES) {
        throw new Error("Attachment exceeds the 10 MB Google Messages upload limit.")
      }
      totalUploadBytes += buf.byteLength
      if (totalUploadBytes > MAX_UPLOAD_TOTAL_BYTES) {
        throw new Error("Attachments exceed the 25 MB Google Messages upload limit.")
      }
      const name =
        typeof item.filename === "string" && item.filename
          ? item.filename
          : typeof item.name === "string" && item.name
            ? item.name
            : `attachment-${i + 1}`
      const contentType =
        typeof item.contentType === "string" && item.contentType
          ? item.contentType
          : "application/octet-stream"
      uploadBuffers.push(buf)
      encodedAttachments.push({
        name,
        contentType,
        data: buf.toString("base64"),
      })
    }
    const sessionGen = this.sessionGeneration
    const accountId = saved.accountId
    const payload = {
      credentials: { session: saved.session },
      threadId: conversationId,
      text,
      ...(encodedAttachments.length > 0 ? { attachments: encodedAttachments } : {}),
    }
    let response
    try {
      response =
        encodedAttachments.length > 0
          ? await this.sidecar.request("/v1/send", payload, {
              timeoutMs: MEDIA_UPLOAD_TIMEOUT_MS,
            })
          : await this.sidecar.request("/v1/send", payload)
    } catch (error) {
      if (
        this.isSessionPersistenceEnabled() &&
        this.isAuthInvalidationError(error)
      ) {
        this.recordSyncError(error, sessionGen)
      }
      throw error
    }
    if (
      this.closed ||
      sessionGen !== this.sessionGeneration ||
      this.readSavedSession()?.accountId !== accountId
    ) {
      throw new Error(
        "Local chats connection changed; the send result was discarded.",
      )
    }
    // The bridge returns a self-authored echo after the phone accepts the
    // send. Unlike sync rows, receipts cannot inherit the requested thread
    // or author. Never promote queued work to a confirmed SendClaims row.
    const receipt = response?.message
    const statuses = [response, receipt]
    if (statuses.some((row) => row?.queued === true || row?.status === "queued")) {
      throw new Error("Google Messages queued the message. Delivery is uncertain. Check the chat before retrying.")
    }
    const normalized = normalizeBridgeMessage(receipt)
    if (
      !normalized ||
      typeof receipt.messageId !== "string" ||
      !receipt.messageId.trim() ||
      receipt.threadId !== conversationId ||
      !normalized.author.isSelf ||
      normalized.content !== text ||
      statuses.some((row) =>
        row.sent === false || row.error ||
        (row.status != null && !["sent", "success", "confirmed"].includes(row.status))
      )
    ) {
      throw new Error(
        "Delivery is uncertain. Check the latest messages before retrying.",
      )
    }
    normalized.author.displayName = "You"
    // Preserve sent attachment bytes locally when the bridge echo lacks media keys
    // so newly sent files (including 2-10 MiB uploads) remain immediately viewable.
    if (encodedAttachments.length > 0) {
      const retainKeylessAttachment = (baseAtt, idx) => {
        const enc = encodedAttachments[idx]
        const buf = uploadBuffers[idx]
        if (!enc || !buf) return baseAtt
        const hasKeys = Boolean(
          baseAtt.mediaId &&
            baseAtt.decryptionKey,
        )
        if (hasKeys || baseAtt.inlineData) return baseAtt
        const id =
          typeof baseAtt.id === "string" && baseAtt.id.trim()
            ? baseAtt.id.trim()
            : `${normalized.id}-att-${idx}`
        const cached = this.writeMediaCache(
          this.mediaCachePath(saved.accountId, normalized.channelId, normalized.id, id),
          buf,
          enc.contentType,
        )
        return {
          ...baseAtt,
          id,
          ...(!isConcreteMimeType(baseAtt.contentType) &&
          isConcreteMimeType(enc.contentType)
            ? { contentType: enc.contentType }
            : {}),
          ...(cached ? { localCached: true } : {}),
          ...(buf.byteLength <= 2 * 1024 * 1024 ? { inlineData: enc.data } : {}),
        }
      }
      if (normalized.attachments.length === 0) {
        normalized.attachments = encodedAttachments.map((enc, idx) =>
          retainKeylessAttachment(
            {
              id: `${normalized.id}-att-${idx}`,
              filename: enc.name,
              contentType: enc.contentType,
              size: uploadBuffers[idx].byteLength,
            },
            idx,
          ),
        )
      } else {
        normalized.attachments = normalized.attachments.map((att, idx) =>
          retainKeylessAttachment(att, idx),
        )
      }
    }

    this.db.exec("BEGIN IMMEDIATE")
    try {
      this.db
        .prepare(
          `INSERT INTO messages(
            id, conversation_id, content, timestamp, sender_id, sender_name,
            is_from_self, attachments_json, client_action_id, reply_to_id
          )
          VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            content = excluded.content,
            timestamp = excluded.timestamp,
            attachments_json = excluded.attachments_json,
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
          normalized.replyToId || "",
        )
      this.db
        .prepare(
          `INSERT INTO conversations(id, title, kind, latest_message_at, archived)
           VALUES(?, ?, ?, ?, 0)
           ON CONFLICT(id) DO UPDATE SET
             title = CASE WHEN excluded.title <> '' THEN excluded.title ELSE conversations.title END,
             latest_message_at = CASE
               WHEN excluded.latest_message_at > conversations.latest_message_at
               THEN excluded.latest_message_at
               ELSE conversations.latest_message_at
             END`,
        )
        .run(
          conversationId,
          String(response?.message?.threadName || "").trim(),
          response?.message?.threadKind === "group" ? "group" : "direct",
          normalized.timestamp,
        )
      this.db.exec("COMMIT")
    } catch (error) {
      this.db.exec("ROLLBACK")
      throw error
    }

    const result = this.sanitizeMessageForClient(
      {
        ...normalized,
        ...(actionId ? { nonce: actionId } : {}),
      },
      saved.accountId,
    )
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
    this.stopBackgroundSync()
    ++this.sessionGeneration
    this.syncFlight = null
    this.threadFlights.clear()
    this.abortPendingLogin()
    try {
      await this.sidecar?.close?.()
    } finally {
      try {
        this._db?.close()
      } catch {
        // Ignore double-close.
      } finally {
        this._db = null
      }
    }
  }
}

module.exports = { GoogleMessagesChannel, deriveAccountId }

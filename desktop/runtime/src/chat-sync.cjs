const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { normalizeAccounts, resolveTargetAccount } = require("./account-mux.cjs");
const {
  formatDiscordMessageForCloud,
  hasPersistableDiscordContent,
} = require("./discord-format.cjs");

const CONSENT_VERSION = "2026-10-desktop-chat-v1";
const ACCOUNT_CONSENT_VERSION = "2026-11-desktop-chat-account-v1";
const DEFAULT_SYNC_ERROR =
  "Cloud sync is waiting. Your local chats and queued page are safe. Retry when the service is available.";
const MAX_TEXT_BYTES = 32 * 1024;
const MAX_THREAD_NAME_BYTES = 1024;
const MAX_SENDER_NAME_BYTES = 1024;
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_NAME_BYTES = 256;
const MAX_ATTACHMENT_URL_BYTES = 2048;
const MAX_CATALOG_CHUNK = 200;
const MAX_AUTO_SYNC_CHATS = 25;
const MAX_PRIORITY_CHATS = 40;
const DISCORD_SYNC_PAGE_SIZE = 50;
const GOOGLE_MESSAGES_SYNC_PAGE_SIZE = 100;
const ACTIVE_CHAT_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const CATALOG_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const CHAT_COOLDOWN_MS = 5 * 60 * 1000;
const PRIORITY_CHAT_COOLDOWN_MS = 15 * 1000;
const BLOCKED_STATUS_BACKOFF_MS = 5 * 60 * 1000;
const MIN_RATE_LIMIT_BACKOFF_MS = 2 * 60 * 1000;
const MAX_RATE_LIMIT_BACKOFF_MS = 30 * 60 * 1000;
const INITIAL_ERROR_BACKOFF_MS = 30 * 1000;
const MAX_ERROR_BACKOFF_MS = 5 * 60 * 1000;
const DEFAULT_LEASE_TTL_SECONDS = 300;
const MAX_LEASE_CANDIDATES = 100;
const LEASE_UNSUPPORTED_RETRY_MS = 10 * 60 * 1000;
const VALID_DEVICE_CLASSES = new Set(["desktop", "mobile"]);
const VALID_POWER_STATES = new Set(["unknown", "ac", "charging", "battery", "battery_saver"]);
const VALID_NETWORK_TYPES = new Set(["unknown", "ethernet", "wifi", "cellular", "metered"]);
const SUPPORTED_THREAD_KINDS = new Set(["dm", "group", "group-dm", "channel", "supergroup"]);

function classifyProviderFailure(errorOrDetail) {
  const raw =
    errorOrDetail instanceof Error
      ? errorOrDetail.message
      : typeof errorOrDetail === "string"
        ? errorOrDetail
        : "";
  const httpStatus =
    errorOrDetail && typeof errorOrDetail === "object" && typeof errorOrDetail.httpStatus === "number"
      ? errorOrDetail.httpStatus
      : 0;
  const code =
    errorOrDetail && typeof errorOrDetail === "object" && typeof errorOrDetail.code === "string"
      ? errorOrDetail.code.toLowerCase()
      : "";
  if (
    httpStatus === 429 ||
    code === "rate_limited" ||
    /HTTP 429|Cloudflare 1015|error code:\s*1015|rate[- ]limit|too many requests/i.test(raw)
  ) {
    return "rate_limited";
  }
  if (
    code === "captcha_required" ||
    /captcha[_ -]?required|CAPTCHA to finish/i.test(raw)
  ) {
    return "captcha_required";
  }
  if (
    httpStatus === 401 ||
    code === "authentication_failed" ||
    /HTTP 401|401:\s*Unauthorized|authentication_failed|session expired/i.test(raw)
  ) {
    return "authentication_failed";
  }
  return "";
}

function parseProviderRetryAfterMs(errorOrDetail) {
  if (
    errorOrDetail &&
    typeof errorOrDetail === "object" &&
    typeof errorOrDetail.retryAfterSeconds === "number" &&
    Number.isFinite(errorOrDetail.retryAfterSeconds) &&
    errorOrDetail.retryAfterSeconds > 0
  ) {
    return Math.max(
      MIN_RATE_LIMIT_BACKOFF_MS,
      Math.min(MAX_RATE_LIMIT_BACKOFF_MS, errorOrDetail.retryAfterSeconds * 1000),
    );
  }
  const raw =
    errorOrDetail instanceof Error
      ? errorOrDetail.message
      : typeof errorOrDetail === "string"
        ? errorOrDetail
        : "";
  const match = raw.match(/retry after\s*~?(\d+)\s*([hms])/i);
  if (match) {
    const amount = Number(match[1]);
    const unit = match[2].toLowerCase();
    const mult = unit === "h" ? 3600_000 : unit === "m" ? 60_000 : 1000;
    if (Number.isFinite(amount) && amount > 0) {
      return Math.max(
        MIN_RATE_LIMIT_BACKOFF_MS,
        Math.min(MAX_RATE_LIMIT_BACKOFF_MS, amount * mult),
      );
    }
  }
  return MIN_RATE_LIMIT_BACKOFF_MS;
}

const digest = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const allowed = (provider) => provider === "discord" || provider === "googlemessages";
const isAccountSyncProvider = (provider) =>
  provider === "discord" || provider === "googlemessages";

function utf8Truncate(value, maxBytes) {
  const str = typeof value === "string" ? value : "";
  if (Buffer.byteLength(str, "utf8") <= maxBytes) return str;
  let end = str.length;
  while (end > 0 && Buffer.byteLength(str.slice(0, end), "utf8") > maxBytes) {
    end -= Math.max(1, Math.ceil((Buffer.byteLength(str.slice(0, end), "utf8") - maxBytes) / 4));
  }
  // Avoid cutting inside a UTF-16 surrogate pair.
  if (end > 0) {
    const code = str.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  }
  return str.slice(0, end);
}

function normalizeThreadKind(kind) {
  if (kind === "direct") return "dm";
  if (SUPPORTED_THREAD_KINDS.has(kind)) return kind;
  // Discord threads ("thread") and news/announcement channels ("announcement")
  // map to "channel" so sync works across both current and older backends.
  return "channel";
}

function isSafeHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl || Buffer.byteLength(rawUrl, "utf8") > MAX_ATTACHMENT_URL_BYTES)
    return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function sanitizeFailureReason(reason) {
  if (typeof reason !== "string") return "";
  const cleaned = reason.replace(/[\x00-\x1f\x7f]+/g, " ").trim();
  return cleaned ? cleaned.slice(0, 280) : "";
}

function inferSyncAttachmentType(contentType, filename) {
  const major =
    typeof contentType === "string"
      ? contentType.split(";")[0].trim().toLowerCase().split("/")[0]
      : "";
  if (major === "image" || major === "audio" || major === "video") return major;
  const ext = typeof filename === "string" ? path.extname(filename).toLowerCase() : "";
  if ([".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".bmp"].includes(ext)) return "image";
  if ([".mp4", ".mov", ".webm", ".m4v", ".ogv", ".mkv"].includes(ext)) return "video";
  if ([".mp3", ".wav", ".ogg", ".oga", ".opus", ".m4a", ".flac", ".aac"].includes(ext)) return "audio";
  return "file";
}

function normalizedMessage(conversation, message, provider = "") {
  if (!message.id || !Number.isFinite(Date.parse(message.timestamp)))
    throw new Error("A local message has no stable identity or timestamp.");
  let text = typeof message.content === "string" ? message.content : "";
  let attachments;
  if (provider === "discord") {
    const formatted = formatDiscordMessageForCloud(message, { strictAttachmentUrls: true });
    text = formatted.text;
    attachments = formatted.attachments;
  } else {
    const rawAttachments = Array.isArray(message.attachments) ? message.attachments : [];
    if (rawAttachments.length > MAX_ATTACHMENTS)
      throw new Error("This conversation has a message with more attachments than cloud sync supports.");
    const allowLocalEncryptedMedia = provider === "googlemessages";
    attachments = rawAttachments.map((a) => {
      const rawUrl = typeof a.url === "string" ? a.url.trim() : "";
      const rawProxyUrl = typeof a.proxyUrl === "string" ? a.proxyUrl.trim() : "";
      const isLocalGoogleMedia =
        allowLocalEncryptedMedia && rawUrl.startsWith("local-media://googlemessages/");
      const url = isSafeHttpsUrl(rawUrl)
        ? rawUrl
        : isSafeHttpsUrl(rawProxyUrl)
          ? rawProxyUrl
          : isLocalGoogleMedia
            ? ""
            : rawUrl || rawProxyUrl || "";
      const contentType = typeof a.contentType === "string" ? a.contentType.trim().slice(0, 128) : "";
      const proxyUrl = isSafeHttpsUrl(rawProxyUrl) ? rawProxyUrl : "";
      return {
        type: inferSyncAttachmentType(contentType, a.filename),
        name: utf8Truncate(a.filename || "Attachment", MAX_ATTACHMENT_NAME_BYTES) || "Attachment",
        url,
        ...(typeof a.id === "string" && a.id ? { sourceId: utf8Truncate(a.id, 256) } : {}),
        ...(contentType ? { contentType } : {}),
        ...(proxyUrl ? { proxyUrl } : {}),
        ...(typeof a.size === "number" && Number.isFinite(a.size) && a.size > 0
          ? { size: Math.trunc(a.size) }
          : {}),
        ...(typeof a.width === "number" && Number.isFinite(a.width) && a.width > 0
          ? { width: Math.trunc(a.width) }
          : {}),
        ...(typeof a.height === "number" && Number.isFinite(a.height) && a.height > 0
          ? { height: Math.trunc(a.height) }
          : {}),
        ...(typeof a.durationSecs === "number" && Number.isFinite(a.durationSecs) && a.durationSecs > 0
          ? { durationSecs: a.durationSecs }
          : {}),
      };
    });
    if (
      attachments.some((a) =>
        a.url ? !isSafeHttpsUrl(a.url) : !allowLocalEncryptedMedia,
      )
    )
      throw new Error("This conversation has an attachment that cannot yet sync securely.");
  }
  if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES)
    throw new Error("This conversation has a message that exceeds the cloud sync size limit.");
  const editedMs = message.editedAt ? Date.parse(message.editedAt) : Number.NaN;
  const handle = typeof message.author?.handle === "string" ? message.author.handle : "";
  const handleRunes = handle ? [...handle].length : 0;
  const avatarUrl = isSafeHttpsUrl(message.author?.avatarUrl) ? message.author.avatarUrl : "";
  const reactions = (Array.isArray(message.reactions) ? message.reactions : [])
    .filter((r) => r && Number.isFinite(Number(r.count)) && Number(r.count) > 0)
    .slice(0, 30)
    .map((r) => ({
      emoji: typeof r.emoji === "string" ? r.emoji.slice(0, 64) : "",
      ...(typeof r.customEmojiId === "string" && r.customEmojiId
        ? { customEmojiId: r.customEmojiId.slice(0, 128) }
        : {}),
      count: Math.trunc(Number(r.count)),
      byMe: Boolean(r.byMe),
    }));
  return {
    threadId: conversation.id,
    threadName: utf8Truncate(conversation.title || "", MAX_THREAD_NAME_BYTES),
    threadKind: normalizeThreadKind(conversation.kind),
    messageId: String(message.id),
    timestamp: new Date(message.timestamp).toISOString(),
    ...(Number.isFinite(editedMs) ? { editedAt: new Date(editedMs).toISOString() } : {}),
    text,
    senderId: message.author?.id || "",
    senderName: utf8Truncate(message.author?.displayName || "", MAX_SENDER_NAME_BYTES),
    // The Discord username people type ("@someone"); display names are not
    // unique. Omitted when unknown or longer than the backend accepts.
    ...(handleRunes > 0 && handleRunes <= 64 ? { senderHandle: handle } : {}),
    ...(avatarUrl ? { senderAvatarUrl: avatarUrl } : {}),
    isFromSelf: message.author?.isSelf === true,
    ...(message.replyToId ? { replyToMessageId: String(message.replyToId) } : {}),
    attachments,
    ...(reactions.length > 0 ? { reactions } : {}),
  };
}

function normalizedCatalogItem(conv) {
  if (!conv || typeof conv.id !== "string" || !conv.id.trim()) return null;
  const latestMs = conv.latestMessageAt ? Date.parse(conv.latestMessageAt) : Number.NaN;
  const handle = typeof conv.handle === "string" ? conv.handle.trim() : "";
  const handleRunes = handle ? [...handle].length : 0;
  return {
    threadId: conv.id.trim(),
    threadName: utf8Truncate(conv.title || "", MAX_THREAD_NAME_BYTES),
    threadKind: normalizeThreadKind(conv.kind),
    ...(typeof conv.guildId === "string" && conv.guildId.trim()
      ? { guildId: utf8Truncate(conv.guildId.trim(), 128) }
      : {}),
    ...(typeof conv.guildName === "string" && conv.guildName.trim()
      ? { guildName: utf8Truncate(conv.guildName.trim(), 256) }
      : {}),
    ...(isSafeHttpsUrl(conv.guildAvatarUrl) ? { guildAvatarUrl: conv.guildAvatarUrl } : {}),
    ...(typeof conv.guildPosition === "number" && Number.isFinite(conv.guildPosition)
      ? { guildPosition: Math.trunc(conv.guildPosition) }
      : {}),
    ...(typeof conv.categoryId === "string" && conv.categoryId.trim()
      ? { categoryId: utf8Truncate(conv.categoryId.trim(), 128) }
      : {}),
    ...(typeof conv.categoryName === "string" && conv.categoryName.trim()
      ? { categoryName: utf8Truncate(conv.categoryName.trim(), 256) }
      : {}),
    ...(typeof conv.categoryPosition === "number" && Number.isFinite(conv.categoryPosition)
      ? { categoryPosition: Math.trunc(conv.categoryPosition) }
      : {}),
    ...(typeof conv.parentId === "string" && conv.parentId.trim()
      ? { parentId: utf8Truncate(conv.parentId.trim(), 128) }
      : {}),
    ...(typeof conv.parentName === "string" && conv.parentName.trim()
      ? { parentName: utf8Truncate(conv.parentName.trim(), 256) }
      : {}),
    ...(typeof conv.position === "number" && Number.isFinite(conv.position)
      ? { position: Math.trunc(conv.position) }
      : {}),
    ...(typeof conv.topic === "string" && conv.topic.trim()
      ? { topic: utf8Truncate(conv.topic.trim(), 1024) }
      : {}),
    ...(handleRunes > 0 && handleRunes <= 64 ? { handle } : {}),
    ...(isSafeHttpsUrl(conv.avatarUrl) ? { avatarUrl: conv.avatarUrl } : {}),
    ...(typeof conv.archived === "boolean" ? { archived: conv.archived } : {}),
    ...(Number.isFinite(latestMs) && latestMs > 0
      ? { latestMessageAt: new Date(latestMs).toISOString() }
      : {}),
  };
}

function hydrateSourceShape(source) {
  if (!source || typeof source !== "object") return source;
  if (!Array.isArray(source.chats)) source.chats = [];
  if (typeof source.next !== "number" || !Number.isFinite(source.next)) source.next = 0;
  if (isAccountSyncProvider(source.provider)) {
    if (!source.syncMode) {
      // Preserve legacy per-chat opt-in consent instead of silently promoting
      // an existing source to account-wide uploads; newly created account-sync
      // sources explicitly set syncMode="account".
      source.syncMode = "chat";
    }
    if (
      source.syncMode === "account" &&
      source.accountEnabled === true &&
      source.consentVersion !== ACCOUNT_CONSENT_VERSION
    ) {
      // Downgrade any persisted account-mode row that lacks an explicit
      // account-scope consent receipt so it cannot upload without fresh consent.
      source.accountEnabled = false;
    }
    if (typeof source.accountEnabled !== "boolean") {
      source.accountEnabled = false;
    }
    if (!Array.isArray(source.excludedChatIds)) source.excludedChatIds = [];
    if (!Array.isArray(source.priorityChatIds)) source.priorityChatIds = [];
    if (!Array.isArray(source.catalogQueue)) source.catalogQueue = [];
    if (typeof source.catalogDigest !== "string") source.catalogDigest = "";
    if (typeof source.catalogCount !== "number") source.catalogCount = 0;
    if (typeof source.handle !== "string") source.handle = "";
    if (!source.leaseState || typeof source.leaseState !== "object") source.leaseState = null;
    if (typeof source.leaseUnsupportedUntil !== "number" || !Number.isFinite(source.leaseUnsupportedUntil)) {
      source.leaseUnsupportedUntil = 0;
    }
  } else {
    source.syncMode = "chat";
  }
  return source;
}

function sourceIsActive(source) {
  if (!source) return false;
  if (source.syncMode === "account") return source.accountEnabled !== false;
  return Array.isArray(source.chats) && source.chats.some((c) => c.enabled);
}

// The queue contains selected chat data, never provider credentials or Ditto tokens.
// A page and its exact checkpoint survive restart until the server acknowledges it.
class DesktopChatSync {
  constructor(directory, channels, options = {}) {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const file = path.join(directory, "chat-sync.sqlite");
    this.db = new DatabaseSync(file);
    fs.chmodSync(file, 0o600);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sources(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS delivered(source TEXT,conversation TEXT,id TEXT,fingerprint TEXT,
        PRIMARY KEY(source,conversation,id));`);
    const device = this.db.prepare("SELECT value FROM settings WHERE key='device'").get();
    this.device = device?.value || crypto.randomUUID();
    this.db.prepare("INSERT OR IGNORE INTO settings VALUES('device',?)").run(this.device);
    this.channels = channels;
    this.now = typeof options.now === "function" ? options.now : () => Date.now();
    this.deviceClass = VALID_DEVICE_CLASSES.has(options.deviceClass)
      ? options.deviceClass
      : "desktop";
    this.getDeviceProfile =
      typeof options.getDeviceProfile === "function" ? options.getDeviceProfile : null;
    this.leasesEnabled = Boolean(options.leasesEnabled);
    this.preparing = null;
    this.providerStatusBackoffUntil = new Map();
  }

  deviceProfile() {
    const raw = this.getDeviceProfile ? this.getDeviceProfile() || {} : {};
    const deviceClass = VALID_DEVICE_CLASSES.has(raw.deviceClass)
      ? raw.deviceClass
      : this.deviceClass;
    let powerState = "unknown";
    if (VALID_POWER_STATES.has(raw.powerState)) {
      powerState = raw.powerState;
    } else if (raw.batterySaver === true) {
      powerState = "battery_saver";
    } else if (raw.charging === true) {
      powerState = deviceClass === "desktop" ? "ac" : "charging";
    } else if (raw.charging === false) {
      powerState = "battery";
    }
    const networkType = VALID_NETWORK_TYPES.has(raw.networkType) ? raw.networkType : "unknown";
    return { deviceClass, powerState, networkType };
  }

  get discordStatusBackoffUntil() {
    return this.providerStatusBackoffUntil.get("discord") || 0;
  }

  set discordStatusBackoffUntil(value) {
    this.providerStatusBackoffUntil.set("discord", Number(value) || 0);
  }

  getStatusBackoff(provider) {
    return this.providerStatusBackoffUntil.get(provider) || 0;
  }

  setStatusBackoff(provider, until) {
    this.providerStatusBackoffUntil.set(provider, Number(until) || 0);
  }

  all(uid) {
    if (typeof uid !== "string" || !uid || uid.length > 256)
      throw new Error("Sign in with Ditto first.");
    return this.db
      .prepare("SELECT value FROM sources")
      .all()
      .map((r) => hydrateSourceShape(JSON.parse(r.value)))
      .filter((s) => s.uid === uid);
  }

  save(source) {
    this.db
      .prepare("INSERT OR REPLACE INTO sources VALUES(?,?)")
      .run(source.key, JSON.stringify(source));
  }

  get(uid, key) {
    return this.all(uid).find((s) => s.key === key);
  }

  status(uid) {
    const nowMs = this.now();
    return this.all(uid).map((source) => {
      const activeLease =
        source.leaseState && source.leaseState.expiresAtMs > nowMs ? source.leaseState : null;
      return {
        key: source.key,
        provider: source.provider,
        accountId: source.accountId,
        displayName: source.displayName || "",
        handle: source.handle || "",
        syncMode: source.syncMode || (isAccountSyncProvider(source.provider) ? "account" : "chat"),
        ...(isAccountSyncProvider(source.provider)
          ? {
              accountEnabled: source.accountEnabled === true,
              hasConsented: source.consentVersion === ACCOUNT_CONSENT_VERSION,
              excludedChatIds: [...(source.excludedChatIds || [])],
              catalogCount: Number(source.catalogCount) || 0,
              ...(activeLease
                ? {
                    topology: activeLease.topology || "desktop_only",
                    catalogOwner: activeLease.catalogOwner !== false,
                    assignedThreadCount: Array.isArray(activeLease.assignedThreadIds)
                      ? activeLease.assignedThreadIds.length
                      : 0,
                    deferredThreadCount: Array.isArray(activeLease.deferredThreadIds)
                      ? activeLease.deferredThreadIds.length
                      : 0,
                    activePeerCount: Number(activeLease.activePeerCount) || 1,
                  }
                : {}),
            }
          : {}),
        chats: (source.chats || []).map(({ id, enabled, complete }) => ({ id, enabled, complete })),
        error: source.error || "",
        lastSynced: source.lastSynced || "",
        queued: !!source.pending && !source.pending.cancelled,
      };
    });
  }

  isChatExcluded(uid, provider, accountId, conversationId) {
    if (!uid || !allowed(provider) || !conversationId) return false;
    const sources = this.all(uid).filter((s) => s.provider === provider);
    const source = accountId
      ? sources.find((s) => s.accountId === accountId)
      : sources.length === 1
        ? sources[0]
        : undefined;
    if (!source) return false;
    if (source.syncMode === "account") {
      if (source.accountEnabled === false) return true;
      return (source.excludedChatIds || []).includes(conversationId);
    }
    return !source.chats.some((c) => c.id === conversationId && c.enabled);
  }

  async ensureDiscordSources(uid) {
    return this.ensureAccountSyncSources(uid, "discord");
  }

  async ensureAccountSyncSources(uid, provider) {
    const nowMs = this.now();
    if (this.getStatusBackoff(provider) > nowMs) {
      return { accounts: [], status: null };
    }
    let status;
    try {
      status = await this.channels.status(provider);
    } catch (error) {
      const kind = classifyProviderFailure(error);
      if (kind === "rate_limited") {
        this.setStatusBackoff(provider, nowMs + parseProviderRetryAfterMs(error));
      } else {
        this.setStatusBackoff(provider, nowMs + INITIAL_ERROR_BACKOFF_MS);
      }
      return { accounts: [], status: null };
    }
    const connectedAccounts = normalizeAccounts(provider, status).filter((a) => a.connected);
    if (!status?.connected || connectedAccounts.length === 0) {
      const detailKind = classifyProviderFailure(status?.detail || "");
      if (detailKind === "rate_limited") {
        this.setStatusBackoff(provider, nowMs + parseProviderRetryAfterMs(status?.detail || ""));
      } else if (
        detailKind === "captcha_required" ||
        detailKind === "authentication_failed" ||
        status?.loginPending
      ) {
        this.setStatusBackoff(provider, nowMs + BLOCKED_STATUS_BACKOFF_MS);
      }
      return { accounts: [], status };
    }
    this.setStatusBackoff(provider, 0);
    const existing = this.all(uid);
    for (const acct of connectedAccounts) {
      const key = digest([uid, provider, acct.accountId]);
      const found = existing.find((s) => s.key === key);
      if (!found) {
        // Default off until the user explicitly opts in at the account level
        // with the account-scope cloud sync disclosure.
        const created = hydrateSourceShape({
          key,
          uid,
          provider,
          accountId: acct.accountId,
          displayName: acct.displayName || acct.handle || "",
          handle: acct.handle || "",
          syncMode: "account",
          accountEnabled: false,
          excludedChatIds: [],
          priorityChatIds: [],
          catalogDigest: "",
          catalogQueue: [],
          catalogCount: 0,
          cursor: "",
          sourceId: "",
          chats: [],
          next: 0,
          needsRegistration: false,
        });
        this.save(created);
      } else {
        let dirty = false;
        if (acct.displayName && found.displayName !== acct.displayName) {
          found.displayName = acct.displayName;
          dirty = true;
        }
        if (acct.handle && found.handle !== acct.handle) {
          found.handle = acct.handle;
          dirty = true;
        }
        if (dirty) this.save(found);
      }
    }
    return { accounts: connectedAccounts, status };
  }

  async setAccountSync(uid, provider, accountId, enabled) {
    if (!isAccountSyncProvider(provider) || typeof enabled !== "boolean")
      throw new Error("Account-level cloud sync is supported only for Discord and Google Messages.");
    this.all(uid);
    const trimmedAccountId = typeof accountId === "string" ? accountId.trim() : "";
    let target = null;
    let status;
    try {
      status = await this.channels.status(provider);
      target = resolveTargetAccount(provider, trimmedAccountId, status);
    } catch (error) {
      if (enabled) {
        if (!status?.connected)
          throw new Error(
            provider === "googlemessages"
              ? "Connect this chat account on this computer first."
              : "Connect this chat account on this Mac first.",
          );
        throw error;
      }
    }
    const resolvedAccountId = target?.accountId || trimmedAccountId;
    if (!resolvedAccountId) {
      throw new Error(
        provider === "googlemessages"
          ? "Choose a Google Messages account to update cloud sync."
          : "Choose a Discord account to update cloud sync.",
      );
    }
    const key = digest([uid, provider, resolvedAccountId]);
    const source =
      this.get(uid, key) ||
      hydrateSourceShape({
        key,
        uid,
        provider,
        accountId: resolvedAccountId,
        displayName: target?.displayName || "",
        handle: target?.handle || "",
        syncMode: "account",
        accountEnabled: enabled,
        excludedChatIds: [],
        priorityChatIds: [],
        catalogDigest: "",
        catalogQueue: [],
        catalogCount: 0,
        cursor: "",
        sourceId: "",
        chats: [],
        next: 0,
      });
    source.syncMode = "account";
    source.accountEnabled = enabled;
    source.error = "";
    source.backoffUntil = 0;
    source.consecutiveFailures = 0;
    this.setStatusBackoff(provider, 0);
    if (!enabled) {
      if (source.pending) source.pending.cancelled = true;
      source.catalogQueue = [];
    } else {
      source.consentVersion = ACCOUNT_CONSENT_VERSION;
      source.catalogDirty = true;
    }
    source.needsRegistration = true;
    this.save(source);
    return this.status(uid);
  }

  touchChat(uid, provider, conversationId, accountId = "", opts = {}) {
    if (!allowed(provider) || typeof conversationId !== "string" || !conversationId.trim())
      return;
    const trimmedChatId = conversationId.trim();
    if (isAccountSyncProvider(provider)) {
      this.setStatusBackoff(provider, 0);
    }
    const sources = this.all(uid).filter((s) => s.provider === provider);
    const source = accountId
      ? sources.find((s) => s.accountId === accountId)
      : sources.length === 1
        ? sources[0]
        : undefined;
    if (!source) return;
    if (isAccountSyncProvider(provider) && source.syncMode === "account") {
      if (source.accountEnabled !== true) return;
      if ((source.excludedChatIds || []).includes(trimmedChatId)) return;
      const priority = (source.priorityChatIds || []).filter((id) => id !== trimmedChatId);
      priority.unshift(trimmedChatId);
      source.priorityChatIds = priority.slice(0, MAX_PRIORITY_CHATS);
      const existingChat = source.chats.find((c) => c.id === trimmedChatId);
      if (existingChat && opts && opts.force) {
        existingChat.lastFetchedAt = 0;
      }
      if (opts && opts.refreshCatalog) {
        source.catalogDirty = true;
      }
      source.backoffUntil = 0;
      source.consecutiveFailures = 0;
      this.save(source);
      return;
    }
    // For legacy per-chat sources, move the tapped enabled chat to the front.
    const idx = source.chats.findIndex((c) => c.id === trimmedChatId && c.enabled);
    if (idx < 0) return;
    source.priorityChatIds = [
      trimmedChatId,
      ...(source.priorityChatIds || []).filter((id) => id !== trimmedChatId),
    ].slice(0, MAX_PRIORITY_CHATS);
    source.backoffUntil = 0;
    source.consecutiveFailures = 0;
    this.save(source);
  }

  async select(uid, provider, conversationId, enabled, accountId = "") {
    if (!allowed(provider) || typeof enabled !== "boolean")
      throw new Error("Unsupported chat sync selection.");
    this.all(uid);
    const status = await this.channels.status(provider);
    let target;
    try {
      target = resolveTargetAccount(provider, accountId, status);
    } catch (error) {
      if (!status?.connected)
        throw new Error(
          provider === "googlemessages"
            ? "Connect this chat account on this computer first."
            : "Connect this chat account on this Mac first.",
        );
      throw error;
    }
    const key = digest([uid, provider, target.accountId]);
    const source =
      this.get(uid, key) ||
      hydrateSourceShape({
        key,
        uid,
        provider,
        accountId: target.accountId,
        displayName: target.displayName || "",
        handle: target.handle || "",
        cursor: "",
        sourceId: "",
        chats: [],
        next: 0,
      });

    if (isAccountSyncProvider(provider) && source.syncMode === "account") {
      const excluded = new Set(source.excludedChatIds || []);
      if (enabled) {
        excluded.delete(conversationId);
        const priority = (source.priorityChatIds || []).filter((id) => id !== conversationId);
        priority.unshift(conversationId);
        source.priorityChatIds = priority.slice(0, MAX_PRIORITY_CHATS);
        let chat = source.chats.find((c) => c.id === conversationId);
        if (chat) {
          chat.enabled = true;
          chat.lastFetchedAt = 0;
        }
        source.catalogQueue = [];
        source.catalogDirty = true;
      } else {
        excluded.add(conversationId);
        source.priorityChatIds = (source.priorityChatIds || []).filter(
          (id) => id !== conversationId,
        );
        const chat = source.chats.find((c) => c.id === conversationId);
        if (chat) chat.enabled = false;
        if (source.pending?.conversation === conversationId) source.pending.cancelled = true;
        source.catalogQueue = [];
        source.catalogDirty = true;
      }
      source.excludedChatIds = [...excluded];
      source.error = "";
      this.save(source);
      return this.status(uid);
    }

    // Legacy per-chat opt-in semantics.
    let chat = source.chats.find((c) => c.id === conversationId);
    if (!chat) {
      if (!enabled) return this.status(uid);
      const conversations = await this.channels.conversations(
        provider,
        isAccountSyncProvider(provider) ? target.accountId : undefined,
      );
      const conversation = conversations.find((c) => c.id === conversationId);
      if (!conversation) throw new Error("This conversation is no longer available.");
      chat = {
        id: conversation.id,
        title: conversation.title,
        kind: conversation.kind,
        enabled: false,
        before: "",
        complete: false,
      };
      source.chats.push(chat);
    }
    chat.enabled = enabled;
    source.error = "";
    if (!enabled && source.pending?.conversation === conversationId)
      source.pending.cancelled = true;
    if (enabled || sourceIsActive(source)) {
      source.needsRegistration = true;
    }
    this.save(source);
    return this.status(uid);
  }

  async prepare(uid, options = {}) {
    if (this.preparing) return null;
    this.preparing = this.prepareOne(uid, options);
    try {
      return await this.preparing;
    } finally {
      this.preparing = null;
    }
  }

  async prepareOne(uid, options = {}) {
    const leasesActive = Boolean(this.leasesEnabled || options?.leasesSupported);
    const discordProbe = await this.ensureAccountSyncSources(uid, "discord");
    const gmProbe = await this.ensureAccountSyncSources(uid, "googlemessages");
    const probeStatuses = {
      discord: discordProbe.status,
      googlemessages: gmProbe.status,
    };
    const nowMs = this.now();
    const sources = this.all(uid).sort((a, b) => (a.lastAttempt || 0) - (b.lastAttempt || 0));
    for (let source of sources) {
      try {
        const active = sourceIsActive(source);
        if (!active) {
          if (source.needsRegistration && source.sourceId) {
            return {
              kind: "pause",
              key: source.key,
              provider: source.provider,
              sourceId: source.sourceId,
            };
          }
          continue;
        }
        if (source.backoffUntil && source.backoffUntil > nowMs) {
          continue;
        }
        if (isAccountSyncProvider(source.provider) && this.getStatusBackoff(source.provider) > nowMs) {
          continue;
        }
        const status =
          probeStatuses[source.provider] || (await this.channels.status(source.provider));
        const connectedAccounts = normalizeAccounts(source.provider, status).filter(
          (acct) => acct.connected,
        );
        if (!status.connected || !connectedAccounts.some((a) => a.accountId === source.accountId))
          continue;
        source = this.get(uid, source.key);
        if (!source || !sourceIsActive(source)) continue;
        if (!source.sourceId || source.needsRegistration) {
          const profile = this.deviceProfile();
          return {
            kind: "register",
            key: source.key,
            provider: source.provider,
            registration: {
              accountId: source.accountId,
              deviceId: this.device,
              displayName: source.displayName || "",
              consentVersion:
                source.syncMode === "account" ? ACCOUNT_CONSENT_VERSION : CONSENT_VERSION,
              deviceClass: profile.deviceClass,
              ...(profile.powerState !== "unknown" ? { powerState: profile.powerState } : {}),
              ...(profile.networkType !== "unknown" ? { networkType: profile.networkType } : {}),
            },
          };
        }
        if (source.pending && !source.pending.cancelled) {
          return {
            kind: "ingest",
            key: source.key,
            provider: source.provider,
            sourceId: source.sourceId,
            batch: source.pending.batch,
          };
        }
        if (source.pending?.cancelled) {
          source.pending = null;
          this.save(source);
        }

        if (source.syncMode === "account") {
          const work = await this.prepareAccountSyncWork(uid, source, { leasesActive });
          if (work) return work;
          continue;
        }

        const work = await this.preparePerChatSyncWork(uid, source);
        if (work) return work;
      } catch (error) {
        // A disconnected or rate-limited local source must not starve other
        // selected accounts or re-hammer a rate-limited provider every tick.
        const failureKind = classifyProviderFailure(error);
        const fresh = this.get(uid, source.key);
        if (fresh) {
          const failNow = this.now();
          const failures = (fresh.consecutiveFailures || 0) + 1;
          fresh.consecutiveFailures = failures;
          if (failureKind === "rate_limited") {
            const baseWait = parseProviderRetryAfterMs(error);
            const waitMs = Math.min(
              MAX_RATE_LIMIT_BACKOFF_MS,
              baseWait * Math.pow(2, Math.min(failures - 1, 3)),
            );
            fresh.backoffUntil = failNow + waitMs;
            if (isAccountSyncProvider(source.provider)) {
              this.setStatusBackoff(
                source.provider,
                Math.max(this.getStatusBackoff(source.provider), fresh.backoffUntil),
              );
            }
            fresh.error =
              "Rate limited by provider; pausing background sync automatically.";
          } else if (
            failureKind === "captcha_required" ||
            failureKind === "authentication_failed"
          ) {
            fresh.backoffUntil = failNow + BLOCKED_STATUS_BACKOFF_MS;
            if (isAccountSyncProvider(source.provider)) {
              this.setStatusBackoff(
                source.provider,
                Math.max(this.getStatusBackoff(source.provider), fresh.backoffUntil),
              );
            }
            fresh.error = DEFAULT_SYNC_ERROR;
          } else {
            // Only back off the whole source after repeated consecutive non-rate-limit
            // failures so a single broken priority chat still lets the next tick
            // advance to healthy chats without starving.
            if (failures >= 3) {
              const waitMs = Math.min(
                MAX_ERROR_BACKOFF_MS,
                INITIAL_ERROR_BACKOFF_MS * Math.pow(2, Math.min(failures - 3, 4)),
              );
              fresh.backoffUntil = failNow + waitMs;
            }
            fresh.error = DEFAULT_SYNC_ERROR;
          }
          fresh.lastAttempt = failNow;
          this.save(fresh);
        } else {
          this.failed(uid, source.key);
        }
      }
    }
    return null;
  }

  async prepareAccountSyncWork(uid, source, opts = {}) {
    const nowMs = this.now();
    const leasesActive = Boolean(opts?.leasesActive);
    // 1. Drain any remaining chunk of an in-progress catalog sync first.
    if (Array.isArray(source.catalogQueue) && source.catalogQueue.length > 0) {
      const nextChunk = source.catalogQueue[0];
      return {
        kind: "catalog",
        key: source.key,
        provider: source.provider,
        sourceId: source.sourceId,
        catalogDigest: nextChunk.digest,
        batch: {
          ...(source.displayName ? { accountDisplayName: source.displayName } : {}),
          ...(source.handle ? { accountHandle: source.handle } : {}),
          richMetadataComplete: true,
          conversations: nextChunk.items,
        },
      };
    }

    const conversations = await this.channels.conversations(
      source.provider,
      isAccountSyncProvider(source.provider) ? source.accountId : undefined,
    );
    const excluded = new Set(source.excludedChatIds || []);
    const visibleConversations = (Array.isArray(conversations) ? conversations : []).filter(
      (conv) => conv && typeof conv.id === "string" && conv.id.trim() && !excluded.has(conv.id),
    );

    // Re-read after async call to guard against mid-flight account pause/exclusion.
    const current = this.get(uid, source.key);
    if (!current || !sourceIsActive(current)) return null;
    const currentExcluded = new Set(current.excludedChatIds || []);
    const allowedConversations = visibleConversations.filter(
      (conv) => !currentExcluded.has(conv.id),
    );

    const byId = new Map(allowedConversations.map((conv) => [conv.id, conv]));
    const cutoff = nowMs - ACTIVE_CHAT_WINDOW_MS;
    const activeRecent = allowedConversations
      .filter((conv) => {
        if (conv.archived === true) return false;
        if (conv.hasUnread) return true;
        const ts = conv.latestMessageAt ? Date.parse(conv.latestMessageAt) : Number.NaN;
        return Number.isFinite(ts) && ts >= cutoff;
      })
      .sort((a, b) => {
        if (Boolean(a.hasUnread) !== Boolean(b.hasUnread)) return a.hasUnread ? -1 : 1;
        const aTs = a.latestMessageAt ? Date.parse(a.latestMessageAt) : 0;
        const bTs = b.latestMessageAt ? Date.parse(b.latestMessageAt) : 0;
        return bTs - aTs;
      })
      .slice(0, MAX_AUTO_SYNC_CHATS);

    // 1.5 Multi-device work-lease coordination: heartbeat this device and claim
    //     a non-overlapping weighted partition of candidate threads before
    //     uploading catalog refreshes or message pages. Older backends that do
    //     not implement /leases return 404/405 and trigger a clean fallback.
    if (leasesActive && !(current.leaseUnsupportedUntil > nowMs)) {
      const leaseCandidates = [];
      const seenCandidate = new Set();
      for (const chatId of current.priorityChatIds || []) {
        if (currentExcluded.has(chatId) || !byId.has(chatId) || seenCandidate.has(chatId)) continue;
        seenCandidate.add(chatId);
        leaseCandidates.push({ threadId: chatId, workKind: "sync", priority: true });
        if (leaseCandidates.length >= MAX_LEASE_CANDIDATES) break;
      }
      for (const conv of activeRecent) {
        if (seenCandidate.has(conv.id)) continue;
        seenCandidate.add(conv.id);
        leaseCandidates.push({ threadId: conv.id, workKind: "sync" });
        if (leaseCandidates.length >= MAX_LEASE_CANDIDATES) break;
      }
      const existingLease =
        current.leaseState && current.leaseState.expiresAtMs > nowMs ? current.leaseState : null;
      const assignedSet = existingLease
        ? new Set(existingLease.assignedThreadIds || [])
        : null;
      const deferredSet = existingLease
        ? new Set(existingLease.deferredThreadIds || [])
        : null;
      const hasUnclaimedPriority =
        Boolean(existingLease) &&
        (current.priorityChatIds || []).some(
          (chatId) =>
            !currentExcluded.has(chatId) &&
            byId.has(chatId) &&
            !assignedSet.has(chatId) &&
            !deferredSet.has(chatId),
        );
      const needsLeaseRefresh =
        !existingLease || nowMs >= (existingLease.renewAtMs || 0) || hasUnclaimedPriority;
      if (needsLeaseRefresh) {
        const profile = this.deviceProfile();
        return {
          kind: "lease",
          key: current.key,
          provider: current.provider,
          sourceId: current.sourceId,
          request: {
            deviceClass: profile.deviceClass,
            ...(profile.powerState !== "unknown" ? { powerState: profile.powerState } : {}),
            ...(profile.networkType !== "unknown" ? { networkType: profile.networkType } : {}),
            leaseTtlSeconds: DEFAULT_LEASE_TTL_SECONDS,
            candidates: leaseCandidates,
          },
        };
      }
    }

    const activeLease =
      leasesActive &&
      !(current.leaseUnsupportedUntil > nowMs) &&
      current.leaseState &&
      current.leaseState.expiresAtMs > nowMs
        ? current.leaseState
        : null;
    const isCatalogOwner = !activeLease || activeLease.catalogOwner !== false;
    const assignedThreadSet = activeLease
      ? new Set(activeLease.assignedThreadIds || [])
      : null;

    // 2. Catalog-first: keep contacts, DMs, and channels synced before fetching messages.
    //    When multiple devices are online, only the elected catalogOwner uploads catalog slices.
    const shouldCheckCatalog =
      isCatalogOwner &&
      (current.catalogDirty ||
        !current.catalogDigest ||
        nowMs - (current.lastCatalogAt || 0) >= CATALOG_REFRESH_INTERVAL_MS);
    if (shouldCheckCatalog && (current.catalogDirty || nowMs - (current.lastCatalogAt || 0) >= CATALOG_REFRESH_INTERVAL_MS || !current.lastCatalogAt)) {
      const catalogItems = allowedConversations.map(normalizedCatalogItem).filter(Boolean);
      const nextDigest = digest(catalogItems);
      current.catalogCount = catalogItems.length;
      current.lastCatalogAt = nowMs;
      if (catalogItems.length > 0 && nextDigest !== current.catalogDigest) {
        const chunks = [];
        for (let i = 0; i < catalogItems.length; i += MAX_CATALOG_CHUNK) {
          chunks.push({
            digest: nextDigest,
            items: catalogItems.slice(i, i + MAX_CATALOG_CHUNK),
          });
        }
        current.catalogQueue = chunks;
        current.lastAttempt = nowMs;
        this.save(current);
        return {
          kind: "catalog",
          key: current.key,
          provider: current.provider,
          sourceId: current.sourceId,
          catalogDigest: nextDigest,
          batch: {
            ...(current.displayName ? { accountDisplayName: current.displayName } : {}),
            ...(current.handle ? { accountHandle: current.handle } : {}),
            richMetadataComplete: true,
            conversations: chunks[0].items,
          },
        };
      }
      current.catalogDirty = false;
      this.save(current);
    }

    // 3. Pick ONE chat to fetch messages for:
    //    - Priority chats first (user clicked on Desktop or live message arrived)
    //    - Otherwise ONLY recent/unread active chats (within 14d, top 25) off cooldown.
    //    - When multi-device leases are active, sync ONLY threads assigned to this device.
    let targetConv = null;
    let isPriority = false;

    const remainingPriority = [];
    for (const chatId of current.priorityChatIds || []) {
      if (currentExcluded.has(chatId)) continue;
      if (assignedThreadSet && !assignedThreadSet.has(chatId)) {
        // Another active peer owns this thread's lease; do not duplicate its upload.
        continue;
      }
      if (!targetConv && byId.has(chatId)) {
        const state = current.chats.find((c) => c.id === chatId);
        if (state && state.lastFetchedAt && nowMs - state.lastFetchedAt < PRIORITY_CHAT_COOLDOWN_MS) {
          // Rate-limit repeated priority fetches for the same chat so busy
          // channels cannot spam Discord REST reads. Keep it queued until fetched.
          remainingPriority.push(chatId);
          continue;
        }
        targetConv = byId.get(chatId);
        isPriority = true;
      } else {
        remainingPriority.push(chatId);
      }
    }

    if (!targetConv) {
      const leasedRecent = assignedThreadSet
        ? activeRecent.filter((conv) => assignedThreadSet.has(conv.id))
        : activeRecent;

      const due = leasedRecent.filter((conv) => {
        const state = current.chats.find((c) => c.id === conv.id);
        if (!state || !state.lastFetchedAt) return true;
        if (conv.hasUnread && nowMs - state.lastFetchedAt >= 30_000) return true;
        const latestMs = conv.latestMessageAt ? Date.parse(conv.latestMessageAt) : Number.NaN;
        if (Number.isFinite(latestMs) && latestMs > (state.lastSeenMessageMs || 0)) return true;
        return nowMs - state.lastFetchedAt >= CHAT_COOLDOWN_MS;
      });
      if (due.length > 0) {
        targetConv = due[current.next % due.length];
      }
    }

    if (!targetConv) {
      current.priorityChatIds = remainingPriority;
      current.lastAttempt = nowMs;
      this.save(current);
      return null;
    }

    const pageSize =
      current.provider === "googlemessages"
        ? GOOGLE_MESSAGES_SYNC_PAGE_SIZE
        : DISCORD_SYNC_PAGE_SIZE;
    let rows;
    try {
      rows = await this.channels.messages(
        current.provider,
        targetConv.id,
        pageSize,
        "",
        isAccountSyncProvider(current.provider) ? current.accountId : undefined,
      );
    } catch (error) {
      if (isPriority) {
        const latest = this.get(uid, current.key);
        if (latest && (latest.priorityChatIds || []).includes(targetConv.id)) {
          latest.priorityChatIds = latest.priorityChatIds.filter((id) => id !== targetConv.id);
          this.save(latest);
        }
      }
      throw error;
    }

    // Recheck consent and identity after async provider work.
    const currentStatus = await this.channels.status(current.provider);
    const currentConnected = normalizeAccounts(current.provider, currentStatus).filter(
      (acct) => acct.connected,
    );
    const fresh = this.get(uid, current.key);
    if (
      !fresh ||
      !sourceIsActive(fresh) ||
      (fresh.excludedChatIds || []).includes(targetConv.id) ||
      !currentStatus.connected ||
      !currentConnected.some((a) => a.accountId === current.accountId)
    ) {
      return null;
    }

    if (isPriority) {
      fresh.priorityChatIds = (fresh.priorityChatIds || []).filter((id) => id !== targetConv.id);
    }

    let chatState = fresh.chats.find((c) => c.id === targetConv.id);
    if (!chatState) {
      chatState = {
        id: targetConv.id,
        title: targetConv.title || "",
        kind: targetConv.kind || "channel",
        enabled: true,
        before: "",
        complete: true,
        lastFetchedAt: 0,
        lastSeenMessageMs: 0,
      };
      fresh.chats.push(chatState);
    } else {
      chatState.title = targetConv.title || chatState.title;
      chatState.kind = targetConv.kind || chatState.kind;
      chatState.enabled = true;
    }

    const validRows = Array.isArray(rows) ? rows : [];
    const newestRowMs = validRows.reduce((max, r) => {
      const ts = r?.timestamp ? Date.parse(r.timestamp) : Number.NaN;
      return Number.isFinite(ts) && ts > max ? ts : max;
    }, chatState.lastSeenMessageMs || 0);

    let messages;
    try {
      messages = validRows
        .filter((m) =>
          fresh.provider === "discord"
            ? hasPersistableDiscordContent(m)
            : m.content?.trim() || m.attachments?.length,
        )
        .map((m) => normalizedMessage(targetConv, m, fresh.provider))
        .filter((m) => m.text?.trim() || m.attachments?.length);
    } catch (error) {
      fresh.lastAttempt = this.now();
      fresh.next = (fresh.next || 0) + 1;
      chatState.lastFetchedAt = this.now();
      fresh.error = error.message;
      this.save(fresh);
      return null;
    }

    const changed = messages.filter(
      (m) =>
        this.db
          .prepare("SELECT fingerprint FROM delivered WHERE source=? AND conversation=? AND id=?")
          .get(fresh.key, targetConv.id, m.messageId)?.fingerprint !== digest(m),
    );

    const progress = {
      before: "",
      complete: true,
      lastFetchedAt: this.now(),
      lastSeenMessageMs: newestRowMs,
    };
    fresh.lastAttempt = this.now();
    fresh.next = (fresh.next || 0) + 1;

    if (!changed.length) {
      Object.assign(chatState, progress);
      this.save(fresh);
      return null;
    }

    fresh.pending = {
      conversation: targetConv.id,
      progress,
      batch: { previousCursor: fresh.cursor, cursor: crypto.randomUUID(), messages: changed },
    };
    this.save(fresh);
    return {
      kind: "ingest",
      key: fresh.key,
      provider: fresh.provider,
      sourceId: fresh.sourceId,
      batch: fresh.pending.batch,
    };
  }

  async preparePerChatSyncWork(uid, source) {
    const currentEnabled = source.chats.filter((c) => c.enabled);
    let conversation = null;
    let usedPriority = false;
    for (const chatId of source.priorityChatIds || []) {
      const match = currentEnabled.find((c) => c.id === chatId);
      if (match) {
        conversation = match;
        usedPriority = true;
        break;
      }
    }
    if (!conversation) {
      conversation = currentEnabled[(source.next || 0) % currentEnabled.length];
    }
    const pageSize =
      source.provider === "discord" ? DISCORD_SYNC_PAGE_SIZE : GOOGLE_MESSAGES_SYNC_PAGE_SIZE;
    let rows;
    try {
      rows = await this.channels.messages(
        source.provider,
        conversation.id,
        pageSize,
        conversation.before,
        isAccountSyncProvider(source.provider) ? source.accountId : undefined,
      );
    } catch (error) {
      const latest = this.get(uid, source.key);
      if (latest) {
        const failureKind = classifyProviderFailure(error);
        if (
          failureKind !== "rate_limited" &&
          usedPriority &&
          (latest.priorityChatIds || []).includes(conversation.id)
        ) {
          latest.priorityChatIds = latest.priorityChatIds.filter((id) => id !== conversation.id);
        }
        if (failureKind !== "rate_limited") {
          const latestEnabled = latest.chats.filter((c) => c.enabled);
          const failedIdx = latestEnabled.findIndex((c) => c.id === conversation.id);
          latest.next =
            failedIdx >= 0 && latestEnabled.length > 0
              ? (failedIdx + 1) % latestEnabled.length
              : (latest.next || 0) + 1;
        }
        this.save(latest);
      }
      throw error;
    }
    const currentStatus = await this.channels.status(source.provider);
    const currentConnected = normalizeAccounts(source.provider, currentStatus).filter(
      (acct) => acct.connected,
    );
    const current = this.get(uid, source.key);
    const currentChat = current?.chats.find((c) => c.id === conversation.id);
    if (
      !currentChat?.enabled ||
      !currentStatus.connected ||
      !currentConnected.some((a) => a.accountId === source.accountId)
    )
      return null;
    if (rows && !Array.isArray(rows) && rows.rateLimited) {
      const rateLimitError = new Error("Rate limited by provider");
      rateLimitError.httpStatus = 429;
      if (rows.retryAfterSeconds) {
        rateLimitError.retryAfterSeconds = rows.retryAfterSeconds;
      }
      throw rateLimitError;
    }
    let messages;
    try {
      messages = rows
        .filter((m) =>
          source.provider === "discord"
            ? hasPersistableDiscordContent(m)
            : m.content?.trim() || m.attachments?.length,
        )
        .map((m) => normalizedMessage(conversation, m, source.provider))
        .filter((m) => m.text?.trim() || m.attachments?.length);
    } catch (error) {
      current.lastAttempt = this.now();
      current.next = (source.next || 0) + 1;
      current.error = error.message;
      this.save(current);
      return null;
    }
    const changed = messages.filter(
      (m) =>
        this.db
          .prepare("SELECT fingerprint FROM delivered WHERE source=? AND conversation=? AND id=?")
          .get(source.key, conversation.id, m.messageId)?.fingerprint !== digest(m),
    );
    const oldest =
      [...rows].sort(
        (a, b) =>
          Date.parse(a.timestamp) - Date.parse(b.timestamp) ||
          String(a.id).localeCompare(String(b.id)),
      )[0]?.id || "";
    const hasKnown = messages.some((message) =>
      this.db
        .prepare("SELECT 1 FROM delivered WHERE source=? AND conversation=? AND id=?")
        .get(source.key, conversation.id, message.messageId),
    );
    const keepPaging = rows.length === pageSize && (!currentChat.complete || !hasKnown);
    const progress = {
      before: keepPaging ? oldest : "",
      complete: currentChat.complete || rows.length < pageSize,
    };
    current.lastAttempt = this.now();
    current.next = (source.next || 0) + 1;
    current.consecutiveFailures = 0;
    current.backoffUntil = 0;
    if (usedPriority) {
      current.priorityChatIds = (current.priorityChatIds || []).filter((id) => id !== conversation.id);
    }
    if (!changed.length) {
      Object.assign(currentChat, progress);
      this.save(current);
      return null;
    }
    current.pending = {
      conversation: conversation.id,
      progress,
      batch: { previousCursor: current.cursor, cursor: crypto.randomUUID(), messages: changed },
    };
    this.save(current);
    return {
      kind: "ingest",
      key: current.key,
      provider: current.provider,
      sourceId: current.sourceId,
      batch: current.pending.batch,
    };
  }

  registered(uid, key, receipt) {
    const source = this.get(uid, key);
    if (!source || typeof receipt?.sourceId !== "string" || typeof receipt.cursor !== "string")
      throw new Error("Invalid cloud sync receipt.");
    if (source.pending && receipt.cursor === source.pending.batch.cursor) {
      this.acknowledge(uid, key, receipt);
    } else if (receipt.cursor !== source.cursor) {
      // Auto-reconcile diverged server checkpoints instead of stranding the user
      // on a permanent conflict error. Preserve any unacknowledged non-cancelled
      // pending batch by rebasing it onto the server's authoritative cursor so
      // messages are never dropped if they age out of the provider's newest page.
      source.cursor = receipt.cursor;
      if (source.pending && !source.pending.cancelled) {
        source.pending.batch = {
          ...source.pending.batch,
          previousCursor: receipt.cursor,
          cursor: crypto.randomUUID(),
        };
      } else {
        source.pending = null;
      }
      this.save(source);
    }
    const afterPending = this.get(uid, key);
    if (afterPending.pending?.cancelled && receipt.cursor === afterPending.cursor) {
      afterPending.pending = null;
      this.save(afterPending);
    }
    const fresh = this.get(uid, key);
    fresh.sourceId = receipt.sourceId;
    fresh.needsRegistration = !sourceIsActive(fresh);
    fresh.error = "";
    fresh.backoffUntil = 0;
    fresh.consecutiveFailures = 0;
    fresh.lastAttempt = this.now();
    this.save(fresh);
  }

  catalogAcked(uid, key, catalogDigest) {
    const source = this.get(uid, key);
    if (!source) return;
    if (Array.isArray(source.catalogQueue) && source.catalogQueue.length > 0) {
      if (catalogDigest && source.catalogQueue[0]?.digest !== catalogDigest) {
        // Stale ack from an earlier catalog snapshot; keep the current queue intact.
        return;
      }
      source.catalogQueue.shift();
    }
    if (!source.catalogQueue || source.catalogQueue.length === 0) {
      source.catalogQueue = [];
      if (typeof catalogDigest === "string" && catalogDigest) {
        source.catalogDigest = catalogDigest;
      }
      source.catalogDirty = false;
      source.lastCatalogAt = this.now();
      source.lastSynced = new Date(this.now()).toISOString();
    }
    source.error = "";
    source.backoffUntil = 0;
    source.consecutiveFailures = 0;
    source.lastAttempt = this.now();
    this.save(source);
  }

  acknowledge(uid, key, receipt) {
    const source = this.get(uid, key);
    if (
      !source?.pending ||
      receipt?.sourceId !== source.sourceId ||
      receipt?.cursor !== source.pending.batch.cursor
    )
      throw new Error("Cloud did not acknowledge the queued page.");
    const pending = source.pending;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const message of pending.batch.messages) {
        this.db
          .prepare("INSERT OR REPLACE INTO delivered VALUES(?,?,?,?)")
          .run(key, pending.conversation, message.messageId, digest(message));
      }
      const chat = source.chats.find((c) => c.id === pending.conversation);
      if (chat) Object.assign(chat, pending.progress);
      source.cursor = receipt.cursor;
      source.pending = null;
      source.lastSynced = new Date(this.now()).toISOString();
      source.error = "";
      source.backoffUntil = 0;
      source.consecutiveFailures = 0;
      this.save(source);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  leasesUpdated(uid, key, leaseResponse) {
    const source = this.get(uid, key);
    if (!source || !leaseResponse || typeof leaseResponse !== "object") return;
    const nowMs = this.now();
    const ttlSecs =
      Number.isFinite(Number(leaseResponse.leaseTtlSeconds)) &&
      Number(leaseResponse.leaseTtlSeconds) > 0
        ? Number(leaseResponse.leaseTtlSeconds)
        : DEFAULT_LEASE_TTL_SECONDS;
    const renewAfterSecs =
      Number.isFinite(Number(leaseResponse.renewAfterSeconds)) &&
      Number(leaseResponse.renewAfterSeconds) > 0
        ? Number(leaseResponse.renewAfterSeconds)
        : Math.max(30, Math.floor(ttlSecs / 2));
    const assignedThreadIds = Array.isArray(leaseResponse.assignedThreads)
      ? leaseResponse.assignedThreads
          .map((g) => (typeof g === "string" ? g : g?.threadId))
          .filter((id) => typeof id === "string" && id.trim())
      : [];
    const deferredThreadIds = Array.isArray(leaseResponse.deferredThreads)
      ? leaseResponse.deferredThreads.filter((id) => typeof id === "string" && id.trim())
      : [];
    source.leaseState = {
      topology:
        typeof leaseResponse.topology === "string" && leaseResponse.topology
          ? leaseResponse.topology
          : "desktop_only",
      assignedThreadIds,
      deferredThreadIds,
      catalogOwner: leaseResponse.catalogOwner !== false,
      allowBackfill: leaseResponse.allowBackfill !== false,
      weight: Number(leaseResponse.weight) || 0,
      totalWeight: Number(leaseResponse.totalWeight) || 0,
      activePeerCount: Array.isArray(leaseResponse.activePeers)
        ? leaseResponse.activePeers.length
        : 1,
      expiresAtMs: nowMs + ttlSecs * 1000,
      renewAtMs: nowMs + renewAfterSecs * 1000,
    };
    source.leaseUnsupportedUntil = 0;
    source.error = "";
    source.backoffUntil = 0;
    source.consecutiveFailures = 0;
    source.lastAttempt = nowMs;
    this.save(source);
  }

  leasesReleased(uid, key) {
    const source = this.get(uid, key);
    if (!source) return;
    source.leaseState = null;
    this.save(source);
  }

  paused(uid, key) {
    const source = this.get(uid, key);
    if (source) {
      source.needsRegistration = sourceIsActive(source);
      source.catalogQueue = [];
      source.leaseState = null;
      this.save(source);
    }
  }

  failed(uid, key, detail) {
    const source = this.get(uid, key);
    if (!source) return;
    const info =
      typeof detail === "string"
        ? { reason: detail }
        : detail && typeof detail === "object"
          ? detail
          : {};
    const status = Number.isSafeInteger(info.status) ? info.status : 0;
    const code = typeof info.code === "string" ? info.code : "";
    const workKind = typeof info.workKind === "string" ? info.workKind : "";
    const reason = sanitizeFailureReason(info.reason);
    if (workKind === "lease" && (status === 404 || status === 405 || status === 501)) {
      // Older Ditto backend without multi-device lease endpoints: fall back
      // silently to local single-device scheduling for 10 minutes.
      source.leaseUnsupportedUntil = this.now() + LEASE_UNSUPPORTED_RETRY_MS;
      source.leaseState = null;
      source.error = "";
      source.lastAttempt = this.now();
      this.save(source);
      return;
    }
    if (code === "desktop_chat_checkpoint_conflict" || status === 409) {
      source.needsRegistration = true;
    } else if ((status === 400 || status === 413) && source.pending) {
      source.pending = null;
    } else if (
      (status === 404 || status === 400 || status === 413) &&
      !source.pending &&
      Array.isArray(source.catalogQueue) &&
      source.catalogQueue.length > 0
    ) {
      // Drop the rejected/unsupported catalog queue so message ingest keeps flowing,
      // and wait CATALOG_REFRESH_INTERVAL_MS before checking the catalog again.
      source.catalogQueue = [];
      source.catalogDirty = false;
      source.lastCatalogAt = this.now();
      source.error = status === 404 ? "" : reason || DEFAULT_SYNC_ERROR;
      source.lastAttempt = this.now();
      this.save(source);
      return;
    }
    source.error = reason || DEFAULT_SYNC_ERROR;
    source.lastAttempt = this.now();
    this.save(source);
  }

  close() {
    this.db.close();
  }
}

module.exports = {
  DesktopChatSync,
  ACTIVE_CHAT_WINDOW_MS,
  CATALOG_REFRESH_INTERVAL_MS,
  CHAT_COOLDOWN_MS,
  MAX_AUTO_SYNC_CHATS,
};

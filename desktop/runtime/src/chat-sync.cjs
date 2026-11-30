const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");
const { normalizeAccounts, resolveTargetAccount } = require("./account-mux.cjs");
const CONSENT_VERSION = "2026-10-desktop-chat-v1";
// Account-wide sync covers every chat of an account, a wider scope than the
// per-chat consent above, so it has its own version the user must accept.
const ACCOUNT_CONSENT_VERSION = "2026-11-desktop-chat-account-v1";
const DEFAULT_SYNC_ERROR =
  "Cloud sync is waiting. Your local chats and queued page are safe. Retry when the service is available.";
const MAX_TEXT_BYTES = 32 * 1024;
const MAX_THREAD_NAME_BYTES = 1024;
const MAX_SENDER_NAME_BYTES = 1024;
const MAX_ATTACHMENTS = 10;
const MAX_ATTACHMENT_NAME_BYTES = 256;
const MAX_ATTACHMENT_URL_BYTES = 2048;
const SUPPORTED_THREAD_KINDS = new Set(["dm", "group", "group-dm", "channel", "supergroup"]);
const digest = (value) => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const allowed = (provider) => provider === "discord" || provider === "googlemessages";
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
function normalizedMessage(conversation, message) {
  if (!message.id || !Number.isFinite(Date.parse(message.timestamp)))
    throw new Error("A local message has no stable identity or timestamp.");
  const text = typeof message.content === "string" ? message.content : "";
  if (Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES)
    throw new Error("This conversation has a message that exceeds the cloud sync size limit.");
  const rawAttachments = Array.isArray(message.attachments) ? message.attachments : [];
  if (rawAttachments.length > MAX_ATTACHMENTS)
    throw new Error("This conversation has a message with more attachments than cloud sync supports.");
  const attachments = rawAttachments.map((a) => {
    const url = isSafeHttpsUrl(a.url)
      ? a.url
      : isSafeHttpsUrl(a.proxyUrl)
        ? a.proxyUrl
        : a.url || a.proxyUrl || "";
    return {
      type: inferSyncAttachmentType(a.contentType, a.filename),
      name: utf8Truncate(a.filename || "Attachment", MAX_ATTACHMENT_NAME_BYTES) || "Attachment",
      url,
      ...(typeof a.id === "string" && a.id
        ? { sourceId: utf8Truncate(a.id, 256) }
        : {}),
    };
  });
  if (attachments.some((a) => !isSafeHttpsUrl(a.url)))
    throw new Error("This conversation has an attachment that cannot yet sync securely.");
  const editedMs = message.editedAt ? Date.parse(message.editedAt) : Number.NaN;
  const handle = typeof message.author?.handle === "string" ? message.author.handle : "";
  const handleRunes = handle ? [...handle].length : 0;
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
    isFromSelf: message.author?.isSelf === true,
    ...(message.replyToId ? { replyToMessageId: String(message.replyToId) } : {}),
    attachments,
  };
}

// The queue contains selected chat data, never provider credentials or Ditto tokens.
// A page and its exact checkpoint survive restart until the server acknowledges it.
class DesktopChatSync {
  constructor(directory, channels) {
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
    this.preparing = null;
  }
  all(uid) {
    if (typeof uid !== "string" || !uid || uid.length > 256)
      throw new Error("Sign in with Ditto first.");
    return this.db
      .prepare("SELECT value FROM sources")
      .all()
      .map((r) => JSON.parse(r.value))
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
    return this.all(uid).map(({ key, provider, accountId, chats, error, lastSynced, pending, accountSync }) => ({
      key,
      provider,
      accountId,
      accountSync: accountSync === true,
      chats: chats.map(({ id, enabled, complete }) => ({ id, enabled, complete })),
      error: error || "",
      lastSynced: lastSynced || "",
      queued: !!pending && !pending.cancelled,
    }));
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
        throw new Error("Connect this chat account on this Mac first.");
      throw error;
    }
    const key = digest([uid, provider, target.accountId]);
    const source = this.get(uid, key) || {
      key,
      uid,
      provider,
      accountId: target.accountId,
      displayName: target.displayName || "",
      cursor: "",
      sourceId: "",
      chats: [],
      next: 0,
    };
    let chat = source.chats.find((c) => c.id === conversationId);
    if (!chat) {
      if (!enabled) return this.status(uid);
      const conversations = await this.channels.conversations(
        provider,
        provider === "discord" ? target.accountId : undefined,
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
    // Re-registering explicitly resumes server consent without discarding its receipt.
    source.needsRegistration = true;
    this.save(source);
    return this.status(uid);
  }
  // Opting in syncs every chat of the account; it needs the account-wide
  // consent version. Opting out stops the chats it added and keeps chats the
  // user selected one by one.
  async setAccountSync(uid, provider, accountId, enabled, acceptedVersion) {
    if (provider !== "discord" || typeof enabled !== "boolean")
      throw new Error("Account-wide cloud sync is supported only for Discord.");
    if (enabled && acceptedVersion !== ACCOUNT_CONSENT_VERSION)
      throw new Error("Review and accept account-wide cloud sync first.");
    this.all(uid);
    const status = await this.channels.status(provider);
    const target = resolveTargetAccount(provider, accountId, status);
    const key = digest([uid, provider, target.accountId]);
    const source = this.get(uid, key);
    if (!source && !enabled) return this.status(uid);
    const next = source || {
      key,
      uid,
      provider,
      accountId: target.accountId,
      displayName: target.displayName || "",
      cursor: "",
      sourceId: "",
      chats: [],
      next: 0,
    };
    if (enabled) {
      const conversations = await this.channels.conversations(provider, target.accountId);
      for (const c of conversations) {
        if (next.chats.some((chat) => chat.id === c.id)) continue;
        next.chats.push({ id: c.id, title: c.title, kind: c.kind, enabled: true, viaAccount: true, before: "", complete: false });
      }
    } else {
      for (const chat of next.chats) if (chat.viaAccount) chat.enabled = false;
      if (next.pending && !next.chats.some((c) => c.enabled && c.id === next.pending.conversation))
        next.pending.cancelled = true;
    }
    next.accountSync = enabled;
    next.error = "";
    next.needsRegistration = true;
    this.save(next);
    return this.status(uid);
  }
  async prepare(uid) {
    if (this.preparing) return null;
    this.preparing = this.prepareOne(uid);
    try {
      return await this.preparing;
    } finally {
      this.preparing = null;
    }
  }
  async prepareOne(uid) {
    const sources = this.all(uid).sort((a, b) => (a.lastAttempt || 0) - (b.lastAttempt || 0));
    for (let source of sources) {
      try {
        const enabled = source.chats.filter((c) => c.enabled);
        if (!enabled.length) {
          if (source.needsRegistration && source.sourceId)
            return {
              kind: "pause",
              key: source.key,
              provider: source.provider,
              sourceId: source.sourceId,
            };
          continue;
        }
        const status = await this.channels.status(source.provider);
        const connectedAccounts = normalizeAccounts(source.provider, status).filter(
          (acct) => acct.connected,
        );
        if (!status.connected || !connectedAccounts.some((a) => a.accountId === source.accountId))
          continue;
        source = this.get(uid, source.key);
        if (!source || !source.chats.some((c) => c.enabled)) continue;
        if (!source.sourceId || source.needsRegistration)
          return {
            kind: "register",
            key: source.key,
            provider: source.provider,
            registration: {
              accountId: source.accountId,
              deviceId: this.device,
              displayName: source.displayName,
              consentVersion: source.accountSync ? ACCOUNT_CONSENT_VERSION : CONSENT_VERSION,
            },
          };
        if (source.pending)
          return {
            kind: "ingest",
            key: source.key,
            provider: source.provider,
            sourceId: source.sourceId,
            batch: source.pending.batch,
          };
        const currentEnabled = source.chats.filter((c) => c.enabled);
        const conversation = currentEnabled[source.next % currentEnabled.length];
        const rows = await this.channels.messages(
          source.provider,
          conversation.id,
          100,
          conversation.before,
          source.provider === "discord" ? source.accountId : undefined,
        );
        // Recheck consent and identity after asynchronous provider work.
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
          continue;
        let messages;
        try {
          messages = rows
            .filter((m) => m.content?.trim() || m.attachments?.length)
            .map((m) => normalizedMessage(conversation, m));
        } catch (error) {
          // A message that can never sync is not an outage: say why, and move
          // on to the next chat instead of retrying this one forever.
          current.lastAttempt = Date.now();
          current.next = (source.next || 0) + 1;
          current.error = error.message;
          this.save(current);
          continue;
        }
        const changed = messages.filter(
          (m) =>
            this.db
              .prepare(
                "SELECT fingerprint FROM delivered WHERE source=? AND conversation=? AND id=?",
              )
              .get(source.key, conversation.id, m.messageId)?.fingerprint !== digest(m),
        );
        // Discord pagination uses the oldest snowflake, independent of presentation order.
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
        const keepPaging =
          rows.length === 100 &&
          (!currentChat.complete || !hasKnown);
        const progress = {
          before: keepPaging ? oldest : "",
          complete: currentChat.complete || rows.length < 100,
        };
        current.lastAttempt = Date.now();
        current.next = (source.next || 0) + 1;
        if (!changed.length) {
          Object.assign(currentChat, progress);
          this.save(current);
          continue;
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
      } catch {
        // A disconnected or malformed local source must not starve other
        // selected accounts. Persist safe status, never provider diagnostics.
        this.failed(uid, source.key);
      }
    }
    return null;
  }
  registered(uid, key, receipt) {
    const source = this.get(uid, key);
    if (!source || typeof receipt?.sourceId !== "string" || typeof receipt.cursor !== "string")
      throw new Error("Invalid cloud sync receipt.");
    if (source.pending && receipt.cursor === source.pending.batch.cursor)
      this.acknowledge(uid, key, receipt);
    else if (receipt.cursor !== source.cursor)
      throw new Error("Cloud sync checkpoint differs from this Mac. Pause sync and reconnect.");
    if (source.pending?.cancelled && receipt.cursor === source.cursor) {
      source.pending = null;
      this.save(source);
    }
    const fresh = this.get(uid, key);
    fresh.sourceId = receipt.sourceId;
    // This receipt confirms server-active state; local consent may have changed
    // while the request was in flight. Preserve the opposite pending transition.
    fresh.needsRegistration = !fresh.chats.some((chat) => chat.enabled);
    fresh.error = "";
    fresh.lastAttempt = Date.now();
    this.save(fresh);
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
      for (const message of pending.batch.messages)
        this.db
          .prepare("INSERT OR REPLACE INTO delivered VALUES(?,?,?,?)")
          .run(key, pending.conversation, message.messageId, digest(message));
      const chat = source.chats.find((c) => c.id === pending.conversation);
      Object.assign(chat, pending.progress);
      source.cursor = receipt.cursor;
      source.pending = null;
      source.lastSynced = new Date().toISOString();
      source.error = "";
      this.save(source);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  paused(uid, key) {
    const source = this.get(uid, key);
    if (source) {
      source.needsRegistration = source.chats.some((chat) => chat.enabled);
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
    const reason = sanitizeFailureReason(info.reason);
    // A checkpoint conflict (409) means the server cursor moved ahead or diverged;
    // re-register on the next tick so registered() reconciles the durable receipt.
    if (code === "desktop_chat_checkpoint_conflict" || status === 409) {
      source.needsRegistration = true;
    } else if ((status === 400 || status === 413) && source.pending) {
      // A permanently rejected page (invalid payload or oversized batch) must not
      // stay pinned at the head of the queue and starve every other selected chat.
      source.pending = null;
    }
    source.error = reason || DEFAULT_SYNC_ERROR;
    source.lastAttempt = Date.now();
    this.save(source);
  }
  close() {
    this.db.close();
  }
}
module.exports = { DesktopChatSync };

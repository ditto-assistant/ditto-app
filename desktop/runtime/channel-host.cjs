const fs = require("node:fs")
const { once } = require("node:events")
const path = require("node:path")
const { createHash } = require("node:crypto")
const { SendClaims } = require("./send-claims.cjs")
const { LocalChannels } = require("./src/channels.cjs")
const { DesktopChatSync } = require("./src/chat-sync.cjs")
const { createKnowledgePacket } = require("./src/packets.cjs")

const MAX_ATTACHMENTS = 10
const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024
const MAX_TOTAL_UPLOAD_BYTES = 100 * 1024 * 1024

const services = new Set([
  "discord",
  "telegram",
  ...(process.platform === "darwin" ? ["imessage"] : []),
])
// Messages on this Mac has no per-account identity; the local database is the account.
const IMESSAGE_ACCOUNT = "this-mac"
// Only the Go helpers implement a read-only receipt lookup. iMessage cannot prove
// an earlier attempt landed, so its uncertain sends stay fenced.
const receiptServices = new Set(["discord", "telegram"])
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
const safeAttachmentFilename = (name, index) => {
  const base = path
    .basename(String(name || "attachment"))
    .replace(/[^\w. -]/g, "_")
  const cleaned = base.replace(/^[.\s]+/, "").slice(0, 120)
  return cleaned || `attachment-${index + 1}`
}
const toUploadBuffer = (bytes) => {
  if (Buffer.isBuffer(bytes)) return bytes
  if (bytes instanceof Uint8Array)
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes instanceof ArrayBuffer) return Buffer.from(bytes)
  throw new Error("Attachment data is invalid.")
}

// Only named channel operations cross IPC. Provider credentials remain in the
// original native credential store; no token or arbitrary process/file API is exposed.
class ChannelRuntime {
  constructor({
    home,
    binaryDir,
    emit = () => {},
    Channels = LocalChannels,
    Sync = DesktopChatSync,
  }) {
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
    this.channels = new Channels(binaryDir, this.home, emit)
    this.sync = new Sync(this.home, this.channels)
    this.sends = new SendClaims(path.join(this.home, "send-claims.sqlite"))
    this.tails = new Map()
    this.operations = new Set()
    this.closing = false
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
      operation = (this.tails.get(service) || Promise.resolve())
        .catch(() => {})
        .then(() => this.perform(method, service, ...args))
      this.tails.set(service, operation)
      const done = () => {
        if (this.tails.get(service) === operation) this.tails.delete(service)
      }
      operation.then(done, done)
    } else operation = this.perform(method, service, ...args)
    return this.track(operation)
  }
  async verifyAccount(service, accountId) {
    if (typeof accountId !== "string" || !accountId || accountId.length > 256)
      throw new Error("Refresh this local account before acting.")
    const status = await this.status(service)
    if (!status.connected || status.user?.id !== accountId)
      throw new Error("This local account changed. Refresh before continuing.")
    return status
  }
  stageAttachments(attachments) {
    if (!Array.isArray(attachments) || attachments.length === 0)
      return { dir: null, paths: [], hashes: [] }
    if (attachments.length > MAX_ATTACHMENTS)
      throw new Error(
        `Discord messages support at most ${MAX_ATTACHMENTS} attachments.`
      )
    const dir = fs.mkdtempSync(path.join(this.home, `.upload-${process.pid}-`))
    fs.chmodSync(dir, 0o700)
    const paths = []
    const hashes = []
    let total = 0
    try {
      for (let i = 0; i < attachments.length; i += 1) {
        const item = attachments[i]
        if (!item || typeof item !== "object")
          throw new Error("Attachment data is invalid.")
        const buffer = toUploadBuffer(item.bytes)
        if (buffer.byteLength > MAX_ATTACHMENT_BYTES)
          throw new Error("An attachment exceeds the 25 MB local safety limit.")
        total += buffer.byteLength
        if (total > MAX_TOTAL_UPLOAD_BYTES)
          throw new Error("Attachments exceed the 100 MB local safety limit.")
        const name = safeAttachmentFilename(item.name, i)
        const subdir = path.join(dir, String(i))
        fs.mkdirSync(subdir, { mode: 0o700 })
        const target = path.join(subdir, name)
        fs.writeFileSync(target, buffer, { mode: 0o600 })
        paths.push(target)
        hashes.push(
          `${name}:${buffer.byteLength}:${createHash("sha256").update(buffer).digest("hex")}`
        )
      }
      return { dir, paths, hashes }
    } catch (error) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw error
    }
  }
  async perform(method, service, ...args) {
    if (this.closing) throw new Error("Local chats are closing.")
    if (!services.has(service)) throw new Error("Choose a local chat service.")
    switch (method) {
      case "status":
        return this.status(service)
      case "conversations":
        return this.channels.conversations(service)
      case "login":
        return this.channels.startLogin(service)
      case "cancel-login":
        return this.channels.cancelLogin(service)
      case "logout":
        return this.channels.logout(service)
      case "messages": {
        const id = conversation(args[0])
        const limit = args[1] ?? 80
        const beforeId = optionalId(args[2])
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
          throw new Error("Choose a supported history page size.")
        return this.channels.messages(service, id, limit, beforeId)
      }
      case "send": {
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
        if (rawAttachments.length > 0 && service !== "discord")
          throw new Error("Attachments are only supported for local Discord.")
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
        if (!status.connected || status.user?.id !== accountId)
          throw new Error("This local account changed. Refresh before sending.")
        const staged = this.stageAttachments(rawAttachments)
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
                service === "discord"
                  ? {
                      guildId,
                      replyToId,
                      attachmentPaths: staged.paths,
                    }
                  : undefined
              ),
            async () =>
              receiptServices.has(service)
                ? (
                    await this.channels
                      .sidecar(service)
                      .request("message.receipt", {
                        channelId: id,
                        idempotencyKey: actionId,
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
          guildId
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
        return this.channels.deleteMessage(service, id, messageId, guildId)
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
          guildId
        )
      }
      case "pins":
        if (service !== "discord")
          throw new Error(
            "Pinned messages are supported only for local Discord."
          )
        return this.channels.listPins(service, conversation(args[0]))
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
        return this.channels.pinMessage(service, id, messageId, pinned, guildId)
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
        return this.channels.sendTyping(service, id, guildId)
      }
      case "ack": {
        if (service !== "discord")
          throw new Error("Read receipts are supported only for local Discord.")
        const id = conversation(args[0])
        const messageId = requiredMessageId(args[1])
        const accountId = args[2]
        await this.verifyAccount(service, accountId)
        return this.channels.ackChannel(service, id, messageId)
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
        return this.channels.listMembers(service, id, guildId, query, limit)
      }
      case "friends":
        if (service !== "discord")
          throw new Error("Friends list is supported only for local Discord.")
        return this.channels.listFriends(service)
      case "open-dm": {
        if (service !== "discord")
          throw new Error("Opening DMs is supported only for local Discord.")
        const userId = requiredMessageId(args[0])
        const accountId = args[1]
        await this.verifyAccount(service, accountId)
        return this.channels.openDm(service, userId)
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
          guildId
        )
      }
      case "emojis":
        if (service !== "discord")
          throw new Error("Custom emojis are supported only for local Discord.")
        return this.channels.listEmojis(service, optionalId(args[0]))
      case "packet":
        return createKnowledgePacket(
          this.home,
          this.channels,
          service,
          conversation(args[0])
        )
      default:
        throw new Error("Unsupported local chat operation.")
    }
  }
  async status(service) {
    const status = await this.channels.status(service)
    return service === "imessage" && status.connected
      ? { ...status, user: { id: IMESSAGE_ACCOUNT, displayName: "This Mac" } }
      : status
  }
  syncCall(method, uid, ...args) {
    return this.track(this.performSync(method, uid, ...args))
  }
  async performSync(method, uid, ...args) {
    if (this.closing) throw new Error("Local chats are closing.")
    if (typeof uid !== "string" || !uid || uid.length > 256)
      throw new Error("Sign in with Ditto first.")
    switch (method) {
      case "status":
        return this.sync.status(uid)
      case "prepare":
        return this.sync.prepare(uid)
      case "select":
        if (args[0] !== "discord" || typeof args[2] !== "boolean")
          throw new Error("Unsupported local sync selection.")
        return this.sync.select(uid, args[0], conversation(args[1]), args[2])
      case "registered":
        return this.sync.registered(uid, args[0], args[1])
      case "ack":
        return this.sync.acknowledge(uid, args[0], args[1])
      case "paused":
        return this.sync.paused(uid, args[0])
      case "failed":
        return this.sync.failed(uid, args[0])
      default:
        throw new Error("Unsupported local sync operation.")
    }
  }
  close() {
    if (this.closed) return this.closed
    this.closing = true
    const children = Object.values(this.channels.clients)
      .map((client) => client.child)
      .filter(Boolean)
    const exits = children.map((child) =>
      child.exitCode !== null || child.signalCode !== null
        ? Promise.resolve()
        : once(child, "exit").catch(() => {})
    )
    this.channels.close()
    this.closed = Promise.allSettled([...exits, ...this.operations]).then(
      () => {
        this.sync.close()
        this.sends.close()
      }
    )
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

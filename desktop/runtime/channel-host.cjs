const fs = require("node:fs")
const { once } = require("node:events")
const path = require("node:path")
const { SendClaims } = require("./send-claims.cjs")
const { LocalChannels } = require("./src/channels.cjs")
const { DesktopChatSync } = require("./src/chat-sync.cjs")
const { createKnowledgePacket } = require("./src/packets.cjs")

const services = new Set([
  "discord",
  "telegram",
  "googlemessages",
  ...(process.platform === "darwin" ? ["imessage"] : []),
])
// Messages on this Mac has no per-account identity; the local database is the account.
const IMESSAGE_ACCOUNT = "this-mac"
// Only the Go helpers implement a read-only receipt lookup. Google Messages and
// iMessage cannot prove an earlier attempt landed, so their uncertain sends stay fenced.
const receiptServices = new Set(["discord", "telegram"])
const conversation = (value) => {
  if (typeof value !== "string" || !value || value.length > 150)
    throw new Error("Choose a conversation.")
  return value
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
    channelOptions = {},
  }) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    this.home = fs.realpathSync(home)
    this.channels = new Channels(binaryDir, this.home, emit, channelOptions)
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
    if (["send", "login", "logout", "cancel-login"].includes(method)) {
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
  async perform(method, service, ...args) {
    if (this.closing) throw new Error("Local chats are closing.")
    if (!services.has(service)) throw new Error("Choose a local chat service.")
    switch (method) {
      case "status":
        return this.status(service)
      case "conversations":
        return this.channels.conversations(service)
      case "login": {
        const method = args[0] ?? "qr"
        if (
          method !== "qr" &&
          !(service === "googlemessages" && method === "google")
        )
          throw new Error("Choose a supported sign-in method.")
        return this.channels.startLogin(service, method)
      }
      case "cancel-login":
        return this.channels.cancelLogin(service)
      case "logout":
        return this.channels.logout(service)
      case "messages": {
        const id = conversation(args[0])
        const limit = args[1] ?? 80
        if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
          throw new Error("Choose a supported history page size.")
        return this.channels.messages(service, id, limit)
      }
      case "send": {
        const id = conversation(args[0])
        const content = args[1]
        const actionId = args[2]
        const accountId = args[3]
        if (
          typeof content !== "string" ||
          !content.trim() ||
          content.length > 8000
        )
          throw new Error("Enter a message under 8,000 characters.")
        if (typeof actionId !== "string" || !/^[a-f0-9-]{36}$/i.test(actionId))
          throw new Error("A local send needs a stable intent identity.")
        if (
          typeof accountId !== "string" ||
          !accountId ||
          accountId.length > 256
        )
          throw new Error("Refresh this local account before sending.")
        const handle = args[4]
        if (
          service === "imessage" &&
          (typeof handle !== "string" || !handle || handle.length > 100)
        )
          throw new Error("This iMessage chat needs a verified recipient.")
        const status = await this.status(service)
        if (!status.connected || status.user?.id !== accountId)
          throw new Error("This local account changed. Refresh before sending.")
        return this.sends.run(
          { service, actionId, accountId, conversationId: id, text: content },
          () =>
            this.channels.send(
              service,
              id,
              content,
              service === "imessage" ? handle : undefined,
              actionId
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
      }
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

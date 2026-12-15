const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const { EventEmitter } = require("node:events")
const {
  ChannelRelay,
  channelRelayURL,
  channelAttachmentURL,
} = require("../src/channel-relay.cjs")

function fakeJwt(uid, expSeconds = Math.floor(Date.now() / 1000) + 3600) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url")
  const body = Buffer.from(JSON.stringify({ sub: uid, exp: expSeconds })).toString("base64url")
  return `${header}.${body}.sig`
}

class FakeWebSocket extends EventEmitter {
  static OPEN = 1
  static CLOSED = 3

  constructor(url, options) {
    super()
    this.url = url
    this.options = options
    this.readyState = FakeWebSocket.OPEN
    this.sent = []
    this.waiters = []
    FakeWebSocket.instances.push(this)
  }

  send(data) {
    const parsed = JSON.parse(data)
    this.sent.push(parsed)
    const remaining = []
    for (const waiter of this.waiters) {
      if (waiter.predicate(parsed)) waiter.resolve(parsed)
      else remaining.push(waiter)
    }
    this.waiters = remaining
  }

  waitFor(predicate) {
    const existing = this.sent.find(predicate)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => {
      this.waiters.push({ predicate, resolve })
    })
  }

  ping() {}

  terminate() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit("close")
  }
}
FakeWebSocket.instances = []

function makeRuntime(accounts) {
  const calls = []
  return {
    calls,
    async call(method, service, ...args) {
      calls.push({ method, service, args })
      switch (method) {
        case "status": {
          const matching = accounts.filter((a) => (a.service || "discord") === service)
          return {
            connected: matching.length > 0,
            accounts: matching.map((a) => ({
              accountId: a.accountId,
              connected: a.connected !== false,
              user: { id: a.accountId, displayName: a.displayName, handle: a.handle },
            })),
          }
        }
        case "conversations":
          return [
            {
              id: "ch-1",
              title: "#general",
              kind: "channel",
              guildId: "g-1",
              guildName: "Ditto",
              hasUnread: true,
            },
            { id: "dm-1", title: "Sam", kind: "dm", participants: [{ id: "42", displayName: "Sam" }] },
          ]
        case "messages":
          return [
            {
              id: "m-1",
              channelId: args[0],
              content: "hello",
              mentions: [{ id: "42", displayName: "New Name", avatarUrl: "private" }],
              pinned: true,
              threadId: "thread",
              timestamp: "2026-11-29T18:00:00Z",
              author: { id: "u-1", displayName: "Sam", handle: "sam", isSelf: false },
            },
          ]
        case "send":
          return {
            id: "m-sent",
            channelId: args[0],
            content: args[1],
            author: { id: args[3], isSelf: true },
          }
        case "react":
          return { ok: true }
        case "edit":
          return { id: args[1], content: args[2], editedAt: "2026-11-30T10:05:00Z" }
        case "delete":
          return { deleted: true, id: args[1], channelId: args[0] }
        case "typing":
          return { ok: true }
        default:
          throw new Error(`unexpected method ${method}`)
      }
    },
  }
}

test("channelRelayURL enforces trusted Ditto API hosts and optional dev localhost", () => {
  assert.equal(
    channelRelayURL("https://api.heyditto.ai").href,
    "wss://api.heyditto.ai/api/v5/desktop/channels/ws",
  )
  assert.equal(
    channelRelayURL("https://staging-api.heyditto.ai").pathname,
    "/api/v5/desktop/channels/ws",
  )
  assert.equal(
    channelRelayURL("https://pr-42-api.heyditto.ai").pathname,
    "/api/v5/desktop/channels/ws",
  )
  assert.equal(
    channelRelayURL("https://be-12-api.heyditto.ai").pathname,
    "/api/v5/desktop/channels/ws",
  )
  assert.throws(() => channelRelayURL("https://evil.example.com"))
  assert.throws(() => channelRelayURL("http://127.0.0.1:8080", false))
  assert.equal(
    channelRelayURL("http://127.0.0.1:8080", true).href,
    "ws://127.0.0.1:8080/api/v5/desktop/channels/ws",
  )
})

test("ChannelRelay pushes presence on ready and dispatches read, send, and react RPCs", async () => {
  FakeWebSocket.instances = []
  const runtime = makeRuntime([{ accountId: "acct-1", displayName: "Peyton", handle: "peyton" }])
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })

  const linkPromise = relay.link("uid-1", fakeJwt("uid-1"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  assert.ok(socket)
  const presencePromise = socket.waitFor((m) => m.type === "presence")
  const leaseID = crypto.randomUUID()
  socket.emit("message", JSON.stringify({ type: "ready", leaseID }))
  const status = await linkPromise
  assert.deepEqual(status, { connected: true, leaseID })

  const presence = await presencePromise
  assert.equal(presence.accounts.length, 1)
  assert.equal(presence.accounts[0].accountId, "acct-1")

  const deadline = Math.floor(Date.now() / 1000) + 60
  const convId = crypto.randomUUID()
  const convReplyPromise = socket.waitFor((m) => m.id === convId)
  socket.emit(
    "message",
    JSON.stringify({
      id: convId,
      service: "discord",
      action: "list_conversations",
      params: { query: "gen" },
      deadline,
    }),
  )
  const convReply = await convReplyPromise
  assert.equal(convReply.result.conversations.length, 1)
  assert.equal(convReply.result.conversations[0].id, "ch-1")

  async function readDiscord(action, params) {
    const id = crypto.randomUUID()
    const reply = socket.waitFor((m) => m.id === id)
    socket.emit("message", JSON.stringify({ id, service: "discord", action, params, deadline }))
    return (await reply).result
  }
  const dm = await readDiscord("list_conversations", { query: "dm-1" })
  assert.equal(dm.conversations[0].participants[0].id, "42")
  const page = await readDiscord("read_messages", { channelId: "dm-1" })
  assert.deepEqual(page.messages[0].mentions, [
    { id: "42", displayName: "New Name", handle: "", isSelf: false },
  ])
  assert.equal(page.messages[0].pinned, true)
  assert.equal(page.messages[0].threadId, "thread")

  const sendId = crypto.randomUUID()
  const actionId = crypto.randomUUID()
  const sendReplyPromise = socket.waitFor((m) => m.id === sendId)
  socket.emit(
    "message",
    JSON.stringify({
      id: sendId,
      service: "discord",
      action: "send_message",
      params: {
        channelId: "ch-1",
        content: "hi there",
        guildId: "g-1",
        replyToId: "m-1",
        actionId,
      },
      deadline,
    }),
  )
  const sendReply = await sendReplyPromise
  assert.equal(sendReply.result.sent, true)
  assert.equal(sendReply.result.accountId, "acct-1")
  const sendCall = runtime.calls.find((c) => c.method === "send")
  assert.equal(sendCall.args[2], actionId)
  assert.equal(sendCall.args[3], "acct-1")

  const reactId = crypto.randomUUID()
  const reactReplyPromise = socket.waitFor((m) => m.id === reactId)
  socket.emit(
    "message",
    JSON.stringify({
      id: reactId,
      service: "discord",
      action: "react_message",
      params: { channelId: "ch-1", messageId: "m-1", emoji: "🔥" },
      deadline,
    }),
  )
  const reactReply = await reactReplyPromise
  assert.equal(reactReply.result.ok, true)

  relay.stop()
  assert.deepEqual(relay.status(), { connected: false, leaseID: "" })
})

test("ChannelRelay enforces explicit accountId when multiple Discord accounts are connected", async () => {
  FakeWebSocket.instances = []
  const runtime = makeRuntime([
    { accountId: "acct-personal", displayName: "Personal", handle: "me" },
    { accountId: "acct-work", displayName: "Work", handle: "work" },
  ])
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  const linkPromise = relay.link("uid-2", fakeJwt("uid-2"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const deadline = Math.floor(Date.now() / 1000) + 60
  const reqId = crypto.randomUUID()
  const replyPromise = socket.waitFor((m) => m.id === reqId)
  socket.emit(
    "message",
    JSON.stringify({
      id: reqId,
      service: "discord",
      action: "send_message",
      params: { channelId: "ch-1", content: "ambiguous", actionId: crypto.randomUUID() },
      deadline,
    }),
  )
  const reply = await replyPromise
  assert.match(reply.error, /Multiple Discord accounts/)
  assert.equal(runtime.calls.filter((c) => c.method === "send").length, 0)

  // Duplicate frame ID is ignored synchronously before dispatch; verify via a
  // follow-up list_accounts call that no send occurred.
  socket.emit(
    "message",
    JSON.stringify({
      id: reqId,
      service: "discord",
      action: "send_message",
      params: {
        accountId: "acct-work",
        channelId: "ch-1",
        content: "dup",
        actionId: crypto.randomUUID(),
      },
      deadline,
    }),
  )
  const probeId = crypto.randomUUID()
  const probeReplyPromise = socket.waitFor((m) => m.id === probeId)
  socket.emit(
    "message",
    JSON.stringify({ id: probeId, service: "discord", action: "list_accounts", params: {}, deadline }),
  )
  const probeReply = await probeReplyPromise
  assert.equal(probeReply.result.requiresExplicitAccountId, true)
  assert.equal(runtime.calls.filter((c) => c.method === "send").length, 0)

  relay.stop()
})

test("ChannelRelay reuses frame ID as send actionId across reconnect retries", async () => {
  FakeWebSocket.instances = []
  const runtime = makeRuntime([
    { accountId: "acct-1", displayName: "Peyton", handle: "peyton" },
  ])
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  const frameId = crypto.randomUUID()
  const deadline = Math.floor(Date.now() / 1000) + 60

  const firstLink = relay.link("uid-retry", fakeJwt("uid-retry"), "http://127.0.0.1:8080")
  const socket1 = FakeWebSocket.instances[0]
  socket1.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await firstLink

  const reply1 = socket1.waitFor((m) => m.id === frameId)
  socket1.emit(
    "message",
    JSON.stringify({
      id: frameId,
      service: "discord",
      action: "send_message",
      params: { channelId: "ch-1", content: "idempotent retry" },
      deadline,
    }),
  )
  await reply1

  // Simulate relay disconnect/new lease clearing frame-level seen cache, then retry same frameId.
  relay.stop()
  const secondLink = relay.link("uid-retry", fakeJwt("uid-retry"), "http://127.0.0.1:8080")
  const socket2 = FakeWebSocket.instances[1]
  socket2.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await secondLink

  const reply2 = socket2.waitFor((m) => m.id === frameId)
  socket2.emit(
    "message",
    JSON.stringify({
      id: frameId,
      service: "discord",
      action: "send_message",
      params: { channelId: "ch-1", content: "idempotent retry" },
      deadline,
    }),
  )
  await reply2

  const sends = runtime.calls.filter((c) => c.method === "send")
  assert.equal(sends.length, 2)
  assert.equal(sends[0].args[2], frameId)
  assert.equal(sends[1].args[2], frameId)
  relay.stop()
})

test("ChannelRelay keeps relay open when dedup cache is full and resumes after expiry", async () => {
  FakeWebSocket.instances = []
  let clockMs = Date.now()
  const runtime = makeRuntime([
    { accountId: "acct-1", displayName: "Peyton", handle: "peyton" },
  ])
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
    maxSeen: 2,
    now: () => clockMs,
  })
  const linkPromise = relay.link("uid-cap", fakeJwt("uid-cap"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const deadline = Math.floor(clockMs / 1000) + 10
  for (let i = 0; i < 2; i += 1) {
    const id = crypto.randomUUID()
    const replyPromise = socket.waitFor((m) => m.id === id)
    socket.emit(
      "message",
      JSON.stringify({ id, service: "discord", action: "list_accounts", params: {}, deadline }),
    )
    const reply = await replyPromise
    assert.equal(reply.error, undefined)
    assert.equal(reply.result.accounts.length, 1)
  }
  assert.equal(relay.status().connected, true)

  // Third unique request while dedup cache is at capacity is rejected with busy
  // without dispatching or disconnecting the relay.
  const callsBeforeBusy = runtime.calls.length
  const busyId = crypto.randomUUID()
  const busyReplyPromise = socket.waitFor((m) => m.id === busyId)
  socket.emit(
    "message",
    JSON.stringify({ id: busyId, service: "discord", action: "list_accounts", params: {}, deadline }),
  )
  const busyReply = await busyReplyPromise
  assert.match(busyReply.error, /busy/i)
  assert.equal(runtime.calls.length, callsBeforeBusy)
  assert.equal(relay.status().connected, true)

  // Once prior seen entries expire, new work is admitted again on the same lease.
  clockMs += 15_000
  const nextId = crypto.randomUUID()
  const nextDeadline = Math.floor(clockMs / 1000) + 10
  const nextReplyPromise = socket.waitFor((m) => m.id === nextId)
  socket.emit(
    "message",
    JSON.stringify({
      id: nextId,
      service: "discord",
      action: "list_accounts",
      params: {},
      deadline: nextDeadline,
    }),
  )
  const nextReply = await nextReplyPromise
  assert.equal(nextReply.error, undefined)
  assert.equal(nextReply.result.accounts.length, 1)
  relay.stop()
})

test("ChannelRelay rejects mismatched JWT uid", async () => {
  const runtime = makeRuntime([])
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  await assert.rejects(
    () => relay.link("uid-a", fakeJwt("uid-b"), "http://127.0.0.1:8080"),
    /Sign in again/,
  )
})

test("ChannelRelay supports edit, delete, typing, and blocks forCloudSync on excluded chats", async () => {
  FakeWebSocket.instances = []
  const runtime = makeRuntime([{ accountId: "acct-1", displayName: "Peyton", handle: "peyton" }])
  runtime.sync = {
    isChatExcluded: (_uid, _service, _accountId, channelId) => channelId === "ch-excluded",
  }
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  const linkPromise = relay.link("uid-remote", fakeJwt("uid-remote"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const deadline = Math.floor(Date.now() / 1000) + 60
  const sendRpc = (action, params) => {
    const id = crypto.randomUUID()
    const replyPromise = socket.waitFor((m) => m.id === id)
    socket.emit("message", JSON.stringify({ id, service: "discord", action, params, deadline }))
    return replyPromise
  }

  const excludedReply = await sendRpc("read_messages", {
    accountId: "acct-1",
    channelId: "ch-excluded",
    forCloudSync: true,
  })
  assert.match(excludedReply.error, /excluded from cloud sync/i)

  const editReply = await sendRpc("edit_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-1",
    content: "edited remotely",
  })
  assert.equal(editReply.result.ok, true)
  assert.equal(editReply.result.editedAt, "2026-11-30T10:05:00Z")

  const delReply = await sendRpc("delete_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-1",
  })
  assert.equal(delReply.result.deleted, true)

  const typingReply = await sendRpc("send_typing", {
    accountId: "acct-1",
    channelId: "ch-1",
  })
  assert.equal(typingReply.result.ok, true)

  relay.stop()
})

test("ChannelRelay downloads staged attachments, echoes cross-device mutations locally, and advertises capabilities", async () => {
  FakeWebSocket.instances = []
  const runtime = makeRuntime([
    { accountId: "acct-1", displayName: "Owner", handle: "owner" },
  ])
  const clearedCaches = []
  runtime.channels = {
    clearConversationCache(service, accountId) {
      clearedCaches.push({ service, accountId })
    },
  }
  const origCall = runtime.call
  runtime.call = async (method, service, ...args) => {
    const res = await origCall(method, service, ...args)
    if (method === "send") {
      const opts = args[5] || {}
      return {
        ...res,
        timestamp: "2026-12-02T12:00:00Z",
        attachments: (opts.attachments || []).map((att, idx) => ({
          id: `att-${idx}`,
          filename: att.name,
          contentType: att.contentType || "application/octet-stream",
          size: att.bytes.byteLength,
          url: `https://cdn.discordapp.com/attachments/ch-1/att-${idx}/${encodeURIComponent(att.name)}`,
        })),
      }
    }
    return res
  }

  const emitted = []
  const fetched = []
  const transferId = crypto.randomUUID()
  const imageBytes = Buffer.from("\x89PNG\r\n\x1a\nfrom-mobile")
  const token = fakeJwt("uid-att")

  assert.equal(
    channelAttachmentURL("https://api.heyditto.ai", transferId).href,
    `https://api.heyditto.ai/api/v5/desktop/channels/attachments/${transferId}`,
  )
  assert.throws(() => channelAttachmentURL("https://api.heyditto.ai", "not-a-uuid"))
  assert.throws(() => channelAttachmentURL("https://evil.example.com", transferId))

  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
    emit: (ev) => emitted.push(ev),
    fetchImpl: async (url, init) => {
      fetched.push({ url, init })
      if (url.endsWith("/" + transferId)) {
        return new Response(imageBytes, {
          status: 200,
          headers: { "content-type": "application/octet-stream" },
        })
      }
      return new Response(null, { status: 302, headers: { location: "https://evil.example.com" } })
    },
  })

  const linkPromise = relay.link("uid-att", token, "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  const presencePromise = socket.waitFor((m) => m.type === "presence")
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const presence = await presencePromise
  assert.deepEqual(presence.capabilities, ["send_attachments"])

  // Media sends carry deadlines up to 350s (aligned with backend defaultSendMediaTimeout) and may omit text content.
  const mediaDeadline = Math.floor(Date.now() / 1000) + 350
  const sendRpc = (action, params, deadline = mediaDeadline) => {
    const id = crypto.randomUUID()
    const replyPromise = socket.waitFor((m) => m.id === id)
    socket.emit("message", JSON.stringify({ id, service: "discord", action, params, deadline }))
    return replyPromise
  }

  const actionId = crypto.randomUUID()
  const sendReply = await sendRpc("send_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    guildId: "g-1",
    content: "",
    actionId,
    attachments: [
      {
        id: transferId,
        name: "mobile-photo.png",
        contentType: "image/png",
        size: imageBytes.byteLength,
      },
    ],
  })
  assert.equal(sendReply.error, undefined)
  assert.equal(sendReply.result.sent, true)
  assert.equal(sendReply.result.message.attachments.length, 1)
  assert.equal(sendReply.result.message.attachments[0].filename, "mobile-photo.png")

  assert.equal(fetched.length, 1)
  assert.equal(
    fetched[0].url,
    `http://127.0.0.1:8080/api/v5/desktop/channels/attachments/${transferId}`,
  )
  assert.equal(fetched[0].init.headers.Authorization, `Bearer ${token}`)
  assert.equal(fetched[0].init.redirect, "manual")

  const sendCall = runtime.calls.find((c) => c.method === "send")
  assert.equal(sendCall.args[1], "")
  assert.equal(sendCall.args[5].attachments.length, 1)
  assert.equal(sendCall.args[5].attachments[0].name, "mobile-photo.png")
  assert.equal(sendCall.args[5].attachments[0].contentType, "image/png")
  assert.deepEqual(Buffer.from(sendCall.args[5].attachments[0].bytes), imageBytes)
  assert.deepEqual(clearedCaches, [{ service: "discord", accountId: "acct-1" }])

  // Immediate local echo emitted for the cross-device send.
  const createdEvent = emitted.find((e) => e.event === "message.created")
  assert.ok(createdEvent, "expected immediate local message.created echo")
  assert.equal(createdEvent.service, "discord")
  assert.equal(createdEvent.accountId, "acct-1")
  assert.equal(createdEvent.data.id, "m-sent")
  assert.equal(createdEvent.data.channelId, "ch-1")
  assert.equal(createdEvent.data.guildId, "g-1")
  assert.equal(createdEvent.data.author.isSelf, true)
  assert.equal(createdEvent.data.attachments.length, 1)

  // Redirect responses when fetching staged attachments must fail closed before calling send.
  const redirectTransferId = crypto.randomUUID()
  const redirectReply = await sendRpc("send_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    content: "should not send",
    actionId: crypto.randomUUID(),
    attachments: [{ id: redirectTransferId, name: "evil.png", size: 12 }],
  })
  assert.match(redirectReply.error, /redirect/i)
  assert.equal(runtime.calls.filter((c) => c.method === "send").length, 1)

  // Remote edit, react, and delete also emit immediate local events.
  await sendRpc("edit_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-sent",
    content: "edited from mobile",
  })
  const updatedEvent = emitted.find((e) => e.event === "message.updated")
  assert.ok(updatedEvent)
  assert.equal(updatedEvent.data.id, "m-sent")
  assert.equal(updatedEvent.data.content, "edited from mobile")

  await sendRpc("react_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-sent",
    emoji: "party:123456789012345678",
    remove: false,
  })
  const reactEvent = emitted.find((e) => e.event === "message.reaction.added")
  assert.ok(reactEvent)
  assert.equal(reactEvent.data.emoji, ":party:")
  assert.equal(reactEvent.data.customEmojiId, "discord:party:123456789012345678")
  assert.equal(reactEvent.data.isSelf, true)

  await sendRpc("react_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-sent",
    emoji: "discord:a:parrot:123456789012345679",
    remove: true,
  })
  const removeCustomEvent = emitted.find(
    (e) => e.event === "message.reaction.removed",
  )
  assert.ok(removeCustomEvent)
  assert.equal(removeCustomEvent.data.emoji, ":parrot:")
  assert.equal(
    removeCustomEvent.data.customEmojiId,
    "discord:a:parrot:123456789012345679",
  )
  assert.equal(removeCustomEvent.data.isSelf, true)

  await sendRpc("delete_message", {
    accountId: "acct-1",
    channelId: "ch-1",
    messageId: "m-sent",
  })
  const deletedEvent = emitted.find((e) => e.event === "message.deleted")
  assert.ok(deletedEvent)
  assert.equal(deletedEvent.data.id, "m-sent")

  relay.stop()
})

test("ChannelRelay aborts relayed attachment send when frame deadline expires during download", async () => {
  FakeWebSocket.instances = []
  let clockMs = Date.now()
  const runtime = makeRuntime([
    { accountId: "acct-1", displayName: "Owner", handle: "owner" },
  ])
  const transferId = crypto.randomUUID()
  const token = fakeJwt("uid-deadline")
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
    now: () => clockMs,
    fetchImpl: async () => {
      // Simulate a slow download that finishes after the frame deadline passed.
      clockMs += 20_000
      return new Response(Buffer.from("\x89PNG\r\n\x1a\nlate"), {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
      })
    },
  })

  const linkPromise = relay.link("uid-deadline", token, "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const id = crypto.randomUUID()
  const replyPromise = socket.waitFor((m) => m.id === id)
  socket.emit(
    "message",
    JSON.stringify({
      id,
      service: "discord",
      action: "send_message",
      params: {
        accountId: "acct-1",
        channelId: "ch-1",
        content: "late image",
        actionId: crypto.randomUUID(),
        attachments: [{ id: transferId, name: "late.png", contentType: "image/png", size: 12 }],
      },
      deadline: Math.floor(clockMs / 1000) + 10,
    }),
  )
  const reply = await replyPromise
  assert.match(reply.error, /timed out before sending/i)
  assert.equal(runtime.calls.filter((c) => c.method === "send").length, 0)
  relay.stop()
})

test("ChannelRelay enforces Google Messages attachment limits and provider-specific errors", async () => {
  FakeWebSocket.instances = []
  const runtime = makeRuntime([
    { service: "googlemessages", accountId: "gm-1", displayName: "Peyton", handle: "+15551234567" },
  ])
  const token = fakeJwt("uid-gm")
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
    fetchImpl: async () => new Response(Buffer.from("ok"), { status: 200 }),
  })

  const linkPromise = relay.link("uid-gm", token, "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const deadline = Math.floor(Date.now() / 1000) + 60
  const sendGm = (attachments) => {
    const id = crypto.randomUUID()
    const replyPromise = socket.waitFor((m) => m.id === id)
    socket.emit(
      "message",
      JSON.stringify({
        id,
        service: "googlemessages",
        action: "send_message",
        params: {
          accountId: "gm-1",
          channelId: "conv-1",
          content: "",
          actionId: crypto.randomUUID(),
          attachments,
        },
        deadline,
      }),
    )
    return replyPromise
  }

  // >5 files must fail with Google Messages copy (not Discord's 10-file limit).
  const sixFiles = Array.from({ length: 6 }, (_, i) => ({
    id: crypto.randomUUID(),
    name: `img-${i}.png`,
    contentType: "image/png",
    size: 100,
  }))
  const countReply = await sendGm(sixFiles)
  assert.match(countReply.error, /Google Messages messages support at most 5 attachments/i)

  // >10 MiB single file must fail with Google Messages copy (not Discord's 25 MiB limit).
  const sizeReply = await sendGm([
    {
      id: crypto.randomUUID(),
      name: "huge.mp4",
      contentType: "video/mp4",
      size: 11 * 1024 * 1024,
    },
  ])
  assert.match(sizeReply.error, /Google Messages upload size limit/i)
  assert.equal(runtime.calls.filter((c) => c.method === "send").length, 0)
  relay.stop()
})

test("ChannelRelay paginates list_conversations with offset, limit, total, and hasMore", async () => {
  FakeWebSocket.instances = []
  const manyConversations = Array.from({ length: 125 }, (_, i) => ({
    id: `conv-${i}`,
    title: i === 120 ? "Beyond Page Contact" : `Contact ${String(i).padStart(3, "0")}`,
    kind: "dm",
    hasUnread: false,
    latestMessageAt: "2026-12-09T00:00:00Z",
  }))
  const baseRuntime = makeRuntime([
    { service: "googlemessages", accountId: "gm-1", displayName: "Owner", handle: "+15550192834" },
  ])
  const runtime = {
    calls: baseRuntime.calls,
    async call(method, service, ...args) {
      if (method === "conversations") {
        baseRuntime.calls.push({ method, service, args })
        return manyConversations
      }
      return baseRuntime.call(method, service, ...args)
    },
  }
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  const linkPromise = relay.link("uid-page", fakeJwt("uid-page"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const deadline = Math.floor(Date.now() / 1000) + 60
  const listPage = (params) => {
    const id = crypto.randomUUID()
    const replyPromise = socket.waitFor((m) => m.id === id)
    socket.emit(
      "message",
      JSON.stringify({
        id,
        service: "googlemessages",
        action: "list_conversations",
        params: { accountId: "gm-1", ...params },
        deadline,
      }),
    )
    return replyPromise
  }

  const page1 = await listPage({ limit: 100, offset: 0 })
  assert.equal(page1.error, undefined)
  assert.equal(page1.result.conversations.length, 100)
  assert.equal(page1.result.conversations[0].id, "conv-0")
  assert.equal(page1.result.conversations[99].id, "conv-99")
  assert.equal(page1.result.total, 125)
  assert.equal(page1.result.offset, 0)
  assert.equal(page1.result.hasMore, true)

  const page2 = await listPage({ limit: 100, offset: 100 })
  assert.equal(page2.error, undefined)
  assert.equal(page2.result.conversations.length, 25)
  assert.equal(page2.result.conversations[0].id, "conv-100")
  assert.equal(page2.result.conversations[20].id, "conv-120")
  assert.equal(page2.result.total, 125)
  assert.equal(page2.result.offset, 100)
  assert.equal(page2.result.hasMore, false)

  const pastEnd = await listPage({ limit: 100, offset: 500 })
  assert.equal(pastEnd.error, undefined)
  assert.equal(pastEnd.result.conversations.length, 0)
  assert.equal(pastEnd.result.total, 125)
  assert.equal(pastEnd.result.offset, 125)
  assert.equal(pastEnd.result.hasMore, false)

  const invalidOffset = await listPage({ limit: 10, offset: -5 })
  assert.equal(invalidOffset.error, undefined)
  assert.equal(invalidOffset.result.conversations.length, 10)
  assert.equal(invalidOffset.result.conversations[0].id, "conv-0")
  assert.equal(invalidOffset.result.offset, 0)
  assert.equal(invalidOffset.result.hasMore, true)

  const filteredPage = await listPage({ query: "contact 0", limit: 5, offset: 5 })
  assert.equal(filteredPage.error, undefined)
  assert.equal(filteredPage.result.conversations.length, 5)
  assert.equal(filteredPage.result.conversations[0].id, "conv-5")
  assert.equal(filteredPage.result.total, 100)
  assert.equal(filteredPage.result.offset, 5)
  assert.equal(filteredPage.result.hasMore, true)

  relay.stop()
})

test("ChannelRelay supports LinkedIn DM list_conversations and send_message with beforeSend fence", async () => {
  FakeWebSocket.instances = []
  const baseRuntime = makeRuntime([
    { service: "linkedin", accountId: "li-1", displayName: "Peyton Spencer", handle: "peyton-spencer" },
  ])
  let sawBeforeSend = false
  const runtime = {
    calls: baseRuntime.calls,
    async call(method, service, ...args) {
      if (method === "send" && service === "linkedin") {
        const opts = args[5]
        sawBeforeSend = typeof opts?.beforeSend === "function"
        if (sawBeforeSend) opts.beforeSend()
        return {
          id: "li-msg-55",
          accountId: "li-1",
          channelId: args[0],
          content: args[1],
          nonce: args[2],
          timestamp: "2026-12-13T19:00:00.000Z",
          author: { displayName: "Peyton Spencer", isSelf: true },
        }
      }
      return baseRuntime.call(method, service, ...args)
    },
  }
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  const linkPromise = relay.link("uid-li", fakeJwt("uid-li"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const actionId = "44444444-4444-4444-8444-444444444444"
  const reqId = crypto.randomUUID()
  const replyPromise = socket.waitFor((m) => m.id === reqId)
  socket.emit(
    "message",
    JSON.stringify({
      id: reqId,
      service: "linkedin",
      action: "send_message",
      params: {
        accountId: "li-1",
        channelId: "li-thread-1",
        content: "Approved LinkedIn reply",
        actionId,
      },
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  )
  const reply = await replyPromise
  assert.equal(reply.error, undefined)
  assert.equal(sawBeforeSend, true)
  assert.equal(reply.result.sent, true)
  assert.equal(reply.result.service, "linkedin")
  assert.equal(reply.result.message.id, "li-msg-55")
  assert.equal(reply.result.message.nonce, actionId)
  relay.stop()
})

test("ChannelRelay omits send_attachments for LinkedIn-only relay and rejects LinkedIn attachments before downloading", async () => {
  FakeWebSocket.instances = []
  let fetchCalls = 0
  const runtime = makeRuntime([
    { service: "linkedin", accountId: "li-1", displayName: "Peyton Spencer", handle: "peyton-spencer" },
  ])
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    services: ["linkedin"],
    WebSocketImpl: FakeWebSocket,
    fetchImpl: async () => {
      fetchCalls += 1
      throw new Error("should not download staged attachments for linkedin")
    },
    allowLocal: true,
  })
  const linkPromise = relay.link("uid-li", fakeJwt("uid-li"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  const presencePromise = socket.waitFor((m) => m.type === "presence")
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linkPromise

  const presence = await presencePromise
  assert.deepEqual(presence.capabilities, [])

  const reqId = crypto.randomUUID()
  const replyPromise = socket.waitFor((m) => m.id === reqId)
  socket.emit(
    "message",
    JSON.stringify({
      id: reqId,
      service: "linkedin",
      action: "send_message",
      params: {
        accountId: "li-1",
        channelId: "li-thread-1",
        content: "With file",
        actionId: "66666666-6666-4666-8666-666666666666",
        attachments: [
          {
            transferId: "77777777-7777-4777-8777-777777777777",
            name: "doc.pdf",
            size: 10,
            sha256: "a".repeat(64),
          },
        ],
      },
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  )
  const reply = await replyPromise
  assert.match(reply.error || "", /LinkedIn DMs do not support attachments/i)
  assert.equal(fetchCalls, 0)
  relay.stop()
})

const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const { EventEmitter } = require("node:events")
const { ChannelRelay, channelRelayURL } = require("../src/channel-relay.cjs")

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
        case "status":
          return {
            connected: accounts.length > 0,
            accounts: accounts.map((a) => ({
              accountId: a.accountId,
              connected: a.connected !== false,
              user: { id: a.accountId, displayName: a.displayName, handle: a.handle },
            })),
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
            { id: "dm-1", title: "Sam", kind: "dm" },
          ]
        case "messages":
          return [
            {
              id: "m-1",
              channelId: args[0],
              content: "hello",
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

"use strict"

const assert = require("node:assert/strict")
const { test } = require("node:test")
const { randomUUID } = require("node:crypto")
const { EventEmitter } = require("node:events")
const { CodingJobsRelay, CODING_JOBS_RELAY_TOOLS } = require("../src/coding-jobs-relay.cjs")
const { CODING_JOB_RELAY_ACTIONS, CodingJobDispatcher } = require("../src/coding-jobs.cjs")

const API = "https://api.heyditto.ai"

function fakeJwt(uid, expSeconds = Math.floor(Date.now() / 1000) + 3600) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url")
  const body = Buffer.from(JSON.stringify({ sub: uid, exp: expSeconds })).toString("base64url")
  return `${header}.${body}.signature-verified-by-server`
}

class FakeWebSocket extends EventEmitter {
  static OPEN = 1
  static CLOSED = 3
  static instances = []

  constructor(url, options) {
    super()
    this.url = url
    this.options = options
    this.readyState = FakeWebSocket.OPEN
    this.sent = []
    this.waiters = []
    this.terminated = false
    FakeWebSocket.instances.push(this)
  }

  send(data) {
    const parsed = JSON.parse(data)
    this.sent.push(parsed)
    this.waiters = this.waiters.filter((waiter) => {
      if (!waiter.predicate(parsed)) return true
      waiter.resolve(parsed)
      return false
    })
  }

  ping() {}

  terminate() {
    if (this.terminated) return
    this.terminated = true
    this.readyState = FakeWebSocket.CLOSED
    this.emit("close")
  }

  receive(frame) {
    this.emit("message", Buffer.from(JSON.stringify(frame)))
  }

  reply(id) {
    const existing = this.sent.find((message) => message.id === id)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => {
      this.waiters.push({ predicate: (message) => message.id === id, resolve })
    })
  }
}

function fakeDispatcher(handler) {
  const calls = []
  return {
    calls,
    async dispatchRelayAction(name, args, options) {
      calls.push({ name, args, options })
      return handler ? handler(name, args, options) : { name }
    },
  }
}

async function linked({ dispatcher = fakeDispatcher(), enabled = () => true, ...options } = {}) {
  FakeWebSocket.instances = []
  const changes = []
  const relay = new CodingJobsRelay({
    dispatcher,
    enabled,
    WebSocketImpl: FakeWebSocket,
    onChange: (status) => changes.push(status),
    ...options,
  })
  const token = fakeJwt("owner")
  const linking = relay.link("owner", token, API)
  const socket = FakeWebSocket.instances.at(-1)
  socket.receive({ type: "ready", leaseID: randomUUID() })
  const status = await linking
  return { relay, socket, dispatcher, changes, status, token }
}

function frame(turnID, method, params, overrides = {}) {
  return {
    id: randomUUID(),
    turnID,
    method,
    params,
    deadline: Math.floor(Date.now() / 1000) + 15,
    ...overrides,
  }
}

async function rpc(socket, request) {
  socket.receive(request)
  return (await socket.reply(request.id)).result
}

/** Resolves once pending async frame handling has run. */
const settle = () => new Promise((resolve) => setImmediate(resolve))

test("relay tools are exactly the dispatcher's relay actions", () => {
  assert.deepEqual([...CODING_JOBS_RELAY_TOOLS].sort(), [...CODING_JOB_RELAY_ACTIONS].sort())
})

test("connects to the desktop tools relay and advertises coding_jobs", async () => {
  const { relay, socket, status, token } = await linked()
  assert.equal(socket.url.protocol, "wss:")
  assert.equal(socket.url.host, "api.heyditto.ai")
  assert.equal(socket.url.pathname, "/api/v5/desktop/tools/ws")
  assert.equal(socket.url.searchParams.get("advertise"), "coding_jobs")
  assert.equal(socket.options.headers.Authorization, `Bearer ${token}`)
  assert.equal(socket.options.maxPayload, 128 * 1024)
  assert.equal(status.connected, true)
  relay.stop()

  const unsupported = new CodingJobsRelay({
    dispatcher: fakeDispatcher(),
    enabled: () => true,
    WebSocketImpl: FakeWebSocket,
  })
  await assert.rejects(
    unsupported.link("owner", fakeJwt("owner"), `${API}?advertise=other`),
    /Unsupported Ditto API/
  )
  await assert.rejects(
    unsupported.link("owner", fakeJwt("owner"), "https://evil.example.com"),
    /Unsupported Ditto API/
  )
})

test("ready handshake sets the lease; a bad ready frame disconnects", async () => {
  const { relay, changes, status } = await linked()
  assert.equal(status.connected, true)
  assert.match(status.leaseID, /^[a-f0-9-]{36}$/)
  assert.deepEqual(changes.at(-1), status)
  relay.stop()

  FakeWebSocket.instances = []
  const bad = new CodingJobsRelay({
    dispatcher: fakeDispatcher(),
    enabled: () => true,
    WebSocketImpl: FakeWebSocket,
  })
  const linking = bad.link("owner", fakeJwt("owner"), API)
  const socket = FakeWebSocket.instances.at(-1)
  socket.receive({ type: "ready", leaseID: "not-a-uuid" })
  await assert.rejects(linking, /disconnected/)
  assert.equal(socket.terminated, true)
  assert.equal(bad.status().connected, false)
})

test("refuses tokens for another account or already expired", async () => {
  const relay = new CodingJobsRelay({
    dispatcher: fakeDispatcher(),
    enabled: () => true,
    WebSocketImpl: FakeWebSocket,
  })
  await assert.rejects(relay.link("owner", fakeJwt("someone-else"), API), /Sign in again/)
  await assert.rejects(
    relay.link("owner", fakeJwt("owner", Math.floor(Date.now() / 1000) - 5), API),
    /Sign in again/
  )
  await assert.rejects(relay.link("owner", "not-a-jwt", API), /Sign in again/)
})

test("open, call and close a turn; apiBase and the opt-in reach the dispatcher", async () => {
  const dispatcher = fakeDispatcher((name, args) => ({ name, echo: args }))
  const { relay, socket } = await linked({ dispatcher, accountKey: (uid) => `acct:${uid}` })
  const turnID = randomUUID()

  assert.deepEqual(await rpc(socket, frame(turnID, "open")), { ok: true })
  const called = await rpc(
    socket,
    frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } })
  )
  assert.deepEqual(called, {
    ok: true,
    result: { name: "coding_jobs.get", echo: { id: "job-1" } },
  })
  assert.deepEqual(dispatcher.calls.at(-1).options, {
    allowDispatch: true,
    apiBase: API,
    account: "acct:owner",
  })
  assert.deepEqual(await rpc(socket, frame(turnID, "close")), { ok: true })

  const afterClose = await rpc(
    socket,
    frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } })
  )
  assert.equal(afterClose.ok, false)
  assert.equal(afterClose.code, "unavailable")
  assert.equal(dispatcher.calls.length, 1)
  relay.stop()
})

test("a dispatch while remote jobs are off answers code disabled", async () => {
  const dispatcher = new CodingJobDispatcher({
    allowedWorkspaces: () => [],
    startHarness: () => {
      throw new Error("must not start")
    },
    cancelHarness: () => {},
    detectHarnesses: () => [],
    detectInference: async () => ({ status: { state: "unreachable", models: [] }, proxy: null }),
  })
  const { relay, socket } = await linked({ dispatcher, allowDispatch: () => false })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))
  const result = await rpc(
    socket,
    frame(turnID, "call", {
      name: "coding_jobs.dispatch",
      arguments: { requestId: randomUUID(), harness: "claude", prompt: "Fix the test" },
    })
  )
  assert.equal(result.ok, false)
  assert.equal(result.code, "disabled")
  assert.equal(result.retryable, false)
  assert.match(result.error, /turned off/)
  relay.stop()
})

test("dispatcher errors keep their code and retryable flag, trimmed to 800 characters", async () => {
  const dispatcher = fakeDispatcher(() => {
    throw Object.assign(new Error("x".repeat(2000)), { code: "busy", retryable: true })
  })
  const { relay, socket } = await linked({ dispatcher })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))
  const result = await rpc(
    socket,
    frame(turnID, "call", { name: "coding_jobs.capabilities", arguments: {} })
  )
  assert.equal(result.ok, false)
  assert.equal(result.code, "busy")
  assert.equal(result.retryable, true)
  assert.equal(result.error.length, 800)
  relay.stop()
})

test("rejects tools outside the coding job actions and invalid arguments", async () => {
  const dispatcher = fakeDispatcher()
  const { relay, socket } = await linked({ dispatcher })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))

  const unknown = await rpc(socket, frame(turnID, "call", { name: "memory.search", arguments: {} }))
  assert.equal(unknown.ok, false)
  assert.equal(unknown.code, "unavailable")

  const badArgs = await rpc(
    socket,
    frame(turnID, "call", { name: "coding_jobs.get", arguments: ["job-1"] })
  )
  assert.equal(badArgs.ok, false)
  assert.equal(badArgs.code, "invalid_request")

  const method = await rpc(socket, frame(turnID, "exec"))
  assert.equal(method.ok, false)
  assert.equal(method.code, "unsupported")
  assert.equal(dispatcher.calls.length, 0)
  relay.stop()
})

test("drops frames with bad ids, expired or distant deadlines, and replays", async () => {
  const dispatcher = fakeDispatcher()
  const { relay, socket } = await linked({ dispatcher })
  const turnID = randomUUID()
  const nowSeconds = Math.floor(Date.now() / 1000)
  const sentBefore = socket.sent.length

  socket.receive(frame(turnID, "open", undefined, { id: "not-a-uuid" }))
  socket.receive(frame("not-a-uuid", "open"))
  socket.receive(frame(turnID, "open", undefined, { deadline: nowSeconds - 5 }))
  socket.receive(frame(turnID, "open", undefined, { deadline: nowSeconds + 600 }))
  socket.receive(frame(turnID, "open", undefined, { deadline: "soon" }))
  await settle()
  assert.equal(socket.sent.length, sentBefore)
  assert.equal(relay.turns.size, 0)

  const open = frame(turnID, "open")
  assert.deepEqual(await rpc(socket, open), { ok: true })
  const call = frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } })
  await rpc(socket, call)
  socket.receive(call)
  socket.receive(open)
  await settle()
  assert.equal(socket.sent.filter((message) => message.id === call.id).length, 1)
  assert.equal(socket.sent.filter((message) => message.id === open.id).length, 1)
  assert.equal(dispatcher.calls.length, 1)
  relay.stop()
})

test("replies over the frame cap become a short too_large error", async () => {
  const dispatcher = fakeDispatcher(() => ({ output: "y".repeat(200 * 1024) }))
  const { relay, socket } = await linked({ dispatcher })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))
  const result = await rpc(
    socket,
    frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } })
  )
  assert.equal(result.ok, false)
  assert.equal(result.code, "too_large")
  assert.ok(Buffer.byteLength(JSON.stringify(socket.sent.at(-1))) < 1024)
  relay.stop()
})

test("answers busy beyond the pending limit without dropping the lease", async () => {
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const dispatcher = fakeDispatcher(() => gate.then(() => ({ ok: 1 })))
  const { relay, socket } = await linked({ dispatcher })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))
  const calls = Array.from({ length: 8 }, () =>
    frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } })
  )
  for (const call of calls) socket.receive(call)
  const extra = frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-2" } })
  const busy = await rpc(socket, extra)
  assert.equal(busy.ok, false)
  assert.equal(busy.code, "busy")
  assert.equal(busy.retryable, true)
  assert.equal(relay.status().connected, true)
  release()
  const replies = await Promise.all(calls.map((call) => socket.reply(call.id)))
  assert.ok(replies.every((reply) => reply.result.ok))
  relay.stop()
})

test("turning the opt-in off stops answering and refuses to relink", async () => {
  let enabled = true
  const dispatcher = fakeDispatcher()
  const { relay, socket } = await linked({ dispatcher, enabled: () => enabled })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))

  enabled = false
  const sentBefore = socket.sent.length
  socket.receive(frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } }))
  await settle()
  assert.equal(socket.sent.length, sentBefore)
  assert.equal(dispatcher.calls.length, 0)

  const status = await relay.link("owner", fakeJwt("owner"), API)
  assert.deepEqual(status, { leaseID: "", connected: false })
  assert.equal(socket.terminated, true)
  assert.equal(relay.turns.size, 0)
  assert.equal(relay.seen.size, 0)
  assert.equal(relay.uid, "")
})

test("stop clears the link, turns, pending ids and replay state", async () => {
  const dispatcher = fakeDispatcher()
  const { relay, socket, changes } = await linked({ dispatcher })
  const turnID = randomUUID()
  await rpc(socket, frame(turnID, "open"))
  assert.equal(relay.turns.size, 1)
  assert.equal(relay.seen.size, 1)

  // A reconnect for the same account keeps replay protection.
  relay.stop()
  assert.equal(socket.terminated, true)
  assert.equal(relay.turns.size, 0)
  assert.equal(relay.seen.size, 1)
  assert.deepEqual(changes.at(-1), { leaseID: "", connected: false })

  // Sign-out or opt-out forgets everything.
  relay.stop({ clearSeen: true })
  assert.equal(relay.seen.size, 0)
  assert.equal(relay.pending.size, 0)
  assert.equal(relay.token, "")
  assert.equal(relay.base, "")

  // Stopping an already stopped relay does not notify again.
  const notified = changes.length
  relay.stop()
  assert.equal(changes.length, notified)

  // A late frame on the old socket is ignored.
  socket.receive(frame(turnID, "call", { name: "coding_jobs.get", arguments: { id: "job-1" } }))
  await settle()
  assert.equal(dispatcher.calls.length, 0)
})

test("switching accounts drops the previous account's replay state", async () => {
  const { relay, socket } = await linked()
  await rpc(socket, frame(randomUUID(), "open"))
  assert.equal(relay.seen.size, 1)
  const linking = relay.link("other", fakeJwt("other"), API)
  const next = FakeWebSocket.instances.at(-1)
  assert.notEqual(next, socket)
  assert.equal(relay.seen.size, 0)
  next.receive({ type: "ready", leaseID: randomUUID() })
  assert.equal((await linking).connected, true)
  assert.equal(relay.uid, "other")
  relay.stop()
})

test("a disconnect before ready rejects the link", async () => {
  FakeWebSocket.instances = []
  const relay = new CodingJobsRelay({
    dispatcher: fakeDispatcher(),
    enabled: () => true,
    WebSocketImpl: FakeWebSocket,
  })
  const linking = relay.link("owner", fakeJwt("owner"), API)
  FakeWebSocket.instances.at(-1).emit("close")
  await assert.rejects(linking, /disconnected/)
  assert.equal(relay.status().connected, false)
})

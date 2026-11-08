const assert = require("node:assert/strict")
const { test } = require("node:test")
const { createServer } = require("node:http")
const { randomUUID } = require("node:crypto")
const { once, EventEmitter } = require("node:events")
const { WebSocketServer } = require("ws")
const { OmniSynthRelay, relayURL } = require("../src/omnisynth-relay.cjs")

const token = (uid) => "fixture." + Buffer.from(JSON.stringify({ sub: uid, exp: Date.now() / 1000 + 3600 })).toString("base64url") + ".signature-verified-by-server"

test("backpressure preserves pending replies and the authenticated lease", async () => {
  let finish
  const result = new Promise((resolve) => { finish = resolve })
  const responses = []
  const socket = { readyState: 1, send: (data) => responses.push(JSON.parse(data)), terminate() {} }
  const relay = new OmniSynthRelay({ enabled: () => true, omnisynth: { state: () => result }, WebSocketImpl: { OPEN: 1 } })
  relay.socket = socket
  relay.leaseID = randomUUID()
  const turnID = randomUUID()
  relay.turns.set(turnID, Date.now() + 120000)
  const frame = () => ({ id: randomUUID(), turnID, method: "call", params: { name: "state" }, deadline: Math.floor(Date.now() / 1000) + 5 })
  const pending = Array.from({ length: 8 }, () => relay.handle(socket, frame()))
  await relay.handle(socket, frame())
  assert.equal(relay.status().connected, true, "A busy request disconnected the existing lease")
  assert.equal(responses[0].result.retryable, true)
  finish({ musicEngine: "strudel" })
  await Promise.all(pending)
  assert.equal(responses.filter((response) => response.result.ok).length, 8)
  assert.equal(relay.pending.size, 0)
})

test("revocation fences a pending ready frame", async () => {
  class Socket extends EventEmitter {
    static OPEN = 1
    readyState = 1
    terminate() { this.emit("close") }
  }
  let enabled = true
  const changes = []
  const relay = new OmniSynthRelay({ enabled: () => enabled, omnisynth: {}, WebSocketImpl: Socket, onChange: (status) => changes.push(status) })
  const linking = relay.link("owner", token("owner"), "https://api.heyditto.ai")
  const socket = relay.socket
  enabled = false
  relay.stop()
  socket.emit("message", Buffer.from(JSON.stringify({ type: "ready", leaseID: randomUUID() })))
  await assert.rejects(linking, /disconnected/)
  assert.equal(relay.status().connected, false)
  assert.ok(changes.every((status) => !status.connected))
})

test("closing during the availability probe cannot reopen a music turn", async () => {
  let finishProbe
  const probe = new Promise((resolve) => { finishProbe = resolve })
  const responses = []
  const socket = { readyState: 1, send: (data) => responses.push(JSON.parse(data)) }
  const relay = new OmniSynthRelay({ enabled: () => true, omnisynth: { status: () => probe }, WebSocketImpl: { OPEN: 1 } })
  relay.socket = socket
  relay.leaseID = randomUUID()
  const turnID = randomUUID()
  const frame = (method) => ({ id: randomUUID(), turnID, method, deadline: Math.floor(Date.now() / 1000) + 5 })
  const opening = relay.handle(socket, frame("open"))
  assert.equal(relay.turns.has(turnID), true)
  await relay.handle(socket, frame("close"))
  finishProbe({ running: true })
  await opening
  assert.equal(relay.turns.has(turnID), false)
  assert.equal(responses.at(-1).result.ok, false)
  assert.match(responses.at(-1).result.error, /closed/)
})

test("stopping an already disconnected relay does not notify or probe", async () => {
  const changes = []
  const relay = new OmniSynthRelay({ enabled: () => false, omnisynth: {}, onChange: (status) => changes.push(status) })
  assert.deepEqual(relay.stop(), { leaseID: "", connected: false })
  await relay.link("owner", token("owner"), "https://api.heyditto.ai")
  assert.equal(changes.length, 0)
  relay.leaseID = randomUUID()
  relay.stop()
  assert.deepEqual(changes, [{ leaseID: "", connected: false }])
  relay.stop()
  assert.equal(changes.length, 1)
})

test("music relay only sends owner login to approved Ditto origins", async () => {
  for (const base of ["https://evil.invalid", "https://api.heyditto.ai.evil.invalid", "http://api.heyditto.ai", "https://api.heyditto.ai:123", "https://user:password@api.heyditto.ai", "http://127.0.0.1:123"]) assert.throws(() => relayURL(base))
  assert.equal(relayURL("https://be-12-api.heyditto.ai").pathname, "/api/v5/desktop/tools/ws")
  assert.equal(relayURL("https://br-12-api.heyditto.ai").pathname, "/api/v5/desktop/tools/ws")
  const relay = new OmniSynthRelay({ enabled: () => true, omnisynth: {} })
  await assert.rejects(relay.link("owner", token("other"), "https://api.heyditto.ai"), /Sign in/)
  await assert.rejects(relay.link("owner", "fixture.bnVsbA.signature", "https://api.heyditto.ai"), /Sign in/)
})

test("music relay scopes turns, allowlists tools, deduplicates actions and revokes", async (t) => {
  const server = createServer()
  const ws = new WebSocketServer({ server })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => { ws.close(); server.close() })
  let enabled = true
  let statusFails = false
  let largeState = false
  const calls = []
  const relay = new OmniSynthRelay({ enabled: () => enabled, allowLocal: true, omnisynth: {
    status: async () => { if (statusFails) throw new Error("probe failed"); return { running: true } },
    state: async () => ({ musicEngine: "strudel", data: largeState ? "x".repeat(130 * 1024) : "" }),
    callTool: async (name, args) => { calls.push({ name, args }); return '{"playing":true}' },
  } })
  t.after(() => relay.stop())
  const connected = once(ws, "connection")
  const linked = relay.link("owner", token("owner"), `http://127.0.0.1:${server.address().port}`)
  const [socket] = await connected
  socket.send(JSON.stringify({ type: "ready", leaseID: randomUUID() }))
  assert.equal((await linked).connected, true)
  const turnID = randomUUID()
  async function request(method, params, turn = turnID) {
    const frame = { id: randomUUID(), turnID: turn, method, params, deadline: Math.floor(Date.now() / 1000) + 5 }
    const received = once(socket, "message")
    socket.send(JSON.stringify(frame))
    const [data] = await received
    const reply = JSON.parse(data)
    assert.equal(reply.id, frame.id)
    return { reply, frame }
  }
  assert.equal((await request("call", { name: "evaluate_strudel", arguments: { code: "s('sbd')" } })).reply.result.ok, false)
  assert.equal(calls.length, 0)
  statusFails = true
  for (let i = 0; i < 4; i++) {
    assert.equal((await request("open", undefined, randomUUID())).reply.result.ok, false)
    assert.equal(relay.turns.size, 0)
  }
  statusFails = false
  assert.equal((await request("open")).reply.result.ok, true)
  assert.equal((await request("call", { name: "read_file", arguments: {} })).reply.result.ok, false)
  assert.equal((await request("call", { name: "stop", arguments: { path: "/private" } })).reply.result.ok, false)
  const { reply, frame } = await request("call", { name: "evaluate_strudel", arguments: { code: "s('sbd')" } })
  assert.equal(reply.result.ok, true)
  socket.send(JSON.stringify(frame))
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(calls.length, 1, "An identical request id must not replay a musical action")
  largeState = true
  assert.equal((await request("call", { name: "state" })).reply.result.ok, false)
  assert.equal(relay.status().connected, true)
  assert.equal((await request("call", { name: "strudel_status" })).reply.result.ok, true)
  await request("close")
  assert.equal((await request("call", { name: "stop", arguments: {} })).reply.result.ok, false)
  enabled = false
  relay.stop()
  assert.equal(relay.status().connected, false)
  assert.equal(relay.turns.size, 0)
})

test("changed owner or refreshed credentials establish a newly authenticated socket", async (t) => {
  const server = createServer(), ws = new WebSocketServer({ server })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const relay = new OmniSynthRelay({ enabled: () => true, allowLocal: true, omnisynth: {} })
  t.after(() => { relay.stop(); ws.close(); server.close() })
  const base = `http://127.0.0.1:${server.address().port}`
  const firstToken = token("owner")
  async function connect(uid, value) {
    const connected = once(ws, "connection"), linking = relay.link(uid, value, base)
    const [socket, request] = await connected
    assert.equal(request.headers.authorization, `Bearer ${value}`)
    const leaseID = randomUUID()
    socket.send(JSON.stringify({ type: "ready", leaseID }))
    assert.equal((await linking).leaseID, leaseID)
    return leaseID
  }
  const firstLease = await connect("owner", firstToken)
  assert.equal((await relay.link("owner", firstToken, base)).leaseID, firstLease)
  const refreshedLease = await connect("owner", firstToken.replace(/signature-verified-by-server$/, "new-signature"))
  assert.notEqual(refreshedLease, firstLease)
  const otherLease = await connect("other", token("other"))
  assert.notEqual(otherLease, refreshedLease)
  relay.stop()
  assert.equal(relay.uid, "")
  assert.equal(relay.token, "")
})

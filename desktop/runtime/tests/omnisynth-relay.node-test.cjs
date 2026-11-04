const assert = require("node:assert/strict")
const { test } = require("node:test")
const { createServer } = require("node:http")
const { randomUUID } = require("node:crypto")
const { once } = require("node:events")
const { WebSocketServer } = require("ws")
const { OmniSynthRelay, relayURL } = require("../src/omnisynth-relay.cjs")

const token = (uid) => "fixture." + Buffer.from(JSON.stringify({ sub: uid, exp: Date.now() / 1000 + 3600 })).toString("base64url") + ".signature-verified-by-server"

test("music relay only sends owner login to approved Ditto origins", async () => {
  for (const base of ["https://evil.invalid", "https://api.heyditto.ai.evil.invalid", "http://api.heyditto.ai", "https://api.heyditto.ai:123", "https://user:password@api.heyditto.ai", "http://127.0.0.1:123"]) assert.throws(() => relayURL(base))
  assert.equal(relayURL("https://be-12-api.heyditto.ai").pathname, "/api/v5/desktop/tools/ws")
  const relay = new OmniSynthRelay({ enabled: () => true, omnisynth: {} })
  await assert.rejects(relay.link("owner", token("other"), "https://api.heyditto.ai"), /Sign in/)
})

test("music relay scopes turns, allowlists tools, deduplicates actions and revokes", async (t) => {
  const server = createServer()
  const ws = new WebSocketServer({ server })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => { ws.close(); server.close() })
  let enabled = true
  const calls = []
  const relay = new OmniSynthRelay({ enabled: () => enabled, allowLocal: true, omnisynth: {
    status: async () => ({ running: true }),
    state: async () => ({ musicEngine: "strudel" }),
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
  assert.equal((await request("open")).reply.result.ok, true)
  assert.equal((await request("call", { name: "read_file", arguments: {} })).reply.result.ok, false)
  assert.equal((await request("call", { name: "stop", arguments: { path: "/private" } })).reply.result.ok, false)
  const { reply, frame } = await request("call", { name: "evaluate_strudel", arguments: { code: "s('sbd')" } })
  assert.equal(reply.result.ok, true)
  socket.send(JSON.stringify(frame))
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(calls.length, 1, "An identical request id must not replay a musical action")
  await request("close")
  assert.equal((await request("call", { name: "stop", arguments: {} })).reply.result.ok, false)
  enabled = false
  relay.stop()
  assert.equal(relay.status().connected, false)
  assert.equal(relay.turns.size, 0)
})

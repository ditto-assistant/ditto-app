const { test } = require("node:test")
const assert = require("node:assert/strict")
const { randomUUID } = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { ChannelRuntime } = require("../channel-host.cjs")
const { GoogleMessagesWebChannel } = require("../src/google-messages-web-channel.cjs")

function fixture(t, restored = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-web-channel-"))
  const events = []
  const sends = []
  let active = restored
  const webConnector = {
    active: () => active,
    status: () => ({ connected: active, configured: true, loginPending: false,
      user: { id: "gm-web-1", displayName: "Test" } }),
    startLogin() { active = true; return this.status() },
    logout() { active = false },
    close() {},
    conversations: async accountId => [{ id: "conv-1", accountId }],
    messages: async (id, limit, beforeId, accountId) => [{ id: "msg-1", accountId, conversationId: id }],
    send: async (id, text, actionId, options) => {
      options.beforeSend()
      sends.push({ id, text, actionId, accountId: options.accountId })
      return { id: "ack-1", content: text }
    },
  }
  const runtime = new ChannelRuntime({
    home, binaryDir: home, allowLocal: true, emit: evt => events.push(evt),
    googleMessagesDeps: { webConnector, cancelSignIn() {} },
  })
  t.after(async () => {
    await runtime.close()
    fs.rmSync(home, { recursive: true, force: true })
  })
  const call = (op, ...args) => runtime.call(op, "googlemessages", ...args)
  return { runtime, webConnector, call, events, sends }
}

test("web pairing uses the normal Google Messages account and send-claim pipeline", async t => {
  const { call, events, sends } = fixture(t)
  const connected = await call("login", { method: "web" })
  assert.equal(connected.connected, true)
  assert.ok(events.some(event => event.event === "login.completed"))
  const account = (await call("status")).accounts[0].accountId
  assert.equal(account, "gm-web-1")
  assert.equal((await call("conversations"))[0].accountId, account)
  assert.equal((await call("messages", "conv-1", 20))[0].accountId, account)
  await assert.rejects(call("messages", "conv-1", 20, "older"), /Older/)
  const action = randomUUID()
  for (let i = 0; i < 2; i++) {
    assert.equal((await call("send", "conv-1", "hello", action, account)).id, "ack-1")
  }
  assert.deepEqual(sends, [{id:"conv-1", text:"hello", actionId:action, accountId:account}])
  await assert.rejects(call("send", "conv-1", "hello", randomUUID(), "wrong"))
  await call("logout")
  assert.equal((await call("status")).connected, false)
})

test("restored web sessions discard late reads and reject media and post-revocation sends", async t => {
  const { runtime, call, webConnector } = fixture(t, true)
  const channel = runtime.channels.googleMessages
  assert.equal((await call("status")).connected, true)
  await assert.rejects(channel.fetchAttachment("id"), /unavailable/)
  await assert.rejects(channel.ensureReadyForSend("gm-web-1", true), /text only/)
  await assert.rejects(channel.send("id", "text", randomUUID(), {
    accountId: "gm-web-1", beforeSend() { throw new Error("grant revoked") },
  }), /grant revoked/)
  webConnector.conversations = async () => {
    webConnector.logout()
    return [{ id: "stale" }]
  }
  await assert.rejects(call("conversations"), /account changed/)
})

test("pending pairing is fenced on cancellation and cannot overwrite a connected native account", async t => {
  t.mock.timers.enable({apis:["setTimeout"]})
  let active = false
  const events = []
  const channel = new GoogleMessagesWebChannel({
    status: () => ({connected:false}), stopSidecar() {},
  }, {
    active: () => active,
    startLogin() { active = true; return { loginPending:true } },
    cancelLogin() { active = false; return {connected:false} },
    status() { return {connected:true, user:{id:"gm-web-1"}} },
  }, evt => events.push(evt))
  await channel.startLogin({method:"web"})
  await channel.cancelLogin()
  t.mock.timers.tick(2000)
  assert.deepEqual(events.map(e=>e.event), ["connection.status"])
  channel.native.status = () => ({connected:true})
  await assert.rejects(channel.startLogin({method:"web"}), /Disconnect/)
})

test("the read-only browser cannot claim or deliver a send", async t => {
  const { call, webConnector, sends, runtime } = fixture(t, true)
  webConnector.readOnly = true
  const channel = runtime.channels.googleMessages
  const actionId = randomUUID()
  await assert.rejects(channel.ensureReadyForSend("gm-web-1", false), /Sending is unavailable/)
  await assert.rejects(channel.send("conv-1","text",actionId,{accountId:"gm-web-1"}), /Sending is unavailable/)
  await assert.rejects(call("send","conv-1","text",actionId,"gm-web-1"), /Sending is unavailable/)
  assert.deepEqual(sends, [])
})

test("agent relay reads the chosen opaque Messages thread under its paired account", async t => {
  const { ChannelRelay } = require("../src/channel-relay.cjs")
  const { runtime, webConnector, sends } = fixture(t, true)
  webConnector.readOnly = true
  webConnector.conversations = async accountId => [
    { id: "a_a=", title: "Example", accountId, readOnly: true },
    { id: "b-b=", title: "Example", accountId, readOnly: true },
  ]
  webConnector.messages = async (id, limit, beforeId, accountId) => {
    assert.equal(accountId, "gm-web-1")
    assert.equal(id, "b-b=")
    assert.equal(limit, 5)
    return [{ id: "m_1=", channelId: id, accountId, content: "Synthetic", timestamp: "",
      author: { displayName: "You", isSelf: true } }]
  }
  const relay = new ChannelRelay({ channelRuntime: runtime })
  const dispatch = (action, params) => relay.dispatch("googlemessages", action, params)
  const result = await dispatch("list_conversations", { query: "Example" })
  assert.equal(result.conversations.length, 2)
  const channelId = result.conversations[1].id
  const page = await dispatch("read_messages", { channelId, limit: 5, accountId: "gm-web-1" })
  assert.equal(page.messages[0].content, "Synthetic")
  assert.equal(page.messages[0].channelId, channelId)
  assert.equal(page.messages[0].author.isSelf, true)
  assert.equal(page.messages[0].timestamp, "")
  await assert.rejects(dispatch("read_messages", { channelId, accountId: "other" }))
  assert.deepEqual(sends, [])
})

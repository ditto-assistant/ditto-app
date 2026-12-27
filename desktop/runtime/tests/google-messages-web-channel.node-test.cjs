const { test } = require("node:test")
const assert = require("node:assert/strict")
const { randomUUID } = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { ChannelRelay } = require("../src/channel-relay.cjs")
const { ChannelRuntime } = require("../channel-host.cjs")
const {
  GoogleMessagesWebChannel,
  WINDOW_CLOSED,
  WINDOW_OPEN,
} = require("../src/google-messages-web-channel.cjs")
const { startChannelAgent } = require("../src/channel-agent.cjs")

function fixture(t, restored = false) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-web-channel-"))
  const events = []
  const sends = []
  let active = restored
  const webConnector = {
    active: () => active,
    activeAccountId: () => active ? "gm-web-1" : undefined,
    status: () => ({ connected: active, configured: true, loginPending: false,
      user: { id: "gm-web-1", displayName: "Test" } }),
    startLogin() { active = true; return this.status() },
    logout() { active = false },
    close() {},
    conversations: async accountId => [{ id: "conv-1", accountId }],
    messages: async (id, limit, beforeId, accountId) => [{ id: "msg-1", accountId, channelId: id }],
    send: async (id, text, actionId, options) => {
      options.beforeSend()
      sends.push({ id, text, actionId, accountId: options.accountId })
      return { id: "ack-1", content: text, channelId: id, accountId: options.accountId, nonce: actionId, author: {isSelf:true} }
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
  await assert.rejects(call("logout", "gm-web-other"), /account changed/)
  assert.equal((await call("status")).connected, true)
  await call("logout", account)
  await assert.rejects(call("logout", account), /account changed/)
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

test("agent lists, reads and sends to the exact paired thread once across relay retries", async t => {
  const { runtime, sends } = fixture(t, true)
  const relay = new ChannelRelay({ channelRuntime: runtime, canUseService: () => true })
  const rpc = (action, params) => relay.dispatch("googlemessages", action, params, randomUUID(), Date.now()/1000 + 30)
  const list = await rpc("list_conversations", {})
  const accountId = list.accountId
  const channelId = list.conversations[0].id
  const params = { accountId, channelId, content: "test", actionId: randomUUID() }
  assert.equal((await rpc("read_messages", params)).messages[0].channelId, channelId)
  await assert.rejects(rpc("read_messages", {channelId}), /accountId/)
  await assert.rejects(rpc("send_message", {...params,accountId:""}), /accountId/)
  await assert.rejects(rpc("send_message", {...params,actionId:null}), /actionId/)
  await assert.rejects(rpc("send_message", {...params,attachments:[{}]}), /text only/)
  assert.equal(sends.length, 0)
  assert.equal((await rpc("send_message", params)).message.id, "ack-1")
  assert.equal((await rpc("send_message", params)).message.id, "ack-1")
  await assert.rejects(rpc("send_message", {...params,channelId:"other"}), /different message/)
  assert.equal(sends.length, 1)
})

test("a queued relay send rechecks the grant, deadline, lease and browser identity at click", async t => {
  const { runtime, webConnector } = fixture(t, true)
  let granted = true
  let now = 1000
  const relay = new ChannelRelay({channelRuntime:runtime, canUseService:()=>granted, now:()=>now})
  let clicks = 0
  const rpc = () => relay.dispatch("googlemessages","send_message",{
    channelId:"c1",accountId:"gm-web-1",content:"test",actionId:randomUUID()
  },randomUUID(), 5)
  const queue = change => {
    webConnector.send = async (_id, _text, _action, options) => {
      change()
      try {
        options.beforeSend()
      } catch {
        throw new Error("Message not sent.")
      }
      clicks++
    }
  }
  queue(() => {granted=false})
  await assert.rejects(rpc(), /not shared/)
  granted = true
  queue(() => {now=5000})
  await assert.rejects(rpc(), /Timed out/)
  now = 1000
  queue(() => {relay.leaseID=randomUUID()})
  await assert.rejects(rpc(), /disconnected/)
  queue(() => {webConnector.activeAccountId=()=>"gm-web-2"})
  await assert.rejects(rpc(), /account changed/)
  assert.equal(clicks,0)
})

test("an unverified click cannot be retried or delegated to a native session", async t => {
  const { runtime, webConnector, call } = fixture(t,true)
  const action = randomUUID()
  let clicks = 0
  webConnector.send = async (id,text,nonce,{accountId,beforeSend}) => {
    beforeSend()
    clicks++
    assert.throws(beforeSend, /account changed/)
    return {id:"wrong",content:text,channelId:id+"x",nonce,accountId,author:{isSelf:true}}
  }
  const send = () => call("send","c1","test",action,"gm-web-1")
  await assert.rejects(send(), /uncertain/)
  await assert.rejects(send(), /uncertain/)
  assert.equal(clicks,1)
  webConnector.logout()
  const channel = runtime.channels.googleMessages
  await assert.rejects(channel.send("c1","test",action,{accountId:"gm-web-1"}),/account changed/)
  await assert.rejects(channel.messages("c1",5,"","gm-web-1"),/account changed/)
  await assert.rejects(channel.conversations("gm-web-1"),/account changed/)
})

test("native sessions retain conversation caching alongside web support", async t => {
  const {runtime} = fixture(t)
  let calls = 0
  runtime.channels.googleMessages.native.conversations = async () => { calls++; return [] }
  await runtime.channels.conversations("googlemessages")
  await runtime.channels.conversations("googlemessages")
  assert.equal(calls, 1)
})

test("transient status rejection keeps the pairing poll active", async t => {
  const {runtime, webConnector, events} = fixture(t,true)
  const channel = runtime.channels.googleMessages
  const status = webConnector.status
  webConnector.status = async () => {
    webConnector.status = status
    throw new Error("temporary")
  }
  t.mock.timers.enable({ apis: ["setTimeout"] })
  channel.observe({loginPending:true}, channel.generation)
  t.mock.timers.tick(1500)
  await Promise.resolve()
  assert.ok(!events.some(event => event.event.startsWith("login.")))
  t.mock.timers.tick(1500)
  await Promise.resolve()
  assert.ok(events.some(event => event.event === "login.completed"))
  assert.ok(!events.some(event => event.event === "login.failed"))
})

test("a paired page that can't be read hands agents its window and never reads or sends", async t => {
  const { runtime, webConnector, sends } = fixture(t, true)
  let ready = true
  const shown = []
  webConnector.status = () => ({ connected: false, configured: true, loginPending: false,
    unreadable: true, pairedAccountId: "gm-web-1" })
  webConnector.showUnreadable = id => { shown.push(id); return ready }
  webConnector.conversations = webConnector.messages = () => assert.fail("read an unreadable page")
  const relay = new ChannelRelay({ channelRuntime: runtime, canUseService: () => true })
  const rpc = (action, params = {}) =>
    relay.dispatch("googlemessages", action, params, randomUUID(), Date.now()/1000 + 30)
  const message = { channelId: "conv-1", accountId: "gm-web-1", content: "test", actionId: randomUUID() }

  // The account stays listed, so agents keep the tools that explain the problem.
  assert.deepEqual((await relay.readSanitizedAccounts()).map(a => [a.accountId, a.connected]), [["gm-web-1", true]])
  assert.equal((await rpc("list_accounts")).accounts[0].accountId, "gm-web-1")
  assert.deepEqual(shown, [])

  await assert.rejects(rpc("list_conversations"), { message: WINDOW_OPEN })
  await assert.rejects(rpc("read_messages", message), { message: WINDOW_OPEN })
  await assert.rejects(rpc("send_message", message), { message: WINDOW_OPEN })
  assert.equal(shown.length, 3)
  // Cloud sync runs unattended and another account's request is not ours.
  await assert.rejects(rpc("read_messages", { ...message, forCloudSync: true }), { message: WINDOW_CLOSED })
  await assert.rejects(rpc("read_messages", { ...message, accountId: "gm-web-2" }))
  assert.equal(shown.length, 3)
  ready = false
  await assert.rejects(rpc("list_conversations"), { message: WINDOW_CLOSED })
  assert.deepEqual(sends, [])
  // The relay truncates errors, and the backend matches them exactly.
  assert.ok(WINDOW_OPEN.length <= 800 && WINDOW_CLOSED.length <= 800)

  const agent = await startChannelAgent({ channelRuntime: runtime, services: ["googlemessages"] })
  t.after(() => agent.close())
  const response = await fetch(`http://127.0.0.1:${agent.port}/channel`, {
    method: "POST",
    headers: { Authorization: `Bearer ${agent.token}` },
    body: JSON.stringify({ service: "googlemessages", action: "list_conversations" }),
  })
  assert.deepEqual([response.status, await response.json()], [400, { error: WINDOW_CLOSED }])
})

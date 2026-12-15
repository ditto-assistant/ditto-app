// Machine-level chat connectors (desktop_machine_chat_connectors): connector
// sessions belong to the computer, Ditto accounts use them by grant, and a
// revoke applies to the very next call. These tests drive the real
// ChannelRuntime with the fixture Discord sidecar, a fake Google Messages
// bridge, and the real ChannelRelay over a fake socket.
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const crypto = require("node:crypto")
const { EventEmitter } = require("node:events")
const { ChannelRuntime } = require("../channel-host.cjs")
const { ChannelRelay } = require("../src/channel-relay.cjs")

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`
const ACCOUNT_A = "account-a"
const ACCOUNT_B = "account-b"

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
    this.waiters = this.waiters.filter((waiter) => {
      if (!waiter.predicate(parsed)) return true
      waiter.resolve(parsed)
      return false
    })
  }
  waitFor(predicate) {
    const existing = this.sent.find(predicate)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => this.waiters.push({ predicate, resolve }))
  }
  ping() {}
  terminate() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit("close")
  }
}
FakeWebSocket.instances = []

class TestRelay extends ChannelRelay {
  constructor(options) {
    super({ ...options, WebSocketImpl: FakeWebSocket, skipJwtClaimCheck: true })
  }
}

function fakeGoogleMessages() {
  const state = { connected: true, logouts: 0, loginPending: false }
  return {
    state,
    async status() {
      return state.connected
        ? {
            connected: true,
            user: { id: "gm-phone", displayName: "Android phone" },
            accounts: [
              {
                accountId: "gm-phone",
                connected: true,
                user: { id: "gm-phone", displayName: "Android phone" },
              },
            ],
          }
        : { connected: false, loginPending: state.loginPending }
    },
    async conversations() {
      return [{ id: "gm-chat", title: "Sam", kind: "dm" }]
    },
    async messages(conversationId) {
      return [{ id: "gm-1", channelId: conversationId, content: "hi" }]
    },
    async logout() {
      state.logouts += 1
      state.connected = false
      state.loginPending = false
      return { connected: false }
    },
    async startLogin() {
      state.loginPending = true
      return { loginPending: true }
    },
    async cancelLogin() {
      state.loginPending = false
      return { connected: false }
    },
    async stopSidecar() {},
    async close() {},
  }
}

/** Grants keyed by `${service}:${uid}`, like MachineConnectorGrants. */
function fakeAccess({ enabled = true, active = ACCOUNT_A } = {}) {
  const grants = new Set()
  const claimed = new Set()
  return {
    state: { enabled, active },
    enabled() {
      return this.state.enabled
    },
    activeUid() {
      return this.state.active
    },
    isGranted: (service, uid) => grants.has(`${service}:${uid}`),
    isClaimed: (service) => claimed.has(service),
    claim(service, uid) {
      if (grants.has(`${service}:${uid}`)) return true
      if (claimed.has(service)) return false
      return this.grant(service, uid)
    },
    grant(service, uid) {
      grants.add(`${service}:${uid}`)
      claimed.add(service)
      return true
    },
    revoke(service, uid) {
      claimed.add(service)
      return grants.delete(`${service}:${uid}`)
    },
  }
}

function setup(t, { enabled = true, linkedinDeps } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-machine-connectors-"))
  const bin = path.join(root, "bin")
  fs.mkdirSync(bin)
  const peer = path.join(__dirname, "fixtures/channel-sidecar.cjs")
  fs.writeFileSync(
    path.join(bin, "ditto-discord-sidecar"),
    `#!/bin/sh\nexport DITTO_CHANNEL_FIXTURE_SERVICE=discord\nexec ${quote(process.execPath)} ${quote(peer)} "$@"\n`,
    { mode: 0o700 },
  )
  const access = fakeAccess({ enabled })
  const gm = fakeGoogleMessages()
  const events = []
  const host = new ChannelRuntime({
    home: path.join(root, "state"),
    binaryDir: bin,
    allowLocal: true,
    googleMessages: gm,
    linkedinDeps,
    Relay: TestRelay,
    connectorAccess: access,
    emit: (event) => events.push(event),
  })
  t.after(async () => {
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { host, gm, events, access }
}

async function linkRelay(host, uid) {
  const before = FakeWebSocket.instances.length
  const linking = host.relayCall("link", uid, `token-${uid}`, "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[before]
  assert.ok(socket, `relay socket opened for ${uid}`)
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linking
  return socket
}

async function relayRequest(socket, service, action, params = {}) {
  const id = crypto.randomUUID()
  const reply = socket.waitFor((message) => message.id === id)
  socket.emit(
    "message",
    JSON.stringify({
      id,
      service,
      action,
      params,
      deadline: Math.floor(Date.now() / 1000) + 60,
    }),
  )
  return reply
}

test("an account switch keeps Discord and Google Messages signed in on the computer", async (t) => {
  const { host, gm, access } = setup(t)
  access.grant("discord", ACCOUNT_A)
  access.grant("googlemessages", ACCOUNT_A)
  access.grant("discord", ACCOUNT_B)
  access.grant("googlemessages", ACCOUNT_B)

  for (const uid of [ACCOUNT_A, ACCOUNT_B, ACCOUNT_A]) {
    access.state.active = uid
    host.onAccessChanged()
    const discord = await host.callAs(uid, "status", "discord")
    const google = await host.callAs(uid, "status", "googlemessages")
    assert.equal(discord.connected, true, `Discord connected for ${uid}`)
    assert.equal(google.connected, true, `Google Messages connected for ${uid}`)
    assert.equal(
      (await host.callAs(uid, "conversations", "discord"))[0].id,
      "fixture-chat",
    )
    assert.equal(
      (await host.callAs(uid, "conversations", "googlemessages"))[0].id,
      "gm-chat",
    )
  }
  assert.equal(gm.state.logouts, 0, "no switch signed Google Messages out")
})

test("a grant limits which Ditto account can use a connector", async (t) => {
  const { host, access, events } = setup(t)
  access.grant("discord", ACCOUNT_A)
  access.grant("googlemessages", ACCOUNT_A)

  // Account B is signed in to Ditto on the same computer but holds no grant.
  access.state.active = ACCOUNT_B
  const status = await host.callAs(ACCOUNT_B, "status", "discord")
  assert.equal(status.connected, false)
  assert.equal(status.grantRequired, true)
  assert.deepEqual(status.accounts, [])
  assert.equal(status.user, undefined, "no connector account details leak")
  await assert.rejects(host.callAs(ACCOUNT_B, "conversations", "discord"), (error) => {
    assert.equal(error.code, "connector-not-shared")
    return true
  })
  await assert.rejects(
    host.callAs(ACCOUNT_B, "messages", "googlemessages", "gm-chat", 20),
    /not shared/,
  )
  // B cannot sign the computer's Discord in again over A's session.
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "discord"), /not shared/)
  // Cloud sync for B is refused too.
  await assert.rejects(
    host.syncCall("select", ACCOUNT_B, "discord", "fixture-chat", true),
    /not shared/,
  )
  // Renderer events for a connector B may not use are withheld.
  events.length = 0
  host.forwardEmit({ service: "discord", event: "message.created", data: { channelId: "x" } })
  assert.equal(events.length, 0)

  // A still has full access, and only to what it was granted.
  assert.equal((await host.callAs(ACCOUNT_A, "status", "discord")).connected, true)

  // Each account's cloud relay answers only for its own grants.
  const socketA = await linkRelay(host, ACCOUNT_A)
  const socketB = await linkRelay(host, ACCOUNT_B)
  assert.notEqual(socketA, socketB, "one relay per Ditto account")
  const presenceB = await socketB.waitFor((message) => message.type === "presence")
  assert.deepEqual(presenceB.accounts, [], "B's presence lists no connector")
  const presenceA = await socketA.waitFor((message) => message.type === "presence")
  assert.ok(presenceA.accounts.some((acct) => acct.service === "discord"))
  const denied = await relayRequest(socketB, "discord", "list_conversations")
  assert.match(denied.error, /not shared with this Ditto account/)
  const allowed = await relayRequest(socketA, "discord", "list_conversations")
  assert.equal(allowed.error, undefined)
  assert.equal(allowed.result.conversations[0].id, "fixture-chat")
})

test("revoking a grant takes effect on the very next call", async (t) => {
  const { host, access } = setup(t)
  access.grant("discord", ACCOUNT_A)
  access.grant("discord", ACCOUNT_B)
  access.state.active = ACCOUNT_A

  assert.equal((await host.callAs(ACCOUNT_A, "conversations", "discord"))[0].id, "fixture-chat")
  const socketB = await linkRelay(host, ACCOUNT_B)
  const before = await relayRequest(socketB, "discord", "list_conversations")
  assert.equal(before.error, undefined)

  access.revoke("discord", ACCOUNT_A)
  access.revoke("discord", ACCOUNT_B)
  host.onAccessChanged()

  await assert.rejects(host.callAs(ACCOUNT_A, "conversations", "discord"), /not shared/)
  const after = await relayRequest(socketB, "discord", "list_conversations")
  assert.match(after.error, /not shared/)
  await assert.rejects(
    host.syncCall("touch", ACCOUNT_A, "discord", "fixture-chat"),
    /not shared/,
  )
  // Revoking every grant does not let the next account re-claim the session.
  const status = await host.callAs(ACCOUNT_A, "status", "discord")
  assert.equal(status.grantRequired, true)
  assert.equal(access.isGranted("discord", ACCOUNT_A), false)
})

test("a revoke during an in-flight relay read withholds what it read", async (t) => {
  const { host, access } = setup(t)
  access.grant("googlemessages", ACCOUNT_B)
  const socketB = await linkRelay(host, ACCOUNT_B)
  const original = host.call.bind(host)
  host.call = async (method, service, ...args) => {
    if (method === "conversations" && service === "googlemessages") {
      // The owner stops sharing while the read is running.
      access.revoke("googlemessages", ACCOUNT_B)
    }
    return original(method, service, ...args)
  }
  const reply = await relayRequest(socketB, "googlemessages", "list_conversations")
  assert.match(reply.error, /not shared/)
  assert.equal(reply.result, undefined)
})

test("a connector that predates machine mode is claimed once by the first account to use it", async (t) => {
  const { host, access } = setup(t)
  access.state.active = ACCOUNT_A
  assert.equal((await host.callAs(ACCOUNT_A, "status", "discord")).connected, true)
  assert.equal(access.isGranted("discord", ACCOUNT_A), true)
  const other = await host.callAs(ACCOUNT_B, "status", "discord")
  assert.equal(other.grantRequired, true, "a second account is not auto-granted")
})

test("signing in from an ungranted account grants that account on completion", async (t) => {
  const { host, gm, access } = setup(t)
  access.grant("discord", ACCOUNT_A)
  access.claim("googlemessages", ACCOUNT_A)
  gm.state.connected = false
  // googlemessages is claimed (by A) but not connected: B may sign it in.
  access.revoke("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  host.forwardEmit({ service: "googlemessages", event: "login.completed" })
  assert.equal(access.isGranted("googlemessages", ACCOUNT_B), true)
  assert.equal(access.isGranted("googlemessages", ACCOUNT_A), false)
})

test("legacy mode (flag off) keeps single-account behavior", async (t) => {
  const { host } = setup(t, { enabled: false })
  assert.equal((await host.callAs(ACCOUNT_B, "status", "discord")).connected, true)
  assert.equal((await host.callAs(ACCOUNT_B, "conversations", "discord"))[0].id, "fixture-chat")
  const first = await linkRelay(host, ACCOUNT_A)
  await linkRelay(host, ACCOUNT_B)
  assert.equal(first.readyState, FakeWebSocket.CLOSED, "one relay at a time")
})

test("relay status never reports another account's relay", async (t) => {
  const { host, access } = setup(t)
  access.grant("discord", ACCOUNT_A)
  await linkRelay(host, ACCOUNT_A)
  assert.equal((await host.relayCall("status")).connected, true, "uid-less status keeps legacy shape")
  assert.equal((await host.relayCall("status", ACCOUNT_A)).connected, true)
  assert.deepEqual(await host.relayCall("status", ACCOUNT_B), { connected: false, leaseID: "" })
})

test("a second account cannot take over a sign-in another account started", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  // B is ungranted; the computer holds no Google Messages session yet.
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  access.state.active = ACCOUNT_A
  await assert.rejects(host.callAs(ACCOUNT_A, "login", "googlemessages"), /Another Ditto account/)
  host.forwardEmit({ service: "googlemessages", event: "login.completed" })
  assert.equal(access.isGranted("googlemessages", ACCOUNT_B), true, "the grant goes to who signed in")
})

test("a failed sign-in releases the pending owner and is still reported to it", async (t) => {
  const { host, gm, access, events } = setup(t)
  gm.state.connected = false
  access.claim("googlemessages", ACCOUNT_A)
  access.revoke("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  events.length = 0
  // The bridge reports the sign-in over, then emits the failure.
  gm.state.loginPending = false
  host.forwardEmit({ service: "googlemessages", event: "login.failed" })
  assert.equal(events.filter((e) => e.event === "login.failed").length, 1)
  assert.equal(access.isGranted("googlemessages", ACCOUNT_B), false)
  // A different account may now start one.
  access.state.active = ACCOUNT_A
  await host.callAs(ACCOUNT_A, "login", "googlemessages")
})

test("an ungranted account receives connection status only as a data-free hint", async (t) => {
  const { host, access, events } = setup(t)
  access.grant("discord", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  events.length = 0
  host.forwardEmit({
    service: "discord",
    event: "connection.status",
    data: { connected: true, displayName: "someone" },
  })
  assert.deepEqual(events, [{ service: "discord", event: "connection.status" }])
})

test("a sign-in call that rejects releases its owner", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  gm.startLogin = async () => {
    throw new Error("bridge unavailable")
  }
  await assert.rejects(host.callAs(ACCOUNT_A, "login", "googlemessages"), /bridge unavailable/)
  gm.startLogin = async () => ({ loginPending: true })
  access.state.active = ACCOUNT_B
  // B (ungranted, no session on the computer) is not blocked by A's dead claim.
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
})

test("sign-in progress is shown only to the account that started it", async (t) => {
  const { host, gm, access, events } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  // The user switches to A, who is granted, while B's QR code is up.
  access.state.active = ACCOUNT_A
  events.length = 0
  host.forwardEmit({ service: "googlemessages", event: "login.qr", data: { qr: "secret" } })
  assert.equal(events.length, 0)
})

test("a granted account cannot cancel another account's sign-in", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  access.state.active = ACCOUNT_A
  await assert.rejects(host.callAs(ACCOUNT_A, "cancel-login", "googlemessages"), /Another Ditto account/)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "cancel-login", "googlemessages")
})

test("an ungranted account cannot sign in over a live session nobody has claimed", async (t) => {
  const { host, access } = setup(t)
  // Discord is connected on the computer from before machine mode; unclaimed.
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "discord"), /not shared/)
  assert.equal(access.isGranted("discord", ACCOUNT_B), false)
  assert.equal(access.isClaimed("discord"), false, "a refused login claims nothing")
})

test("another account's pending sign-in is not reported as a signed-in session", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  gm.status = async () => ({ connected: false, loginPending: true })
  access.claim("googlemessages", ACCOUNT_A)
  const status = await host.callAs(ACCOUNT_B, "status", "googlemessages")
  assert.equal(status.grantRequired, false)
  assert.match(status.detail, /signing in/)
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "googlemessages"), /not shared/)
})

test("a failed cancel keeps the sign-in's owner", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  gm.cancelLogin = async () => {
    throw new Error("bridge busy")
  }
  await assert.rejects(host.callAs(ACCOUNT_B, "cancel-login", "googlemessages"), /bridge busy/)
  host.forwardEmit({ service: "googlemessages", event: "login.completed" })
  assert.equal(access.isGranted("googlemessages", ACCOUNT_B), true)
})

test("a sign-in that ended without a terminal event no longer blocks other accounts", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.state.active = ACCOUNT_B
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  // While the connector still reports the sign-in, the claim holds.
  access.state.active = ACCOUNT_A
  await assert.rejects(host.callAs(ACCOUNT_A, "login", "googlemessages"), /Another Ditto account/)
  // The bridge dies mid sign-in: no login.completed or login.failed arrives.
  gm.state.loginPending = false
  await host.callAs(ACCOUNT_A, "login", "googlemessages")
  host.forwardEmit({ service: "googlemessages", event: "login.completed" })
  assert.equal(access.isGranted("googlemessages", ACCOUNT_B), false, "the stale owner is not granted")
})

test("a login still queued or running keeps its claim even if status says idle", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  let releaseLogin
  gm.startLogin = () =>
    new Promise((resolve) => {
      // The sidecar has not reached the sign-in yet: status still idle.
      releaseLogin = () => {
        gm.state.loginPending = true
        resolve({ loginPending: true })
      }
    })
  access.state.active = ACCOUNT_B
  const bLogin = host.callAs(ACCOUNT_B, "login", "googlemessages")
  await new Promise((resolve) => setImmediate(resolve))
  access.state.active = ACCOUNT_A
  await assert.rejects(host.callAs(ACCOUNT_A, "login", "googlemessages"), /Another Ditto account/)
  releaseLogin()
  await bLogin
  host.forwardEmit({ service: "googlemessages", event: "login.completed" })
  assert.equal(access.isGranted("googlemessages", ACCOUNT_B), true)
})

test("two accounts starting a sign-in at once: exactly one owns it", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.grant("googlemessages", ACCOUNT_B)
  const results = await Promise.allSettled([
    host.callAs(ACCOUNT_A, "login", "googlemessages"),
    host.callAs(ACCOUNT_B, "login", "googlemessages"),
  ])
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1)
  assert.match(results.find((r) => r.status === "rejected").reason.message, /Another Ditto account/)
})

test("a stale claim check never overrides a claim taken while it waited", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.grant("googlemessages", ACCOUNT_B)
  // A's earlier sign-in died without a terminal event: a stale claim.
  await host.callAs(ACCOUNT_A, "login", "googlemessages")
  gm.state.loginPending = false
  // A's re-check probes status slowly...
  let releaseSlow
  const fastStatus = gm.status
  gm.status = async () => {
    await new Promise((resolve) => {
      releaseSlow = resolve
    })
    return fastStatus()
  }
  const aLogin = host.callAs(ACCOUNT_A, "login", "googlemessages")
  await new Promise((resolve) => setImmediate(resolve))
  // ...and meanwhile B replaced the stale claim and its login is running.
  host.pendingLoginUid.set("googlemessages", ACCOUNT_B)
  host.loginInFlight.add("googlemessages")
  releaseSlow()
  await assert.rejects(aLogin, /Another Ditto account/)
  assert.equal(host.pendingLoginUid.get("googlemessages"), ACCOUNT_B)
  host.loginInFlight.delete("googlemessages")
})

test("one login call per service: an overlapping or failing call cannot release another's claim", async (t) => {
  const { host, gm, access } = setup(t)
  gm.state.connected = false
  access.grant("googlemessages", ACCOUNT_A)
  access.grant("googlemessages", ACCOUNT_B)
  let rejectFirst
  gm.startLogin = () =>
    new Promise((_resolve, reject) => {
      rejectFirst = () => reject(new Error("bridge unavailable"))
    })
  const first = host.callAs(ACCOUNT_A, "login", "googlemessages")
  await new Promise((resolve) => setImmediate(resolve))
  // The same account cannot stack a second call on the running one...
  await assert.rejects(host.callAs(ACCOUNT_A, "login", "googlemessages"), /already in progress/)
  // ...and another account is refused while it runs, though status is idle.
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "googlemessages"), /Another Ditto account/)
  rejectFirst()
  await assert.rejects(first, /bridge unavailable/)
  // Once the only call has failed, the claim is free again.
  gm.startLogin = async () => ({ loginPending: true })
  await host.callAs(ACCOUNT_B, "login", "googlemessages")
  assert.equal(host.pendingLoginUid.get("googlemessages"), ACCOUNT_B)
})

test("LinkedIn checks a saved connection only on explicit machine login", async (t) => {
  let probes = 0
  let session = { signedIn: true }
  const driver = {
    async probeSession() {
      probes++
      return session
    },
    async openHumanLogin() {
      return { signedIn: true, accountId: "new", displayName: "New" }
    },
  }
  const { host, access } = setup(t, { linkedinDeps: { driver } })
  access.grant("linkedin", ACCOUNT_A)
  // The shared Chrome profile can already be signed in before metadata exists.
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "linkedin"), /not shared/)
  host.channels.linkedin.writeAccountMetadata({ accountId: "old", displayName: "Old" })
  const status = await host.callAs(ACCOUNT_B, "status", "linkedin")
  assert.deepEqual(status.accounts, [])
  assert.equal(status.connected, false)
  assert.equal(probes, 1)
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "linkedin"), /not shared/)
  session = { signedIn: false }
  await assert.rejects(host.callAs(ACCOUNT_B, "login", "linkedin"), /not shared/)
  session = { signedIn: false, onLoginOrChallenge: true, currentUrl: "https://www.linkedin.com/login" }
  const login = await host.callAs(ACCOUNT_B, "login", "linkedin")
  assert.equal(login.accounts[0].accountId, "new")
  assert.equal(probes, 4)
  assert.equal(access.isGranted("linkedin", ACCOUNT_B), true)
})

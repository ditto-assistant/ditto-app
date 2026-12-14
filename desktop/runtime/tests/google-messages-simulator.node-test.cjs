const test = require("node:test")
const assert = require("node:assert/strict")
const { randomUUID } = require("node:crypto")
const { googleMessagesSimulator } = require("./fixtures/google-messages.cjs")

async function setup(t, options) {
  const frames = []
  const sim = await googleMessagesSimulator({ ...options, onFrame: (frame) => frames.push(frame) })
  t.after(sim.close)
  async function rpc(action, params = {}) {
    const id = randomUUID()
    await sim.handle({
      id, service: "googlemessages", action, params,
      deadline: Math.floor(Date.now() / 1000) + 60,
    })
    const reply = frames.find((frame) => frame.id === id)
    assert.ok(reply, "expected relay reply")
    return reply
  }
  return { ...sim, frames, rpc }
}

function intent(channelId) {
  return {
    accountId: "gm-device-1", channelId,
    actionId: randomUUID(), content: "Trip notes https://example.invalid/s/plan",
  }
}

test("Google Messages simulator resolves a DM and replays the original receipt once", async (t) => {
  const { rpc, state, frames } = await setup(t)
  const { result: account } = await rpc("list_accounts")
  assert.deepEqual(account.accounts.map((a) => a.displayName), ["Maya"])
  assert.deepEqual(frames.find((f) => f.type === "presence").accounts, account.accounts)
  const { result } = await rpc("list_conversations", { query: "Theo" })
  assert.equal(result.total, 1)
  const [thread] = result.conversations
  assert.equal(thread.kind, "direct")
  assert.equal(thread.title, "Theo")
  assert.equal(state.attempts, 0)
  const send = intent(thread.id)
  const first = await rpc("send_message", send)
  assert.equal(first.result.sent, true)
  assert.equal(first.result.message.accountId, send.accountId)
  assert.equal(first.result.message.channelId, thread.id)
  assert.equal(first.result.message.content, send.content)
  assert.equal(first.result.message.nonce, send.actionId)
  assert.equal(first.result.message.author.isSelf, true)
  assert.deepEqual((await rpc("send_message", send)).result, first.result)
  assert.match((await rpc("send_message", { ...send, content: "edited" })).error, /different message/i)
  const { result: inbox } = await rpc("read_messages", { channelId: thread.id })
  assert.deepEqual(inbox.messages.filter((m) => m.author.isSelf).map((m) => m.id), [first.result.message.id])
  assert.equal(inbox.messages.filter((m) => !m.author.isSelf).length, 1)
  assert.equal(state.attempts, 1)
  assert.deepEqual(state.outbox.map((m) => [m.threadId, m.text]), [[thread.id, send.content]])
})

test("Google Messages simulator surfaces duplicate names without selecting one", async (t) => {
  const { rpc, state } = await setup(t, { mode: "ambiguous" })
  const { result } = await rpc("list_conversations", { query: "Theo" })
  assert.equal(new Set(result.conversations.map((c) => c.id)).size, 2)
  assert.equal(state.attempts, 0)
})

for (const mode of ["unpaired", "revoked", "unavailable"]) {
  test("Google Messages refuses a send before dispatch when " + mode, async (t) => {
    const { rpc, state } = await setup(t, { mode })
    const reply = await rpc("send_message", intent("gm-direct-1"))
    assert.ok(reply.error)
    assert.equal(state.attempts, 0)
  })
}

test("Google Messages fences a lost receipt even if the sender retries", async (t) => {
  const { rpc, state } = await setup(t, { mode: "lost-receipt" })
  const send = intent("gm-direct-1")
  assert.match((await rpc("send_message", send)).error, /response lost/)
  assert.match((await rpc("send_message", send)).error, /uncertain/)
  assert.equal(state.attempts, 1)
  assert.equal(state.outbox.length, 1)
})

test("Google Messages checks the grant again after the sidecar starts", async (t) => {
  const { rpc, state, sidecar } = await setup(t)
  const send = intent("gm-direct-1")
  const start = sidecar.ensureRunning
  sidecar.ensureRunning = async () => { state.granted = false }
  assert.match((await rpc("send_message", send)).error, /not shared/)
  assert.equal(state.attempts, 0)
  state.granted = true
  sidecar.ensureRunning = start
  assert.equal((await rpc("send_message", send)).result.sent, true)
  assert.equal(state.attempts, 1)
})

for (const [name, patch] of [
  ["wrong thread", { threadId: "gm-group-1" }],
  ["missing thread", { threadId: undefined }],
  ["other author", { isFromSelf: false }],
  ["wrong content", { text: "unrelated" }],
  ["invalid message ID", { messageId: {} }],
  ["pending status", { status: "pending" }],
  ["queued", null],
]) {
  test("Google Messages refuses a false send receipt: " + name, async (t) => {
    const { rpc, sidecar, state } = await setup(t, { mode: patch ? "paired" : "queued" })
    const request = sidecar.request
    sidecar.request = async (...args) => {
      const reply = await request(...args)
      if (reply.message) Object.assign(reply.message, patch)
      return reply
    }
    const send = intent("gm-direct-1")
    const first = await rpc("send_message", send)
    assert.equal(first.result, undefined)
    assert.match(first.error, patch ? /uncertain/ : /queued/)
    assert.match((await rpc("send_message", send)).error, /uncertain/)
    assert.equal(state.attempts, 1)
  })
}

test("a revoked renderer grant and an unpaired device stop a waiting send before the claim", async (t) => {
  const { host, state, sidecar } = await setup(t)
  const { channelId, content, actionId, accountId } = intent("gm-direct-1")
  const send = () => host.callAs("fixture", "send", "googlemessages", channelId, content, actionId, accountId)
  sidecar.ensureRunning = async () => { state.granted = false }
  await assert.rejects(send(), /not shared/)
  state.granted = true
  sidecar.ensureRunning = async () => { state.paired = false }
  await assert.rejects(send(), /account changed/)
  assert.equal(state.attempts, 0)
  state.paired = true
  sidecar.ensureRunning = async () => {}
  await send()
  assert.equal(state.attempts, 1)
})

test("a granted caller must still pass its own pre-send check", async (t) => {
  const { host, state } = await setup(t)
  const { channelId, content, actionId, accountId } = intent("gm-direct-1")
  await assert.rejects(host.callAs("fixture", "send", "googlemessages",
    channelId, content, actionId, accountId, undefined,
    { beforeSend: () => { throw new Error("Expired lease") } }), /Expired lease/)
  assert.equal(state.attempts, 0)
})

test("a Google Messages send that expires while the bridge starts is not dispatched", async (t) => {
  const { rpc, state, host, sidecar } = await setup(t)
  sidecar.ensureRunning = async () => { host.relay.now = () => Date.now() + 120_000 }
  assert.match((await rpc("send_message", intent("gm-direct-1"))).error, /timed out/i)
  assert.equal(state.attempts, 0)
})

test("preview relay accepts only the reserved QA identity on its own PR", () => {
  const { previewTarget, simulatorCommand } = require("./google-messages-preview.cjs")
  const makeToken = (overrides) => "test." + Buffer.from(JSON.stringify({
    sub: "preview-pr432-trip-planner",
    email: "pr432-trip-planner@preview-test.heyditto.ai",
    exp: Date.now() / 1000 + 3600,
    ...overrides,
  })).toString("base64url") + ".test"
  assert.equal(previewTarget("432", makeToken()), "wss://pr-432-api.heyditto.ai/api/v5/desktop/channels/ws")
  for (const pr of ["433", "prod", "432.test", "0", "432/"]) {
    assert.throws(() => previewTarget(pr, makeToken()))
  }
  for (const changes of [{ sub: "someone" }, { email: "someone@example.test" }, { exp: 1 }]) {
    assert.throws(() => previewTarget("432", makeToken(changes)))
  }
  assert.throws(() => simulatorCommand("bx_1", "/tmp/anywhere", "paired"))
  assert.throws(() => simulatorCommand("bx_1", "/home/user/ws/task", "paired; env"))
  assert.throws(() => simulatorCommand("--other", "/home/user/ws/task", "paired"))
})

test("the preview adapter passes only expected text-path RPC fields to the simulator", () => {
  const { simulatorRequest } = require("./google-messages-preview.cjs")
  const frame = {
    id: randomUUID(), service: "googlemessages", action: "send_message",
    deadline: Math.floor(Date.now() / 1000) + 30, params: intent("gm-direct-1"),
  }
  assert.deepEqual(JSON.parse(simulatorRequest({ ...frame, extra: "omit" })), frame)
  assert.throws(() => simulatorRequest({ ...frame, service: "discord" }))
  assert.throws(() => simulatorRequest({ ...frame, action: "login" }))
  for (const extra of [{ attachments: [] }, { token: "never forward" }, { content: { hidden: "bad" } }]) {
    assert.throws(() => simulatorRequest({ ...frame, params: { ...frame.params, ...extra } }))
  }
})

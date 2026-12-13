"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const {
  LinkedInChannel,
  LINKEDIN_WEB_ORIGIN,
  assertAllowedLinkedInUrl,
  assertNoForbiddenKeys,
} = require("../src/linkedin-channel.cjs")
const { LocalChannels } = require("../src/channels.cjs")

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "ditto-linkedin-test-"))
}

function makeFakeDriver(overrides = {}) {
  const state = {
    signedIn: false,
    clearedOrigins: [],
    sendCalls: [],
    conversations: [
      { id: "li-thread-1", title: "Alex Rivera", kind: "direct", hasUnread: true, latestMessageAt: "2026-12-13T18:00:00.000Z" },
    ],
    messages: [
      {
        id: "li-msg-1",
        content: "Hey, are you free Tuesday?",
        timestamp: "2026-12-13T18:00:00.000Z",
        author: { id: "urn:li:member:2", displayName: "Alex Rivera", isSelf: false },
      },
    ],
  }
  return {
    state,
    async probeSession() {
      if (!state.signedIn) return { signedIn: false }
      return { signedIn: true, accountId: "li-peyton-1", displayName: "Peyton Spencer", handle: "peyton-spencer" }
    },
    async openHumanLogin(url) {
      assertAllowedLinkedInUrl(url)
      state.signedIn = true
      return { signedIn: true, accountId: "li-peyton-1", displayName: "Peyton Spencer", handle: "peyton-spencer" }
    },
    async clearOriginData(origin) {
      state.clearedOrigins.push(origin)
      state.signedIn = false
    },
    async listConversations() {
      return state.conversations
    },
    async readMessages() {
      return state.messages
    },
    async sendMessage(accountId, channelId, content, actionId) {
      state.sendCalls.push({ accountId, channelId, content, actionId })
      if (overrides.sendError) {
        const err = overrides.sendError
        overrides.sendError = null
        throw err
      }
      if (overrides.unconfirmedReceipt) {
        return { id: "" }
      }
      return { id: `li-sent-${state.sendCalls.length}`, timestamp: "2026-12-13T18:05:00.000Z" }
    },
    ...overrides,
  }
}

test("LinkedIn URL guard allows linkedin.com login and blocks signup or foreign hosts", () => {
  assert.equal(assertAllowedLinkedInUrl("https://www.linkedin.com/login"), "https://www.linkedin.com/login")
  assert.throws(() => assertAllowedLinkedInUrl("https://www.linkedin.com/signup/cold-join"), /signup is forbidden/i)
  assert.throws(() => assertAllowedLinkedInUrl("https://www.linkedin.com/reg/join"), /signup is forbidden/i)
  assert.throws(() => assertAllowedLinkedInUrl("https://evil.example.com/login"), /Disallowed LinkedIn host/i)
  assert.throws(() => assertAllowedLinkedInUrl("http://www.linkedin.com/login"), /only allow HTTPS/i)
})

test("LinkedIn metadata persistence refuses forbidden cookie and credential keys", () => {
  assert.throws(() => assertNoForbiddenKeys({ li_at: "secret" }), /forbidden credential key/i)
  assert.throws(() => assertNoForbiddenKeys({ nested: { JSESSIONID: "ajax:123" } }), /forbidden credential key/i)
  assert.throws(() => assertNoForbiddenKeys({ cookies: [] }), /forbidden credential key/i)
  assert.doesNotThrow(() => assertNoForbiddenKeys({ accountId: "li-1", displayName: "Peyton", handle: "peyton" }))
})

test("LinkedInChannel login, read, idempotent send, uncertain fence, and disconnect", async () => {
  const dir = makeTempDir()
  const events = []
  const driver = makeFakeDriver()
  const channel = new LinkedInChannel({
    stateDir: dir,
    driver,
    onEvent: (ev) => events.push(ev),
  })

  // Before login: disconnected
  const before = await channel.status()
  assert.equal(before.connected, false)
  assert.equal(before.storageBackend, "local_chrome_profile")

  // Human login connects and writes non-secret metadata only
  const loginRes = await channel.startLogin()
  assert.equal(loginRes.connected, true)
  assert.equal(loginRes.accounts.length, 1)
  assert.equal(loginRes.accounts[0].accountId, "li-peyton-1")
  assert.ok(events.some((e) => e.service === "linkedin" && e.event === "login.completed"))

  // List conversations and read messages
  const convs = await channel.conversations("li-peyton-1")
  assert.equal(convs.length, 1)
  assert.equal(convs[0].id, "li-thread-1")
  const msgs = await channel.messages("li-thread-1", 25, "", "li-peyton-1")
  assert.equal(msgs.length, 1)
  assert.equal(msgs[0].content, "Hey, are you free Tuesday?")

  // Send with UUIDv4 operation_id
  const opId = "11111111-1111-4111-8111-111111111111"
  const sent = await channel.send("li-thread-1", "Tuesday at 2pm works!", opId, { accountId: "li-peyton-1" })
  assert.equal(sent.id, "li-sent-1")
  assert.equal(sent.nonce, opId)
  assert.equal(sent.author.isSelf, true)
  assert.equal(driver.state.sendCalls.length, 1)

  // Repeat with same operation_id returns cached receipt without resending
  const dup = await channel.send("li-thread-1", "Tuesday at 2pm works!", opId, { accountId: "li-peyton-1" })
  assert.equal(dup.id, "li-sent-1")
  assert.equal(driver.state.sendCalls.length, 1)

  // Payload mismatch under same operation_id is refused
  await assert.rejects(
    () => channel.send("li-thread-1", "Different text", opId, { accountId: "li-peyton-1" }),
    /different LinkedIn destination or message text/i,
  )

  // Timeout/error marks ledger uncertain and blocks blind retry
  const opId2 = "22222222-2222-4222-8222-222222222222"
  driver.sendMessage = async () => {
    throw new Error("network timeout")
  }
  await assert.rejects(() => channel.send("li-thread-1", "Second message", opId2, { accountId: "li-peyton-1" }), /network timeout/)
  await assert.rejects(
    () => channel.send("li-thread-1", "Second message", opId2, { accountId: "li-peyton-1" }),
    /pending or uncertain/i,
  )

  // Disconnect clears https://www.linkedin.com origin data and deletes metadata
  const out = await channel.logout()
  assert.equal(out.connected, false)
  assert.deepEqual(driver.state.clearedOrigins, [LINKEDIN_WEB_ORIGIN])
  assert.equal(fs.existsSync(channel.stateFile), false)
})

test("LocalChannels routes linkedin operations to LinkedInChannel", async () => {
  const dir = makeTempDir()
  const driver = makeFakeDriver()
  const channels = new LocalChannels(dir, dir, () => {}, {
    linkedinDeps: { driver },
    localSlack: false,
  })
  const login = await channels.startLogin("linkedin")
  assert.equal(login.connected, true)

  const convs = await channels.conversations("linkedin", "li-peyton-1")
  assert.equal(convs.length, 1)
  const opId = "33333333-3333-4333-8333-333333333333"
  const sent = await channels.send("linkedin", "li-thread-1", "Hi from LocalChannels", "", opId, {
    accountId: "li-peyton-1",
  })
  assert.equal(sent.nonce, opId)
  assert.equal(sent.author.isSelf, true)
  await channels.close()
})

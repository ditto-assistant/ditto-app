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

  // A session probe would launch Chrome even if the user closed it.
  driver.probeSession = async () => assert.fail("status must not launch Chrome")
  // Before login: disconnected
  const before = await channel.status()
  assert.equal(before.connected, false)
  assert.equal(before.configured, false)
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

  // Attachment-bearing LinkedIn sends must fail closed rather than silently dropping files.
  await assert.rejects(
    () =>
      channels.send("linkedin", "li-thread-1", "With file", "", "44444444-4444-4444-8444-444444444444", {
        accountId: "li-peyton-1",
        attachments: [{ name: "a.png", bytes: Buffer.from("x") }],
      }),
    /do not support attachments/i,
  )
  await channels.close()
})

test("LinkedInChannel preserves connectedAt across status polls and never prunes uncertain ledger fences", async () => {
  const dir = makeTempDir()
  let clock = Date.parse("2026-12-14T10:00:00.000Z")
  let currentAccount = { signedIn: true, accountId: "li-a", displayName: "Alice", handle: "alice" }
  const driver = makeFakeDriver({
    async probeSession() {
      assert.fail("polling a saved account must not reopen Chrome")
    },
    async openHumanLogin() {
      return currentAccount
    },
  })
  const channel = new LinkedInChannel({
    stateDir: dir,
    driver,
    now: () => clock,
  })

  await channel.startLogin()
  const s1 = await channel.status()
  assert.equal(s1.accounts[0].connectedAt, "2026-12-14T10:00:00.000Z")

  // Advance clock and poll again for the same account -> connectedAt must stay unchanged.
  clock += 60_000
  const s2 = await channel.status()
  assert.equal(s2.accounts[0].connectedAt, "2026-12-14T10:00:00.000Z")

  // Different account gets a fresh connectedAt timestamp.
  currentAccount = { signedIn: true, accountId: "li-b", displayName: "Bob", handle: "bob" }
  assert.equal((await channel.status()).accounts[0].accountId, "li-a")
  await channel.startLogin()
  const s3 = await channel.status()
  assert.equal(s3.accounts[0].connectedAt, "2026-12-14T10:01:00.000Z")

  // Ledger pruning past 500 entries must evict succeeded entries only and keep uncertain fences.
  const entries = {
    "00000000-0000-4000-8000-000000000001": {
      status: "uncertain",
      accountId: "li-b",
      channelId: "t1",
      payloadHash: "abc",
      updatedAt: 1,
    },
  }
  for (let i = 0; i < 510; i++) {
    entries[`10000000-0000-4000-8000-${String(i).padStart(12, "0")}`] = {
      status: "succeeded",
      accountId: "li-b",
      channelId: "t1",
      payloadHash: "def",
      updatedAt: 100 + i,
    }
  }
  channel.writeLedger(entries)
  const kept = channel.readLedger()
  assert.equal(kept["00000000-0000-4000-8000-000000000001"]?.status, "uncertain")
  assert.equal(Object.keys(kept).length, 500)
})

test("LinkedInChannel failed login returns loginPending=false and pre-send refusals clear fence for same actionId retry", async () => {
  const dir = makeTempDir()
  let attempt = 0
  const driver = makeFakeDriver({
    async openHumanLogin() {
      return { signedIn: false }
    },
    async sendMessage(_accountId, _channelId, _content, actionId) {
      attempt += 1
      if (attempt === 1) {
        throw new Error("LinkedIn composer could not send message (composer_not_found).")
      }
      return { id: `li-retry-${actionId}`, timestamp: "2026-12-14T12:00:00.000Z" }
    },
  })
  const channel = new LinkedInChannel({ stateDir: dir, driver })

  const failedLogin = await channel.startLogin()
  assert.equal(failedLogin.connected, false)
  assert.equal(failedLogin.loginPending, false)

  // Seed connected account metadata so send() can proceed.
  channel.writeAccountMetadata({ accountId: "li-peyton-1", displayName: "Peyton", handle: "peyton" })
  const opId = "55555555-5555-4555-8555-555555555555"
  await assert.rejects(
    () => channel.send("li-thread-1", "Retryable reply", opId, { accountId: "li-peyton-1" }),
    /composer_not_found/i,
  )
  // Fence must be cleared after proven pre-send refusal so retrying with the exact same opId succeeds.
  const retried = await channel.send("li-thread-1", "Retryable reply", opId, { accountId: "li-peyton-1" })
  assert.equal(retried.id, `li-retry-${opId}`)
  assert.equal(attempt, 2)
})

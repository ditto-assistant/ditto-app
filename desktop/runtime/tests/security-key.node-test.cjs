"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { WebSocketServer } = require("ws")
const policy = require("../src/security-key-policy.cjs")
const { createSecurityKeyHost } = require("../security-key-host.cjs")

const SAMPLE_CHAL = crypto.randomBytes(32).toString("base64url")

test("security-key policy enforces HTTPS origin and registrable rpId suffix", () => {
  const ok1 = policy.validateOriginAndRpId("https://login.github.com", "github.com")
  assert.equal(ok1.ok, true)
  assert.equal(ok1.origin, "https://login.github.com")
  assert.equal(ok1.rpId, "github.com")

  const ok2 = policy.validateOriginAndRpId("https://github.com", "")
  assert.equal(ok2.ok, true)
  assert.equal(ok2.rpId, "github.com")

  for (const [orig, rp] of [
    ["http://github.com", "github.com"],
    ["https://127.0.0.1", "127.0.0.1"],
    ["https://localhost", "localhost"],
    ["https://evil-github.com", "github.com"],
    ["https://example.co.uk", "co.uk"],
    ["https://github.com", "com"],
    ["https://github.com", "google.com"],
    ["https://github.com/login", "github.com"],
    ["https://tenant.onrender.com", "onrender.com"],
    ["https://app.fly.dev", "fly.dev"],
  ]) {
    const res = policy.validateOriginAndRpId(orig, rp)
    assert.equal(res.ok, false, `expected failure for (${orig}, ${rp})`)
  }

  // Malformed WebAuthn policy enums must be rejected fail-closed.
  for (const badPatch of [
    { userVerification: " required" },
    { userVerification: "unknown" },
    { attestation: "direct " },
    { authenticatorSelection: { userVerification: " required" } },
    { authenticatorSelection: { residentKey: "always" } },
  ]) {
    const reqRes = policy.validateWebAuthnRequest({
      requestId: "req-bad-policy",
      operation: "get",
      origin: "https://github.com",
      rpId: "github.com",
      challenge: SAMPLE_CHAL,
      ...badPatch,
    })
    assert.equal(reqRes.ok, false, `expected policy rejection for ${JSON.stringify(badPatch)}`)
  }
})

test("security-key policy reconstructs clientDataJSON and SHA-256 locally", () => {
  const cd = policy.buildClientDataJSON({
    operation: "get",
    challenge: SAMPLE_CHAL,
    origin: "https://github.com",
    crossOrigin: false,
  })
  const parsed = JSON.parse(cd.clientDataJSON.toString("utf8"))
  assert.deepEqual(parsed, {
    type: "webauthn.get",
    challenge: SAMPLE_CHAL,
    origin: "https://github.com",
    crossOrigin: false,
  })
  const expectedHash = crypto.createHash("sha256").update(cd.clientDataJSON).digest()
  assert.deepEqual(cd.clientDataHash, expectedHash)
})

test("security-key host requires per-use approval, rejects concurrent prompts, and blocks Linux", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sk-test-"))
  try {
    // Linux must report unsupported and refuse enabling.
    const linuxHost = createSecurityKeyHost({
      userDataDir: tmpDir,
      platform: "linux",
    })
    assert.equal(linuxHost.status().supported, false)
    assert.equal(linuxHost.status().enabled, false)
    assert.equal(linuxHost.status().state, "unsupported")
    const enableRes = await linuxHost.handle("set-enabled", true)
    assert.equal(enableRes.ok, false)
    assert.equal(enableRes.code, "unsupported-platform")
    await linuxHost.close()

    // macOS full WebSocket round-trip with mandatory approval.
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 })
    try {
      await new Promise((resolve, reject) => {
        wss.once("listening", resolve)
        wss.once("error", reject)
      })
      const port = wss.address().port
    const leaseId = "11111111-2222-3333-4444-555555555555"
    let serverSocket = null
    const serverMessages = []
    const messageWaiters = []
    const waitForMessage = (requestId) => {
      const existing = serverMessages.find((m) => m.requestId === requestId)
      if (existing) return Promise.resolve(existing)
      return new Promise((resolve) => {
        messageWaiters.push({ requestId, resolve })
      })
    }
    wss.on("connection", (ws) => {
      serverSocket = ws
      ws.send(JSON.stringify({ type: "ready", leaseId }))
      ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString("utf8"))
        serverMessages.push(msg)
        for (let i = messageWaiters.length - 1; i >= 0; i--) {
          if (messageWaiters[i].requestId === msg.requestId) {
            const waiter = messageWaiters.splice(i, 1)[0]
            waiter.resolve(msg)
          }
        }
      })
    })

    let authCalls = 0
    const promptedReqs = []
    const promptWaiters = []
    const waitForPrompt = (requestId) => {
      const existing = promptedReqs.find((p) => p?.requestId === requestId)
      if (existing) return Promise.resolve(existing)
      return new Promise((resolve) => {
        promptWaiters.push({ requestId, resolve })
      })
    }
    let confirm = async () => true
    let confirmations = 0
    const host = createSecurityKeyHost({
      confirmVault: async (request) => {
        confirmations++
        assert.equal(request.origin,"https://example.test")
        return confirm(request)
      },
      userDataDir: tmpDir,
      platform: "darwin",
      allowLocal: true,
      skipJwtClaimCheck: true,
      onPrompt: (summary) => {
        promptedReqs.push(summary)
        for (let i = promptWaiters.length - 1; i >= 0; i--) {
          if (promptWaiters[i].requestId === summary?.requestId) {
            const waiter = promptWaiters.splice(i, 1)[0]
            waiter.resolve(summary)
          }
        }
      },
      authenticator: {
        supported: true,
        platform: "macOS",
        async execute({ request, pin }) {
          authCalls++
          return {
            ok: true,
            credential: {
              id: "cred-hw-1",
              rawId: "cred-hw-1",
              type: "public-key",
              authenticatorAttachment: "cross-platform",
              clientDataJSON: policy.buildClientDataJSON(request).clientDataJSONBase64URL,
              authenticatorData: "AQID",
              signature: pin ? "cGluLXNpZw" : "dG91Y2gtc2ln",
            },
          }
        },
      },
    })

    const linkRes = await host.handle("link", "user-1", "fake-token", `http://127.0.0.1:${port}`)
    assert.equal(linkRes.ok, true)
    assert.equal(linkRes.value.connected, true)

    // 1. Send a valid request from backend -> desktop must hold for approval (NOT call authenticator yet!).
    const prompt1Promise = waitForPrompt("req-1")
    serverSocket.send(
      JSON.stringify({
        type: "webauthn_request",
        requestId: "req-1",
        operation: "get",
        origin: "https://github.com",
        rpId: "github.com",
        challenge: SAMPLE_CHAL,
        timeoutMs: 30_000,
      })
    )
    const promptedReq = await prompt1Promise
    assert.equal(authCalls, 0, "authenticator must never run before explicit approval")
    assert.equal(promptedReq?.requestId, "req-1")
    assert.equal(promptedReq?.rpId, "github.com")
    assert.equal(promptedReq?.phase, "awaiting_approval")
    assert.equal(typeof promptedReq?.requestedAt, "number")

    // 2. Concurrent second request must be rejected immediately (anti prompt-bombing).
    const dupRespPromise = waitForMessage("req-2")
    serverSocket.send(
      JSON.stringify({
        type: "webauthn_request",
        requestId: "req-2",
        operation: "get",
        origin: "https://github.com",
        rpId: "github.com",
        challenge: SAMPLE_CHAL,
      })
    )
    const dupResp = await dupRespPromise
    assert.equal(dupResp?.ok, false)
    assert.equal(dupResp?.errorCode, "request_in_progress")

    // 3. Approve req-1 -> authenticator runs once and returns credential.
    const okRespPromise = waitForMessage("req-1")
    const appRes = await host.handle("approve-request", "req-1", { pin: "1234" })
    assert.equal(appRes.ok, true)
    const okResp = await okRespPromise
    assert.equal(authCalls, 1)
    assert.equal(okResp?.ok, true)
    assert.equal(okResp?.credential?.id, "cred-hw-1")
    assert.equal(okResp?.credential?.signature, "cGluLXNpZw")

    // 4. Denied request must NOT call authenticator and returns NotAllowedError.
    const prompt3Promise = waitForPrompt("req-3")
    serverSocket.send(
      JSON.stringify({
        type: "webauthn_request",
        requestId: "req-3",
        operation: "get",
        origin: "https://okta.com",
        rpId: "okta.com",
        challenge: SAMPLE_CHAL,
      })
    )
    await prompt3Promise
    const denyRespPromise = waitForMessage("req-3")
    const denyRes = await host.handle("deny-request", "req-3")
    assert.equal(denyRes.ok, true)
    const denyResp = await denyRespPromise
    assert.equal(authCalls, 1, "denied request must never invoke hardware key")
    assert.equal(denyResp?.ok, false)
    assert.equal(denyResp?.errorName, "NotAllowedError")

    // A Vault response must correspond to the exact pending ceremony.
    const prompt4Promise = waitForPrompt("req-4")
    serverSocket.send(JSON.stringify({
      type: "webauthn_request",
      requestId: "req-4",
      operation: "get",
      origin: "https://example.test",
      rpId: "example.test",
      challenge: SAMPLE_CHAL,
      allowCredentials: [{type:"public-key", id:"AQID"}],
    }))
    const prompt = await prompt4Promise
    const answer = {
      id: "AQID",
      authenticatorData: "AQID",
      signature: "AQID",
      userHandle: "AQID",
      clientDataJSON: prompt.vault.clientDataJSON,
      unexpected: "drop",
    }
    const complete = (uid, value) => host.handle("complete-vault", "req-4", uid, value)
    assert.equal((await complete("someone-else", answer)).ok, false)
    assert.equal((await complete("user-1", {...answer, id:"BAUG"})).ok, false)
    assert.equal((await complete("user-1", {...answer, clientDataJSON:"AA"})).ok, false)
    assert.equal(confirmations, 0)
    const response = waitForMessage("req-4")
    assert.equal((await complete("user-1", answer)).ok, true)
    const received = await response
    assert.equal(received.ok, true)
    assert.equal(received.credential.signature, answer.signature)
    assert.equal(received.credential.unexpected, undefined)
    assert.equal((await complete("user-1", answer)).ok, false)
    assert.equal(authCalls, 1)
    const registration = {
      type: "webauthn_request",
      requestId: "req-5",
      operation: "create",
      origin: "https://example.test",
      rpId: "example.test",
      challenge: SAMPLE_CHAL,
      user: {id:"BAUG", name:"qa@example.test"},
      pubKeyCredParams: [{type:"public-key", alg:-7}],
      excludeCredentials: [{type:"public-key", id:"AQID"}],
    }
    const registering = waitForPrompt("req-5")
    serverSocket.send(JSON.stringify(registration))
    const create = await registering
    assert.equal(create.vault.userHandle, registration.user.id)
    const saved = {
      ...answer, clientDataJSON:create.vault.clientDataJSON,
      publicKey:"AQID", attestationObject:"AQID",
    }
    const save = value => host.handle("complete-vault", "req-5", "user-1", value)
    assert.equal((await save(saved)).ok, false)
    const created = waitForMessage("req-5")
    assert.equal((await save({...saved,id:"BAUG"})).ok, true)
    const result = await created
    assert.equal(result.credential.publicKeyAlgorithm, -7)
    assert.equal(result.credential.signature, undefined)
    assert.equal(result.credential.userHandle, undefined)
    assert.equal(authCalls, 1)
    assert.equal(confirmations, 2)
    confirm = async () => false
    const denied = waitForPrompt("req-6")
    serverSocket.send(JSON.stringify({...registration,requestId:"req-6"}))
    await denied
    const rejected = waitForMessage("req-6")
    const finishVault = id => host.handle("complete-vault",id,"user-1",{...saved,id:"BAUG"})
    assert.equal((await finishVault("req-6")).ok,false)
    assert.equal((await rejected).ok,false)
    let resume
    confirm = () => new Promise(resolve => {resume=resolve})
    const cancelled = waitForPrompt("req-7")
    serverSocket.send(JSON.stringify({...registration,requestId:"req-7"}))
    await cancelled
    const cancelledReply = waitForMessage("req-7")
    const inFlight = finishVault("req-7")
    assert.equal((await finishVault("req-7")).ok,false)
    assert.equal((await host.handle("approve-request","req-7")).ok,false)
    await host.handle("deny-request","req-7")
    resume(true)
    assert.equal((await inFlight).ok,false)
    assert.equal((await cancelledReply).ok,false)
    assert.equal(authCalls,1)
    const expiring = waitForPrompt("req-8")
    serverSocket.send(JSON.stringify({...registration,requestId:"req-8"}))
    await expiring
    const expiredReply = waitForMessage("req-8")
    const expiringCall = finishVault("req-8")
    const clock = Date.now
    try {
      Date.now = () => clock() + 180_000
      resume(true)
      assert.equal((await expiringCall).ok,false)
    } finally {
      Date.now = clock
    }
    assert.equal((await expiredReply).ok,false)
    await host.close()
    } finally {
      await new Promise((r) => wss.close(r))
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

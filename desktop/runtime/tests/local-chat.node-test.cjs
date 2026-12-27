const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { detectLocalEnvironment } = require("../src/local-env.cjs")
const {
  LocalChatController,
  isTrustedDittoRouterBaseUrl,
  listLocalChatHistory,
} = require("../src/local-chat.cjs")
const { MemoryStore } = require("../src/memory.cjs")

test("detectLocalEnvironment respects priority claude -> codex -> env keys -> free-trial and never leaks key values", async () => {
  const secretValue = "sk-ant-super-secret-value-never-leak"
  const env = {
    ANTHROPIC_API_KEY: secretValue,
    OPENAI_API_KEY: "sk-openai-secret-never-leak",
  }

  // Case 1: claude installed wins over codex and env keys.
  const withClaude = await detectLocalEnvironment({
    env,
    exists: (p) =>
      ["claude", "codex", "btcli"].includes(
        path.basename(p).replace(/\.(exe|cmd|bat)$/i, "")
      ),
    fetchImpl: async () => {
      throw new Error("no ollama")
    },
    harnessAvailable: true,
  })
  assert.equal(withClaude.recommendedEngineId, "cli:claude")
  assert.equal(withClaude.btcliDetected, true)
  assert.equal(withClaude.harnessAvailable, true)
  assert.equal(JSON.stringify(withClaude).includes(secretValue), false)

  // Case 2: no CLIs installed -> detected env API key wins before $1 free trial.
  const envOnly = await detectLocalEnvironment({
    env,
    exists: () => false,
    fetchImpl: async () => {
      throw new Error("no ollama")
    },
  })
  assert.equal(envOnly.recommendedEngineId, "env:ANTHROPIC_API_KEY")
  assert.equal(envOnly.envKeys.length, 2)
  assert.equal(JSON.stringify(envOnly).includes(secretValue), false)

  // Case 3: nothing installed -> silent $1 free trial fallback.
  const bare = await detectLocalEnvironment({
    env: {},
    exists: () => false,
    fetchImpl: async () => {
      throw new Error("no ollama")
    },
  })
  assert.equal(bare.recommendedEngineId, "free-trial")
})

test("isTrustedDittoRouterBaseUrl allowlists only Ditto API /v1 and loopback", () => {
  assert.equal(isTrustedDittoRouterBaseUrl("https://api.heyditto.ai/v1"), true)
  assert.equal(isTrustedDittoRouterBaseUrl("https://staging-api.heyditto.ai/v1"), true)
  assert.equal(isTrustedDittoRouterBaseUrl("https://pr-4394-api.heyditto.ai/v1"), true)
  assert.equal(isTrustedDittoRouterBaseUrl("http://127.0.0.1:3400/v1"), true)
  assert.equal(isTrustedDittoRouterBaseUrl("https://evil.example/v1"), false)
  assert.equal(isTrustedDittoRouterBaseUrl("https://api.heyditto.ai/api/v5/secrets"), false)
})

test("LocalChatController streams env key reply, recalls and persists local Turso memories", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-chat-"))
  const store = new MemoryStore(dir)
  const savedMemories = []
  const fakeHarness = {
    async searchMemories(_uid, query) {
      return [{ summary: `Remembered preference for ${query}` }]
    },
    async saveMemory(entry) {
      savedMemories.push(entry)
      return entry
    },
  }
  const events = []
  let capturedHeaders = null
  let capturedBody = null

  const controller = new LocalChatController({
    emit: (ev) => events.push(ev),
    env: { OPENAI_API_KEY: "sk-test-local-only" },
    fetchImpl: async (_url, init) => {
      capturedHeaders = init.headers
      capturedBody = JSON.parse(init.body)
      const sse = [
        'data: {"choices":[{"delta":{"content":"Hello "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"from local Ditto!"}}]}\n\n',
        "data: [DONE]\n\n",
      ].join("")
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream" },
      })
    },
  })

  try {
    const result = await controller.send({
      store,
      harness: fakeHarness,
      workspace: dir,
      stateDir: dir,
      prompt: "What do you remember about my editor?",
      engineId: "env:OPENAI_API_KEY",
      shareLocalExcerpts: true,
    })
    assert.equal(result.assistantMessage.content, "Hello from local Ditto!")
    assert.equal(result.recalledCount, 1)
    assert.equal(capturedHeaders.Authorization, "Bearer sk-test-local-only")
    assert.match(capturedBody.messages[0].content, /Remembered preference/)
    assert.equal(savedMemories.length, 1)
    assert.equal(savedMemories[0].userId, "local")
    assert.equal(savedMemories[0].response, "Hello from local Ditto!")
    const history = listLocalChatHistory(store, result.sessionId)
    assert.equal(history.messages.length, 2)
    const deltaEvents = events.filter(
      (e) => e.scope === "local-chat" && e.type === "delta"
    )
    assert.equal(deltaEvents.length, 2)
    assert.equal(
      deltaEvents.map((e) => e.delta).join(""),
      "Hello from local Ditto!"
    )
    assert.equal(
      deltaEvents.every((e) => !("text" in e)),
      true
    )
    assert.ok(events.some((e) => e.scope === "local-chat" && e.type === "done"))
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("LocalChatController keeps local excerpts from cloud engines unless the person shares them", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-chat-share-"))
  const store = new MemoryStore(dir)
  const searched = []
  const sent = []
  store.search = (query) => {
    searched.push(query)
    return [{ title: "notes.md", source: "file", body: "PRIVATE-EXCERPT" }]
  }
  const harness = {
    async searchMemories(_uid, query) {
      searched.push(query)
      return [{ summary: "PRIVATE-MEMORY" }]
    },
    async saveMemory() {},
  }
  const controller = new LocalChatController({
    env: { OPENAI_API_KEY: "sk-test", ANTHROPIC_API_KEY: "sk-test" },
    detectProxy: async () => null,
    startCliProvider: (_provider, prompt) => {
      sent.push(prompt)
      return { child: null, result: Promise.resolve({ text: "ok" }) }
    },
    fetchImpl: async (_url, init) => {
      sent.push(init.body)
      return { ok: true, status: 200, body: null, json: async () => ({
        choices: [{ message: { content: "ok" } }],
        content: [{ text: "ok" }],
      }) }
    },
  })
  const trialSession = {
    baseUrl: "https://api.heyditto.ai/v1",
    apiKey: "ditto_inf_test",
    model: "auto",
  }
  const send = (engineId, extra = {}) =>
    controller.send({
      store,
      harness,
      workspace: dir,
      stateDir: dir,
      prompt: "What did I write?",
      engineId,
      trialSession,
      ...extra,
    })

  try {
    for (const engineId of [
      "cli:claude",
      "cli:codex",
      "env:OPENAI_API_KEY",
      "env:ANTHROPIC_API_KEY",
      "free-trial",
      "ollama:gpt-oss:120b-cloud",
      "ollama:kimi-k2:cloud",
    ]) {
      // Only an explicit true shares; a truthy value does not.
      for (const extra of [{}, { shareLocalExcerpts: "yes" }]) {
        const result = await send(engineId, extra)
        assert.equal(result.recalledCount, 0, engineId)
      }
    }
    assert.deepEqual(searched, [])
    assert.equal(sent.length, 14)
    assert.doesNotMatch(sent.join("\n"), /PRIVATE/)

    sent.length = 0
    assert.equal(
      (await send("cli:claude", { shareLocalExcerpts: true })).recalledCount,
      1
    )
    assert.match(sent[0], /PRIVATE-MEMORY/)

    // An engine on this computer needs no permission: nothing leaves it.
    sent.length = 0
    assert.equal((await send("ollama:llama3.3:70b")).recalledCount, 1)
    assert.match(sent[0], /PRIVATE-MEMORY/)
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("LocalChatController gamma engine signs through main, threads the Router session, and keeps no local memory", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-chat-gamma-"))
  const store = new MemoryStore(dir)
  const recalled = []
  const saved = []
  const harness = {
    async searchMemories(_uid, query) {
      recalled.push(query)
      return [{ summary: "local secret memory" }]
    },
    async saveMemory(entry) {
      saved.push(entry)
      return entry
    },
  }
  const calls = []
  const controller = new LocalChatController({
    fetchImpl: async () => {
      throw new Error("the gamma engine must not use the plain fetch")
    },
    gammaTransport: {
      chatTarget: async () => ({
        baseUrl: "https://router.heyditto.ai/v1",
        model: "ditto-auto",
      }),
      signedFetch: async (url, init) => {
        calls.push({ url, init })
        return new Response(
          'data: {"choices":[{"delta":{"content":"Paid by gamma."}}]}\n\ndata: [DONE]\n\n',
          { status: 200, headers: { "Content-Type": "text/event-stream" } }
        )
      },
    },
  })
  try {
    const result = await controller.send({
      store,
      harness,
      workspace: dir,
      stateDir: dir,
      sessionId: "session-1234",
      prompt: "hello",
      engineId: "gamma",
    })
    assert.equal(result.assistantMessage.content, "Paid by gamma.")
    assert.equal(calls.length, 1)
    assert.equal(calls[0].url, "https://router.heyditto.ai/v1/chat/completions")
    assert.equal(calls[0].init.method, "POST")
    assert.equal(
      calls[0].init.headers["X-Ditto-Session-Id"],
      "ditto-desktop-session-1234"
    )
    assert.equal("Authorization" in calls[0].init.headers, false)
    const body = JSON.parse(calls[0].init.body)
    assert.equal(body.model, "ditto-auto")
    assert.equal(body.stream, true)
    assert.doesNotMatch(JSON.stringify(body), /local secret memory/)
    assert.deepEqual(recalled, [])
    assert.deepEqual(saved, [])
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("LocalChatController gamma engine reports 402 as insufficient_balance and leaves no orphan", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-chat-gamma-402-"))
  const store = new MemoryStore(dir)
  const events = []
  const controller = new LocalChatController({
    emit: (ev) => events.push(ev),
    gammaTransport: {
      chatTarget: async () => ({ baseUrl: "https://router.heyditto.ai/v1", model: "m" }),
      signedFetch: async () =>
        new Response('{"error":"insufficient_balance","message":"x"}', {
          status: 402,
        }),
    },
  })
  try {
    await assert.rejects(
      controller.send({
        store,
        harness: null,
        workspace: dir,
        stateDir: dir,
        prompt: "hello",
        engineId: "gamma",
      }),
      (error) => error.code === "insufficient_balance"
    )
    const failure = events.find((e) => e.type === "error")
    assert.equal(failure.code, "insufficient_balance")
    assert.match(failure.message, /HTTP 402/)
    assert.equal(listLocalChatHistory(store).messages.length, 0)
  } finally {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("LocalChatController refuses the gamma engine without a main-process signer", async () => {
  const controller = new LocalChatController({})
  await assert.rejects(
    controller.send({ store: null, prompt: "hi", engineId: "gamma" }),
    /not available/
  )
})

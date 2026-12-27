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
      includeExcerpts: true,
    })
    assert.equal(result.assistantMessage.content, "Hello from local Ditto!")
    assert.equal(result.memorySaved, true)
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

// A synthetic turn on one engine: what the provider was sent, and the result.
async function sendWithExcerpts(t, { engineId, includeExcerpts, tags = [], harness = null }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-excerpts-"))
  const store = new MemoryStore(dir)
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  for (let i = 0; i < 6; i++)
    store.addDoc("code", `/synthetic/${i}.ts`, 0, "", `notes ${i}`, `synthetic lighthouse secret number ${i}`, "2026-01-01T00:00:00Z")
  let body = ""
  const controller = new LocalChatController({
    env: { OPENAI_API_KEY: "sk-synthetic" },
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/api/tags")) return Response.json({ models: tags })
      body = init.body
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      })
    },
  })
  const result = await controller.send({
    store,
    harness,
    workspace: dir,
    stateDir: dir,
    prompt: "What does the lighthouse note say?",
    engineId,
    includeExcerpts,
  })
  return { body, result }
}

test("a cloud engine gets no excerpts unless the person allowed it", async (t) => {
  for (const includeExcerpts of [undefined, false, "true", 1]) {
    const { body, result } = await sendWithExcerpts(t, { engineId: "env:OPENAI_API_KEY", includeExcerpts })
    assert.doesNotMatch(body, /synthetic lighthouse secret/, `includeExcerpts: ${includeExcerpts}`)
    assert.equal(result.recalledCount, 0)
  }
  const { body, result } = await sendWithExcerpts(t, { engineId: "env:OPENAI_API_KEY", includeExcerpts: true })
  assert.match(body, /synthetic lighthouse secret/)
  assert.ok(result.recalledCount >= 1 && result.recalledCount <= 4)
})

test("the memory engine cannot push a cloud engine past four excerpts", async (t) => {
  const harness = {
    searchMemories: async () => Array.from({ length: 6 }, (_, i) => ({ summary: `memory ${i}` })),
    saveMemory: async () => {
      throw new Error("disk full")
    },
  }
  const { result } = await sendWithExcerpts(t, { engineId: "env:OPENAI_API_KEY", includeExcerpts: true, harness })
  assert.equal(result.recalledCount, 4)
  assert.equal(result.memorySaved, false)
})

test("only an Ollama model proven to run here gets excerpts without asking", async (t) => {
  const local = { name: "llama3:8b" }
  const cases = [
    ["ollama:llama3:8b", [local], true],
    ["ollama:gpt-oss:120b-cloud", [{ name: "gpt-oss:120b-cloud" }], false],
    ["ollama:glm-5:cloud", [{ name: "glm-5:cloud" }], false],
    ["ollama:big:120b-cloud-q4", [{ name: "big:120b-cloud-q4" }], false],
    ["ollama:cloudy:7b", [{ name: "cloudy:7b" }], true],
    ["ollama:renamed", [{ name: "renamed", remote_host: "https://ollama.com:443" }], false],
    ["ollama:missing", [local], false],
  ]
  for (const [engineId, tags, expected] of cases) {
    const { body, result } = await sendWithExcerpts(t, { engineId, tags })
    assert.equal(/synthetic lighthouse secret/.test(body), expected, engineId)
    assert.equal(result.memorySaved, null)
  }
})

test("engines say whether they run on this computer", async () => {
  const { engines } = await detectLocalEnvironment({
    env: {},
    exists: () => false,
    fetchImpl: async () => Response.json({ models: [{ name: "llama3:8b" }, { name: "gpt-oss:120b-cloud" }] }),
  })
  assert.deepEqual(
    engines.map(({ id, onDevice }) => [id, onDevice === true]),
    [
      ["ollama:llama3:8b", true],
      ["ollama:gpt-oss:120b-cloud", false],
      ["free-trial", false],
    ]
  )
})

// One chat across engines, with what each was sent. Synthetic content only.
function chatAcrossEngines(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-history-"))
  const store = new MemoryStore(dir)
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  store.addDoc("code", "/synthetic/a.ts", 0, "", "notes", "synthetic lighthouse secret", "2026-01-01T00:00:00Z")
  const cliRuns = []
  let body = ""
  let reply = ""
  const controller = new LocalChatController({
    env: { OPENAI_API_KEY: "sk-synthetic" },
    detectProxy: async () => null,
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/api/tags")) return Response.json({ models: [{ name: "llama3" }] })
      body = init.body
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: reply } }] })}\n\n`, {
        headers: { "Content-Type": "text/event-stream" },
      })
    },
    startCliProvider: (_provider, prompt, _workspace, _onDelta, options) => {
      cliRuns.push({ prompt, resumed: options.resumeCursor })
      return {
        child: null,
        result: Promise.resolve({
          text: "cli reply quoting a file",
          resumeCursor: options.resumeCursor || `cursor-${cliRuns.length}`,
        }),
      }
    },
  })
  const send = async (engineId, options = {}) => {
    reply = options.reply || "plain reply"
    await controller.send({
      store,
      harness: null,
      workspace: dir,
      stateDir: dir,
      sessionId: "synthetic-session",
      prompt: options.prompt || "What does the lighthouse note say?",
      engineId,
      includeExcerpts: options.includeExcerpts,
    })
    return body
  }
  return { send, store, cliRuns }
}

test("a reply that used local content stays out of an engine without permission", async (t) => {
  const { send } = chatAcrossEngines(t)
  await send("ollama:llama3", { reply: "it says QUOTED-LOCAL" })
  const refused = await send("env:OPENAI_API_KEY", { reply: "clean reply", prompt: "unrelated question" })
  assert.doesNotMatch(refused, /QUOTED-LOCAL/)
  assert.match(refused, /unrelated question/)
  // A clean reply is ordinary recent chat.
  const next = await send("env:OPENAI_API_KEY", { prompt: "another question" })
  assert.match(next, /clean reply/)
  assert.doesNotMatch(next, /QUOTED-LOCAL/)
  // With permission the quoted reply goes, and the answer to it counts too.
  const allowed = await send("env:OPENAI_API_KEY", {
    includeExcerpts: true,
    prompt: "zzz",
    reply: "RESTATED-LOCAL",
  })
  assert.match(allowed, /QUOTED-LOCAL/)
  assert.doesNotMatch(await send("env:OPENAI_API_KEY", { prompt: "last" }), /QUOTED-LOCAL|RESTATED-LOCAL/)
})

test("replies saved before this was tracked, and CLI replies, count as using local content", async (t) => {
  const { send, store } = chatAcrossEngines(t)
  await send("env:OPENAI_API_KEY", { prompt: "first", reply: "OLD-REPLY" })
  store.db.exec("UPDATE local_chat_messages SET used_local_content = NULL")
  await send("cli:claude", { prompt: "second" })
  assert.doesNotMatch(await send("env:OPENAI_API_KEY", { prompt: "third" }), /OLD-REPLY|quoting a file/)
})

test("turning excerpts off does not resume a CLI session that was given some", async (t) => {
  const { send, store, cliRuns } = chatAcrossEngines(t)
  // A session from before this was tracked may hold excerpts.
  store.setSetting("local-chat-resume:synthetic-session:codex", "cursor-old")
  await send("cli:codex")
  await send("cli:codex")
  await send("cli:codex", { includeExcerpts: true })
  await send("cli:codex")
  assert.deepEqual(
    cliRuns.map(({ resumed }) => resumed),
    [null, "cursor-1", "cursor-old", "cursor-1"]
  )
  assert.deepEqual(
    cliRuns.map(({ prompt }) => /lighthouse secret/.test(prompt)),
    [false, false, true, false]
  )
})

test("a clean CLI session stops being clean once it is given excerpts", async (t) => {
  const { send, cliRuns } = chatAcrossEngines(t)
  await send("cli:codex")
  await send("cli:codex", { includeExcerpts: true })
  await send("cli:codex")
  assert.deepEqual(
    cliRuns.map(({ resumed }) => resumed),
    [null, "cursor-1", null]
  )
})

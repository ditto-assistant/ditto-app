const test = require("node:test")
const assert = require("node:assert/strict")
const crypto = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { createServer } = require("node:http")
const { once, EventEmitter } = require("node:events")
const { WebSocketServer } = require("ws")

const {
  LocalHarness,
  assertLoopbackUrl,
  loadNativeBinding,
} = require("../src/local-harness.cjs")
const { LocalHarnessRelay } = require("../src/local-harness-relay.cjs")
const { ChannelRelay } = require("../src/channel-relay.cjs")
const { MemoryStore } = require("../src/memory.cjs")
const { CapabilityRuntime } = require("../capability-host.cjs")

function fakeJwt(uid, expSeconds = Math.floor(Date.now() / 1000) + 3600) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url")
  const body = Buffer.from(JSON.stringify({ sub: uid, exp: expSeconds })).toString("base64url")
  return `${header}.${body}.sig`
}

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
    const remaining = []
    for (const waiter of this.waiters) {
      if (waiter.predicate(parsed)) waiter.resolve(parsed)
      else remaining.push(waiter)
    }
    this.waiters = remaining
  }

  waitFor(predicate) {
    const existing = this.sent.find(predicate)
    if (existing) return Promise.resolve(existing)
    return new Promise((resolve) => {
      this.waiters.push({ predicate, resolve })
    })
  }

  ping() {}

  terminate() {
    this.readyState = FakeWebSocket.CLOSED
    this.emit("close")
  }
}
FakeWebSocket.instances = []

function makeMockBinding(state = {}) {
  const saved = []
  const runs = []
  const opened = []
  const binding = {
    harnessVersion: () => "0.1.0-mock",
    Harness: {
      async open(dbPath, opts) {
        opened.push({ dbPath, opts })
        return {
          async seedUser(uid) {
            state.seededUser = uid
          },
          async status() {
            return {
              version: "0.1.0-mock",
              dbPath,
              embedder: opts.embedder,
              mlpLoaded: Boolean(opts.mlpWeightsPath),
              memoryPairs: saved.length,
              subjects: 2,
              subjectLinks: 2,
            }
          },
          async saveMemory(mem) {
            const record = {
              id: mem.id || `pair-${saved.length + 1}`,
              userId: mem.userId,
              sessionId: mem.sessionId || "main",
              title: mem.title || "",
              summary: mem.summary || "",
              prompt: mem.prompt,
              response: mem.response,
              source: mem.source || "desktop-local",
              timestamp: mem.timestamp || "2026-12-04T12:00:00Z",
              similarity: 0.91,
              compositeScore: 0.87,
            }
            saved.push(record)
            return record
          },
          async searchCompositeMemories(_uid, query, searchOpts) {
            state.lastCompositeQuery = { query, searchOpts }
            const q = query.toLowerCase()
            const matched = saved.filter((m) =>
              `${m.title} ${m.summary} ${m.prompt} ${m.response}`
                .toLowerCase()
                .includes(q.split(/\s+/)[0] || "")
            )
            return {
              memories: matched.slice(0, searchOpts?.limit || 6),
              metadata: { intent: "semantic", variant: searchOpts?.variant || "v2" },
            }
          },
          async searchSubjects(_uid, _query) {
            return [
              {
                id: "subj-1",
                text: "Mac Mini compute",
                description: "Local Turso and Ollama node",
                similarity: 0.84,
              },
            ]
          },
          async run(_uid, prompt, runOpts) {
            runs.push({ prompt, runOpts })
            if (state.runDelayMs) {
              await new Promise((r) => setTimeout(r, state.runDelayMs))
            }
            return {
              response: state.runResponse ?? `local-reply:${prompt}`,
              cost: 0,
              toolCalls: runOpts.includeMemoryTools ? ["search_memories"] : [],
              savedMemoryId: runOpts.saveMemory ? "saved-pair-99" : undefined,
              inputTokens: 42,
              outputTokens: 17,
              totalTokens: 59,
            }
          },
        }
      },
    },
  }
  return { binding, saved, runs, opened }
}

test("assertLoopbackUrl accepts only loopback HTTP URLs and blocks SSRF targets", () => {
  assert.equal(assertLoopbackUrl("http://127.0.0.1:11434/"), "http://127.0.0.1:11434")
  assert.equal(assertLoopbackUrl("http://localhost:8080/v1/"), "http://localhost:8080/v1")
  assert.equal(assertLoopbackUrl("http://[::1]:11434"), "http://[::1]:11434")

  for (const bad of [
    "https://127.0.0.1:11434",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.12:11434",
    "https://api.openai.com/v1",
    "http://user:pass@127.0.0.1:11434",
    "http://127.0.0.1:11434/?redirect=evil",
    "http://127.0.0.1:11434/#frag",
    "file:///etc/passwd",
    "",
  ]) {
    assert.throws(() => assertLoopbackUrl(bad), /loopback/i, `must reject ${bad}`)
  }
})

test("LocalHarness degrades gracefully when native binary is absent and never creates DB on status", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-harness-missing-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dbPath = path.join(dir, "ditto-harness.sqlite")
  const store = new MemoryStore(dir)
  t.after(() => store.close())
  store.addDoc(
    "local-note",
    "note:1",
    0,
    "user",
    "Mac Mini Setup",
    "Configured private Turso database on Mac Mini with api_key=sk-1234567890abcdefghijklmno",
    "2026-12-04T10:00:00Z"
  )

  const loaded = loadNativeBinding({
    bindingPath: path.join(dir, "does-not-exist.node"),
  })
  assert.equal(loaded.ok, false)
  assert.equal(loaded.bindingPresent, false)

  const adapter = new LocalHarness({
    dbPath,
    bindingPath: path.join(dir, "does-not-exist.node"),
    fallbackStore: () => store,
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED")
    },
  })

  const status = await adapter.status()
  assert.equal(status.available, false)
  assert.equal(status.bindingPresent, false)
  assert.equal(status.dbExists, false)
  assert.equal(status.endpoints.ollama.reachable, false)
  assert.equal(fs.existsSync(dbPath), false, "status() must never create the Turso DB file")

  // Search falls back cleanly to local SQLite FTS5 with redacted, bounded snippets.
  const search = await adapter.searchMemories({
    query: "Turso Mac Mini",
    limit: 5,
    maxSnippetChars: 160,
  })
  assert.equal(search.available, false)
  assert.equal(search.fallback, true)
  assert.equal(search.engine, "sqlite-fts-fallback")
  assert.equal(search.results.length, 1)
  assert.match(search.results[0].snippet, /\[credential removed\]/)
  assert.doesNotMatch(search.results[0].snippet, /sk-1234567890/)
  assert.equal(fs.existsSync(dbPath), false)
})

test("LocalHarness exercises composite V2 search, bounded snippets, credential redaction, and rig model runs", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-harness-mock-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dbPath = path.join(dir, "ditto-harness.sqlite")
  const bindingFile = path.join(dir, "mock.node")
  fs.writeFileSync(bindingFile, "placeholder")

  const state = {}
  const { binding, runs, opened } = makeMockBinding(state)

  const ollamaFetch = async (url) => {
    if (String(url).endsWith("/api/tags")) {
      return new Response(
        JSON.stringify({
          models: [{ name: "embeddinggemma:latest" }, { name: "qwen3:8b" }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    }
    return new Response("not found", { status: 404 })
  }

  const adapter = new LocalHarness({
    dbPath,
    bindingPath: bindingFile,
    embedder: "auto",
    requireBinding: () => binding,
    fetchImpl: ollamaFetch,
  })

  await adapter.saveMemory({
    id: "discord:ch-1:m-1",
    title: "Release checklist",
    prompt: "Release secret token is sk-1234567890abcdefghijklmnop " + "alpha ".repeat(200),
    response: "Stored privately on Mac Mini.",
    source: "channel:discord",
    sourceContext: "ch-1",
    sessionId: "discord:ch-1",
  })

  assert.equal(opened.length, 1)
  assert.equal(opened[0].opts.embedder, "ollama")
  assert.equal(state.seededUser, "local")

  const status = await adapter.status()
  assert.equal(status.available, true)
  assert.equal(status.harnessVersion, "0.1.0-mock")
  assert.equal(status.embedder, "ollama")
  assert.equal(status.stats.memoryPairs, 1)
  assert.equal(status.endpoints.ollama.reachable, true)
  assert.equal(status.endpoints.ollama.hasEmbedModel, true)
  assert.deepEqual(status.defaultModel, {
    provider: "ollama",
    model: "qwen3:8b",
    baseUrl: "http://127.0.0.1:11434",
  })

  const found = await adapter.searchMemories({
    query: "Release checklist",
    limit: 5,
    maxSnippetChars: 120,
    includeSubjects: true,
  })
  assert.equal(found.available, true)
  assert.equal(found.engine, "turso-composite")
  assert.equal(found.variant, "v2")
  assert.equal(found.results.length, 1)
  assert.ok(found.results[0].snippet.length <= 120)
  assert.equal(found.truncated, true)
  assert.doesNotMatch(found.results[0].snippet, /sk-1234567890/)
  assert.equal(found.subjects.length, 1)
  assert.equal(found.subjects[0].text, "Mac Mini compute")

  // Bounded local model run delegates to @ditto/harness-node run() with clamped bounds.
  state.runResponse = "X".repeat(40_000)
  const run = await adapter.runModel({
    prompt: "Summarize my release checklist",
    systemPrompt: "Be concise.",
    maxTokens: 99_999,
    maxTurns: 50,
    temperature: 0.3,
  })
  assert.equal(run.ok, true)
  assert.equal(run.engine, "ditto-harness-rig")
  assert.equal(run.provider, "ollama")
  assert.equal(run.model, "qwen3:8b")
  assert.equal(run.truncated, true)
  assert.equal(run.response.length, 32_000)
  assert.equal(runs[0].runOpts.maxTokens, 4096)
  assert.equal(runs[0].runOpts.maxTurns, 4)
  assert.equal(runs[0].runOpts.saveMemory, false)

  // Security rejections: non-local provider, non-loopback baseUrl, invalid model, oversized prompt.
  await assert.rejects(
    () => adapter.runModel({ prompt: "hi", provider: "openrouter", model: "gpt-5" }),
    /Only loopback/i
  )
  await assert.rejects(
    () =>
      adapter.runModel({
        prompt: "hi",
        provider: "openai-compatible",
        baseUrl: "https://evil.example.com/v1",
        model: "qwen3",
      }),
    /loopback/i
  )
  await assert.rejects(
    () => adapter.runModel({ prompt: "hi", model: "bad model; rm -rf /" }),
    /Invalid local model name/i
  )
  await assert.rejects(
    () => adapter.runModel({ prompt: "a".repeat(8001) }),
    /between 1 and 8000/i
  )
  await assert.rejects(
    () => adapter.searchMemories({ query: "q".repeat(501) }),
    /between 1 and 500/i
  )
})

test("LocalHarness falls back to loopback OpenAI-compatible HTTP server when native binary is absent", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-harness-http-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const seenBodies = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString("utf8")
    if (req.url === "/v1/models" && req.method === "GET") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: [{ id: "mlx-community/Qwen3-8B-4bit" }] }))
      return
    }
    if (req.url === "/v1/chat/completions" && req.method === "POST") {
      const body = JSON.parse(raw)
      seenBodies.push(body)
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "MLX Mac Mini reply" } }],
          usage: { prompt_tokens: 15, completion_tokens: 4, total_tokens: 19 },
        })
      )
      return
    }
    res.writeHead(404).end("{}")
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  const adapter = new LocalHarness({
    dbPath: path.join(dir, "ditto-harness.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: (url, init) => {
      if (String(url).startsWith("http://127.0.0.1:11434")) {
        return Promise.reject(new Error("ollama offline"))
      }
      return fetch(url, init)
    },
  })

  const status = await adapter.status()
  assert.equal(status.endpoints.openaiCompatible.reachable, true)
  assert.equal(status.defaultModel.provider, "openai-compatible")
  assert.equal(status.defaultModel.model, "mlx-community/Qwen3-8B-4bit")

  const result = await adapter.runModel({
    prompt: "Run an on-device summary",
    maxTokens: 256,
  })
  assert.equal(result.ok, true)
  assert.equal(result.engine, "local-http-fallback")
  assert.equal(result.provider, "openai-compatible")
  assert.equal(result.model, "mlx-community/Qwen3-8B-4bit")
  assert.equal(result.response, "MLX Mac Mini reply")
  assert.equal(result.usage.totalTokens, 19)
  assert.equal(seenBodies[0].max_tokens, 256)
})

test("ChannelRelay gates local_harness behind opt-in policy and dispatches status, search, and model run", async (t) => {
  FakeWebSocket.instances = []
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-channel-relay-harness-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bindingFile = path.join(dir, "mock.node")
  fs.writeFileSync(bindingFile, "placeholder")
  const { binding } = makeMockBinding()

  const adapter = new LocalHarness({
    dbPath: path.join(dir, "ditto-harness.sqlite"),
    bindingPath: bindingFile,
    embedder: "hash",
    defaultModel: "qwen3:8b",
    requireBinding: () => binding,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/api/tags")) {
        return new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      return new Response("not found", { status: 404 })
    },
  })
  await adapter.saveMemory({
    id: "mem-1",
    title: "Project Phoenix",
    prompt: "Phoenix launch target is Friday.",
    response: "Confirmed Friday launch.",
  })

  const policy = { enabled: false, memorySearch: false, modelRun: false }
  const runtime = {
    async call(method) {
      if (method === "status") return { connected: false, accounts: [] }
      throw new Error(`unexpected ${method}`)
    },
  }
  const relay = new ChannelRelay({
    channelRuntime: runtime,
    localHarness: adapter,
    localHarnessPolicy: () => policy,
    WebSocketImpl: FakeWebSocket,
    allowLocal: true,
  })
  t.after(() => relay.stop())

  const linking = relay.link("uid-owner", fakeJwt("uid-owner"), "http://127.0.0.1:8080")
  const socket = FakeWebSocket.instances[0]
  const firstPresencePromise = socket.waitFor((m) => m.type === "presence")
  socket.emit("message", JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  await linking
  const firstPresence = await firstPresencePromise
  assert.deepEqual(firstPresence.capabilities, ["send_attachments"])

  const sendHarnessRpc = (action, params = {}) => {
    const id = crypto.randomUUID()
    const replyPromise = socket.waitFor((m) => m.id === id)
    socket.emit(
      "message",
      JSON.stringify({
        id,
        service: "local_harness",
        action,
        params,
        deadline: Math.floor(Date.now() / 1000) + 60,
      })
    )
    return replyPromise
  }

  // Opt-in disabled: fail closed.
  const denied = await sendHarnessRpc("local_harness_status")
  assert.match(denied.error, /not enabled/i)

  // Opt-in memory search only: status + search work, model run still denied.
  policy.enabled = true
  policy.memorySearch = true
  policy.modelRun = false
  socket.sent.length = 0
  const secondPresencePromise = socket.waitFor((m) => m.type === "presence")
  await relay.pushPresence()
  const secondPresence = await secondPresencePromise
  assert.deepEqual(secondPresence.capabilities, [
    "send_attachments",
    "local_harness_status",
    "local_memory_search",
  ])

  const statusReply = await sendHarnessRpc("local_harness_status")
  assert.equal(statusReply.error, undefined)
  assert.equal(statusReply.result.available, true)
  assert.equal(statusReply.result.stats.memoryPairs, 1)

  const searchReply = await sendHarnessRpc("local_memory_search", {
    query: "Phoenix launch",
    limit: 3,
  })
  assert.equal(searchReply.error, undefined)
  assert.equal(searchReply.result.results.length, 1)
  assert.equal(searchReply.result.results[0].id, "mem-1")

  const modelDenied = await sendHarnessRpc("local_model_run", {
    prompt: "hello",
  })
  assert.match(modelDenied.error, /not enabled/i)

  // Opt-in model run too.
  policy.modelRun = true
  const modelReply = await sendHarnessRpc("local_model_run", {
    prompt: "Check Phoenix status",
  })
  assert.equal(modelReply.error, undefined)
  assert.equal(modelReply.result.ok, true)
  assert.equal(modelReply.result.response, "local-reply:Check Phoenix status")
})

test("LocalHarnessRelay enforces turn scoping, allowlist, and opt-in policy over WebSocket", async (t) => {
  const server = createServer()
  const wss = new WebSocketServer({ server })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => {
    wss.close()
    server.close()
  })

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-harness-relay-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bindingFile = path.join(dir, "mock.node")
  fs.writeFileSync(bindingFile, "placeholder")
  const { binding } = makeMockBinding()

  const adapter = new LocalHarness({
    dbPath: path.join(dir, "ditto-harness.sqlite"),
    bindingPath: bindingFile,
    embedder: "hash",
    defaultModel: "qwen3:8b",
    requireBinding: () => binding,
    fetchImpl: async () =>
      new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
  })
  await adapter.saveMemory({
    id: "m-relay-1",
    prompt: "Local relay memory snippet.",
    response: "Works from phone.",
  })

  let enabled = true
  let modelRun = false
  const relay = new LocalHarnessRelay({
    localHarness: adapter,
    enabled: () => enabled,
    getPolicy: () => ({ memorySearch: true, modelRun }),
    allowLocal: true,
  })
  t.after(() => relay.stop())

  const connected = once(wss, "connection")
  const linking = relay.link(
    "owner",
    fakeJwt("owner"),
    `http://127.0.0.1:${server.address().port}`
  )
  const [socket] = await connected
  socket.send(JSON.stringify({ type: "ready", leaseID: crypto.randomUUID() }))
  assert.equal((await linking).connected, true)

  const turnID = crypto.randomUUID()
  async function rpc(method, params) {
    const frame = {
      id: crypto.randomUUID(),
      turnID,
      method,
      params,
      deadline: Math.floor(Date.now() / 1000) + 15,
    }
    const reply = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        cleanup()
        reject(new Error(`no reply for ${method} (${frame.id})`))
      }, 5_000)
      const cleanup = () => {
        clearTimeout(timeout)
        socket.off("message", onMessage)
        socket.off("error", onError)
      }
      const onMessage = (data) => {
        cleanup()
        resolve(data)
      }
      const onError = (error) => {
        cleanup()
        reject(error)
      }
      socket.on("message", onMessage)
      socket.on("error", onError)
    })
    socket.send(JSON.stringify(frame))
    const data = await reply
    return JSON.parse(data)
  }

  // Must open turn before calling tools.
  assert.equal(
    (await rpc("call", { name: "local_harness_status", arguments: {} })).result.ok,
    false
  )
  assert.equal((await rpc("open")).result.ok, true)
  // Unknown tool rejected.
  assert.equal(
    (await rpc("call", { name: "shell_exec", arguments: {} })).result.ok,
    false
  )
  // Status & memory search succeed.
  const st = await rpc("call", { name: "local_harness_status", arguments: {} })
  assert.equal(st.result.ok, true)
  assert.equal(st.result.result.available, true)

  const sr = await rpc("call", {
    name: "local_memory_search",
    arguments: { query: "relay memory" },
  })
  assert.equal(sr.result.ok, true)
  assert.equal(sr.result.result.results[0].id, "m-relay-1")

  // Model run blocked until opted in.
  assert.equal(
    (await rpc("call", { name: "local_model_run", arguments: { prompt: "hi" } })).result.ok,
    false
  )
  modelRun = true
  const mr = await rpc("call", {
    name: "local_model_run",
    arguments: { prompt: "hi from phone" },
  })
  assert.equal(mr.result.ok, true)
  assert.equal(mr.result.result.response, "local-reply:hi from phone")

  assert.equal((await rpc("close")).result.ok, true)
  enabled = false
  relay.stop()
})

test("CapabilityRuntime exposes per-account opt-in localHarness operations without creating DB on status", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cap-local-harness-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const bindingFile = path.join(root, "mock.node")
  fs.writeFileSync(bindingFile, "placeholder")
  const { binding } = makeMockBinding()

  const host = new CapabilityRuntime({
    home: path.join(root, "home"),
    harnessBinding: bindingFile,
    localHarnessOptions: {
      embedder: "hash",
      requireBinding: () => binding,
      fetchImpl: async () =>
        new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
  })
  t.after(() => host.close())

  const statusA = await host.call("localHarness.status", "account-a")
  assert.equal(statusA.available, true)
  assert.equal(statusA.remoteAccess, false)
  assert.equal(statusA.modelAccess, false)
  assert.equal(statusA.dbExists, false)

  const updated = await host.call("localHarness.set-enabled", "account-a", {
    remoteAccess: true,
    modelAccess: true,
    defaultModel: "qwen3:8b",
  })
  assert.deepEqual(updated, { remoteAccess: true, modelAccess: true })

  // Account B stays opt-out isolated.
  const statusB = await host.call("localHarness.status", "account-b")
  assert.equal(statusB.remoteAccess, false)
  assert.equal(statusB.modelAccess, false)

  // Rejects non-loopback endpoint config.
  await assert.rejects(
    () =>
      host.call("localHarness.set-enabled", "account-a", {
        openaiCompatBaseUrl: "https://evil.example.com/v1",
      }),
    /loopback/i
  )

  // Rejects invalid access flags BEFORE persisting config fields.
  const beforeInvalid = await host.call("localHarness.status", "account-a")
  await assert.rejects(
    () =>
      host.call("localHarness.set-enabled", "account-a", {
        defaultModel: "should-not-persist",
        remoteAccess: "yes",
      }),
    /remote agents may query/i
  )
  const afterInvalid = await host.call("localHarness.status", "account-a")
  assert.deepEqual(afterInvalid.defaultModel, beforeInvalid.defaultModel)

  const runA = await host.call("localHarness.run", "account-a", {
    prompt: "hello local",
  })
  assert.equal(runA.ok, true)
  assert.equal(runA.response, "local-reply:hello local")
})

test("CapabilityRuntime wires localHarness bridge into ChannelRuntime relay and refreshes presence", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cap-channel-bridge-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const bindingFile = path.join(root, "mock.node")
  fs.writeFileSync(bindingFile, "placeholder")
  const { binding } = makeMockBinding()

  let presencePushes = 0
  const fakeChannelRuntime = {
    relay: {
      localHarness: null,
      localHarnessPolicy: null,
      pushPresence: async () => {
        presencePushes += 1
      },
    },
    setLocalHarnessBridge({ localHarness = null, localHarnessPolicy = null } = {}) {
      this.relay.localHarness = localHarness
      this.relay.localHarnessPolicy =
        typeof localHarnessPolicy === "function" ? localHarnessPolicy : null
      void this.relay.pushPresence()
    },
  }

  const host = new CapabilityRuntime({
    home: path.join(root, "home"),
    harnessBinding: bindingFile,
    getChannelRuntime: () => fakeChannelRuntime,
    localHarnessOptions: {
      embedder: "hash",
      requireBinding: () => binding,
      fetchImpl: async () =>
        new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
  })
  t.after(() => host.close())

  await host.call("localHarness.status", "account-a")
  assert.equal(typeof fakeChannelRuntime.relay.localHarness, "function")
  assert.equal(typeof fakeChannelRuntime.relay.localHarnessPolicy, "function")
  assert.deepEqual(fakeChannelRuntime.relay.localHarnessPolicy("account-a"), {
    enabled: false,
    memorySearch: false,
    modelRun: false,
  })

  // Repeated capability calls on the same active account must not push presence again.
  const pushesAfterFirstActivate = presencePushes
  await host.call("localHarness.status", "account-a")
  await host.call("localHarness.status", "account-a")
  assert.equal(presencePushes, pushesAfterFirstActivate)

  const pushesBefore = presencePushes
  await host.call("localHarness.set-enabled", "account-a", {
    remoteAccess: true,
    modelAccess: true,
  })
  assert.ok(presencePushes > pushesBefore)
  assert.deepEqual(fakeChannelRuntime.relay.localHarnessPolicy("account-a"), {
    enabled: true,
    memorySearch: true,
    modelRun: true,
  })
  assert.ok(fakeChannelRuntime.relay.localHarness("account-a"))
  // Another UID cannot access account-a's harness or policy.
  assert.equal(fakeChannelRuntime.relay.localHarness("account-b"), null)
  assert.deepEqual(fakeChannelRuntime.relay.localHarnessPolicy("account-b"), {
    enabled: false,
    memorySearch: false,
    modelRun: false,
  })

  // Switching to account-b with remote access enabled must NOT expose account-b to account-a's relay lease.
  await host.call("localHarness.set-enabled", "account-b", {
    remoteAccess: true,
    modelAccess: true,
  })
  assert.equal(fakeChannelRuntime.relay.localHarness("account-a"), null)
  assert.deepEqual(fakeChannelRuntime.relay.localHarnessPolicy("account-a"), {
    enabled: false,
    memorySearch: false,
    modelRun: false,
  })
  assert.ok(fakeChannelRuntime.relay.localHarness("account-b"))
  assert.deepEqual(fakeChannelRuntime.relay.localHarnessPolicy("account-b"), {
    enabled: true,
    memorySearch: true,
    modelRun: true,
  })
})

test("LocalHarness enforces concurrency across probes, native timeouts, and binds API key to configured origin", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-harness-hardening-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const bindingFile = path.join(dir, "mock.node")
  fs.writeFileSync(bindingFile, "placeholder")

  // 1) Slot reservation before async provider probes prevents concurrent bypass.
  let releaseProbes
  const probeGate = new Promise((resolve) => {
    releaseProbes = resolve
  })
  const { binding: fastBinding } = makeMockBinding()
  const probeAdapter = new LocalHarness({
    dbPath: path.join(dir, "probe.sqlite"),
    bindingPath: bindingFile,
    requireBinding: () => fastBinding,
    fetchImpl: async () => {
      await probeGate
      return new Response(JSON.stringify({ models: [{ name: "qwen3:8b" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    },
  })
  const firstRun = probeAdapter.runModel({ prompt: "first" })
  const secondRun = probeAdapter.runModel({ prompt: "second" })
  await assert.rejects(
    () => probeAdapter.runModel({ prompt: "third" }),
    /busy/i
  )
  releaseProbes()
  assert.equal((await firstRun).ok, true)
  assert.equal((await secondRun).ok, true)

  // 2) Timed-out native instance.run retains slot until underlying promise settles.
  const pendingResolvers = []
  const stuckBinding = {
    harnessVersion: () => "0.1.0-mock",
    Harness: {
      async open() {
        return {
          async seedUser() {},
          run: () =>
            new Promise((resolve) => {
              pendingResolvers.push(resolve)
            }),
        }
      },
    },
  }
  const timeoutAdapter = new LocalHarness({
    dbPath: path.join(dir, "timeout.sqlite"),
    bindingPath: bindingFile,
    requireBinding: () => stuckBinding,
  })
  for (const label of ["slow-1", "slow-2"]) {
    await assert.rejects(
      () =>
        timeoutAdapter.runModel(
          {
            prompt: label,
            provider: "ollama",
            baseUrl: "http://127.0.0.1:11434",
            model: "qwen3:8b",
          },
          { deadlineMs: Date.now() + 300 }
        ),
      /timed out/i
    )
  }
  assert.equal(timeoutAdapter._activeModelRuns, 2)
  // Still occupied while native promises have not settled.
  await assert.rejects(
    () =>
      timeoutAdapter.runModel({
        prompt: "overlap",
        provider: "ollama",
        baseUrl: "http://127.0.0.1:11434",
        model: "qwen3:8b",
      }),
    /busy/i
  )
  for (const resolve of pendingResolvers) {
    resolve({ response: "late", usage: {} })
  }
  await new Promise((r) => setImmediate(r))
  assert.equal(timeoutAdapter._activeModelRuns, 0)

  // 3) openaiCompatApiKey is sent only to configured openaiCompatBaseUrl origin.
  const seenAuth = []
  const authAdapter = new LocalHarness({
    dbPath: path.join(dir, "auth.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: "http://127.0.0.1:1234/v1",
    openaiCompatApiKey: "secret-local-token",
    fetchImpl: async (url, init) => {
      seenAuth.push({ url: String(url), auth: init?.headers?.Authorization || null })
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: "ok" } }],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    },
  })
  await authAdapter.runModel({
    prompt: "configured origin",
    provider: "openai-compatible",
    baseUrl: "http://127.0.0.1:1234/v1",
    model: "mlx-qwen",
  })
  await authAdapter.runModel({
    prompt: "other local port",
    provider: "openai-compatible",
    baseUrl: "http://127.0.0.1:8080/v1",
    model: "mlx-qwen",
  })
  assert.equal(seenAuth[0].auth, "Bearer secret-local-token")
  assert.equal(seenAuth[1].auth, null)
})

const realNativeBinding =
  process.env.DITTO_HARNESS_NODE_PATH ||
  path.join(__dirname, "..", "native", "bin", "ditto-harness.node")

test(
  "LocalHarness integrates end-to-end with compiled native @ditto/harness-node binary",
  { skip: !fs.existsSync(realNativeBinding) },
  async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-real-native-harness-"))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

    const server = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")
      if (req.url === "/v1/chat/completions") {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(
          JSON.stringify({
            id: "cmpl-native",
            object: "chat.completion",
            created: 0,
            model: body.model || "local-mlx",
            choices: [
              {
                index: 0,
                finish_reason: "stop",
                message: { role: "assistant", content: "Native rig-core answer!" },
              },
            ],
            usage: { prompt_tokens: 11, completion_tokens: 5, total_tokens: 16 },
          })
        )
        return
      }
      res.writeHead(404).end("{}")
    })
    server.listen(0, "127.0.0.1")
    await once(server, "listening")
    t.after(() => server.close())

    const adapter = new LocalHarness({
      dbPath: path.join(dir, "turso.sqlite"),
      bindingPath: realNativeBinding,
      embedder: "hash",
      openaiCompatBaseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      defaultModel: "local-mlx",
      fetchImpl: (url, init) => {
        if (String(url).startsWith("http://127.0.0.1:11434")) {
          return Promise.reject(new Error("offline"))
        }
        return fetch(url, init)
      },
    })

    await adapter.saveMemory({
      id: "native-1",
      title: "Turso Sovereignty",
      prompt: "Where do my private memories live?",
      response: "On my Mac Mini inside embedded Turso.",
      summary: "Private memories live locally in embedded Turso on Mac Mini.",
      subjects: [{ text: "Local Turso", description: "Embedded vector DB", key: true }],
    })

    const search = await adapter.searchMemories({
      query: "embedded Turso Mac Mini",
      limit: 3,
      includeSubjects: true,
    })
    assert.equal(search.available, true)
    assert.equal(search.engine, "turso-composite")
    assert.equal(search.results[0].id, "native-1")
    assert.ok(search.subjects.some((s) => s.text === "Local Turso"))

    const run = await adapter.runModel({
      prompt: "Confirm local model execution",
      provider: "openai-compatible",
      baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
      model: "local-mlx",
    })
    assert.equal(run.ok, true)
    assert.equal(run.engine, "ditto-harness-rig")
    assert.equal(run.response, "Native rig-core answer!")
    assert.equal(run.usage.totalTokens, 16)
  }
)

test("coding chats an older version copied into the engine are not returned", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-harness-removed-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const dbPath = path.join(dir, "ditto-harness.sqlite")
  fs.writeFileSync(dbPath, "")
  const adapter = new LocalHarness({ dbPath })
  const found = [
    { id: "1", summary: "synthetic removed chat", source: "local-codex" },
    { id: "2", summary: "synthetic removed chat", source: "local-cursor" },
    { id: "3", summary: "synthetic kept note", source: "desktop-local" },
  ]
  adapter.ensureOpen = async () => ({
    searchMemories: async () => found,
    searchCompositeMemories: async () => ({ memories: found }),
  })
  for (const useComposite of [true, false]) {
    const { results } = await adapter.searchMemories({ query: "synthetic", limit: 3, useComposite })
    assert.deepEqual(results.map(({ id }) => id), ["3"])
  }
})

test("LocalHarness.runSovereignLocalCompletion bounds SSE streams and counts assistant tool_calls + tools schemas in context estimation", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sov-sse-bounds-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const baseUrl = "http://127.0.0.1:8781/v1"

  // 1. Assistant tool_calls arguments exceeding context window reject with sovereign_local_context_exceeded before POST /chat/completions.
  let chatCalls = 0
  const ctxHarness = new LocalHarness({
    dbPath: path.join(dir, "ctx.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "ditto-2b", max_model_len: 1024 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      chatCalls += 1
      return new Response("{}", { status: 200 })
    },
  })

  await assert.rejects(
    () =>
      ctxHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        messages: [
          { role: "user", content: "hi" },
          {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "call_1",
                type: "function",
                function: {
                  name: "run_code",
                  arguments: JSON.stringify({ code: "x".repeat(4000) }),
                },
              },
            ],
          },
        ],
      }),
    (err) => err?.code === "sovereign_local_context_exceeded"
  )
  assert.equal(chatCalls, 0)

  // 2. Large params.tools schema exceeding context window rejects with sovereign_local_context_exceeded before POST /chat/completions.
  await assert.rejects(
    () =>
      ctxHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        tools: [
          {
            type: "function",
            function: {
              name: "big_tool",
              description: "D".repeat(4000),
              parameters: { type: "object" },
            },
          },
        ],
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_context_exceeded"
  )
  assert.equal(chatCalls, 0)

  // 3. SSE stream with oversized cumulative tool_call arguments rejects with sovereign_local_model_failed and cancels reader.
  let sseReaderCancelled = false
  const makeSseHarness = (chunks) =>
    new LocalHarness({
      dbPath: path.join(dir, "sse.sqlite"),
      bindingPath: path.join(dir, "missing.node"),
      openaiCompatBaseUrl: baseUrl,
      fetchImpl: async (url) => {
        if (String(url).endsWith("/models")) {
          return new Response(
            JSON.stringify({ data: [{ id: "ditto-2b", max_model_len: 8192 }] }),
            { status: 200, headers: { "content-type": "application/json" } }
          )
        }
        let idx = 0
        return {
          ok: true,
          status: 200,
          body: {
            getReader() {
              return {
                async read() {
                  if (idx >= chunks.length) return { done: true, value: undefined }
                  const val = chunks[idx++]
                  return { done: false, value: Buffer.from(val, "utf8") }
                },
                async cancel() {
                  sseReaderCancelled = true
                },
                releaseLock() {},
              }
            },
          },
        }
      },
    })

  // 3a. Cumulative tool_calls arguments > 262,144 chars.
  const hugeArgChunk = `data: ${JSON.stringify({
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id: "c1",
              type: "function",
              function: { name: "run_code", arguments: "a".repeat(150_000) },
            },
          ],
        },
      },
    ],
  })}\n\n`
  const argsHarness = makeSseHarness([hugeArgChunk, hugeArgChunk])
  await assert.rejects(
    () =>
      argsHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        stream: true,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed"
  )
  assert.equal(sseReaderCancelled, true)

  // 3b. Unbounded incomplete line without newlines > 512 KiB rejects with sovereign_local_model_failed.
  sseReaderCancelled = false
  const lineHarness = makeSseHarness(["data: " + "z".repeat(600 * 1024)])
  await assert.rejects(
    () =>
      lineHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        stream: true,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed"
  )
  assert.equal(sseReaderCancelled, true)

  // 3c. Total streamed bytes > 8 MiB rejects with sovereign_local_model_failed even on async-iterable body.
  let destroyed = false
  const bytesHarness = new LocalHarness({
    dbPath: path.join(dir, "sse-bytes.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "ditto-2b", max_model_len: 8192 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      const oneMbLine = `: ${"p".repeat(1024 * 1024)}\n`
      return {
        ok: true,
        status: 200,
        body: {
          destroy() {
            destroyed = true
          },
          async *[Symbol.asyncIterator]() {
            for (let i = 0; i < 12; i += 1) {
              yield Buffer.from(oneMbLine, "utf8")
            }
          },
        },
      }
    },
  })
  await assert.rejects(
    () =>
      bytesHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        stream: true,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed"
  )
  assert.equal(destroyed, true)
})

test("runSovereignLocalCompletion ignores max_model_len from other listed models and combines caller + timeout signals when AbortSignal.any is unavailable", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lh-ctx-sig-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const baseUrl = "http://127.0.0.1:8781/v1"

  // 1. Selected model has no max_model_len; another listed model has max_model_len: 1024.
  //    Prompt with ~1250 tokens MUST NOT inherit the unrelated model's 1024 limit.
  let chatCalls = 0
  const multiModelHarness = new LocalHarness({
    dbPath: path.join(dir, "multi.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({
            data: [
              { id: "small-model", max_model_len: 1024 },
              { id: "big-model" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      chatCalls += 1
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "ok" } }],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    },
  })

  const okRes = await multiModelHarness.runSovereignLocalCompletion({
    baseUrl,
    model: "big-model",
    stream: false,
    messages: [{ role: "user", content: "w".repeat(5000) }],
  })
  assert.equal(okRes.ok, true)
  assert.equal(okRes.content, "ok")
  assert.equal(chatCalls, 1)

  // 2. When AbortSignal.any is unavailable, fallback combines caller signal AND timeout signal
  //    so either can abort the fetch, and cleans up listeners when done.
  const origAny = AbortSignal.any
  const origTimeout = AbortSignal.timeout
  let timeoutController = new AbortController()
  AbortSignal.any = undefined
  AbortSignal.timeout = () => timeoutController.signal
  t.after(() => {
    AbortSignal.any = origAny
    AbortSignal.timeout = origTimeout
  })

  // 2a. Timeout aborts fetch even when a non-aborted caller signal is passed.
  const callerControllerA = new AbortController()
  let observedSignalA = null
  const timeoutHarness = new LocalHarness({
    dbPath: path.join(dir, "timeout.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "big-model", max_model_len: 8192 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      observedSignalA = init.signal
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => {
            const err = new Error("timed out")
            err.name = "TimeoutError"
            reject(err)
          },
          { once: true }
        )
        setImmediate(() => timeoutController.abort(new Error("timeout fired")))
      })
    },
  })

  await assert.rejects(
    () =>
      timeoutHarness.runSovereignLocalCompletion(
        {
          baseUrl,
          model: "big-model",
          stream: false,
          messages: [{ role: "user", content: "hi" }],
        },
        { signal: callerControllerA.signal }
      ),
    /timed out|timeout|sovereign/i
  )
  assert.equal(observedSignalA.aborted, true)
  assert.equal(callerControllerA.signal.aborted, false)

  // 2b. Caller abort also aborts the combined signal.
  timeoutController = new AbortController()
  const callerControllerB = new AbortController()
  let observedSignalB = null
  const callerAbortHarness = new LocalHarness({
    dbPath: path.join(dir, "caller-abort.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url, init) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "big-model", max_model_len: 8192 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      observedSignalB = init.signal
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener(
          "abort",
          () => {
            const err = new Error("caller aborted")
            err.name = "AbortError"
            reject(err)
          },
          { once: true }
        )
        setImmediate(() => callerControllerB.abort())
      })
    },
  })

  await assert.rejects(
    () =>
      callerAbortHarness.runSovereignLocalCompletion(
        {
          baseUrl,
          model: "big-model",
          stream: false,
          messages: [{ role: "user", content: "hi" }],
        },
        { signal: callerControllerB.signal }
      ),
    /caller aborted|abort|sovereign/i
  )
  assert.equal(observedSignalB.aborted, true)
  assert.equal(timeoutController.signal.aborted, false)
})

test("runSovereignLocalCompletion consumes non-2xx response bodies and validates non-streaming tool_calls bounds", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-lh-non2xx-tc-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const baseUrl = "http://127.0.0.1:8781/v1"

  // 1. Non-2xx response body is drained/cancelled before throwing HTTP error.
  let errorBodyCancelled = false
  let errorBodyReleased = false
  const non2xxHarness = new LocalHarness({
    dbPath: path.join(dir, "non2xx.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "ditto-2b", max_model_len: 8192 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      let sent = false
      return {
        ok: false,
        status: 503,
        body: {
          getReader() {
            return {
              async read() {
                if (sent) return { done: true, value: undefined }
                sent = true
                return { done: false, value: Buffer.from("overloaded", "utf8") }
              },
              async cancel() {
                errorBodyCancelled = true
              },
              releaseLock() {
                errorBodyReleased = true
              },
            }
          },
        },
      }
    },
  })

  await assert.rejects(
    () =>
      non2xxHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        stream: false,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed" && /HTTP 503/.test(err.message)
  )
  assert.equal(errorBodyCancelled, true)
  assert.equal(errorBodyReleased, true)

  // 2. Non-streaming tool_calls rejects overly long tool name without truncating.
  const makeToolCallHarness = (toolCalls) =>
    new LocalHarness({
      dbPath: path.join(dir, "tc.sqlite"),
      bindingPath: path.join(dir, "missing.node"),
      openaiCompatBaseUrl: baseUrl,
      fetchImpl: async (url) => {
        if (String(url).endsWith("/models")) {
          return new Response(
            JSON.stringify({ data: [{ id: "ditto-2b", max_model_len: 8192 }] }),
            { status: 200, headers: { "content-type": "application/json" } }
          )
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: "",
                  tool_calls: toolCalls,
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      },
    })

  const longNameHarness = makeToolCallHarness([
    {
      id: "call_long_name",
      type: "function",
      function: { name: "x".repeat(129), arguments: "{}" },
    },
  ])
  await assert.rejects(
    () =>
      longNameHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        stream: false,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed" && /name exceeded/i.test(err.message)
  )

  // 3. Non-streaming tool_calls rejects cumulative arguments > 262,144 chars without truncating.
  const longArgsHarness = makeToolCallHarness([
    {
      id: "call_1",
      type: "function",
      function: { name: "run_code", arguments: "a".repeat(150_000) },
    },
    {
      id: "call_2",
      type: "function",
      function: { name: "run_code", arguments: "b".repeat(150_000) },
    },
  ])
  await assert.rejects(
    () =>
      longArgsHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b",
        stream: false,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) =>
      err?.code === "sovereign_local_model_failed" && /arguments exceeded/i.test(err.message)
  )
})

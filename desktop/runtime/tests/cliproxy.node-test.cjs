const test = require("node:test")
const assert = require("node:assert/strict")
const {
  DEFAULT_BASE_URL,
  DEFAULT_PORT,
  parseLoopbackBaseUrl,
  parseTomlConfig,
  parseYamlConfig,
  resolveCliProxyConfig,
  detectCliProxy,
  engineCliProxyCoverage,
  sanitizeCliProxyStatus,
  cliProxyEnvForProvider,
} = require("../src/cliproxy.cjs")
const { EngineMaintenance } = require("../src/maintenance.cjs")

test("parseLoopbackBaseUrl accepts loopback hosts and rejects LAN/remote hosts", () => {
  assert.deepEqual(parseLoopbackBaseUrl("http://localhost:8317"), {
    baseUrl: "http://127.0.0.1:8317/v1",
    apiRoot: "http://127.0.0.1:8317",
    port: 8317,
  })
  assert.deepEqual(parseLoopbackBaseUrl("http://127.0.0.1:9000/v1/"), {
    baseUrl: "http://127.0.0.1:9000/v1",
    apiRoot: "http://127.0.0.1:9000",
    port: 9000,
  })
  assert.deepEqual(parseLoopbackBaseUrl("http://[::1]:8317/v1"), {
    baseUrl: "http://[::1]:8317/v1",
    apiRoot: "http://[::1]:8317",
    port: 8317,
  })
  assert.equal(parseLoopbackBaseUrl("http://192.168.1.50:8317/v1"), null)
  assert.equal(parseLoopbackBaseUrl("https://api.example.com/v1"), null)
  assert.equal(parseLoopbackBaseUrl("http://user:pass@127.0.0.1:8317/v1"), null)
})

test("parseTomlConfig supports string api-keys arrays and [[api-keys]] tables", () => {
  const inline = parseTomlConfig(`
host = "127.0.0.1"
port = 8317
api-keys = ["sk-local-1", "sk-local-2"]
`)
  assert.deepEqual(inline, {
    host: "127.0.0.1",
    port: 8317,
    apiKey: "sk-local-1",
  })

  const table = parseTomlConfig(`
port = 8320
[[api-keys]]
key = "sk-table-key"
`)
  assert.deepEqual(table, {
    host: null,
    port: 8320,
    apiKey: "sk-table-key",
  })
})

test("parseYamlConfig extracts host, port, and first api-keys entry", () => {
  const parsed = parseYamlConfig(`
host: "127.0.0.1"
port: 8318
api-keys:
  - "sk-yaml-key"
  - "sk-yaml-second"
`)
  assert.deepEqual(parsed, {
    host: "127.0.0.1",
    port: 8318,
    apiKey: "sk-yaml-key",
  })

  const inlineWithSpaces = parseYamlConfig(`
port: 8317
api-keys: [ "sk-abc", "sk-def" ]
`)
  assert.equal(inlineWithSpaces.apiKey, "sk-abc")

  const apostrophePlainScalar = parseYamlConfig(`
api-keys:
  - don'tshare # configured key
`)
  assert.equal(apostrophePlainScalar.apiKey, "don'tshare")
})

test("resolveCliProxyConfig rejects non-loopback CLIPROXY_BASE_URL", () => {
  const res = resolveCliProxyConfig({
    env: { CLIPROXY_BASE_URL: "http://10.0.0.5:8317/v1" },
    existsSync: () => false,
  })
  assert.equal(res.rejected, true)
  assert.equal(res.baseUrl, null)
})

test("detectCliProxy probes default port 8317, discovers providers, and redacts apiKey in sanitized status", async () => {
  let requestedUrl = null
  let requestedAuth = null
  let requestedRedirect = null
  const detection = await detectCliProxy({
    env: { CLIPROXY_API_KEY: "secret-local-token" },
    existsSync: () => false,
    fetchImpl: async (url, init) => {
      requestedUrl = url
      requestedAuth = init.headers.Authorization
      requestedRedirect = init.redirect
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            { id: "claude-sonnet-4-5", owned_by: "anthropic" },
            { id: "claude-opus-4-1", owned_by: "anthropic" },
            { id: "gpt-5.2-codex", owned_by: "openai" },
            { id: "grok-4", owned_by: "xai" },
            { id: "gemini-2.5-pro", owned_by: "antigravity" },
          ],
        }),
      }
    },
  })

  assert.equal(requestedUrl, `${DEFAULT_BASE_URL}/models`)
  assert.equal(requestedAuth, "Bearer secret-local-token")
  assert.equal(requestedRedirect, "error")
  assert.equal(detection.state, "ready")
  assert.equal(detection.available, true)
  assert.equal(detection.port, DEFAULT_PORT)
  assert.equal(detection.modelCount, 5)
  assert.equal(detection.apiKey, "secret-local-token")
  assert.deepEqual(
    detection.providers.map((p) => p.label),
    ["Anthropic", "OpenAI", "xAI", "Antigravity"]
  )

  const sanitized = sanitizeCliProxyStatus(detection)
  assert.equal("apiKey" in sanitized, false)
  assert.equal("models" in sanitized, false)
  assert.equal(sanitized.state, "ready")
  assert.equal(sanitized.modelCount, 5)

  assert.deepEqual(engineCliProxyCoverage(detection, "claude"), {
    available: true,
    provider: "Anthropic",
    modelCount: 2,
  })
  assert.deepEqual(engineCliProxyCoverage(detection, "codex"), {
    available: true,
    provider: "OpenAI",
    modelCount: 1,
  })
  assert.deepEqual(engineCliProxyCoverage(detection, "cursor"), {
    available: false,
    modelCount: 0,
  })
  assert.deepEqual(engineCliProxyCoverage(detection, "grok"), {
    available: false,
    modelCount: 0,
  })
  assert.deepEqual(engineCliProxyCoverage(detection, "pi"), {
    available: true,
    provider: "Anthropic",
    modelCount: 5,
  })
})

test("detectCliProxy distinguishes auth_required (401) from unavailable", async () => {
  const authReq = await detectCliProxy({
    env: {},
    existsSync: () => false,
    fetchImpl: async () => ({ ok: false, status: 401 }),
  })
  assert.equal(authReq.state, "auth_required")
  assert.equal(authReq.available, false)
  assert.match(authReq.detail, /localhost:8317/)

  const unavail = await detectCliProxy({
    env: {},
    existsSync: () => false,
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED")
    },
  })
  assert.equal(unavail.state, "unavailable")
  assert.equal(unavail.available, false)
})

test("cliProxyEnvForProvider builds Claude and Codex overrides and skips uncovered providers", () => {
  const detection = {
    state: "ready",
    available: true,
    baseUrl: "http://127.0.0.1:8317/v1",
    apiRoot: "http://127.0.0.1:8317",
    port: 8317,
    apiKey: "sk-test",
    models: [
      { id: "claude-sonnet-4-5", owned_by: "anthropic" },
      { id: "gpt-5.2-codex", owned_by: "openai" },
    ],
  }

  const claude = cliProxyEnvForProvider("claude", detection)
  assert.equal(claude.env.ANTHROPIC_BASE_URL, "http://127.0.0.1:8317")
  assert.equal(claude.env.ANTHROPIC_AUTH_TOKEN, "sk-test")
  assert.equal(claude.env.ANTHROPIC_MODEL, "claude-sonnet-4-5")
  assert.deepEqual(claude.unset, ["ANTHROPIC_API_KEY"])

  const codex = cliProxyEnvForProvider("codex", detection, {
    T3CODE_CODEX_LAUNCH_ARGS: "--enable=web_search",
  })
  assert.equal(codex.env.CLIPROXY_API_KEY, "sk-test")
  assert.match(codex.env.T3CODE_CODEX_LAUNCH_ARGS, /^--enable=web_search /)
  assert.match(codex.env.T3CODE_CODEX_LAUNCH_ARGS, /model_provider="cliproxy"/)
  assert.match(
    codex.env.T3CODE_CODEX_LAUNCH_ARGS,
    /base_url="http:\/\/127\.0\.0\.1:8317\/v1"/
  )

  assert.equal(cliProxyEnvForProvider("grok", detection), null)
  assert.equal(cliProxyEnvForProvider("cursor", detection), null)
})

test("EngineMaintenance.status reports sanitized cliproxy summary and per-engine coverage", async () => {
  const maintenance = new EngineMaintenance({
    resolveBinary: () => null,
    detectProxy: async () => ({
      state: "ready",
      available: true,
      baseUrl: "http://127.0.0.1:8317/v1",
      apiRoot: "http://127.0.0.1:8317",
      port: 8317,
      modelCount: 2,
      apiKey: "must-not-leak",
      providers: [
        {
          id: "anthropic",
          label: "Anthropic",
          modelCount: 2,
          sampleModels: ["claude-sonnet-4-5"],
        },
      ],
      models: [
        { id: "claude-sonnet-4-5", owned_by: "anthropic" },
        { id: "claude-opus-4-1", owned_by: "anthropic" },
      ],
    }),
  })

  const status = await maintenance.status()
  assert.equal(status.cliproxy.state, "ready")
  assert.equal("apiKey" in status.cliproxy, false)
  const claude = status.engines.find((e) => e.id === "claude")
  const codex = status.engines.find((e) => e.id === "codex")
  const pi = status.engines.find((e) => e.id === "pi")
  assert.equal(claude.cliProxy.available, true)
  assert.equal(claude.cliProxy.modelCount, 2)
  assert.equal(codex.cliProxy.available, false)
  assert.equal(pi.cliProxy.available, true)
})

test("LocalChatController cancels cleanly if cancelled while CLIProxy detection is pending", async () => {
  const { LocalChatController } = require("../src/local-chat.cjs")
  let releaseProxy
  let startedCli = false
  const emitted = []
  const controller = new LocalChatController({
    emit: (event) => emitted.push(event),
    detectProxy: () =>
      new Promise((resolve) => {
        releaseProxy = () => resolve({ state: "ready", available: true })
      }),
    startCliProvider: () => {
      startedCli = true
      throw new Error("should not start CLI after cancellation")
    },
  })

  const store = {
    db: {
      exec: () => {},
      prepare: () => ({
        run: () => {},
        all: () => [],
        get: () => null,
      }),
    },
    search: () => [],
    getSetting: () => null,
    setSetting: () => {},
  }

  const pending = controller.send({
    accountKey: "acct-1",
    store,
    harness: null,
    workspace: "/tmp",
    stateDir: "/tmp",
    sessionId: "sess-1",
    prompt: "hello",
    engineId: "cli:claude",
  })

  // Wait a microtask until detectProxy is awaiting.
  await new Promise((r) => setImmediate(r))
  controller.cancel(null, "acct-1")
  releaseProxy()

  const result = await pending
  assert.equal(result.cancelled, true)
  assert.equal(startedCli, false)
  assert.ok(emitted.some((e) => e.type === "cancelled"))
})

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const registry = require("../src/harness-registry.cjs");
const { applyEnvPlan } = require("../src/code-providers.cjs");

const home = "/Users/fixture";
const unix = { platform: "darwin", env: { PATH: "/opt/bin:/usr/bin" }, home, bundledDir: "/app/native/bin" };

test("every requested harness is registered, with backend agentjobs aliases", () => {
  assert.deepEqual(
    registry.HARNESSES.map((entry) => entry.id),
    ["claude", "codex", "cursor", "grok", "opencode", "pi"],
  );
  assert.equal(registry.resolveHarness("claude-code").id, "claude");
  assert.equal(registry.resolveHarness(" Claude ").id, "claude");
  assert.equal(registry.resolveHarness("antigravity"), null);
  assert.equal(registry.resolveHarness(42), null);
  assert.deepEqual(
    registry.t3ProviderHarnesses().map((entry) => entry.id),
    ["claude", "codex", "cursor", "grok"],
  );
  assert.throws(() => registry.HARNESSES.push({}), TypeError);
});

test("every dispatchable harness has an inference isolation plan and a runtime", () => {
  for (const entry of registry.HARNESSES.filter((candidate) => candidate.dispatch)) {
    assert.equal(typeof entry.subscriptionEnv, "function", entry.id);
    assert.ok(entry.runtime, entry.id);
    if (entry.cliproxy) assert.equal(typeof entry.cliproxy.env, "function", entry.id);
  }
});

test("every harness is dispatchable through a known runtime", () => {
  assert.deepEqual(
    registry.HARNESSES.map((entry) => [entry.id, entry.runtime, entry.dispatch, Boolean(entry.cliproxy)]),
    [
      ["claude", "t3-provider", true, true],
      ["codex", "t3-provider", true, true],
      ["cursor", "t3-provider", true, false],
      ["grok", "t3-provider", true, true],
      ["opencode", "cli", true, true],
      ["pi", "cli", true, true],
    ],
  );
  assert.deepEqual(
    registry.cliHarnesses().map((entry) => entry.id),
    ["opencode", "pi"],
  );
});

test("binary discovery keeps the original per-provider search order", () => {
  assert.deepEqual(registry.binaryCandidates("claude", unix), [
    `${home}/.local/bin/claude`,
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    "/opt/bin/claude",
    "/usr/bin/claude",
  ]);
  assert.equal(
    registry.binaryCandidates("codex", unix)[3],
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex",
  );
  assert.equal(registry.binaryCandidates("cursor", unix)[0], `${home}/.local/bin/cursor-agent`);
  assert.deepEqual(
    registry.binaryCandidates("grok", { ...unix, resourcesPath: "/app/Resources" }).slice(0, 3),
    ["/app/Resources/channel-sidecars/grok", "/app/native/bin/grok", `${home}/.local/bin/grok`],
  );
  assert.equal(registry.binaryCandidates("opencode", unix)[0], `${home}/.opencode/bin/opencode`);
  const win = registry.binaryCandidates("claude", {
    platform: "win32",
    env: { Path: "C:\\Tools", APPDATA: "C:\\Roaming" },
    home: "C:\\Users\\fixture",
  });
  assert.deepEqual(win.slice(0, 3), [".exe", ".cmd", ".bat"].map((ext) => path.join("C:\\Roaming", "npm", `claude${ext}`)));
  assert.throws(() => registry.binaryCandidates("antigravity", unix), /Unsupported coding provider/);
});

test("detection reports ported, stubbed and dispatchable harnesses separately", () => {
  const installed = new Set([`${home}/.local/bin/claude`, `${home}/.local/bin/codex`, `${home}/.opencode/bin/opencode`]);
  const byId = Object.fromEntries(
    registry.detectHarnesses({ ...unix, exists: (file) => installed.has(file) }).map((entry) => [entry.id, entry]),
  );
  assert.equal(byId.claude.installed, true);
  assert.equal(byId.claude.dispatchable, true);
  assert.equal(byId.claude.cliproxy, true);
  assert.equal(byId.claude.status, "ported");
  assert.equal(byId.codex.installed, true);
  assert.equal(byId.codex.dispatchable, true);
  assert.equal(byId.codex.cliproxy, true);
  assert.equal(byId.cursor.cliproxy, false);
  assert.equal(byId.opencode.status, "ported");
  assert.equal(byId.opencode.runtime, "cli");
  assert.equal(byId.opencode.dispatchable, true);
  assert.match(byId.opencode.detail, /Installed on this Mac/);
  assert.equal(byId.pi.installed, false);
  assert.equal(byId.pi.dispatchable, false);
  assert.match(byId.pi.detail, /not installed on this Mac/);
});

test("CLIProxy Claude env routes to the proxy root and drops other credentials", () => {
  const plan = registry.claudeCliProxyEnv({
    proxy: { baseUrl: "http://127.0.0.1:8317/v1", apiKey: "local-key" },
    model: "claude-sonnet-4-6",
    env: {},
  });
  assert.deepEqual(plan.set, {
    ANTHROPIC_BASE_URL: "http://127.0.0.1:8317",
    ANTHROPIC_AUTH_TOKEN: "local-key",
    ANTHROPIC_MODEL: "claude-sonnet-4-6",
    CLAUDE_CODE_AUTO_MODE_SERVER: "0",
  });
  assert.ok(plan.unset.includes("ANTHROPIC_API_KEY"));
  assert.ok(plan.unset.includes("ANTHROPIC_CUSTOM_HEADERS"));
  const chosen = registry.claudeCliProxyEnv({
    proxy: { baseUrl: "http://127.0.0.1:8317/v1", apiKey: "k" },
    model: "claude-x",
    env: { CLAUDE_CODE_AUTO_MODE_SERVER: "1" },
  });
  assert.equal(chosen.set.CLAUDE_CODE_AUTO_MODE_SERVER, undefined);
});

test("subscription Claude env removes an inherited Ditto Router gateway", () => {
  const plan = registry.claudeSubscriptionEnv();
  assert.deepEqual(plan.set, {});
  for (const key of ["ANTHROPIC_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_CUSTOM_HEADERS", "ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"])
    assert.ok(plan.unset.includes(key), key);
  const pinned = registry.claudeSubscriptionEnv({ model: "claude-opus-4-1" });
  assert.equal(pinned.set.ANTHROPIC_MODEL, "claude-opus-4-1");
  assert.ok(!pinned.unset.includes("ANTHROPIC_MODEL"));
  const env = applyEnvPlan(
    { ANTHROPIC_BASE_URL: "https://router.heyditto.ai", ANTHROPIC_AUTH_TOKEN: "ditto", HOME: "/h" },
    plan,
  );
  assert.deepEqual(env, { HOME: "/h" });
});

test("inference env plans cannot replace the launcher's process plumbing", () => {
  assert.equal(applyEnvPlan({ A: "1" }, undefined).A, "1");
  for (const plan of [
    { set: { PATH: "/tmp" } },
    { set: { ELECTRON_RUN_AS_NODE: "0" } },
    { set: { NODE_OPTIONS: "--require /tmp/x.js" } },
    { unset: ["PATH"] },
    { set: { "bad-name": "x" } },
    { set: { ANTHROPIC_MODEL: "x\ny" } },
    { set: { ANTHROPIC_MODEL: 1 } },
  ])
    assert.throws(() => applyEnvPlan({ PATH: "/bin" }, plan), /Invalid inference environment/);
  assert.deepEqual(applyEnvPlan({ A: "1", B: "2" }, { unset: ["A"], set: { B: "3", C: "4" } }), { B: "3", C: "4" });
});

// ---- Per-harness env plans ----------------------------------------------

const ROUTER_KEY = "ditto_inf_fixture0123456789";
const PROXY = Object.freeze({
  baseUrl: "http://127.0.0.1:8317/v1",
  apiKey: "local-proxy-key-0123",
  models: Object.freeze([]),
});
const DITTO_GROK_HOME = `${home}/.config/heyditto/cli/grok-homes/11111111-2222-3333-4444-555555555555`;

/**
 * What a Desktop started from `heyditto claude|codex|grok|opencode` shells,
 * Ditto Remote or a Ditto Code terminal inherits (ditto-cli src/agents/*.ts).
 */
const routerShell = Object.freeze({
  PATH: "/usr/bin",
  HOME: home,
  DITTO_API_KEY: "ditto_mcp_personal0123456789",
  // Every launch
  DITTO_INFERENCE_API_KEY: ROUTER_KEY,
  DITTO_ROUTER_MCP_KEY: "ditto_mcp_launch0123456789",
  DITTO_SESSION_ID: "11111111-2222-3333-4444-555555555555",
  DITTO_REMOTE_SESSION_ID: "remote-1",
  DITTO_REMOTE_CWD: "/work",
  DITTO_T3_ENDPOINT: "my-endpoint",
  DITTO_AUTO_MODE_CLASSIFIER_APPLIED: "claude-haiku-4-5",
  CLAUDE_CODE_AUTO_MODE_MODEL: "claude-haiku-4-5",
  // heyditto claude (Router)
  ANTHROPIC_BASE_URL: "https://api.heyditto.ai",
  ANTHROPIC_AUTH_TOKEN: ROUTER_KEY,
  ANTHROPIC_CUSTOM_HEADERS: "X-Ditto-Session-Id: 11111111\nX-Ditto-Harness: claude",
  ANTHROPIC_MODEL: "endpoint-default",
  // OpenAI-shaped gateway exports
  OPENAI_BASE_URL: "https://api.heyditto.ai/v1",
  OPENAI_API_KEY: ROUTER_KEY,
  T3CODE_CODEX_LAUNCH_ARGS: '-c model_provider="ditto" -c model_providers.ditto.env_key="DITTO_INFERENCE_API_KEY"',
  // heyditto grok
  GROK_HOME: DITTO_GROK_HOME,
  GROK_MODELS_BASE_URL: "https://api.heyditto.ai/v1",
  GROK_XAI_API_BASE_URL: "https://api.heyditto.ai",
  XAI_API_KEY: ROUTER_KEY,
  // heyditto opencode
  OPENCODE_CONFIG_CONTENT: JSON.stringify({
    provider: {
      ditto: {
        npm: "@ai-sdk/openai-compatible",
        options: {
          baseURL: "https://api.heyditto.ai/v1",
          apiKey: "{env:DITTO_INFERENCE_API_KEY}",
          headers: { "X-Ditto-Session-Id": "11111111" },
        },
      },
    },
    model: "ditto/endpoint",
  }),
  // Desktop's sandboxed Ditto Code Pi
  PI_CODING_AGENT_DIR: "/Users/fixture/Library/Application Support/Ditto/pi-agent",
  DITTO_CODING_AGENT_DIR: "/Users/fixture/Library/Application Support/Ditto/pi-agent",
});

/** The person's own credentials and settings, with no Ditto signal. */
const ownShell = Object.freeze({
  PATH: "/usr/bin",
  HOME: home,
  OPENAI_API_KEY: "sk-own-openai",
  OPENAI_BASE_URL: "https://gateway.example.com/v1",
  XAI_API_KEY: "xai-own",
  GROK_HOME: `${home}/.grok-work`,
  GROK_MODELS_BASE_URL: "http://127.0.0.1:8317/v1",
  ANTHROPIC_API_KEY: "sk-ant-own",
  CODEX_HOME: `${home}/.codex-work`,
  T3CODE_CODEX_LAUNCH_ARGS: '-c model_reasoning_effort="high"',
  OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: "anthropic/claude-sonnet-4" }),
  PI_CODING_AGENT_DIR: `${home}/.pi-work`,
});

function assertNoRouter(env, label) {
  for (const [name, value] of Object.entries(env)) {
    if (name === "DITTO_API_KEY") continue;
    assert.ok(!name.startsWith("DITTO_"), `${label}: ${name} reached the CLI`);
    assert.ok(!String(value).includes("heyditto.ai"), `${label}: ${name} names Ditto Router`);
    assert.ok(!String(value).includes(ROUTER_KEY), `${label}: ${name} carries the Router key`);
    assert.ok(!/X-Ditto-/i.test(String(value)), `${label}: ${name} carries a Ditto header`);
    assert.ok(!/DITTO_(INFERENCE_API|ROUTER_MCP)_KEY/.test(String(value)), `${label}: ${name} reads a Ditto key`);
  }
  assert.notEqual(env.GROK_HOME, DITTO_GROK_HOME, `${label}: ditto-cli GROK_HOME`);
  assert.notEqual(env.PI_CODING_AGENT_DIR, routerShell.PI_CODING_AGENT_DIR, `${label}: Desktop's Pi dir`);
  assert.notEqual(env.CLAUDE_CODE_AUTO_MODE_MODEL, "claude-haiku-4-5", `${label}: stale classifier`);
}

function routes(entry) {
  const model = { claude: "claude-sonnet-4-6", codex: "gpt-5.5", grok: "grok-4.3" }[entry.id] ?? "gpt-5.5";
  return [
    ["subscription", (env) => entry.subscriptionEnv({ env })],
    ["subscription+model", (env) => entry.subscriptionEnv({ model, env })],
    ...(entry.cliproxy ? [["cliproxy", (env) => entry.cliproxy.env({ proxy: PROXY, model, env })]] : []),
  ];
}

test("every harness strips inherited Ditto Router wiring on every route", () => {
  for (const entry of registry.HARNESSES) {
    for (const [route, plan] of routes(entry)) {
      const env = applyEnvPlan(routerShell, plan(routerShell));
      assertNoRouter(env, `${entry.id} ${route}`);
      assert.equal(env.DITTO_API_KEY, routerShell.DITTO_API_KEY, "the person's heyditto login stays");
      assert.equal(env.PATH, "/usr/bin");
    }
  }
});

test("subscription plans keep the person's own credentials and settings", () => {
  for (const id of ["codex", "cursor", "grok", "opencode", "pi"]) {
    const entry = registry.resolveHarness(id);
    const env = applyEnvPlan(ownShell, entry.subscriptionEnv({ env: ownShell }));
    assert.deepEqual(env, { ...ownShell }, id);
  }
  // Claude's subscription route has always dropped API-key and gateway auth
  // so the CLI's own login answers; the person's other settings stay.
  const claude = applyEnvPlan(ownShell, registry.claudeSubscriptionEnv({ env: ownShell }));
  assert.equal(claude.ANTHROPIC_API_KEY, undefined);
  assert.equal(claude.OPENAI_API_KEY, "sk-own-openai");
});

test("an ambiguous value is stripped only with a Ditto signal", () => {
  // A heyditto grok launch on CLIProxy points the gateway at loopback and
  // reuses the proxy key, so neither value names Ditto. The ditto-cli
  // GROK_HOME it set with them marks the group as Ditto's.
  const proxied = {
    GROK_HOME: DITTO_GROK_HOME,
    GROK_MODELS_BASE_URL: "http://127.0.0.1:8317/v1",
    GROK_XAI_API_BASE_URL: "http://127.0.0.1:8317",
    XAI_API_KEY: "local-proxy-key",
    HOME: home,
  };
  assert.deepEqual(applyEnvPlan(proxied, registry.grokSubscriptionEnv({ env: proxied })), { HOME: home });
  // The same loopback values under the person's own GROK_HOME stay.
  const own = { ...proxied, GROK_HOME: `${home}/.grok` };
  assert.deepEqual(applyEnvPlan(own, registry.grokSubscriptionEnv({ env: own })), own);
  // A value equal to an inherited Ditto key is Ditto's, whatever its shape.
  const keyed = { DITTO_INFERENCE_API_KEY: "plain-endpoint-key-123", OPENAI_API_KEY: "plain-endpoint-key-123" };
  assert.deepEqual(applyEnvPlan(keyed, registry.codexSubscriptionEnv({ env: keyed })), {});
  // A custom Router base URL a Ditto app exported counts as Ditto's.
  const exported = {
    DITTO_INFERENCE_BASE_URL: "https://router.internal.example/v1",
    OPENAI_BASE_URL: "https://router.internal.example/v1",
    OPENAI_API_KEY: "sk-own",
  };
  const kept = applyEnvPlan(exported, registry.codexSubscriptionEnv({ env: exported }));
  assert.equal(kept.OPENAI_BASE_URL, undefined);
  assert.equal(kept.OPENAI_API_KEY, "sk-own");
  // Only real Ditto key shapes count; a look-alike value stays.
  const lookalike = { GIT_BRANCH: "ditto_fix_login", OPENAI_API_KEY: "ditto_inf_x" };
  assert.deepEqual(applyEnvPlan(lookalike, registry.codexSubscriptionEnv({ env: lookalike })), lookalike);
  // Headers of the person's own stay when no Ditto header is among them.
  const headers = { ANTHROPIC_CUSTOM_HEADERS: "X-Team: core", ANTHROPIC_BASE_URL: "https://gw.example.com" };
  assert.deepEqual(applyEnvPlan(headers, registry.piSubscriptionEnv({ env: headers })), headers);
});

test("CLIProxy plans carry the proxy key only in CLIPROXY_API_KEY", () => {
  for (const id of ["codex", "opencode", "pi"]) {
    const plan = registry.resolveHarness(id).cliproxy.env({ proxy: PROXY, model: "gpt-5.5", env: {} });
    assert.equal(plan.set.CLIPROXY_API_KEY, PROXY.apiKey, id);
    for (const [name, value] of Object.entries(plan.set))
      if (name !== "CLIPROXY_API_KEY") assert.ok(!value.includes(PROXY.apiKey), `${id}: ${name}`);
  }
  assert.throws(
    () => registry.codexCliProxyEnv({ proxy: { ...PROXY, apiKey: "" }, model: "gpt-5.5", env: {} }),
    /no access key/,
  );
  assert.throws(
    () => registry.codexCliProxyEnv({ proxy: PROXY, model: "gpt'5", env: {} }),
    /not a plain value/,
  );
});

test("CLIProxy Codex route is a Responses-API model provider in app-server overrides", () => {
  const plan = registry.codexCliProxyEnv({ proxy: PROXY, model: "gpt-5.5", env: routerShell });
  assert.equal(
    plan.set.T3CODE_CODEX_LAUNCH_ARGS,
    [
      `-c 'model_provider="cliproxy"'`,
      `-c 'model_providers.cliproxy.name="CLIProxy"'`,
      `-c 'model_providers.cliproxy.base_url="http://127.0.0.1:8317/v1"'`,
      `-c 'model_providers.cliproxy.env_key="CLIPROXY_API_KEY"'`,
      `-c 'model_providers.cliproxy.wire_api="responses"'`,
      `-c 'model="gpt-5.5"'`,
    ].join(" "),
  );
  // An inherited Ditto provider in T3's launch args never survives either route.
  assert.ok(registry.codexSubscriptionEnv({ env: routerShell }).unset.includes("T3CODE_CODEX_LAUNCH_ARGS"));
  assert.ok(!plan.unset.includes("T3CODE_CODEX_LAUNCH_ARGS"), "set, so not unset");
  assert.equal(registry.resolveHarness("codex").cliproxy.protocol, "openai-responses");
});

test("CLIProxy Grok route points the launch at the proxy; GROK_HOME comes from the launch", () => {
  const plan = registry.grokCliProxyEnv({ proxy: PROXY, model: "grok-4.3", env: routerShell });
  assert.deepEqual(plan.set, {
    CLIPROXY_API_KEY: PROXY.apiKey,
    XAI_API_KEY: PROXY.apiKey,
    GROK_MODELS_BASE_URL: "http://127.0.0.1:8317/v1",
    GROK_XAI_API_BASE_URL: "http://127.0.0.1:8317",
  });
  assert.ok(plan.unset.includes("GROK_HOME"), "never the person's ~/.grok or a ditto-cli home");
});

test("CLIProxy OpenCode and Pi routes", () => {
  const opencode = registry.opencodeCliProxyEnv({ proxy: PROXY, model: "claude-sonnet-4-6", env: routerShell });
  assert.deepEqual(JSON.parse(opencode.set.OPENCODE_CONFIG_CONTENT).provider.cliproxy.options, {
    baseURL: "http://127.0.0.1:8317/v1",
    apiKey: "{env:CLIPROXY_API_KEY}",
  });
  assert.ok(!opencode.unset.includes("OPENCODE_CONFIG_CONTENT"));
  const pi = registry.piCliProxyEnv({ proxy: PROXY, model: "claude-sonnet-4-6", env: routerShell });
  assert.deepEqual(pi.set, { CLIPROXY_API_KEY: PROXY.apiKey });
  assert.ok(pi.unset.includes("PI_CODING_AGENT_DIR"), "cli-harness supplies the launch agent dir");
});

test("CLIProxy model patterns pick a chat model for each harness", () => {
  const { cliProxyModel } = require("../src/cliproxy.cjs");
  const catalog = [
    "gpt-image-2",
    "codex-auto-review",
    "grok-imagine-video",
    "gemini-nano-banana-3",
    "grok-4.3",
    "gpt-5.5",
    "claude-sonnet-4-6",
  ];
  const pick = (id) => cliProxyModel(catalog, registry.resolveHarness(id).cliproxy.modelPattern);
  assert.equal(pick("claude"), "claude-sonnet-4-6");
  assert.equal(pick("codex"), "gpt-5.5");
  assert.equal(pick("grok"), "grok-4.3");
  assert.equal(pick("opencode"), "grok-4.3");
  assert.equal(pick("pi"), "grok-4.3");
  assert.equal(cliProxyModel(["gpt-image-2", "codex-auto-review"], registry.resolveHarness("codex").cliproxy.modelPattern), null);
});

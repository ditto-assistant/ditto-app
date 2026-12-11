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
  assert.equal(byId.codex.dispatchable, false);
  assert.match(byId.codex.detail, /dispatched jobs are not enabled/);
  assert.equal(byId.opencode.status, "stubbed");
  assert.equal(byId.opencode.dispatchable, false);
  assert.match(byId.opencode.detail, /cannot run it yet/);
  assert.equal(byId.pi.installed, false);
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

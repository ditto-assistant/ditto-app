const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const registry = require("../src/harness-registry.cjs");
const { startCliHarness, MAX_LINE_CHARS } = require("../src/cli-harness.cjs");

const fixture = path.join(__dirname, "fixtures/fake-coding-cli.cjs");
const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const unix = { skip: os.platform() === "win32" };

const ROUTER_KEY = "ditto_inf_fixture0123456789";
const PROXY = Object.freeze({
  baseUrl: "http://127.0.0.1:8317/v1",
  apiKey: "local-proxy-key-0123",
  models: Object.freeze(["claude-sonnet-4-6", "gpt-5.5"]),
});

/** A Desktop started from a `heyditto <harness>` shell. */
function routerShell(home) {
  return {
    PATH: process.env.PATH,
    HOME: home,
    DITTO_API_KEY: "ditto_mcp_personal0123456789",
    DITTO_INFERENCE_API_KEY: ROUTER_KEY,
    DITTO_ROUTER_MCP_KEY: "ditto_mcp_launch0123456789",
    DITTO_SESSION_ID: "11111111-2222-3333-4444-555555555555",
    DITTO_CODING_AGENT_DIR: "/Applications/Ditto/data/pi-agent",
    PI_CODING_AGENT_DIR: "/Applications/Ditto/data/pi-agent",
    OPENAI_BASE_URL: "https://api.heyditto.ai/v1",
    OPENAI_API_KEY: ROUTER_KEY,
    ANTHROPIC_AUTH_TOKEN: ROUTER_KEY,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      provider: {
        ditto: {
          npm: "@ai-sdk/openai-compatible",
          options: { baseURL: "https://api.heyditto.ai/v1", apiKey: "{env:DITTO_INFERENCE_API_KEY}" },
        },
      },
      model: "ditto/default",
    }),
  };
}

function assertNoRouter(env) {
  for (const [name, value] of Object.entries(env)) {
    if (name === "DITTO_API_KEY") continue;
    assert.ok(!name.startsWith("DITTO_"), `${name} reached the CLI`);
    assert.ok(!String(value).includes("heyditto.ai"), `${name} names Ditto Router`);
    assert.ok(!String(value).includes(ROUTER_KEY), `${name} carries the Router key`);
  }
  assert.notEqual(env.PI_CODING_AGENT_DIR, "/Applications/Ditto/data/pi-agent");
}

function fakeCli(t, kind, mode = "ok") {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cli-harness-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const log = path.join(root, "invocation.json");
  const bin = path.join(root, "bin", kind);
  fs.mkdirSync(path.dirname(bin));
  fs.writeFileSync(
    bin,
    [
      "#!/bin/sh",
      `export FAKE_CLI_KIND=${kind}`,
      `export FAKE_CLI_MODE=${mode}`,
      `export FAKE_CLI_LOG=${shellQuote(log)}`,
      `exec ${shellQuote(process.execPath)} ${shellQuote(fixture)} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o700 },
  );
  const workspace = path.join(root, "workspace");
  const stateDir = path.join(root, "state");
  fs.mkdirSync(workspace);
  return {
    root,
    workspace,
    stateDir,
    invocation: () => JSON.parse(fs.readFileSync(log, "utf8")),
    start(input, options = {}) {
      const text = [];
      const tools = [];
      const events = [];
      const run = startCliHarness(
        registry.resolveHarness(kind),
        {
          prompt: "Fix the failing test",
          workspace,
          stateDir,
          sessionId: "4f1c2d3e-0000-4000-8000-000000000001",
          onText: (delta) => text.push(delta),
          onTool: (tool) => tools.push(tool),
          onEvent: (event) => events.push(event),
          approve: async () => "decline",
          ...input,
        },
        { binaryPath: bin, graceMs: 100, ...options },
      );
      t.after(() => run.cancel());
      return { run, text, tools, events };
    },
  };
}

function plans(kind, env) {
  const entry = registry.resolveHarness(kind);
  return {
    subscription: (model) => ({
      env: entry.subscriptionEnv({ model, env }),
      inference: { route: "subscription", model: model ?? null, baseUrl: null },
    }),
    cliproxy: (model) => ({
      env: entry.cliproxy.env({ proxy: PROXY, model, env }),
      inference: { route: "cliproxy", model, baseUrl: PROXY.baseUrl },
    }),
  };
}

test("OpenCode and Pi are dispatchable command-line harnesses", () => {
  assert.deepEqual(
    registry.cliHarnesses().map((entry) => [entry.id, entry.runtime, entry.dispatch]),
    [
      ["opencode", "cli", true],
      ["pi", "cli", true],
    ],
  );
});

test("OpenCode subscription run: unattended flags, prompt on stdin, Router stripped", unix, async (t) => {
  const cli = fakeCli(t, "opencode");
  const shell = routerShell(cli.root);
  const { run, text, tools, events } = cli.start(plans("opencode", shell).subscription("anthropic/claude-sonnet-4"), {
    env: shell,
  });
  const result = await run.result;
  assert.deepEqual(result, { text: "Fixed the failing test.", cancelled: false, truncated: false });
  assert.equal(text.join(""), "Fixed the failing test.");
  assert.deepEqual(tools, [{ name: "shell", status: "completed", detail: "npm test" }]);
  assert.ok(events.some((event) => event.type === "step_finish"));
  const seen = cli.invocation();
  assert.deepEqual(seen.argv, [
    "run",
    "--standalone",
    "--format",
    "json",
    "--archived",
    "--model",
    "anthropic/claude-sonnet-4",
  ]);
  assert.ok(!seen.argv.includes("--auto"), "OpenCode's own ask and deny rules stay in force");
  assert.equal(seen.stdin, "Fix the failing test");
  assert.equal(seen.cwd, cli.workspace);
  assertNoRouter(seen.env);
  assert.equal(seen.env.OPENCODE_CONFIG_CONTENT, undefined);
  assert.equal(seen.env.DITTO_API_KEY, shell.DITTO_API_KEY, "the person's own heyditto login stays");
  assert.ok(seen.env.PATH.split(path.delimiter).includes(path.join(cli.root, "bin")));
});

test("OpenCode CLIProxy run: an openai-compatible provider keyed from the environment", unix, async (t) => {
  const cli = fakeCli(t, "opencode");
  const shell = routerShell(cli.root);
  const { run } = cli.start(plans("opencode", shell).cliproxy("claude-sonnet-4-6"), { env: shell });
  assert.equal((await run.result).text, "Fixed the failing test.");
  const seen = cli.invocation();
  assert.deepEqual(seen.argv.slice(-2), ["--model", "cliproxy/claude-sonnet-4-6"]);
  assert.equal(seen.env.CLIPROXY_API_KEY, PROXY.apiKey);
  const config = JSON.parse(seen.env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(config.provider.cliproxy, {
    npm: "@ai-sdk/openai-compatible",
    name: "CLIProxy",
    options: { baseURL: PROXY.baseUrl, apiKey: "{env:CLIPROXY_API_KEY}" },
    models: { "claude-sonnet-4-6": { name: "claude-sonnet-4-6" } },
  });
  assert.equal(config.model, "cliproxy/claude-sonnet-4-6");
  assert.equal(config.small_model, "cliproxy/claude-sonnet-4-6");
  assert.ok(!seen.env.OPENCODE_CONFIG_CONTENT.includes(PROXY.apiKey), "the key stays out of the config");
  assert.ok(!seen.argv.join(" ").includes(PROXY.apiKey), "the key stays out of argv");
  assertNoRouter(seen.env);
});

test("OpenCode errors fail the run without echoing the proxy key", unix, async (t) => {
  const cli = fakeCli(t, "opencode", "error");
  const { run } = cli.start(plans("opencode", {}).cliproxy("gpt-5.5"), { env: { PATH: process.env.PATH } });
  await assert.rejects(run.result, (error) => {
    assert.match(error.message, /invalid api key <redacted>/);
    assert.ok(!error.message.includes(PROXY.apiKey));
    return true;
  });
});

test("Pi CLIProxy run uses a private launch agent dir under stateDir", unix, async (t) => {
  const cli = fakeCli(t, "pi");
  const shell = routerShell(cli.root);
  const { run, text, tools } = cli.start(plans("pi", shell).cliproxy("gpt-5.5"), { env: shell });
  const result = await run.result;
  assert.equal(result.text, "Fixed the failing test.");
  assert.equal(text.join(""), "Fixed the failing test.");
  assert.deepEqual(tools, [{ name: "bash", status: "inProgress", detail: "npm test" }]);
  const seen = cli.invocation();
  assert.deepEqual(seen.argv, [
    "--mode",
    "json",
    "-p",
    "--no-session",
    "--no-approve",
    "--exclude-tools",
    "ask_question",
    "--provider",
    "cliproxy",
    "--model",
    "gpt-5.5",
  ]);
  assert.equal(seen.stdin, "Fix the failing test");
  const launchRoot = path.join(cli.stateDir, "coding-job-launch");
  assert.equal(path.dirname(seen.agentDir.dir), launchRoot);
  assert.equal(seen.agentDir.dirMode, 0o700);
  assert.equal(seen.agentDir.modelsMode, 0o600);
  assert.deepEqual(JSON.parse(seen.agentDir.models), {
    providers: {
      cliproxy: {
        name: "CLIProxy",
        baseUrl: PROXY.baseUrl,
        api: "openai-completions",
        apiKey: "$CLIPROXY_API_KEY",
        models: [{ id: "gpt-5.5" }],
      },
    },
  });
  assert.ok(!seen.agentDir.models.includes(PROXY.apiKey), "no secret on disk");
  assert.equal(seen.env.CLIPROXY_API_KEY, PROXY.apiKey);
  assertNoRouter(seen.env);
  assert.equal(fs.existsSync(seen.agentDir.dir), false, "the launch dir is removed after the run");
});

test("Pi subscription run uses the person's own Pi setup with Ditto's removed", unix, async (t) => {
  const cli = fakeCli(t, "pi");
  const shell = routerShell(cli.root);
  const own = { ...shell, ANTHROPIC_API_KEY: "sk-ant-own-key" };
  const { run } = cli.start(plans("pi", own).subscription("anthropic/claude-sonnet-4"), { env: own });
  await run.result;
  const seen = cli.invocation();
  assert.deepEqual(seen.argv.slice(-2), ["--model", "anthropic/claude-sonnet-4"]);
  assert.ok(!seen.argv.includes("--provider"));
  assert.equal(seen.agentDir, null, "Desktop's sandboxed Pi agent dir is not inherited");
  assert.equal(seen.env.ANTHROPIC_API_KEY, "sk-ant-own-key");
  assert.equal(seen.env.CLIPROXY_API_KEY, undefined);
  assertNoRouter(seen.env);
  assert.equal(fs.existsSync(path.join(cli.stateDir, "coding-job-launch")), false);
});

test("Pi model failures fail the run even though Pi exits 0", unix, async (t) => {
  const cli = fakeCli(t, "pi", "error");
  const { run } = cli.start(plans("pi", {}).cliproxy("gpt-5.5"), { env: { PATH: process.env.PATH } });
  await assert.rejects(run.result, (error) => {
    assert.match(error.message, /401 invalid key <redacted>/);
    return true;
  });
});

test("CLIProxy runs fail closed without the proxy URL and model", unix, (t) => {
  for (const kind of ["opencode", "pi"]) {
    const cli = fakeCli(t, kind);
    const plan = plans(kind, {}).cliproxy("gpt-5.5");
    assert.throws(
      () => cli.start({ ...plan, inference: { route: "cliproxy", model: null, baseUrl: null } }),
      /needs the CLIProxy URL and model/,
    );
    // A CLIProxy env plan alone is enough to require them.
    assert.throws(() => cli.start({ ...plan, inference: undefined }), /needs the CLIProxy URL and model/);
    const launchRoot = path.join(cli.stateDir, "coding-job-launch");
    assert.deepEqual(fs.existsSync(launchRoot) ? fs.readdirSync(launchRoot) : [], []);
  }
});

test("a missing CLI and an unsafe model are refused before anything runs", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-cli-harness-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const entry = registry.resolveHarness("opencode");
  const input = { prompt: "Task", workspace: root, stateDir: root, env: { set: {}, unset: [] } };
  assert.throws(
    () => startCliHarness(entry, input, { env: { PATH: "" }, platform: "linux", exists: () => false }),
    /OpenCode CLI is not installed on this computer/,
  );
  assert.throws(
    () =>
      startCliHarness(
        entry,
        { ...input, inference: { route: "subscription", model: "--auto; rm" } },
        { binaryPath: "/bin/true" },
      ),
    /plain model id/,
  );
});

test("cancel stops the whole process group and keeps partial text", unix, async (t) => {
  for (const kind of ["opencode", "pi"]) {
    const cli = fakeCli(t, kind, "hang");
    let run;
    const started = cli.start(
      {
        ...plans(kind, {}).subscription(),
        // The fixture prints text once its SIGTERM-ignoring grandchild runs.
        onText: () => assert.equal(run.cancel(), true),
      },
      { env: { PATH: process.env.PATH } },
    );
    run = started.run;
    // The result settles only after the grandchild, which holds stdout open
    // and ignores SIGTERM, is gone: the group SIGKILL after the grace period.
    const result = await run.result;
    assert.equal(result.cancelled, true);
    assert.equal(result.text, "Working");
    assert.equal(run.cancel(), false, "a finished run cannot be cancelled again");
    const grandchild = fs.readFileSync(path.join(cli.root, "invocation.json.grandchild"), "utf8");
    const state = spawnSync("ps", ["-o", "stat=", "-p", grandchild], { encoding: "utf8" }).stdout.trim();
    assert.ok(state === "" || state.startsWith("Z"), `tool subprocess ${grandchild} survived (${state})`);
  }
});

test("buffered output is capped and oversized event lines are skipped", unix, async (t) => {
  const big = fakeCli(t, "pi", "big");
  const { run } = big.start(plans("pi", {}).subscription(), { env: { PATH: process.env.PATH } });
  assert.ok(MAX_LINE_CHARS < 1_100_000);
  assert.equal((await run.result).text, "Fixed the failing test.");

  for (const kind of ["opencode", "pi"]) {
    const flood = fakeCli(t, kind, "flood");
    const started = flood.start(plans(kind, {}).subscription(), {
      env: { PATH: process.env.PATH },
      maxTextChars: 95,
    });
    const result = await started.run.result;
    assert.equal(result.text.length, 95);
    assert.equal(result.truncated, true);
    assert.equal(started.text.join(""), result.text);
  }
});

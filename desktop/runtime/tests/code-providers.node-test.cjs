const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");

function providerFixture({ missing = false } = {}) {
  let cancelled = false;
  let launch;
  const sent = [];
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.connected = true;
  child.send = (message, callback) => {
    sent.push(message);
    callback?.();
  };
  const sourcePath = path.join(__dirname, "../src/code-providers.cjs");
  const sourceRequire = createRequire(sourcePath);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(sourcePath, "utf8"), {
    module,
    __dirname: path.dirname(sourcePath),
    process,
    require: (name) => {
      if (name === "./local-task.cjs")
        return {
          spawnLocalTask: (command, args, options) => {
            launch = { command, args, options };
            return child;
          },
          wasLocalTaskCancelled: () => cancelled,
        };
      if (name === "node:fs")
        return {
          ...fs,
          existsSync: (file) => !missing || !file.endsWith("desktop-provider-worker.mjs"),
        };
      return sourceRequire(name);
    },
  });
  return {
    child,
    sent,
    launch: () => launch,
    start: module.exports.startProvider,
    cancel: () => {
      cancelled = true;
      launch.options.onCancel();
    },
  };
}

for (const provider of ["codex", "claude", "cursor", "grok"]) {
  test(`${provider} uses the bundled adapter worker and resumes its native session`, async () => {
    const f = providerFixture();
    const events = [];
    const text = [];
    const run = f.start(provider, "Read the project", "/tmp/fixture", (chunk) => text.push(chunk), {
      sessionId: "local-session",
      resumeCursor: { threadId: "native-session" },
      stateDir: "/tmp/private-state",
      onEvent: (event) => events.push(event),
    });
    assert.match(f.launch().args[0], /provider-runtime.*desktop-provider-worker\.mjs$/);
    assert.equal(f.launch().options.env.ELECTRON_RUN_AS_NODE, "1");
    assert.equal(f.sent[0].provider, provider);
    assert.equal(f.sent[0].session.resumeCursor.threadId, "native-session");
    const event = {
      type: "content.delta",
      payload: { streamKind: "assistant_text", delta: "Ditto ✓ café" },
    };
    f.child.emit("message", { type: "event", event, live: true });
    f.child.emit("message", {
      type: "event",
      event: {
        type: "content.delta",
        payload: { streamKind: "reasoning_text", delta: "reasoning" },
      },
    });
    f.child.emit("message", {
      type: "result",
      result: { cancelled: false, resumeCursor: { next: true } },
    });
    f.child.emit("close", 0);
    assert.equal((await run.result).text, "Ditto ✓ café");
    assert.equal(events.length, 2);
    assert.equal(text.join(""), "Ditto ✓ café");
  });
}

test("permission requests default to denial when no UI handler is available", async () => {
  const f = providerFixture();
  const run = f.start("grok", "Task", "/tmp/fixture", () => {});
  f.child.emit("message", { type: "approval", event: { requestId: "approval-1" } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.sent.at(-1).decision, "decline");
  f.child.emit("message", { type: "result", result: {} });
  f.child.emit("close", 0);
  await run.result;
});

test("cancellation uses the adapter interrupt channel and retains partial text", async () => {
  const f = providerFixture();
  const run = f.start("codex", "Task", "/tmp/fixture", () => {});
  f.child.emit("message", {
    type: "event",
    live: true,
    event: { type: "content.delta", payload: { streamKind: "assistant_text", delta: "Partial" } },
  });
  f.cancel();
  assert.equal(f.sent.at(-1).type, "cancel");
  f.child.emit("close", 143);
  assert.equal((await run.result).text, "Partial");
  assert.equal((await run.result).cancelled, true);
});

test("a worker exit without a terminal result is an error even with exit code zero", async () => {
  const f = providerFixture();
  const run = f.start("claude", "Task", "/tmp/fixture", () => {});
  f.child.stderr.end("Authentication expired for résumé");
  f.child.emit("close", 0);
  await assert.rejects(run.result, /Authentication expired for résumé/);
});

test("missing adapter bundles never fall back to the old plain-text CLI path", () => {
  const f = providerFixture({ missing: true });
  assert.throws(
    () => f.start("cursor", "Task", "/tmp/fixture", () => {}),
    /Coding runtime is missing/,
  );
  assert.equal(f.launch(), undefined);
});

// ---- Dispatched-job launches: inference routes ---------------------------

const os = require("node:os");
const registry = require("../src/harness-registry.cjs");
const { cancelLocalTask } = require("../src/local-task.cjs");

const PROXY = Object.freeze({
  baseUrl: "http://127.0.0.1:8317/v1",
  apiKey: "local-proxy-key-0123",
  models: Object.freeze(["gpt-5.5", "grok-4.3"]),
});

function tempDir(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-code-providers-")));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cliproxyOptions(id, model, stateDir) {
  return {
    stateDir,
    sessionId: "4f1c2d3e-0000-4000-8000-000000000001",
    env: registry.resolveHarness(id).cliproxy.env({ proxy: PROXY, model, env: process.env }),
    inference: { route: "cliproxy", model, baseUrl: PROXY.baseUrl },
  };
}

test("a CLIProxy Codex job hands app-server its provider overrides and the key by env", () => {
  const f = providerFixture();
  f.start("codex", "Task", "/tmp/fixture", () => {}, cliproxyOptions("codex", "gpt-5.5"));
  const env = f.launch().options.env;
  assert.equal(env.CLIPROXY_API_KEY, PROXY.apiKey);
  assert.match(env.T3CODE_CODEX_LAUNCH_ARGS, /model_providers\.cliproxy\.wire_api="responses"/);
  assert.match(env.T3CODE_CODEX_LAUNCH_ARGS, /model_providers\.cliproxy\.env_key="CLIPROXY_API_KEY"/);
  assert.ok(!env.T3CODE_CODEX_LAUNCH_ARGS.includes(PROXY.apiKey));
  assert.equal(f.sent[0].session.modelSelection, undefined, "the overrides name the model");
});

test("a subscription model rides the adapter's model selection, except Claude's", () => {
  for (const provider of ["codex", "cursor", "grok", "claude"]) {
    const f = providerFixture();
    f.start(provider, "Task", "/tmp/fixture", () => {}, {
      env: registry.resolveHarness(provider).subscriptionEnv({ model: "model-x", env: {} }),
      inference: { route: "subscription", model: "model-x", baseUrl: null },
    });
    // The fixture's module runs in its own realm; compare plain copies.
    const selection = f.sent[0].session.modelSelection;
    assert.deepEqual(
      selection && { ...selection },
      provider === "claude" ? undefined : { instanceId: provider, model: "model-x" },
      provider,
    );
  }
  const f = providerFixture();
  assert.throws(
    () =>
      f.start("codex", "Task", "/tmp/fixture", () => {}, {
        inference: { route: "subscription", model: "x y" },
      }),
    /plain model id/,
  );
  assert.equal(f.launch(), undefined);
});

test("a CLIProxy Grok job gets a private launch GROK_HOME, removed when it ends", async (t) => {
  const stateDir = tempDir(t);
  const f = providerFixture();
  const run = f.start("grok", "Task", "/tmp/fixture", () => {}, cliproxyOptions("grok", "grok-4.3", stateDir));
  const env = f.launch().options.env;
  const home = env.GROK_HOME;
  assert.equal(path.dirname(home), path.join(stateDir, "coding-job-launch"));
  assert.equal(fs.statSync(home).mode & 0o777, 0o700);
  const config = path.join(home, "config.toml");
  assert.equal(fs.statSync(config).mode & 0o777, 0o600);
  assert.equal(
    fs.readFileSync(config, "utf8"),
    [
      "[model.cliproxy]",
      'model = "grok-4.3"',
      'base_url = "http://127.0.0.1:8317/v1"',
      'name = "CLIProxy"',
      'env_key = "CLIPROXY_API_KEY"',
      "context_window = 200000",
      "",
      "[models]",
      'default = "cliproxy"',
      "",
    ].join("\n"),
  );
  assert.equal(env.CLIPROXY_API_KEY, PROXY.apiKey);
  assert.equal(env.XAI_API_KEY, PROXY.apiKey);
  assert.equal(env.GROK_MODELS_BASE_URL, PROXY.baseUrl);
  assert.equal(f.sent[0].session.modelSelection, undefined, "the launch home names the model");
  f.child.emit("message", { type: "result", result: {} });
  f.child.emit("close", 0);
  await run.result;
  assert.equal(fs.existsSync(home), false);
});

test("a CLIProxy Grok job without the proxy details fails closed instead of using ~/.grok", (t) => {
  const f = providerFixture();
  const options = cliproxyOptions("grok", "grok-4.3", tempDir(t));
  assert.throws(
    () => f.start("grok", "Task", "/tmp/fixture", () => {}, { ...options, inference: undefined }),
    /needs the CLIProxy URL and model/,
  );
  assert.equal(f.launch(), undefined);
});

test("a subscription Codex job refuses a Codex home routed to Ditto by heyditto codex-app", (t) => {
  const codexHome = tempDir(t);
  fs.writeFileSync(
    path.join(codexHome, "config.toml"),
    '# added by `heyditto codex-app`\nopenai_base_url = "https://api.heyditto.ai/v1"\nforced_login_method = "api"\n',
  );
  const plan = registry.codexSubscriptionEnv({ env: {} });
  const options = {
    env: { ...plan, set: { CODEX_HOME: codexHome } },
    inference: { route: "subscription", model: null, baseUrl: null },
  };
  const f = providerFixture();
  assert.throws(
    () => f.start("codex", "Task", "/tmp/fixture", () => {}, options),
    (error) => error.code === "ditto_routed" && /heyditto codex-app --unset/.test(error.message),
  );
  assert.equal(f.launch(), undefined);
  // Interactive Ditto Code (no dispatched route) and CLIProxy jobs still run.
  providerFixture().start("codex", "Task", "/tmp/fixture", () => {}, { env: options.env });
  const proxied = providerFixture();
  const cliproxy = cliproxyOptions("codex", "gpt-5.5");
  proxied.start("codex", "Task", "/tmp/fixture", () => {}, {
    ...cliproxy,
    env: { ...cliproxy.env, set: { ...cliproxy.env.set, CODEX_HOME: codexHome } },
  });
  assert.ok(proxied.launch());
});

test("worker failures never echo the CLIProxy key", async () => {
  const f = providerFixture();
  const run = f.start("codex", "Task", "/tmp/fixture", () => {}, cliproxyOptions("codex", "gpt-5.5"));
  f.child.stderr.end(`401 Unauthorized for key ${PROXY.apiKey}`);
  f.child.emit("close", 1);
  await assert.rejects(run.result, (error) => {
    assert.match(error.message, /401 Unauthorized for key <redacted>/);
    return true;
  });
});

// ---- The real provider worker against fake Codex and Grok CLIs ----------

const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

/** Stages the built worker and a fake CLI that logs what it was given. */
function stagedWorker(t, provider) {
  const root = tempDir(t);
  const output = path.join(root, "bundle/native/provider-runtime");
  fs.mkdirSync(output, { recursive: true });
  fs.cpSync(path.join(__dirname, "../native/provider-runtime"), output, { recursive: true });
  const bin = path.join(root, ".local/bin");
  fs.mkdirSync(bin, { recursive: true });
  const peer =
    provider === "codex"
      ? path.join(__dirname, "fixtures/codex-app-server.cjs")
      : path.join(__dirname, "fixtures/acp-mock-agent.mjs");
  const launchLog = path.join(root, "launch.log");
  fs.writeFileSync(
    path.join(bin, provider),
    [
      "#!/bin/sh",
      `printf 'argv=%s\\n' "$*" >> ${shellQuote(launchLog)}`,
      `printf 'CLIPROXY_API_KEY=%s\\n' "\${CLIPROXY_API_KEY-}" >> ${shellQuote(launchLog)}`,
      `printf 'DITTO_INFERENCE_API_KEY=%s\\n' "\${DITTO_INFERENCE_API_KEY-}" >> ${shellQuote(launchLog)}`,
      `printf 'GROK_HOME=%s\\n' "\${GROK_HOME-}" >> ${shellQuote(launchLog)}`,
      `[ -n "\${GROK_HOME-}" ] && cat "$GROK_HOME/config.toml" >> ${shellQuote(launchLog)}`,
      `export T3_ACP_REQUEST_LOG_PATH=${shellQuote(path.join(root, "requests.ndjson"))}`,
      `exec ${shellQuote(process.execPath)} --experimental-strip-types ${shellQuote(peer)} "$@"`,
      "",
    ].join("\n"),
    { mode: 0o700 },
  );
  const sourcePath = path.join(__dirname, "../src/code-providers.cjs");
  const load = createRequire(sourcePath);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(sourcePath, "utf8"), {
    module,
    process,
    __dirname: path.join(root, "bundle/src"),
    require: (name) => (name === "node:os" ? { ...os, homedir: () => root } : load(name)),
  });
  return { root, start: module.exports.startProvider, launchLog: () => fs.readFileSync(launchLog, "utf8") };
}

/** An inherited Router key, as in a Desktop started from a heyditto shell. */
function inheritRouterKey(t) {
  const previous = process.env.DITTO_INFERENCE_API_KEY;
  process.env.DITTO_INFERENCE_API_KEY = "ditto_inf_fixture0123456789";
  t.after(() => {
    if (previous === undefined) delete process.env.DITTO_INFERENCE_API_KEY;
    else process.env.DITTO_INFERENCE_API_KEY = previous;
  });
}

test("worker: CLIProxy Codex reaches `codex app-server` as -c overrides", { skip: os.platform() === "win32" }, async (t) => {
  inheritRouterKey(t);
  const w = stagedWorker(t, "codex");
  const run = w.start("codex", "Read the project", w.root, () => {}, cliproxyOptions("codex", "gpt-5.5", path.join(w.root, "state")));
  t.after(() => cancelLocalTask(run.child));
  assert.equal((await run.result).text, "Ditto ✓ café");
  const log = w.launchLog();
  assert.match(
    log,
    /argv=app-server -c model_provider="cliproxy" -c model_providers\.cliproxy\.name="CLIProxy" -c model_providers\.cliproxy\.base_url="http:\/\/127\.0\.0\.1:8317\/v1" -c model_providers\.cliproxy\.env_key="CLIPROXY_API_KEY" -c model_providers\.cliproxy\.wire_api="responses" -c model="gpt-5\.5"/,
  );
  assert.match(log, new RegExp(`CLIPROXY_API_KEY=${PROXY.apiKey}\\n`));
  assert.match(log, /DITTO_INFERENCE_API_KEY=\n/, "the inherited Router key is removed");
});

test("worker: CLIProxy Grok runs on the launch GROK_HOME", { skip: os.platform() === "win32" }, async (t) => {
  inheritRouterKey(t);
  const w = stagedWorker(t, "grok");
  const stateDir = path.join(w.root, "state");
  const run = w.start("grok", "Read the project", w.root, () => {}, {
    ...cliproxyOptions("grok", "grok-4.3", stateDir),
    approve: async () => "decline",
  });
  t.after(() => cancelLocalTask(run.child));
  assert.equal((await run.result).cancelled, false);
  const log = w.launchLog();
  const home = /GROK_HOME=(.*)\n/.exec(log)[1];
  assert.equal(path.dirname(home), path.join(stateDir, "coding-job-launch"));
  assert.match(log, /env_key = "CLIPROXY_API_KEY"/);
  assert.match(log, /DITTO_INFERENCE_API_KEY=\n/);
  assert.equal(fs.existsSync(home), false, "the launch home is removed after the run");
});

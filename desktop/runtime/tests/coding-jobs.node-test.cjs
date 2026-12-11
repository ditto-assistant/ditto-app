const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const { randomUUID } = require("node:crypto");
const { createRequire } = require("node:module");
const {
  CODING_JOB_RELAY_ACTIONS,
  CodingJobDispatcher,
  providerHarnessStarter,
} = require("../src/coding-jobs.cjs");
const { resolveCliProxy } = require("../src/cliproxy.cjs");
const { cancelLocalTask } = require("../src/local-task.cjs");
const { LocalRuntime } = require("../host.cjs");

const KEY = "sk-fixture-local-proxy-key";
const READY = {
  status: {
    state: "ready",
    available: true,
    baseUrl: "http://127.0.0.1:8317/v1",
    source: "config",
    models: ["gpt-5.2", "claude-sonnet-4-6"],
    detail: "CLIProxy is serving 2 models.",
  },
  proxy: { baseUrl: "http://127.0.0.1:8317/v1", apiKey: KEY, models: ["gpt-5.2", "claude-sonnet-4-6"] },
};
const UNREACHABLE = {
  status: {
    state: "unreachable",
    available: false,
    baseUrl: "http://127.0.0.1:8317/v1",
    source: "default",
    models: [],
    detail: "CLIProxy is not running at http://127.0.0.1:8317/v1.",
  },
  proxy: null,
};

const tick = () => new Promise((resolve) => setImmediate(resolve));
async function until(predicate) {
  for (let i = 0; i < 200 && !predicate(); i++) await tick();
  assert.ok(predicate(), "condition was not reached");
}

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-coding-jobs-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "project");
  fs.mkdirSync(path.join(folder, "packages", "app"), { recursive: true });
  fs.mkdirSync(path.join(root, "elsewhere"));
  return { root, folder: fs.realpathSync(folder) };
}

/** A dispatcher whose harness runs are controlled by the test. */
function fixture(t, options = {}) {
  const { root, folder } = project(t);
  const runs = [];
  const cancelled = [];
  let detections = 0;
  const inference = options.inference ?? READY;
  const dispatcher = new CodingJobDispatcher({
    allowedWorkspaces: () => [folder],
    stateDir: path.join(root, "state"),
    detectInference: async () => {
      detections++;
      return inference;
    },
    detectHarnesses: () => [
      { id: "claude", name: "Claude Code", installed: true, binaryPath: "/Users/someone/.local/bin/claude", dispatchable: true },
    ],
    startHarness: (entry, input) => {
      let settle;
      const result = new Promise((resolve, reject) => {
        settle = { resolve, reject };
      });
      const child = { id: runs.length };
      runs.push({ entry, input, child, settle });
      return { child, result };
    },
    cancelHarness: (child) => {
      cancelled.push(child);
      runs[child.id].settle.resolve({ text: "partial", cancelled: true });
      return true;
    },
    env: {},
    ...options.dispatcher,
  });
  t.after(() => dispatcher.close());
  return { root, folder, dispatcher, runs, cancelled, detections: () => detections };
}

const request = (overrides = {}) => ({
  requestId: randomUUID(),
  harness: "claude",
  prompt: "Fix the failing test",
  ...overrides,
});

test("requests are validated before anything runs", (t) => {
  const f = fixture(t);
  const cases = [
    [null, /coding job request/],
    [request({ requestId: "1" }), /UUID requestId/],
    [request({ harness: "antigravity" }), /supported coding harness/],
    [request({ prompt: " " }), /under 12,000/],
    [request({ prompt: "x".repeat(12_001) }), /under 12,000/],
    [request({ inference: "router" }), /auto, cliproxy or subscription/],
    [request({ model: "claude sonnet; rm -rf" }), /plain model id/],
    [request({ timeoutMs: 1 }), /between 10 seconds/],
    [request({ origin: { workflowId: "has spaces" } }), /origin.workflowId/],
  ];
  for (const [input, pattern] of cases) assert.throws(() => f.dispatcher.dispatch(input), pattern);
  assert.equal(f.runs.length, 0);
});

test("only dispatch-enabled harnesses run; backend aliases resolve", async (t) => {
  const f = fixture(t);
  assert.throws(
    () => f.dispatcher.dispatch(request({ harness: "codex" })),
    (error) => error.code === "not_ported" && /Codex is not available/.test(error.message),
  );
  assert.throws(() => f.dispatcher.dispatch(request({ harness: "opencode" })), { code: "not_ported" });
  assert.throws(() => f.dispatcher.dispatch(request({ harness: "pi" })), { code: "not_ported" });
  const job = f.dispatcher.dispatch(request({ harness: "claude-code" }));
  assert.equal(job.harness, "claude");
  await until(() => f.runs.length === 1);
  assert.equal(f.runs[0].entry.id, "claude");
});

test("jobs only run inside the person's chosen project folder", async (t) => {
  const f = fixture(t);
  const sub = path.join(f.folder, "packages", "app");
  const job = f.dispatcher.dispatch(request({ workspace: sub }));
  assert.equal(job.workspace, sub);
  assert.equal(f.dispatcher.dispatch(request()).workspace, f.folder);
  assert.throws(
    () => f.dispatcher.dispatch(request({ workspace: path.join(f.root, "elsewhere") })),
    { code: "workspace_not_allowed" },
  );
  fs.symlinkSync(path.join(f.root, "elsewhere"), path.join(f.folder, "escape"));
  assert.throws(
    () => f.dispatcher.dispatch(request({ workspace: path.join(f.folder, "escape") })),
    { code: "workspace_not_allowed" },
  );
  assert.throws(() => f.dispatcher.dispatch(request({ workspace: "relative/path" })), {
    code: "workspace_not_allowed",
  });
  const none = new CodingJobDispatcher({
    allowedWorkspaces: () => [],
    startHarness: () => assert.fail("must not start"),
    cancelHarness: () => false,
  });
  assert.throws(() => none.dispatch(request()), { code: "no_workspace" });
});

test("auto inference uses a running CLIProxy and never exposes its key", async (t) => {
  const f = fixture(t);
  const job = f.dispatcher.dispatch(request({ origin: { workflowId: "wf_123", jobId: "job-1" } }));
  assert.equal(job.status, "running", "a free slot starts the job immediately");
  await until(() => f.runs.length === 1);
  const { input } = f.runs[0];
  assert.equal(input.env.set.ANTHROPIC_BASE_URL, "http://127.0.0.1:8317");
  assert.equal(input.env.set.ANTHROPIC_AUTH_TOKEN, KEY);
  assert.equal(input.env.set.ANTHROPIC_MODEL, "claude-sonnet-4-6");
  assert.equal(input.sessionId, job.id);
  assert.equal(input.workspace, f.folder);
  input.onText("Fixed ");
  input.onText("it.");
  input.onTool({ name: "Edit" });
  f.runs[0].settle.resolve({ text: "Fixed it.", resumeCursor: { opaque: true } });
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.status, "succeeded");
  assert.equal(done.output, "Fixed it.");
  assert.equal(done.tools, 1);
  assert.deepEqual(done.origin, { workflowId: "wf_123", jobId: "job-1" });
  assert.deepEqual(done.inference, {
    mode: "auto",
    route: "cliproxy",
    model: "claude-sonnet-4-6",
    baseUrl: "http://127.0.0.1:8317/v1",
    reason: "CLIProxy is serving 2 models.",
  });
  const everything = JSON.stringify([
    done,
    f.dispatcher.list(),
    await f.dispatcher.capabilities(),
    await f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: job.id }),
  ]);
  assert.ok(!everything.includes(KEY), "the proxy key never leaves the launcher");
  assert.deepEqual(f.dispatcher.list({ workflowId: "wf_123" }).map((entry) => entry.id), [job.id]);
  assert.deepEqual(f.dispatcher.list({ workflowId: "other" }), []);
});

test("without a usable proxy, auto falls back to the CLI's own subscription", async (t) => {
  const f = fixture(t, { inference: UNREACHABLE });
  const job = f.dispatcher.dispatch(request());
  await until(() => f.runs.length === 1);
  assert.deepEqual(f.runs[0].input.env.set, {});
  assert.ok(f.runs[0].input.env.unset.includes("ANTHROPIC_BASE_URL"));
  f.runs[0].settle.resolve({ text: "ok" });
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.inference.route, "subscription");
  assert.match(done.inference.reason, /not running/);
});

test("a requested model the proxy does not serve falls back, or fails when CLIProxy is required", async (t) => {
  const f = fixture(t);
  const auto = f.dispatcher.dispatch(request({ model: "claude-opus-4-1" }));
  await until(() => f.runs.length === 1);
  assert.deepEqual(f.runs[0].input.env.set, { ANTHROPIC_MODEL: "claude-opus-4-1" });
  f.runs[0].settle.resolve({ text: "ok" });
  assert.match((await f.dispatcher.wait(auto.id)).inference.reason, /does not serve claude-opus-4-1/);

  const required = f.dispatcher.dispatch(request({ model: "claude-opus-4-1", inference: "cliproxy" }));
  const failed = await f.dispatcher.wait(required.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.errorCode, "cliproxy_unavailable");
  assert.equal(f.runs.length, 1, "a required-but-unavailable proxy never starts the harness");
});

test("required CLIProxy fails clearly when the proxy is down; subscription never probes", async (t) => {
  const f = fixture(t, { inference: UNREACHABLE });
  const required = await f.dispatcher.wait(f.dispatcher.dispatch(request({ inference: "cliproxy" })).id);
  assert.equal(required.status, "failed");
  assert.match(required.error, /not running/);
  const before = f.detections();
  const sub = f.dispatcher.dispatch(request({ inference: "subscription" }));
  await until(() => f.runs.length === 1);
  assert.equal(f.detections(), before);
  f.runs[0].settle.resolve({ text: "ok" });
  assert.equal((await f.dispatcher.wait(sub.id)).inference.reason, "requested");
});

test("a harness without an isolation plan is refused even if enabled by mistake", async (t) => {
  const registry = require("../src/harness-registry.cjs");
  // Hold the job in the queue, then swap in a registry entry that was enabled
  // for dispatch before its env plan existed.
  const f = fixture(t, { dispatcher: { maxConcurrent: 0 } });
  const pending = f.dispatcher.dispatch(request());
  f.dispatcher.jobs.get(pending.id).entry = { ...registry.resolveHarness("codex"), dispatch: true };
  f.dispatcher.maxConcurrent = 1;
  f.dispatcher.pump();
  const done = await f.dispatcher.wait(pending.id);
  assert.equal(done.status, "failed");
  assert.equal(done.errorCode, "not_ported");
  assert.equal(f.runs.length, 0, "the harness never started");
});

test("a retried request returns the original job instead of running twice", async (t) => {
  const f = fixture(t);
  const body = request();
  const first = f.dispatcher.dispatch(body);
  const again = f.dispatcher.dispatch({ ...body });
  assert.equal(again.id, first.id);
  await until(() => f.runs.length === 1);
  await tick();
  assert.equal(f.runs.length, 1);
  assert.throws(() => f.dispatcher.dispatch({ ...body, prompt: "Something else" }), {
    code: "request_conflict",
  });
});

test("concurrency is bounded, extra jobs queue, and a full queue is retryable", async (t) => {
  const f = fixture(t, { dispatcher: { maxConcurrent: 1, maxQueued: 1 } });
  const a = f.dispatcher.dispatch(request());
  const b = f.dispatcher.dispatch(request());
  assert.throws(() => f.dispatcher.dispatch(request()), (error) => error.code === "busy" && error.retryable);
  await until(() => f.runs.length === 1);
  assert.equal(f.dispatcher.get(b.id).status, "queued");
  assert.equal(f.dispatcher.pending, 2);
  f.runs[0].settle.resolve({ text: "a" });
  await f.dispatcher.wait(a.id);
  await until(() => f.runs.length === 2);
  f.runs[1].settle.resolve({ text: "b" });
  assert.equal((await f.dispatcher.wait(b.id)).status, "succeeded");
  assert.equal(f.detections(), 1, "inference detection is cached across a fan-out");
});

test("queued and running jobs can be cancelled", async (t) => {
  const f = fixture(t, { dispatcher: { maxConcurrent: 1 } });
  const running = f.dispatcher.dispatch(request());
  const queued = f.dispatcher.dispatch(request());
  await until(() => f.runs.length === 1);
  assert.equal(f.dispatcher.cancel(queued.id), true);
  assert.equal((await f.dispatcher.wait(queued.id)).status, "cancelled");
  assert.equal(f.dispatcher.cancel(running.id), true);
  const done = await f.dispatcher.wait(running.id);
  assert.equal(done.status, "cancelled");
  assert.equal(f.cancelled.length, 1);
  assert.equal(f.runs.length, 1, "the queued job never started");
  assert.equal(f.dispatcher.cancel(running.id), false);
  assert.equal(f.dispatcher.cancel("unknown"), false);
});

test("a job that outlives its timeout is stopped and reported as failed", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture(t);
  const job = f.dispatcher.dispatch(request({ timeoutMs: 10_000 }));
  await until(() => f.runs.length === 1);
  t.mock.timers.tick(10_000);
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.status, "failed");
  assert.match(done.error, /timed out after 10 seconds/);
  assert.equal(f.cancelled.length, 1);
});

test("harness failures and permission requests are handled safely", async (t) => {
  const decisions = [];
  const f = fixture(t);
  const job = f.dispatcher.dispatch(request());
  await until(() => f.runs.length === 1);
  decisions.push(await f.runs[0].input.approve({ requestId: "r1" }));
  assert.deepEqual(decisions, ["decline"], "unattended jobs decline permission requests by default");
  f.runs[0].settle.reject(new Error("Claude could not authenticate."));
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.status, "failed");
  assert.equal(done.error, "Claude could not authenticate.");

  const throwing = fixture(t, {
    dispatcher: {
      startHarness: () => {
        throw new Error("Claude Code CLI is not installed on this Mac.");
      },
    },
  });
  const missing = await throwing.dispatcher.wait(throwing.dispatcher.dispatch(request()).id);
  assert.equal(missing.status, "failed");
  assert.match(missing.error, /not installed/);
});

test("the relay surface is opt-in, path-free and secret-free", async (t) => {
  const f = fixture(t);
  assert.deepEqual(CODING_JOB_RELAY_ACTIONS, [
    "coding_jobs.capabilities",
    "coding_jobs.dispatch",
    "coding_jobs.get",
    "coding_jobs.cancel",
  ]);
  await assert.rejects(f.dispatcher.dispatchRelayAction("coding_jobs.dispatch", request()), {
    code: "disabled",
  });
  await assert.rejects(f.dispatcher.dispatchRelayAction("shell.exec", {}), /Unsupported/);
  const capabilities = await f.dispatcher.dispatchRelayAction("coding_jobs.capabilities");
  assert.equal(capabilities.dispatchEnabled, false);
  assert.equal(capabilities.harnesses[0].binaryPath, undefined);
  assert.deepEqual(capabilities.workspaces, [{ name: "project" }]);
  assert.equal(capabilities.inference.cliproxy.state, "ready");
  const remote = await f.dispatcher.dispatchRelayAction(
    "coding_jobs.dispatch",
    request({ workspace: path.join(f.root, "elsewhere") }),
    { allowDispatch: true },
  );
  assert.equal(remote.workspace, undefined);
  assert.equal(remote.workspaceName, "project", "cloud callers cannot pick a local path");
  await until(() => f.runs.length === 1);
  f.runs[0].input.onText("y".repeat(20_000));
  assert.equal((await f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: remote.id })).output.length, 16_000);
  assert.deepEqual(await f.dispatcher.dispatchRelayAction("coding_jobs.cancel", { id: remote.id }), { cancelled: true });
  await assert.rejects(f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: "nope" }), { code: "not_found" });
  const serialized = JSON.stringify(capabilities);
  assert.ok(!serialized.includes(KEY) && !serialized.includes(f.folder));
});

test("closing cancels outstanding work and refuses new jobs", async (t) => {
  const f = fixture(t, { dispatcher: { maxConcurrent: 1 } });
  const running = f.dispatcher.dispatch(request());
  const queued = f.dispatcher.dispatch(request());
  await until(() => f.runs.length === 1);
  await f.dispatcher.close();
  assert.equal(f.dispatcher.get(running.id).status, "cancelled");
  assert.equal(f.dispatcher.get(queued.id).status, "cancelled");
  assert.throws(() => f.dispatcher.dispatch(request()), { code: "closing" });
});

test("LocalRuntime scopes jobs to its selected project and drains them on close", async (t) => {
  const { root, folder } = project(t);
  const started = [];
  const host = new LocalRuntime({
    home: path.join(root, "state"),
    providers: () => [],
    start(provider, prompt, workspace, _onText, options) {
      let resolve;
      const result = new Promise((done) => {
        resolve = done;
      });
      started.push({ provider, prompt, workspace, options, resolve });
      return { child: { fixture: true }, result };
    },
    cancel: () => {
      started.at(-1).resolve({ text: "", cancelled: true });
      return true;
    },
    approve: async (provider) => (provider === "claude" ? "accept" : "decline"),
    jobOptions: { detectInference: async () => UNREACHABLE },
  });
  let closed = false;
  t.after(async () => {
    if (!closed) await host.close();
  });
  assert.throws(() => host.jobs.dispatch(request()), { code: "no_workspace" });
  host.selectWorkspace(folder);
  const job = host.jobs.dispatch(request());
  await until(() => started.length === 1);
  assert.equal(started[0].provider, "claude");
  assert.equal(started[0].workspace, folder);
  assert.equal(started[0].options.stateDir, path.join(fs.realpathSync(path.join(root, "state")), "provider-runtime"));
  assert.equal(
    await started[0].options.approve({ requestId: "r" }),
    "decline",
    "unattended jobs never reuse the interactive approval dialog",
  );
  assert.throws(() => host.selectWorkspace(folder), /Stop local tasks/);
  await host.close();
  closed = true;
  assert.equal(host.jobs.get(job.id).status, "cancelled");
});

// --- Vertical slice: real provider worker, Claude adapter and a fake Claude CLI ---

const shellQuote = (value) => `'${value.replaceAll("'", "'\\''")}'`;

async function cliProxyServer(t) {
  const server = http.createServer((req, res) => {
    if (req.url !== "/v1/models" || req.headers.authorization !== `Bearer ${KEY}`) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "gpt-5.2" }, { id: "claude-sonnet-4-6" }] }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

function claudeSlice(t, { detectInference }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-coding-slice-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, "project");
  fs.mkdirSync(folder);
  const bin = path.join(root, ".local/bin");
  fs.mkdirSync(bin, { recursive: true });
  const log = path.join(root, "requests.ndjson");
  fs.writeFileSync(
    path.join(bin, "claude"),
    `#!/bin/sh\nexport T3_ACP_REQUEST_LOG_PATH=${shellQuote(log)}\nexec ${shellQuote(process.execPath)} ${shellQuote(
      path.join(__dirname, "fixtures/claude-agent.cjs"),
    )} "$@"\n`,
    { mode: 0o700 },
  );
  // Load the real launcher with this fixture's home, so discovery finds the
  // fake CLI instead of whatever is installed on the machine.
  const sourcePath = path.join(__dirname, "../src/code-providers.cjs");
  const load = createRequire(sourcePath);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(sourcePath, "utf8"), {
    module,
    process,
    __dirname: path.dirname(sourcePath),
    require: (name) => (name === "node:os" ? { ...os, homedir: () => root } : load(name)),
  });
  const dispatcher = new CodingJobDispatcher({
    allowedWorkspaces: () => [folder],
    stateDir: path.join(root, "state"),
    startHarness: providerHarnessStarter(module.exports.startProvider),
    cancelHarness: cancelLocalTask,
    detectInference,
    env: {},
  });
  t.after(() => dispatcher.close());
  const launches = () =>
    fs
      .readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.inferenceEnv)
      .map((entry) => entry.inferenceEnv);
  return { dispatcher, folder, launches };
}

function withInheritedRouterEnv(t) {
  // A Desktop started from a `heyditto claude` shell inherits Router settings;
  // dispatched jobs must never use them.
  const saved = {};
  for (const [key, value] of Object.entries({
    ANTHROPIC_BASE_URL: "https://router.heyditto.ai",
    ANTHROPIC_AUTH_TOKEN: "ditto-endpoint-key",
    ANTHROPIC_API_KEY: "inherited-api-key",
    ANTHROPIC_CUSTOM_HEADERS: "x-ditto-session: 1",
  })) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test(
  "vertical slice: a dispatched Claude job runs through the real adapter worker on a detected CLIProxy",
  { skip: os.platform() === "win32" },
  async (t) => {
    withInheritedRouterEnv(t);
    const proxyRoot = await cliProxyServer(t);
    const slice = claudeSlice(t, {
      detectInference: () =>
        resolveCliProxy({ env: { CLIPROXY_BASE_URL: `${proxyRoot}/v1`, CLIPROXY_API_KEY: KEY } }),
    });
    // The job's own timeout bounds a hung worker; it then fails as "timed out".
    const job = slice.dispatcher.dispatch(
      request({ harness: "claude-code", prompt: "Read the project", timeoutMs: 10_000 }),
    );
    const done = await slice.dispatcher.wait(job.id);
    assert.equal(done.status, "succeeded", done.error ?? undefined);
    assert.equal(done.output, "Ditto ✓ café");
    assert.equal(done.inference.route, "cliproxy");
    assert.equal(done.inference.model, "claude-sonnet-4-6");
    const launched = slice.launches();
    assert.ok(launched.length >= 1);
    for (const env of launched) {
      assert.equal(env.ANTHROPIC_BASE_URL, proxyRoot);
      assert.equal(env.ANTHROPIC_AUTH_TOKEN, KEY);
      assert.equal(env.ANTHROPIC_MODEL, "claude-sonnet-4-6");
      assert.equal(env.ANTHROPIC_API_KEY, null);
      assert.equal(env.ANTHROPIC_CUSTOM_HEADERS, null);
    }
  },
);

test(
  "vertical slice: with no proxy running, the same job uses the CLI's own login, never the inherited Router",
  { skip: os.platform() === "win32" },
  async (t) => {
    withInheritedRouterEnv(t);
    const slice = claudeSlice(t, { detectInference: async () => UNREACHABLE });
    const done = await slice.dispatcher.wait(
      slice.dispatcher.dispatch(request({ timeoutMs: 10_000 })).id,
    );
    assert.equal(done.status, "succeeded", done.error ?? undefined);
    assert.equal(done.inference.route, "subscription");
    for (const env of slice.launches())
      assert.deepEqual(env, {
        ANTHROPIC_BASE_URL: null,
        ANTHROPIC_AUTH_TOKEN: null,
        ANTHROPIC_API_KEY: null,
        ANTHROPIC_MODEL: null,
        ANTHROPIC_CUSTOM_HEADERS: null,
      });
  },
);

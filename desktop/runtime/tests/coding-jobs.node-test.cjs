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
// Polls on setImmediate (so mocked setTimeout cannot stall it), bounded by
// wall-clock time because some steps wait on a real git process.
async function until(predicate) {
  const deadline = Date.now() + 5_000;
  while (!predicate() && Date.now() < deadline) await tick();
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
    // Git isolation and the job record have their own tests below.
    git: null,
    store: null,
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
    [request({ prompt: " " }), /under 48,000/],
    [request({ prompt: "x".repeat(48_001) }), /under 48,000/],
    [request({ isolation: "container" }), /worktree or none/],
    [request({ runner: { jobId: randomUUID(), token: "ditto_agent_" + "a".repeat(64) } }), /not linked to a Ditto API/],
    [request({ inference: "router" }), /auto, cliproxy or subscription/],
    [request({ model: "claude sonnet; rm -rf" }), /plain model id/],
    [request({ timeoutMs: 1 }), /between 10 seconds/],
    [request({ origin: { workflowId: "has spaces" } }), /origin.workflowId/],
  ];
  for (const [input, pattern] of cases) assert.throws(() => f.dispatcher.dispatch(input), pattern);
  assert.equal(f.runs.length, 0);
});

test("only dispatch-enabled harnesses run; backend aliases resolve", async (t) => {
  const registry = require("../src/harness-registry.cjs");
  const f = fixture(t, {
    dispatcher: {
      // Pretend only Claude is enabled, whatever the registry says today.
      resolveHarness: (id) => {
        const entry = registry.resolveHarness(id);
        return entry && entry.id !== "claude" ? { ...entry, dispatch: false } : entry;
      },
    },
  });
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
  f.dispatcher.jobs.get(pending.id).entry = {
    ...registry.resolveHarness("claude"),
    id: "unplanned",
    name: "Unplanned",
    subscriptionEnv: undefined,
    dispatch: true,
  };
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
  assert.equal(remote.prompt, undefined, "the task is not echoed back");
  assert.equal(remote.workspaceName, "project", "cloud callers cannot pick a local path");
  assert.equal(
    (await f.dispatcher.dispatchRelayAction("coding_jobs.get", { requestId: remote.requestId })).id,
    remote.id,
    "a caller that lost the job id can find it by its requestId",
  );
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

// --- Git isolation, the job record, and reports to Ditto ---

const { execFileSync } = require("node:child_process");
const { GitIsolation } = require("../src/coding-job-git.cjs");
const { CodingJobStore } = require("../src/coding-job-store.cjs");
const { finalStatus } = require("../src/coding-job-reporter.cjs");

function gitRepo(t) {
  const { root, folder } = project(t);
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }).trim();
  git("init", "--quiet", "--initial-branch=main");
  git("config", "user.name", "Fixture Person");
  git("config", "user.email", "person@example.com");
  git("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(folder, "README.md"), "hello\n");
  fs.writeFileSync(path.join(folder, "packages", "app", "index.js"), "module.exports = 1\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "init");
  return { root, folder, git };
}

/** A dispatcher with real git isolation whose harness edits files on cue. */
function isolatedFixture(t, repo, options = {}) {
  const runs = [];
  const dispatcher = new CodingJobDispatcher({
    allowedWorkspaces: () => [repo.folder],
    stateDir: path.join(repo.root, "state"),
    detectInference: async () => UNREACHABLE,
    detectHarnesses: () => [],
    startHarness: (entry, input) => {
      let settle;
      const result = new Promise((resolve, reject) => {
        settle = { resolve, reject };
      });
      runs.push({ input, settle });
      return { child: { id: runs.length - 1 }, result, cancel: () => settle.resolve({ text: "", cancelled: true }) };
    },
    cancelHarness: () => assert.fail("a runtime with its own cancel is stopped through it"),
    env: {},
    ...options,
  });
  t.after(() => dispatcher.close());
  return { dispatcher, runs };
}

test("each job works on its own branch; the person's checkout is never edited", { skip: os.platform() === "win32" }, async (t) => {
  const repo = gitRepo(t);
  fs.writeFileSync(path.join(repo.folder, "README.md"), "uncommitted local edit\n");
  const f = isolatedFixture(t, repo);
  const job = f.dispatcher.dispatch(
    request({ prompt: "Add a greeting\nwith detail", workspace: path.join(repo.folder, "packages", "app"), origin: { jobId: "job-42" } }),
  );
  await until(() => f.runs.length === 1);
  const { workspace } = f.runs[0].input;
  assert.notEqual(workspace, path.join(repo.folder, "packages", "app"));
  assert.ok(workspace.endsWith(path.join(job.id, "packages", "app")), "the job starts in the same subfolder of its worktree");
  assert.equal(fs.readFileSync(path.join(workspace, "..", "..", "README.md"), "utf8"), "hello\n", "the worktree starts from HEAD");
  fs.writeFileSync(path.join(workspace, "greeting.js"), "module.exports = 'hi'\n");
  fs.writeFileSync(path.join(workspace, "index.js"), "module.exports = 2\n");
  f.runs[0].settle.resolve({ text: "Added a greeting." });
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.status, "succeeded");
  assert.equal(done.isolation.mode, "worktree");
  assert.match(done.result.branch, /^ditto\/job-[0-9a-f]{8}$/);
  assert.deepEqual(
    done.result.files.map((file) => `${file.status} ${file.path}`).sort(),
    ["A packages/app/greeting.js", "M packages/app/index.js"],
  );
  assert.match(done.result.patch, /\+module\.exports = 'hi'/);
  assert.match(done.result.stat, /2 files changed/);
  assert.equal(repo.git("rev-parse", done.result.branch), done.result.commit);
  assert.match(repo.git("log", "-1", "--format=%an <%ae>%n%B", done.result.branch), /^Fixture Person <person@example.com>\nditto: Add a greeting\n[\s\S]*Ditto job: job-42/);
  assert.equal(fs.readFileSync(path.join(repo.folder, "README.md"), "utf8"), "uncommitted local edit\n");
  assert.equal(fs.existsSync(path.join(repo.folder, "packages", "app", "greeting.js")), false);
  assert.equal(repo.git("branch", "--show-current"), "main");
  assert.equal(fs.existsSync(workspace), false, "the worktree is removed; the branch keeps the work");
  assert.doesNotMatch(repo.git("worktree", "list"), /coding-job-worktrees/);
  const relay = await f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: job.id });
  assert.equal(relay.result.branch, done.result.branch);
  assert.ok(!JSON.stringify(relay).includes(repo.root), "relay results carry no local paths");
});

test("a job that changes nothing leaves no branch; other folders run in place", { skip: os.platform() === "win32" }, async (t) => {
  const repo = gitRepo(t);
  const f = isolatedFixture(t, repo);
  const job = f.dispatcher.dispatch(request());
  await until(() => f.runs.length === 1);
  f.runs[0].settle.resolve({ text: "Nothing to change." });
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.result.commit, null);
  assert.equal(repo.git("branch", "--list", "ditto/*"), "");

  const plain = project(t);
  const g = isolatedFixture(t, { root: plain.root, folder: plain.folder });
  const inPlace = g.dispatcher.dispatch(request());
  await until(() => g.runs.length === 1);
  assert.equal(g.runs[0].input.workspace, plain.folder);
  g.runs[0].settle.resolve({ text: "ok" });
  const ran = await g.dispatcher.wait(inPlace.id);
  assert.equal(ran.isolation.mode, "none");
  assert.match(ran.isolation.reason, /not a git repository/);
  assert.equal(ran.result, null);

  const asked = g.dispatcher.dispatch(request({ isolation: "none" }));
  await until(() => g.runs.length === 2);
  g.runs[1].settle.resolve({ text: "ok" });
  assert.equal((await g.dispatcher.wait(asked.id)).isolation.reason, "requested");
});

test("cancelling a job keeps its partial work on its branch and stops it through its runtime", { skip: os.platform() === "win32" }, async (t) => {
  const repo = gitRepo(t);
  const f = isolatedFixture(t, repo);
  const job = f.dispatcher.dispatch(request());
  await until(() => f.runs.length === 1);
  fs.writeFileSync(path.join(f.runs[0].input.workspace, "partial.txt"), "half done\n");
  assert.equal(f.dispatcher.cancel(job.id), true);
  const done = await f.dispatcher.wait(job.id);
  assert.equal(done.status, "cancelled");
  assert.deepEqual(done.result.files, [{ status: "A", path: "partial.txt" }]);
});

test("jobs are recorded: a restart keeps results and idempotency, and reports interrupted work", { skip: os.platform() === "win32" }, async (t) => {
  const repo = gitRepo(t);
  const first = isolatedFixture(t, repo);
  const finishedBody = request();
  const finished = first.dispatcher.dispatch(finishedBody);
  await until(() => first.runs.length === 1);
  first.runs[0].settle.resolve({ text: "done" });
  await first.dispatcher.wait(finished.id);
  const interruptedBody = request();
  const interrupted = first.dispatcher.dispatch(interruptedBody);
  await until(() => first.runs.length === 2);
  fs.writeFileSync(path.join(first.runs[1].input.workspace, "wip.txt"), "work in progress\n");
  // Desktop is killed: the record is flushed, but the job never finishes.
  first.dispatcher.store.flush();
  const file = path.join(repo.root, "state", "coding-jobs.json");
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);

  const second = isolatedFixture(t, repo);
  await second.dispatcher.ready;
  assert.equal(second.dispatcher.get(finished.id).status, "succeeded");
  assert.equal(second.dispatcher.dispatch({ ...finishedBody }).id, finished.id, "a retried request still finds the job");
  assert.throws(() => second.dispatcher.dispatch({ ...finishedBody, prompt: "other" }), { code: "request_conflict" });
  const restored = second.dispatcher.get(interrupted.id);
  assert.equal(restored.status, "failed");
  assert.equal(restored.errorCode, "interrupted");
  assert.equal(restored.retryable, true);
  assert.deepEqual(restored.result.files, [{ status: "A", path: "wip.txt" }], "interrupted work is saved to its branch");
  assert.equal((await second.dispatcher.wait(interrupted.id)).status, "failed");
  assert.equal(second.runs.length, 0, "nothing re-runs by itself after a restart");
});

test("the job record never holds a runner token, and unreadable records start empty", async (t) => {
  const { root, folder } = project(t);
  const file = path.join(root, "state", "coding-jobs.json");
  const token = `ditto_agent_${"b".repeat(64)}`;
  const calls = [];
  const dispatcher = new CodingJobDispatcher({
    allowedWorkspaces: () => [folder],
    stateDir: path.join(root, "state"),
    detectInference: async () => UNREACHABLE,
    startHarness: () => ({ child: {}, result: Promise.resolve({ text: "ok" }) }),
    cancelHarness: () => false,
    git: null,
    env: {},
    reporterOptions: { fetchImpl: async (url, init) => (calls.push({ url, init }), new Response("{}")), heartbeatMs: 60_000 },
  });
  const job = await dispatcher.dispatchRelayAction(
    "coding_jobs.dispatch",
    request({ runner: { jobId: randomUUID(), token } }),
    { allowDispatch: true, apiBase: "https://api.heyditto.ai" },
  );
  await dispatcher.wait(job.id);
  await dispatcher.close();
  const stored = fs.readFileSync(file, "utf8");
  assert.ok(stored.includes(job.id));
  assert.ok(!stored.includes(token));
  fs.writeFileSync(file, "{not json");
  assert.deepEqual(new CodingJobStore(file).load(), []);
});

test("a cloud-started job reports to Ditto like a runner, only to the linked API", async (t) => {
  const f = fixture(t);
  const calls = [];
  f.dispatcher.reporterOptions = {
    fetchImpl: async (url, init) => {
      calls.push({ url, method: init.method, auth: init.headers.authorization, body: JSON.parse(init.body), redirect: init.redirect });
      return new Response("{}", { status: 200 });
    },
    heartbeatMs: 60_000,
    progressMs: 0,
  };
  const dittoJob = randomUUID();
  const token = `ditto_agent_${"c".repeat(64)}`;
  await assert.rejects(
    f.dispatcher.dispatchRelayAction("coding_jobs.dispatch", request({ runner: { jobId: dittoJob, token } }), {
      allowDispatch: true,
      apiBase: "http://evil.example",
    }),
    { code: "invalid_request" },
  );
  await assert.rejects(
    f.dispatcher.dispatchRelayAction("coding_jobs.dispatch", request({ runner: { jobId: "nope", token } }), {
      allowDispatch: true,
      apiBase: "https://api.heyditto.ai",
    }),
    /runner.jobId/,
  );
  const job = await f.dispatcher.dispatchRelayAction(
    "coding_jobs.dispatch",
    request({ runner: { jobId: dittoJob, token }, origin: { jobId: dittoJob } }),
    { allowDispatch: true, apiBase: "https://api.heyditto.ai/" },
  );
  assert.equal(job.reportsToDitto, true);
  await until(() => f.runs.length === 1);
  f.runs[0].input.onText("Working on it");
  f.runs[0].input.onTool({ name: "Edit" });
  f.runs[0].settle.resolve({ text: "Working on it. Done." });
  await f.dispatcher.wait(job.id);
  await f.dispatcher.jobs.get(job.id).reporting;
  const base = `https://api.heyditto.ai/api/v2/agent/jobs/${dittoJob}`;
  assert.ok(calls.every((call) => call.url.startsWith(`${base}/`) && call.auth === `Bearer ${token}` && call.redirect === "error"));
  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.url.slice(base.length)} ${call.body.eventType ?? call.body.status ?? ""}`.trim()),
    [
      "POST /events agent_action",
      "POST /heartbeat",
      "POST /events agent_observation",
      "POST /events agent_action",
      "PATCH /status completed",
    ],
  );
  assert.match(calls[0].body.payload.content, /Running Claude Code in project/);
  assert.equal(calls.at(-1).body.output, "Working on it. Done.");
  const views = JSON.stringify([f.dispatcher.list(), await f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: job.id })]);
  assert.ok(!views.includes(token), "the runner token is never shown or returned");
});

test("final reports map every outcome onto the runner status contract", () => {
  assert.deepEqual(finalStatus({ status: "succeeded", output: "ok", result: null }), { status: "completed", output: "ok" });
  const withBranch = finalStatus({
    status: "succeeded",
    output: "Done.",
    workspaceName: "app",
    result: { branch: "ditto/job-abcd1234", commit: "0123456789abcdef", stat: "1 file changed" },
  });
  assert.match(withBranch.output, /Done\.\n\nChanges are on branch ditto\/job-abcd1234 \(0123456789ab\) in app\.\n1 file changed/);
  assert.deepEqual(finalStatus({ status: "cancelled", output: "" }), {
    status: "failed",
    output: "",
    errorCode: "cancelled_on_desktop",
    errorMessage: "The coding job was cancelled on Ditto Desktop.",
  });
  assert.deepEqual(finalStatus({ status: "failed", output: "", error: "Codex is not signed in.", errorCode: null }), {
    status: "failed",
    output: "",
    errorCode: "desktop_job_failed",
    errorMessage: "Codex is not signed in.",
  });
});

test("git isolation ignores inherited GIT_* variables that point at another repository", { skip: os.platform() === "win32" }, async (t) => {
  const repo = gitRepo(t);
  const other = gitRepo(t);
  const isolation = new GitIsolation({
    root: path.join(repo.root, "worktrees"),
    env: { ...process.env, GIT_DIR: path.join(other.folder, ".git"), GIT_WORK_TREE: other.folder },
  });
  const prepared = await isolation.prepare({ jobId: randomUUID(), workspace: repo.folder });
  assert.equal(prepared.repo, repo.folder);
  const result = await isolation.finalize(prepared, { message: "ditto: nothing" });
  assert.equal(result.commit, null);
});

test("a relay only sees and stops the jobs its own Ditto account started", async (t) => {
  const f = fixture(t);
  const job = await f.dispatcher.dispatchRelayAction("coding_jobs.dispatch", request(), {
    allowDispatch: true,
    account: "acct-a",
  });
  await until(() => f.runs.length === 1);
  await assert.rejects(
    f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: job.id }, { account: "acct-b" }),
    { code: "not_found" },
  );
  await assert.rejects(f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: job.id }), { code: "not_found" });
  assert.deepEqual(
    await f.dispatcher.dispatchRelayAction("coding_jobs.cancel", { id: job.id }, { account: "acct-b" }),
    { cancelled: false },
  );
  assert.equal(f.dispatcher.get(job.id).status, "running");
  assert.equal((await f.dispatcher.dispatchRelayAction("coding_jobs.get", { id: job.id }, { account: "acct-a" })).account, undefined);
  assert.deepEqual(f.dispatcher.list({ account: "acct-a" }).map((entry) => entry.id), [job.id]);
  assert.deepEqual(f.dispatcher.list({ account: "acct-b" }), []);
  assert.deepEqual(
    await f.dispatcher.dispatchRelayAction("coding_jobs.cancel", { id: job.id }, { account: "acct-a" }),
    { cancelled: true },
  );
  assert.throws(() => f.dispatcher.dispatch(request(), { account: "has spaces" }), /account tag/);
});

test("capabilities say which harnesses would use CLIProxy right now", async (t) => {
  const ready = fixture(t, {
    dispatcher: {
      detectHarnesses: () => [
        { id: "claude", name: "Claude Code", installed: true, dispatchable: true },
        { id: "cursor", name: "Cursor", installed: true, dispatchable: true },
      ],
    },
  });
  const byId = Object.fromEntries((await ready.dispatcher.capabilities()).harnesses.map((entry) => [entry.id, entry]));
  assert.equal(byId.claude.cliproxyModel, "claude-sonnet-4-6");
  assert.equal(byId.cursor.cliproxyModel, null, "Cursor's own service runs its inference");
  const down = fixture(t, { inference: UNREACHABLE });
  assert.equal((await down.dispatcher.capabilities()).harnesses[0].cliproxyModel, null);
});

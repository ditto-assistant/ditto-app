const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { OutputTail, SessionStartHost } = require("../src/session-start.cjs");

const FAKE = path.join(__dirname, "fixtures/fake-heyditto.cjs");
const KEY = "ditto-test-host-key-0123456789";

function setup(
  t,
  { enabled = true, projects, mode, maxRunning, cap = "default", stateFile, fakeEnv = {} } = {},
) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-session-start-")));
  const projectDir = path.join(root, "app");
  fs.mkdirSync(projectDir);
  const logFile = path.join(root, "calls.jsonl");
  const state = { enabled, projects: projects ?? [projectDir], cap };
  const changes = [];
  const sent = [];
  const logged = [];
  const host = new SessionStartHost({
    isEnabled: () => state.enabled,
    projects: () => state.projects,
    fleetGrant: () => state.grant ?? null,
    permissionCap: () => state.cap,
    ...(stateFile ? { stateFile: stateFile(root) } : {}),
    execPath: process.execPath,
    cliScript: () => FAKE,
    env: {
      ...process.env,
      FAKE_HEYDITTO_LOG: logFile,
      ...(mode ? { FAKE_HEYDITTO_MODE: mode } : {}),
      ...fakeEnv,
      // Inherited values must never stand in for Desktop's own.
      DITTO_API_KEY: "inherited-key",
      DITTO_HOST_ID: "inherited-host",
    },
    refreshMs: 3_600_000,
    focusRefreshMs: 3_600_000,
    pollMs: 20,
    stopGraceMs: 50,
    ...(maxRunning ? { maxRunning } : {}),
    log: (message, error) => logged.push(`${message}: ${error?.message ?? ""}`),
    onChange: () => changes.push(host.status()),
  });
  const hostId = randomUUID();
  const attachment = {
    getKey: () => KEY,
    getHostId: () => hostId,
    sendCapabilities: () => sent.push({ type: "host.capabilities", capabilities: host.capabilities() }),
    sendInventory: (inventory) => sent.push({ type: "host.inventory", inventory }),
  };
  const calls = () =>
    fs.existsSync(logFile)
      ? fs
          .readFileSync(logFile, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line))
      : [];
  t.after(() => {
    host.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { host, state, root, projectDir, hostId, attachment, sent, changes, logged, calls };
}

async function waitFor(predicate, label) {
  for (let attempt = 0; attempt < 250; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`timed out waiting for ${label}`);
}

const frame = (overrides = {}) => ({
  type: "session.start",
  requestId: randomUUID(),
  harness: "claude-code",
  project: "app",
  ...overrides,
});

test("inventory comes from the bundled heyditto with Desktop's projects, key, hostId and source", async (t) => {
  const { host, attachment, hostId, projectDir, calls, sent } = setup(t);
  host.attach(attachment, {});
  await host.refresh({ force: true });
  const [call] = calls().filter((entry) => entry.command === "harnesses");
  assert.deepEqual(call.argv, ["harnesses", "--json", "--project", projectDir]);
  assert.equal(call.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(call.env.DITTO_API_KEY, KEY);
  assert.equal(call.env.DITTO_HOST_ID, hostId);
  assert.equal(call.env.DITTO_HEYDITTO_SOURCE, "desktop");
  // A Finder-launched app has a minimal PATH; harness install dirs come first.
  assert.ok(call.env.PATH.split(path.delimiter).includes(path.join(os.homedir(), ".local", "bin")));
  const capabilities = host.capabilities();
  assert.equal(capabilities.sessionStart, true);
  assert.equal(capabilities.inventory.heyditto.source, "desktop");
  assert.deepEqual(capabilities.inventory.projects, [{ name: "app", path: projectDir, git: true }]);
  // The hello carried no session start, so the first inventory turns it on.
  assert.deepEqual(
    sent.map((frame) => frame.type),
    ["host.capabilities"],
  );
  assert.equal(host.status().inventoryState, "ready");
});

test("unchanged inventories are not re-sent; project and opt-in changes are", async (t) => {
  const { host, state, attachment, sent, root, calls } = setup(t);
  host.attach(attachment, {});
  await host.refresh({ force: true });
  sent.length = 0;
  // Same content, new collectedAt.
  await host.refresh({ force: true });
  assert.deepEqual(sent, []);
  assert.equal(calls().filter((entry) => entry.command === "harnesses").length, 3);
  // Window focus within the throttle window runs nothing.
  await host.noteFocus();
  assert.equal(calls().filter((entry) => entry.command === "harnesses").length, 3);

  const other = path.join(root, "api");
  fs.mkdirSync(other);
  state.projects = [...state.projects, other];
  await host.settingsChanged();
  assert.deepEqual(
    sent.map((frame) => frame.type),
    ["host.inventory"],
  );
  assert.deepEqual(
    sent[0].inventory.projects.map((project) => project.name),
    ["app", "api"],
  );

  sent.length = 0;
  state.enabled = false;
  await host.settingsChanged();
  assert.deepEqual(sent, [{ type: "host.capabilities", capabilities: { sessionStart: false } }]);
  assert.equal(host.status().inventory, null);
  assert.equal(host.status().inventoryState, "off");

  sent.length = 0;
  state.enabled = true;
  await host.settingsChanged();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, "host.capabilities");
  assert.equal(sent[0].capabilities.sessionStart, true);
});

test("a hello that already carried the inventory is not repeated after welcome", async (t) => {
  const { host, attachment, sent } = setup(t);
  await host.refresh({ force: true });
  const advertised = host.capabilities();
  host.attach(attachment, advertised);
  await host.refresh({ force: true });
  assert.deepEqual(sent, []);
});

test("an older bundled CLI advertises nothing", async (t) => {
  const { host, attachment, sent, logged } = setup(t, { mode: "outdated" });
  host.attach(attachment, {});
  await host.refresh({ force: true });
  assert.deepEqual(host.capabilities(), { sessionStart: false });
  assert.equal(host.status().inventoryState, "outdated");
  assert.deepEqual(sent, []);
  assert.deepEqual(logged, []);
});

test("session.start is refused while off, without running heyditto", async (t) => {
  const { host, attachment, calls } = setup(t, { enabled: false });
  host.attach(attachment, {});
  const request = frame();
  const result = await host.start(request);
  assert.deepEqual(result, {
    type: "session.start.result",
    requestId: request.requestId,
    ok: false,
    error: { code: "disabled", message: "Starting coding sessions is turned off on this computer." },
  });
  assert.equal(
    calls().filter((entry) => entry.command === "host start").length,
    0,
  );
});

test("session.start runs heyditto host start with the frame, key and hostId, once per request id", async (t) => {
  const { host, attachment, hostId, projectDir, calls } = setup(t, { cap: "acceptEdits" });
  host.attach(attachment, {});
  await host.refresh({ force: true });
  const request = frame({
    model: "sonnet",
    inference: "native",
    endpoint: "my-endpoint",
    worktree: "feature-x",
    permissionMode: "acceptEdits",
    title: "Fix the login bug",
    unexpected: "dropped",
  });
  const [first, second] = await Promise.all([host.start(request), host.start(request)]);
  assert.deepEqual(first, {
    type: "session.start.result",
    requestId: request.requestId,
    ok: true,
    sessionId: `session-${request.requestId.slice(0, 8)}`,
  });
  assert.equal(second, first);
  assert.deepEqual(await host.start(request), first);
  const starts = calls().filter((entry) => entry.command === "host start");
  assert.equal(starts.length, 1, "a repeated request id must not start a second session");
  const [call] = starts;
  assert.deepEqual(call.argv, ["host", "start", "--project", projectDir]);
  assert.equal(call.env.ELECTRON_RUN_AS_NODE, "1");
  assert.equal(call.env.DITTO_API_KEY, KEY);
  assert.equal(call.env.DITTO_HOST_ID, hostId);
  assert.equal(call.env.DITTO_HEYDITTO_SOURCE, "desktop");
  const { unexpected, ...forwarded } = request;
  assert.equal(unexpected, "dropped");
  assert.deepEqual(call.frame, forwarded);

  const [session] = host.status().sessions;
  assert.equal(session.requestId, request.requestId);
  assert.equal(session.sessionId, first.sessionId);
  assert.equal(session.harnessName, "Claude Code");
  assert.equal(session.project, "app");
  assert.equal(session.inference, "native");
  assert.equal(session.status, "running");
  assert.equal(session.stoppable, true);
  assert.equal("pid" in session, false);

  assert.equal(host.stop(request.requestId), true);
  await waitFor(() => host.status().sessions[0].status === "ended", "the session to stop");
  assert.equal(host.stop(request.requestId), false);
});

test("heyditto's refusals are forwarded; unknown codes and keys are not", async (t) => {
  const { host, attachment } = setup(t);
  host.attach(attachment, {});
  await host.refresh({ force: true });
  const cursor = frame({ harness: "cursor" });
  assert.deepEqual(await host.start(cursor), {
    type: "session.start.result",
    requestId: cursor.requestId,
    ok: false,
    error: { code: "unknown_harness", message: "Cursor cannot be started remotely yet" },
  });
  const pi = frame({ harness: "pi" });
  assert.deepEqual(await host.start(pi), {
    type: "session.start.result",
    requestId: pi.requestId,
    ok: false,
    error: { code: "not_startable", message: "Pi cannot be started remotely yet" },
  });
  const malformed = frame({ harness: "malformed" });
  assert.equal((await host.start(malformed)).error.code, "invalid_request");
  const weird = frame({ harness: "weird" });
  const result = await host.start(weird);
  assert.equal(result.error.code, "launch_failed");
  assert.equal(result.error.message, "bad [redacted]");
  assert.deepEqual(host.status().sessions, []);
});

test("an older bundled CLI fails the start with an update hint", async (t) => {
  const { host, attachment } = setup(t, { mode: "outdated" });
  host.attach(attachment, {});
  const request = frame();
  const result = await host.start(request);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "launch_failed");
  assert.match(result.error.message, /Update Ditto Desktop/);
});

test("Desktop refuses without a project, a connection or spare capacity", async (t) => {
  const noProject = setup(t, { projects: [] });
  noProject.host.attach(noProject.attachment, {});
  assert.equal((await noProject.host.start(frame())).error.code, "unknown_project");

  const offline = setup(t);
  assert.equal((await offline.host.start(frame())).error.code, "disabled");

  const { host, attachment } = setup(t, { maxRunning: 1 });
  host.attach(attachment, {});
  await host.refresh({ force: true });
  assert.equal((await host.start(frame())).ok, true);
  const busy = await host.start(frame());
  assert.equal(busy.error.code, "busy");
  host.stopAll();
  await waitFor(
    () => host.status().sessions.every((session) => session.status === "ended"),
    "sessions to stop",
  );
});

test("frames without a request id get no answer", async (t) => {
  const { host, attachment } = setup(t);
  host.attach(attachment, {});
  assert.equal(await host.start({ type: "session.start", harness: "claude-code" }), null);
  assert.equal(await host.start(frame({ requestId: "not-a-uuid" })), null);
});

test("the cloud can't raise the permission mode above what this computer allows", async (t) => {
  const { host, state, attachment, calls } = setup(t);
  host.attach(attachment, {});
  await host.refresh({ force: true });
  const starts = () => calls().filter((entry) => entry.command === "host start").length;

  for (const permissionMode of ["acceptEdits", "bypass"]) {
    const result = await host.start(frame({ permissionMode }));
    assert.equal(result.ok, false);
    assert.equal(result.error.code, "disabled");
    assert.match(result.error.message, /ask before acting/);
  }
  assert.equal(starts(), 0, "a refused mode never reaches heyditto");
  assert.equal((await host.start(frame({ permissionMode: "default" }))).ok, true);
  assert.equal((await host.start(frame({ permissionMode: "yolo" }))).error.code, "invalid_request");

  state.cap = "acceptEdits";
  assert.equal((await host.start(frame({ permissionMode: "acceptEdits" }))).ok, true);
  const bypass = await host.start(frame({ permissionMode: "bypass" }));
  assert.equal(bypass.error.code, "disabled");
  assert.match(bypass.error.message, /bypass permissions/);

  state.cap = "bypass";
  assert.equal((await host.start(frame({ permissionMode: "bypass" }))).ok, true);
  assert.equal(starts(), 3);
  host.stopAll();
  await waitFor(
    () => host.status().sessions.every((session) => session.status === "ended"),
    "sessions to stop",
  );
});

test("values that would reach heyditto's argv can't look like flags", async (t) => {
  const { host, attachment, calls } = setup(t);
  host.attach(attachment, {});
  for (const field of ["model", "endpoint", "worktree"]) {
    const result = await host.start(frame({ [field]: "--dangerously-skip-permissions" }));
    assert.equal(result.error.code, "invalid_request");
  }
  assert.equal(calls().filter((entry) => entry.command === "host start").length, 0);
});

test("a started session's answer survives a restart; refusals are not remembered", async (t) => {
  const file = (root) => path.join(root, "state", "session-starts.json");
  const first = setup(t, { stateFile: file });
  first.host.attach(first.attachment, {});
  const request = frame();
  const answer = await first.host.start(request);
  assert.equal(answer.ok, true);
  const stored = file(first.root);
  if (process.platform !== "win32") assert.equal(fs.statSync(stored).mode & 0o777, 0o600);
  first.host.stopAll();

  const { SessionStartHost: Restarted } = require("../src/session-start.cjs");
  let spawned = 0;
  const restarted = new Restarted({
    isEnabled: () => true,
    projects: () => [first.projectDir],
    stateFile: stored,
    cliScript: () => FAKE,
    spawn: () => {
      spawned++;
      throw new Error("must not run");
    },
  });
  t.after(() => restarted.close());
  assert.deepEqual(await restarted.start(request), answer);
  assert.equal(spawned, 0);
  await waitFor(
    () => first.host.status().sessions.every((session) => session.status === "ended"),
    "the session to stop",
  );

  const refusal = frame({ permissionMode: "bypass" });
  assert.equal((await first.host.start(refusal)).ok, false);
  const saved = JSON.parse(fs.readFileSync(stored, "utf8"));
  assert.deepEqual(
    saved.starts.map((entry) => entry.requestId),
    [request.requestId],
  );
});

test("concurrent launches hold a slot until heyditto answers", async (t) => {
  const { host, attachment } = setup(t, {
    maxRunning: 1,
    fakeEnv: { FAKE_HEYDITTO_DELAY_MS: "300" },
  });
  host.attach(attachment, {});
  const [a, b] = await Promise.all([host.start(frame()), host.start(frame())]);
  assert.deepEqual([a.ok, b.ok].sort(), [false, true]);
  assert.equal((a.ok ? b : a).error.code, "busy");
  host.stopAll();
  await waitFor(
    () => host.status().sessions.every((session) => session.status === "ended"),
    "sessions to stop",
  );
});

test("a session without a pid is listed as started and holds no slot", async (t) => {
  const { host, attachment } = setup(t, {
    maxRunning: 1,
    fakeEnv: { FAKE_HEYDITTO_NO_PID: "1" },
  });
  host.attach(attachment, {});
  assert.equal((await host.start(frame())).ok, true);
  assert.equal((await host.start(frame())).ok, true);
  const sessions = host.status().sessions;
  assert.deepEqual(
    sessions.map((session) => [session.status, session.stoppable]),
    [
      ["started", false],
      ["started", false],
    ],
  );
});

function trackedHost(t, overrides) {
  const { SessionStartHost: Host } = require("../src/session-start.cjs");
  const host = new Host({
    isEnabled: () => true,
    stopGraceMs: 10,
    pollMs: 10,
    ...overrides,
  });
  t.after(() => host.close());
  host.record({ harness: "claude-code", project: "app" }, randomUUID(), "session-1", 4242);
  return { host, requestId: host.status().sessions[0].requestId };
}

test("a failed stop signal leaves the session stoppable", async (t) => {
  let deny = true;
  const signals = [];
  let alive = true;
  const { host, requestId } = trackedHost(t, {
    platform: "darwin",
    kill: (pid, signal) => {
      if (signal === 0) {
        if (!alive) throw Object.assign(new Error("gone"), { code: "ESRCH" });
        return true;
      }
      signals.push([pid, signal]);
      if (deny) throw Object.assign(new Error("denied"), { code: "EPERM" });
      alive = false;
      return true;
    },
  });
  assert.equal(host.stop(requestId), false);
  assert.equal(host.status().sessions[0].status, "running");
  assert.equal(host.status().sessions[0].stoppable, true);
  deny = false;
  assert.equal(host.stop(requestId), true);
  assert.deepEqual(signals.at(-1), [-4242, "SIGTERM"]);
  await waitFor(() => host.status().sessions[0].status === "ended", "the session to end");
});

test("Stop on Windows ends the session's whole process tree", async (t) => {
  const calls = [];
  let alive = true;
  const { host, requestId } = trackedHost(t, {
    platform: "win32",
    kill: (pid, signal) => {
      assert.equal(signal, 0, "Windows never signals a single pid");
      if (!alive) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return true;
    },
    taskkill: (args) => {
      calls.push(args);
      if (args.includes("/F")) alive = false;
    },
  });
  assert.equal(host.stop(requestId), true);
  await waitFor(() => host.status().sessions[0].status === "ended", "the session to end");
  assert.deepEqual(calls, [
    ["/pid", "4242", "/T"],
    ["/pid", "4242", "/T", "/F"],
  ]);
});

test("liveness and Stop follow the POSIX process group, not just its leader", async (t) => {
  const probes = [];
  let groupAlive = true;
  const { host, requestId } = trackedHost(t, {
    platform: "linux",
    kill: (pid, signal) => {
      if (signal === 0) {
        probes.push(pid);
        if (groupAlive) return true;
        throw Object.assign(new Error("gone"), { code: "ESRCH" });
      }
      // The leader already exited; its tools still run in the group.
      if (signal === "SIGTERM") return true;
      groupAlive = false;
      return true;
    },
  });
  host.poll();
  assert.equal(host.status().sessions[0].status, "running");
  assert.ok(probes.every((pid) => pid === -4242), "probes target the group");
  assert.equal(host.stop(requestId), true);
  await waitFor(() => host.status().sessions[0].status === "ended", "the group to end");
  assert.equal(groupAlive, false, "Stop escalated to SIGKILL while the group lived");
});

test("Stop on Windows doesn't wait for taskkill, and a failed taskkill is retryable", async (t) => {
  let release;
  const { host, requestId } = trackedHost(t, {
    platform: "win32",
    kill: () => true,
    taskkill: () =>
      new Promise((_resolve, reject) => {
        release = () => reject(Object.assign(new Error("Access is denied."), { code: 1 }));
      }),
  });
  assert.equal(host.stop(requestId), true);
  assert.equal(host.status().sessions[0].status, "stopping");
  await waitFor(() => typeof release === "function", "taskkill to run");
  release();
  await waitFor(() => host.status().sessions[0].status === "running", "Stop to be undone");
  assert.equal(host.status().sessions[0].stoppable, true);
});

test("output keeps a bounded tail without copying it per chunk", () => {
  const tail = new OutputTail(10);
  let all = "";
  for (let index = 0; index < 1000; index++) {
    tail.push(`line ${index}\n`);
    all += `line ${index}\n`;
  }
  assert.equal(tail.toString(), all.slice(-10));
  assert.ok(tail.chunks.length <= 3, "only the blocks the tail needs are kept");
  const whole = new OutputTail(100);
  whole.push("a");
  whole.push("");
  whole.push("b");
  assert.equal(whole.toString(), "ab");
});

test("one-character output is coalesced into blocks", () => {
  const tail = new OutputTail(4 * 1024 * 1024);
  let all = "";
  for (let index = 0; index < 200_000; index++) {
    const char = String.fromCharCode(97 + (index % 26));
    tail.push(char);
    all += char;
  }
  assert.equal(tail.toString(), all);
  assert.ok(tail.chunks.length <= Math.ceil(200_000 / 8192), `${tail.chunks.length} blocks`);

  const small = new OutputTail(100);
  let text = "";
  for (let index = 0; index < 100_000; index++) {
    small.push("x" + (index % 10));
    text += "x" + (index % 10);
  }
  assert.equal(small.toString(), text.slice(-100));
  assert.ok(small.chunks.length <= 3, `${small.chunks.length} blocks`);
});

test("a failed Windows SIGTERM cancels the SIGKILL escalation", async (t) => {
  const calls = [];
  let release;
  // Timers the test fires itself: the grace period passes on demand.
  const pending = new Map();
  let nextTimer = 1;
  const timers = {
    setTimeout: (callback) => {
      const id = nextTimer++;
      pending.set(id, callback);
      return id;
    },
    clearTimeout: (id) => pending.delete(id),
    setInterval: () => 0,
    clearInterval: () => {},
  };
  const { host, requestId } = trackedHost(t, {
    platform: "win32",
    timers,
    kill: () => true,
    taskkill: (args) => {
      calls.push(args);
      if (args.includes("/F")) return Promise.resolve();
      return new Promise((_resolve, reject) => {
        release = () => reject(Object.assign(new Error("Access is denied."), { code: 1 }));
      });
    },
  });
  assert.equal(host.stop(requestId), true);
  assert.equal(pending.size, 1, "the escalation is armed");
  await waitFor(() => typeof release === "function", "taskkill to run");
  release();
  await waitFor(() => host.status().sessions[0].status === "running", "Stop to be undone");
  assert.equal(pending.size, 0, "the escalation was cancelled");
  for (const callback of pending.values()) callback();
  assert.deepEqual(calls, [["/pid", "4242", "/T"]]);
  assert.equal(host.status().sessions[0].status, "running");
});

test("fleet starts respect device consent and forward a distinct frame to the bundled CLI", async (t) => {
  const { host, attachment, state, projectDir, calls } = setup(t);
  host.attach(attachment, {});
  await host.refresh({ force: true });
  const fleet = { orgId: randomUUID(), workflowId: randomUUID() };
  const request = (extra = {}) =>
    frame({ type: "session.fleet.start", harness: "codex", inference: "cliproxy", worktree: true, fleet, ...extra });
  assert.equal((await host.start(request())).ok, false);
  state.grant = { ...fleet, projectPath: projectDir };
  await host.settingsChanged();
  for (const change of [{ worktree: false }, { permissionMode: "bypass" }, { fleet: undefined },
    { inference: "router" }, { fleet: { ...fleet, orgId: randomUUID() } }, { project: "another" }]) {
    assert.equal((await host.start(request(change))).ok, false);
  }
  assert.equal((await host.start(request())).ok, true);
  const launched = calls().filter(c => c.command === "host start");
  assert.equal(launched.length, 1);
  assert.equal(launched[0].frame.type, "session.fleet.start");
  assert.deepEqual(launched[0].frame.fleet, fleet);
  state.grant = null;
  assert.equal((await host.start(request())).ok, false);
});

test("chat mode sessions start with zero configured projects and forward gemini + sessionMode", async (t) => {
  const { host, attachment, calls } = setup(t, { projects: [] });
  host.attach(attachment, {});
  await host.refresh({ force: true });

  const request = frame({
    harness: "gemini",
    project: "__ditto_chat__",
    sessionMode: "chat",
    inference: "native",
    title: "Daily briefing",
  });
  const result = await host.start(request);
  assert.equal(result.ok, true);
  assert.equal(result.sessionId, `session-${request.requestId.slice(0, 8)}`);

  const starts = calls().filter((entry) => entry.command === "host start");
  assert.equal(starts.length, 1);
  assert.deepEqual(starts[0].argv, ["host", "start"]);
  assert.equal(starts[0].frame.harness, "gemini");
  assert.equal(starts[0].frame.project, "__ditto_chat__");
  assert.equal(starts[0].frame.sessionMode, "chat");
  assert.equal(starts[0].frame.inference, "native");

  const [session] = host.status().sessions;
  assert.equal(session.harness, "gemini");
  assert.equal(session.harnessName, "Gemini");
  assert.equal(session.project, "__ditto_chat__");
  assert.equal(session.sessionMode, "chat");

  const badMode = await host.start(frame({ sessionMode: "hybrid" }));
  assert.equal(badMode.ok, false);
  assert.equal(badMode.error.code, "invalid_request");

  host.stopAll();
  await waitFor(
    () => host.status().sessions.every((entry) => entry.status === "ended"),
    "chat session to stop",
  );
});

test("forwards attachToken on stdin and redacts it from error logs", async (t) => {
  const { host, attachment, calls } = setup(t);
  host.attach(attachment, {});
  await host.refresh({ force: true });

  const token = "attach-secret-token-xyz";
  const request = frame({ attachToken: token });
  const result = await host.start(request);
  assert.equal(result.ok, true);
  const starts = calls().filter((entry) => entry.command === "host start");
  assert.equal(starts.length, 1);
  assert.equal(starts[0].frame.attachToken, token);

  const logged = [];
  host.log = (msg, err) => logged.push(`${msg}: ${err?.message || ""}`);
  host.runCli = async () => ({
    code: 1,
    stdout: "",
    stderr: `failed using ${token} and ${attachment.getKey()}`,
  });
  const failed = await host.start(frame({ attachToken: token }));
  assert.equal(failed.ok, false);
  assert.equal(logged.length, 1);
  assert.doesNotMatch(logged[0], /attach-secret-token-xyz/);
  assert.match(logged[0], /\[redacted\]/);

  host.stopAll();
});

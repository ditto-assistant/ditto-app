const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { SessionStartHost } = require("../src/session-start.cjs");

const FAKE = path.join(__dirname, "fixtures/fake-heyditto.cjs");
const KEY = "ditto-test-host-key-0123456789";

function setup(t, { enabled = true, projects, mode, maxRunning } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-session-start-")));
  const projectDir = path.join(root, "app");
  fs.mkdirSync(projectDir);
  const logFile = path.join(root, "calls.jsonl");
  const state = { enabled, projects: projects ?? [projectDir] };
  const changes = [];
  const sent = [];
  const logged = [];
  const host = new SessionStartHost({
    isEnabled: () => state.enabled,
    projects: () => state.projects,
    execPath: process.execPath,
    cliScript: () => FAKE,
    env: {
      ...process.env,
      FAKE_HEYDITTO_LOG: logFile,
      ...(mode ? { FAKE_HEYDITTO_MODE: mode } : {}),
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
  const { host, attachment, hostId, projectDir, calls } = setup(t);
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

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { LocalRuntime } = require("../host.cjs");
const { spawnLocalTask, wasLocalTaskCancelled } = require("../src/local-task.cjs");

function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-host-"));
  fs.mkdirSync(path.join(root, "project"));
  const project = fs.realpathSync(path.join(root, "project"));
  const events = [];
  const host = new LocalRuntime({ home: path.join(root, "state"),
    providers: () => [{ id: "claude", available: true }], emit: event => events.push(event),
    ...options });
  t.after(async () => { await host.close(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, project, host, events };
}

test("an isolated real subprocess streams and persists its receipt through reopening", async t => {
  const f = fixture(t, {
    start(_provider, prompt, cwd, onText) {
      const child = spawnLocalTask(process.execPath, ["-e",
        "process.stdout.write(process.cwd() + ': ✓ ' + process.argv[1])", prompt],
      { cwd, stdio: ["ignore", "pipe", "pipe"] });
      child.stdout.setEncoding("utf8");
      let text = "";
      child.stdout.on("data", delta => { text += delta; onText(delta); });
      const result = once(child, "close").then(([code]) => {
        assert.equal(code, 0);
        return { text };
      });
      return { child, result };
    },
  });
  assert.throws(() => f.host.run("claude", "fixture"), /Choose a project/);
  f.host.selectWorkspace(f.project);
  const { id } = f.host.run("claude", "fixture");
  await f.host.active.get(id).settled;
  assert.equal(f.host.status().runs[0].response, f.project + ": ✓ fixture");
  assert.equal(f.events.at(-1).type, "done");
  await f.host.close();
  const reopened = new LocalRuntime({ home: path.join(f.root, "state"), providers: () => [] });
  reopened.selectWorkspace(f.project);
  assert.equal(reopened.status().runs[0].status, "done");
  await reopened.close();
  // fixture cleanup must not close an already closed SQLite handle.
  f.host.close = async () => {};
});

test("different engines stay separately routed and closing drains only owned children", async t => {
  const routed = [];
  const f = fixture(t, {
    start(provider, _prompt, cwd, onText) {
      const child = spawnLocalTask(process.execPath, ["-e",
        "process.stdout.write(process.argv[1]);setInterval(()=>{},1000)", provider],
      { cwd, stdio: ["ignore", "pipe", "pipe"] });
      routed.push(provider);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", onText);
      return { child, result: once(child, "close").then(() => ({ text: provider,
        cancelled: wasLocalTaskCancelled(child) })) };
    },
  });
  f.host.selectWorkspace(f.project);
  const first = f.host.run("claude", "one").id;
  const second = f.host.run("codex", "two").id;
  assert.deepEqual(routed, ["claude", "codex"]);
  assert.deepEqual(f.host.status().active, [first, second]);
  assert.throws(() => f.host.selectWorkspace(f.root), /Stop local tasks/);
  const settled = [...f.host.active.values()].map(task => task.settled);
  assert.equal(f.host.cancel(first), true);
  await f.host.active.get(first).settled;
  assert.equal(f.host.status().active.includes(second), true);
  f.host.cancel(second);
  await Promise.all(settled);
  assert.deepEqual(f.host.status().runs.map(run => run.status), ["cancelled", "cancelled"]);
});

test("recovery records an interrupted run without starting it again", async t => {
  const f = fixture(t);
  f.host.selectWorkspace(f.project);
  f.host.store.startPiRun(f.project, "interrupted fixture", "claude");
  await f.host.close();
  let starts = 0;
  const reopened = new LocalRuntime({ home: path.join(f.root, "state"),
    start: () => { starts++; throw new Error("must not run"); }, providers: () => [] });
  reopened.selectWorkspace(f.project);
  assert.equal(reopened.status().runs[0].status, "interrupted");
  assert.equal(starts, 0);
  await reopened.close();
  f.host.close = async () => {};
});

test("continuations retain their engine, project and private cursor after reopening", async t => {
  const starts = [];
  const start = (provider, prompt, cwd, onText, options) => {
    starts.push({ provider, cwd, ...options });
    const child = spawnLocalTask(process.execPath, ["-e", "process.stdout.write('continued')"],
      { cwd, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", onText);
    return { child, result: once(child, "close").then(() => ({ text: prompt,
      resumeCursor: { provider, sessionId: "fixture-provider-session" } })) };
  };
  const f = fixture(t, { start });
  f.host.selectWorkspace(f.project);
  const first = f.host.run("claude", "first turn");
  assert.throws(() => f.host.run("claude", "overlap", first.sessionId), /current task/);
  await f.host.active.get(first.id).settled;
  assert.equal(starts[0].resumeCursor, null);
  assert.equal(starts[0].stateDir, path.join(f.host.home, "provider-runtime"));
  await f.host.close();
  const reopened = new LocalRuntime({ home: path.join(f.root, "state"), start, providers: () => [] });
  t.after(() => reopened.close());
  reopened.selectWorkspace(f.project);
  const resumed = reopened.run("claude", "second turn", first.sessionId);
  assert.equal(resumed.sessionId, first.sessionId);
  assert.deepEqual(starts[1].resumeCursor, { provider: "claude", sessionId: "fixture-provider-session" });
  await reopened.active.get(resumed.id).settled;
  assert.throws(() => reopened.run("codex", "wrong engine", first.sessionId), /changing project or engine/);
  fs.mkdirSync(path.join(f.root, "another-project"));
  reopened.selectWorkspace(path.join(f.root, "another-project"));
  assert.throws(() => reopened.run("claude", "wrong project", first.sessionId), /changing project or engine/);
  assert.equal(starts.length, 2, "rejected continuations must not launch an engine");
  await reopened.close();
  f.host.close = async () => {};
});

test("busy projects cannot hide another project's older history", t => {
  const f = fixture(t);
  f.host.selectWorkspace(f.project);
  const original = f.host.store.startPiRun(f.project, "keep this project", "claude");
  f.host.store.finishPiRun(original, "error", "original output", "private diagnostic");
  for (let n = 0; n < 105; n++)
    f.host.store.startPiRun(path.join(f.root, "other-project"), "other history", "codex");
  const runs = f.host.status().runs;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].id, original);
  assert.equal(runs[0].response, "original output");
  assert.equal(Object.hasOwn(runs[0], "error"), false, "private diagnostics must not cross IPC");
});

test("the selected project survives a full restart of the runtime", async t => {
  const f = fixture(t);
  f.host.selectWorkspace(f.project);
  await f.host.close();
  const reopened = new LocalRuntime({ home: path.join(f.root, "state"), providers: () => [] });
  t.after(() => reopened.close());
  assert.equal(reopened.status().workspace, f.project);
  assert.equal(reopened.status().workspaceReplaced, false);
});

for (const [name, replace] of [
  ["deleted and recreated", (f) => { fs.rmSync(f.project, { recursive: true }); fs.mkdirSync(f.project); }],
  ["swapped for a symlink", (f) => {
    fs.mkdirSync(path.join(f.root, "elsewhere"));
    fs.rmSync(f.project, { recursive: true });
    fs.symlinkSync(path.join(f.root, "elsewhere"), f.project);
  }],
  ["removed", (f) => fs.rmSync(f.project, { recursive: true })],
]) {
  test(`a project folder ${name} while closed must be chosen again`, async t => {
    const f = fixture(t);
    f.host.selectWorkspace(f.project);
    await f.host.close();
    replace(f);
    const reopened = new LocalRuntime({ home: path.join(f.root, "state"), providers: () => [] });
    t.after(() => reopened.close());
    assert.equal(reopened.status().workspace, null);
    assert.equal(reopened.status().workspaceReplaced, true);
    assert.throws(() => reopened.run("claude", "x"), /Choose a project/);
    // The stale record is cleared, so a later restart does not re-flag it.
    await reopened.close();
    const again = new LocalRuntime({ home: path.join(f.root, "state"), providers: () => [] });
    t.after(() => again.close());
    assert.equal(again.status().workspaceReplaced, false);
  });
}

test("a project replaced while open is refused before a task starts", async t => {
  let started = 0;
  const f = fixture(t, { start() { started++; throw new Error("unreachable"); } });
  f.host.selectWorkspace(f.project);
  fs.rmSync(f.project, { recursive: true });
  fs.mkdirSync(f.project);
  assert.throws(() => f.host.run("claude", "x"), /Choose the project folder again/);
  assert.equal(started, 0);
  assert.equal(f.host.status().workspace, null);
  assert.equal(f.host.currentWorkspace(), null);
});

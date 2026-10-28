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

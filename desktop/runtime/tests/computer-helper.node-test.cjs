const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { installComputerHelper } = require("../src/computer-helper.cjs");

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "ditto-helper-test-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, "Ditto.app/Contents/Resources/Ditto Computer Use.app");
  const root = path.join(directory, "user-data/computer-use");
  const executable = "Contents/MacOS/DittoComputerUse";
  await fs.mkdir(path.join(source, "Contents/MacOS"), { recursive: true });
  await fs.mkdir(path.join(source, "Contents/_CodeSignature"));
  await fs.writeFile(path.join(source, executable), "signed engine v1", { mode: 0o755 });
  await fs.writeFile(path.join(source, "Contents/Info.plist"), "ai.heyditto.computer-use");
  await fs.writeFile(path.join(source, "Contents/_CodeSignature/CodeResources"), "signed resources");
  return { source, root, executable };
}

test("installs the unchanged helper outside Ditto.app and reuses the exact bundle", async (t) => {
  const f = await fixture(t);
  const app = await installComputerHelper(f.source, f.root);
  assert.ok(app.startsWith(f.root + path.sep));
  assert.ok(!app.includes("Ditto.app/Contents"));
  for (const file of [f.executable, "Contents/Info.plist", "Contents/_CodeSignature/CodeResources"])
    assert.deepEqual(await fs.readFile(path.join(app, file)), await fs.readFile(path.join(f.source, file)));
  assert.equal((await fs.stat(path.join(app, f.executable))).mode & 0o777, 0o755);
  assert.equal(await installComputerHelper(f.source, f.root), app);
  assert.equal((await fs.readdir(f.root)).length, 1);
});

test("updated helpers get a new install without changing the running copy", async (t) => {
  const f = await fixture(t);
  const first = await installComputerHelper(f.source, f.root);
  await fs.writeFile(path.join(f.source, f.executable), "signed engine v2");
  const second = await installComputerHelper(f.source, f.root);
  assert.notEqual(first, second);
  assert.equal(await fs.readFile(path.join(first, f.executable), "utf8"), "signed engine v1");
  assert.equal(await fs.readFile(path.join(second, f.executable), "utf8"), "signed engine v2");
});

test("concurrent prepares publish one complete helper and remove temporary copies", async (t) => {
  const f = await fixture(t);
  const apps = await Promise.all(Array.from({ length: 3 }, () => installComputerHelper(f.source, f.root)));
  assert.equal(new Set(apps).size, 1);
  assert.equal((await fs.readdir(f.root)).length, 1);
  assert.equal(await fs.readFile(path.join(apps[0], f.executable), "utf8"), "signed engine v1");
});

test("does not launch or overwrite a modified installed helper", async (t) => {
  const f = await fixture(t);
  const app = await installComputerHelper(f.source, f.root);
  await fs.writeFile(path.join(app, f.executable), "modified engine");
  await assert.rejects(installComputerHelper(f.source, f.root));
  assert.equal(await fs.readFile(path.join(app, f.executable), "utf8"), "modified engine");
  assert.equal((await fs.readdir(f.root)).length, 1);
});

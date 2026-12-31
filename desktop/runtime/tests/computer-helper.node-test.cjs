const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { once } = require("node:events");
const { execFileSync, spawn } = require("node:child_process");
const { installComputerHelper, leaseComputerHelper } = require("../src/computer-helper.cjs");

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

const mac = { skip: process.platform !== "darwin" && "the fixed path is macOS only" };
const idle = { executables: async () => [], wait: 300 };
const engine = (f, app) => fs.readFile(path.join(app, f.executable), "utf8");
const update = (f, text) => fs.writeFile(path.join(f.source, f.executable), text);

// Another Ditto: takes a real lease in its own process and reports its path.
async function otherDitto(t, f) {
  const child = spawn(
    process.execPath,
    [
      "-e",
      `const { leaseComputerHelper } = require(${JSON.stringify(require.resolve("../src/computer-helper.cjs"))});
       leaseComputerHelper(process.argv[1], process.argv[2], { executables: async () => [] })
         .then(({ app, release }) => {
           process.stdout.write(app + "\\n");
           process.stdin.on("data", release);
         });`,
      f.source,
      f.root,
    ],
    { stdio: ["pipe", "pipe", "inherit"] },
  );
  t.after(() => child.kill("SIGKILL"));
  const [line] = await once(child.stdout, "data");
  return { app: String(line).trim(), child };
}

test("an updated helper keeps the same path", mac, async (t) => {
  const f = await fixture(t);
  const first = await leaseComputerHelper(f.source, f.root, idle);
  first.release();
  await update(f, "signed engine v2");
  const second = await leaseComputerHelper(f.source, f.root, idle);
  t.after(second.release);
  assert.equal(second.app, first.app);
  assert.equal(await engine(f, second.app), "signed engine v2");
  assert.deepEqual((await fs.readdir(f.root)).sort(), [".current.lock", "current"]);
});

test("never replaces a helper another Ditto is using", mac, async (t) => {
  const f = await fixture(t);
  const other = await otherDitto(t, f);
  await update(f, "signed engine v2");
  const mine = await leaseComputerHelper(f.source, f.root, idle);
  assert.notEqual(mine.app, other.app);
  assert.equal(await engine(f, other.app), "signed engine v1");
  assert.equal(await engine(f, mine.app), "signed engine v2");
  mine.release();

  // A crash cannot leave the path locked for good.
  other.child.kill("SIGKILL");
  await once(other.child, "exit");
  const later = await leaseComputerHelper(f.source, f.root, idle);
  t.after(later.release);
  assert.equal(later.app, other.app);
  assert.equal(await engine(f, later.app), "signed engine v2");
});

test("two Ditto copies with the same helper share the path", mac, async (t) => {
  const f = await fixture(t);
  const others = await Promise.all([otherDitto(t, f), otherDitto(t, f), otherDitto(t, f)]);
  assert.equal(new Set(others.map(({ app }) => app)).size, 1);
  assert.match(others[0].app, /\/current\//);
  assert.equal(await engine(f, others[0].app), "signed engine v1");
  assert.deepEqual((await fs.readdir(f.root)).sort(), [".current.lock", "current"]);
});

test("waits for a real process still running from the path", mac, async (t) => {
  const f = await fixture(t);
  const native = path.join(f.source, f.executable);
  // macOS kills a copied system program unless it is signed again.
  const program = path.join(f.root, "../sleep");
  await fs.mkdir(f.root, { recursive: true });
  await fs.copyFile("/bin/sleep", program);
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", program], { stdio: "ignore" });
  await fs.copyFile(program, native);
  await fs.chmod(native, 0o755);
  const first = await leaseComputerHelper(f.source, f.root, { wait: 300 });
  const child = spawn(path.join(first.app, f.executable), ["30"]);
  t.after(() => child.kill("SIGKILL"));
  await once(child, "spawn");
  first.release(); // Its Ditto is gone, but the helper has not exited yet.
  await fs.writeFile(native, "signed engine v2");
  const blocked = await leaseComputerHelper(f.source, f.root, { wait: 300 });
  assert.notEqual(blocked.app, first.app);
  assert.deepEqual(
    await fs.readFile(path.join(first.app, f.executable)),
    await fs.readFile(program),
  );
  assert.equal(child.exitCode ?? child.signalCode, null);
  child.kill("SIGKILL");
  await once(child, "exit");
  const later = await leaseComputerHelper(f.source, f.root, { wait: 300 });
  t.after(later.release);
  assert.equal(later.app, first.app);
});

test("uses a versioned copy when running helpers cannot be checked", mac, async (t) => {
  const f = await fixture(t);
  const first = await leaseComputerHelper(f.source, f.root, idle);
  first.release();
  await update(f, "signed engine v2");
  const second = await leaseComputerHelper(f.source, f.root, {
    wait: 300,
    executables: async () => {
      throw new Error("ps failed");
    },
  });
  assert.notEqual(second.app, first.app);
  assert.equal(await engine(f, first.app), "signed engine v1");
  assert.equal(await engine(f, second.app), "signed engine v2");
});

test("never runs a modified, partial or linked helper from the fixed path", mac, async (t) => {
  const f = await fixture(t);
  const lease = async () => {
    const { app, release } = await leaseComputerHelper(f.source, f.root, idle);
    release();
    return app;
  };
  const app = await lease();
  const current = path.dirname(app);

  await fs.writeFile(path.join(app, f.executable), "modified engine");
  assert.equal(await lease(), app);
  assert.equal(await engine(f, app), "signed engine v1");

  await fs.rm(path.join(app, "Contents/_CodeSignature"), { recursive: true });
  assert.equal(await lease(), app);
  await fs.access(path.join(app, "Contents/_CodeSignature/CodeResources"));

  const elsewhere = path.join(f.root, "../elsewhere");
  await fs.rename(current, elsewhere);
  await fs.symlink(elsewhere, current);
  assert.equal(await lease(), app);
  assert.ok((await fs.lstat(current)).isDirectory());
  assert.equal(await engine(f, path.join(elsewhere, "Ditto Computer Use.app")), "signed engine v1");
});

test("recovers from an interrupted replacement and leaves versioned copies alone", mac, async (t) => {
  const f = await fixture(t);
  const versioned = await installComputerHelper(f.source, f.root);
  const first = await leaseComputerHelper(f.source, f.root, idle);
  first.release();
  // Killed between moving the old helper aside and moving the new one in.
  await fs.rename(path.dirname(first.app), path.join(f.root, ".retired-interrupted"));
  await update(f, "signed engine v2");
  const second = await leaseComputerHelper(f.source, f.root, idle);
  t.after(second.release);
  assert.equal(second.app, first.app);
  assert.equal(await engine(f, second.app), "signed engine v2");
  assert.equal(await engine(f, versioned), "signed engine v1");
  assert.ok(!(await fs.readdir(f.root)).some((name) => /^\.(retired|install)-/.test(name)));
});

test("a failed copy leaves the working helper in place", mac, async (t) => {
  const f = await fixture(t);
  const first = await leaseComputerHelper(f.source, f.root, idle);
  first.release();
  await update(f, "signed engine v2");
  const cp = fs.cp;
  fs.cp = async (...args) => {
    await cp(...args);
    await fs.writeFile(path.join(args[1], f.executable), "cut short");
  };
  t.after(() => (fs.cp = cp));
  await assert.rejects(leaseComputerHelper(f.source, f.root, idle), /changed during installation/);
  assert.equal(await engine(f, first.app), "signed engine v1");
  assert.deepEqual((await fs.readdir(f.root)).sort(), [".current.lock", "current"]);
});

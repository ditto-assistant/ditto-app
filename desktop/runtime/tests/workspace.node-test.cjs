const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  projectFolder,
  defaultWorkspace,
  isDittoData,
  resolveWorkspace,
} = require("../src/workspace.cjs");

test("resolves project folders but rejects the home folder and its symlinks", () => {
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-workspace-"));
  try {
    const project = path.join(temporary, "project");
    const linkedHome = path.join(temporary, "home-link");
    fs.mkdirSync(project);
    fs.symlinkSync(os.homedir(), linkedHome);
    assert.equal(projectFolder(project), fs.realpathSync(project));
    assert.equal(projectFolder(os.homedir()), null);
    assert.equal(projectFolder(linkedHome), null);
    assert.equal(projectFolder(path.join(temporary, "missing")), null);
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});

test("first launch creates a private reusable Ditto workspace without a selected project", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-home-test-"));
  try {
    const folder = resolveWorkspace(data, null);
    assert.equal(folder, fs.realpathSync(path.join(data, "workspaces", "default")));
    assert.notEqual(folder, fs.realpathSync(os.homedir()));
    assert.equal(fs.statSync(folder).mode & 0o777, 0o700);
    fs.writeFileSync(path.join(folder, "keep.txt"), "existing task output");
    assert.equal(defaultWorkspace(data), folder);
    assert.equal(fs.readFileSync(path.join(folder, "keep.txt"), "utf8"), "existing task output");
    assert.equal(resolveWorkspace(data, path.join(data, "missing")), folder);
    assert.equal(resolveWorkspace(data, os.homedir()), folder);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});

test("an explicitly selected project remains selected instead of being replaced by Ditto's home", () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-selected-test-"));
  try {
    const project = path.join(data, "project");
    fs.mkdirSync(project);
    // pi.set-workspace saves what projectFolder returns.
    assert.equal(resolveWorkspace(data, projectFolder(project)), fs.realpathSync(project));
    assert.equal(fs.existsSync(path.join(data, "workspaces", "default")), false);
  } finally {
    fs.rmSync(data, { recursive: true, force: true });
  }
});

/** A throwaway disk folder with a person's home and Ditto's data in it. */
function makeHome(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "ditto-homes-")));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "Users", "person");
  const privateRoot = path.join(home, "Library", "Application Support", "Ditto");
  const dataDir = path.join(privateRoot, "accounts", "a");
  const project = path.join(home, "Code", "app");
  for (const folder of [dataDir, project]) fs.mkdirSync(folder, { recursive: true });
  t.mock.method(os, "homedir", () => home);
  return { root, home, privateRoot, dataDir, project };
}

test("the home folder, what is above it and a disk's root are never a project", (t) => {
  const { root, home } = makeHome(t);
  for (const folder of [home, path.dirname(home), root, path.dirname(root), path.parse(root).root])
    assert.equal(projectFolder(folder), null, folder);
  const link = path.join(root, "link");
  fs.symlinkSync(path.dirname(home), link, "junction");
  assert.equal(projectFolder(link), null);
  // Another spelling of the same folder, on a disk that ignores letter case.
  const spelled = path.join(root, "USERS", "PERSON");
  if (fs.existsSync(spelled)) {
    assert.equal(projectFolder(spelled), null);
    assert.equal(projectFolder(path.dirname(spelled)), null);
  }
});

test("macOS's other path to the home folder's disk is refused too", { skip: os.platform() !== "darwin" }, () => {
  const volume = "/System/Volumes/Data";
  const privateRoot = path.join(os.homedir(), "Library");
  for (const folder of [
    volume,
    path.join(volume, path.dirname(os.homedir())),
    path.join(volume, os.homedir()),
    path.dirname(volume),
    "/System",
    // The same folders, as a disk that ignores letter case also finds them.
    "/system/volumes/data",
    "/System/Volumes/DATA",
    "/System/volumes",
    "/system",
  ]) {
    if (!fs.existsSync(folder)) continue;
    assert.equal(projectFolder(folder), null, folder);
    assert.equal(isDittoData(folder, path.join(privateRoot, "a"), privateRoot), true, folder);
  }
});

test("folders in the home folder, beside it and on other drives stay projects", (t) => {
  const { root, home, project, dataDir, privateRoot } = makeHome(t);
  const drive = path.join(root, "Volumes", "Drive");
  const sibling = path.join(root, "Users", "person-2");
  for (const folder of [drive, sibling]) fs.mkdirSync(folder, { recursive: true });
  for (const folder of [project, path.dirname(project), drive, sibling]) {
    assert.equal(projectFolder(folder), folder);
    assert.equal(isDittoData(folder, dataDir, privateRoot), false, folder);
    assert.equal(resolveWorkspace(dataDir, folder, privateRoot), folder);
  }
  // Earlier versions saved the spelling a person typed.
  const typed = path.join(home, "CODE", "app");
  if (fs.existsSync(typed)) assert.equal(resolveWorkspace(dataDir, typed, privateRoot), typed);
});

test("a project cannot hold or be Ditto's data, however it is spelled", (t) => {
  const { home, dataDir, privateRoot } = makeHome(t);
  const standard = defaultWorkspace(dataDir);
  const library = path.join(home, "Library");
  const other = path.join(home, "library", "application support", "DITTO");
  for (const folder of [library, path.dirname(privateRoot), privateRoot, dataDir, other]) {
    if (!fs.existsSync(folder)) continue;
    assert.equal(isDittoData(folder, dataDir, privateRoot), true, folder);
    assert.equal(resolveWorkspace(dataDir, folder, privateRoot), standard);
  }
  assert.equal(isDittoData(standard, dataDir, privateRoot), false);
  assert.equal(resolveWorkspace(dataDir, standard, privateRoot), standard);
});

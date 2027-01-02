const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// The real path, spelled as on the disk, also of something that does not exist yet.
function realPath(target) {
  try {
    return fs.realpathSync.native(target);
  } catch {
    const parent = path.dirname(target);
    return parent === target ? target : path.join(realPath(parent), path.basename(target));
  }
}

function folderId(folder) {
  const stat = fs.statSync(folder, { bigint: true, throwIfNoEntry: false });
  return stat?.ino ? `${stat.dev}:${stat.ino}` : null;
}

/**
 * Whether `target` is `folder` or lies in it. One folder can have several
 * spellings (letter case, Unicode, macOS volume paths), so folders on the disk
 * are compared, not only their names.
 */
function holds(folder, target) {
  const outer = realPath(folder);
  let at = realPath(target);
  if (isInside(outer, at)) return true;
  const id = folderId(outer);
  while (id) {
    if (folderId(at) === id) return true;
    const parent = path.dirname(at);
    if (parent === at) break;
    at = parent;
  }
  return false;
}

// macOS also shows the disk that holds the home folders here.
const MAC_DATA_VOLUME = "/System/Volumes/Data";

/** Whether a folder is a disk's root, the home folder or a folder above it. */
function isTooBroad(folder) {
  if (path.dirname(folder) === folder) return true;
  const home = os.homedir();
  return (
    holds(folder, home) ||
    (os.platform() === "darwin" && isInside(folder, path.join(MAC_DATA_VOLUME, home)))
  );
}

function projectFolder(folder) {
  if (typeof folder !== "string" || !folder.trim()) return null;
  try {
    const resolved = fs.realpathSync(folder);
    return fs.statSync(resolved).isDirectory() && !isTooBroad(resolved) ? resolved : null;
  } catch {
    return null;
  }
}

function defaultWorkspace(dataDir) {
  const folder = path.join(dataDir, "workspaces", "default");
  // A task may have left a link here. The default folder is never elsewhere.
  if (fs.lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(folder);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const resolved = projectFolder(folder);
  if (!resolved) throw new Error("Ditto's workspace is unavailable.");
  return resolved;
}

function isInside(folder, target) {
  const relative = path.relative(folder, target);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

/** Whether a folder holds or is part of what Ditto stores, other than this account's projects. */
function isDittoData(folder, dataDir, privateRoot) {
  return (
    holds(folder, privateRoot) ||
    (holds(privateRoot, folder) && !holds(path.join(dataDir, "workspaces"), folder))
  );
}

// The choice was saved as a real path. If it now leads elsewhere, something
// replaced the folder with a link since, and the person did not choose that.
function resolveWorkspace(dataDir, selected, privateRoot = null) {
  const folder = projectFolder(selected);
  return folder &&
    folder === selected &&
    !(privateRoot && isDittoData(folder, dataDir, privateRoot))
    ? folder
    : defaultWorkspace(dataDir);
}

module.exports = {
  projectFolder,
  defaultWorkspace,
  isDittoData,
  isInside,
  realPath,
  resolveWorkspace,
};

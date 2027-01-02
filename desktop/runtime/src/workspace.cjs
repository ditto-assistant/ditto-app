const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function projectFolder(folder) {
  if (typeof folder !== "string" || !folder.trim()) return null;
  try {
    const resolved = fs.realpathSync(folder);
    if (resolved === fs.realpathSync(os.homedir())) return null;
    return fs.statSync(resolved).isDirectory() ? resolved : null;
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

/** Whether a folder is part of what Ditto stores, other than this account's projects. */
function isDittoData(folder, dataDir, privateRoot) {
  return isInside(privateRoot, folder) && !isInside(path.join(dataDir, "workspaces"), folder);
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

module.exports = { projectFolder, defaultWorkspace, isDittoData, isInside, resolveWorkspace };

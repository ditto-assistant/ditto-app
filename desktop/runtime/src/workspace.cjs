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

// The choice was saved as a real path. If it now leads elsewhere, something
// replaced the folder with a link since, and the person did not choose that.
function resolveWorkspace(dataDir, selected) {
  const folder = projectFolder(selected);
  return folder && folder === selected ? folder : defaultWorkspace(dataDir);
}

module.exports = { projectFolder, defaultWorkspace, resolveWorkspace };

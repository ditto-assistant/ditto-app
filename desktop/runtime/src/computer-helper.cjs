const fs = require("node:fs/promises");
const path = require("node:path");
const { createHash } = require("node:crypto");

const APP_NAME = "Ditto Computer Use.app";

async function bundleDigest(directory) {
  const hash = createHash("sha256");
  async function visit(relative) {
    const file = path.join(directory, relative);
    const stat = await fs.lstat(file);
    hash.update(JSON.stringify([relative, stat.mode & 0o777]));
    if (stat.isDirectory()) {
      for (const name of (await fs.readdir(file)).sort())
        await visit(path.join(relative, name));
    } else if (stat.isSymbolicLink()) {
      hash.update(await fs.readlink(file));
    } else if (stat.isFile()) {
      hash.update(await fs.readFile(file));
    } else {
      throw new Error("Unsupported Computer Use helper file.");
    }
  }
  await visit("");
  return hash.digest("hex");
}

// ScreenCapture TCC resolves a helper nested inside Ditto.app to the outer
// app. Launch an unchanged, signed copy outside that bundle so the grant for
// ai.heyditto.computer-use applies. Content-addressed installs never replace
// a running helper when Ditto updates; its bundle/signing identity stays fixed.
async function installComputerHelper(source, root) {
  const digest = await bundleDigest(source);
  const directory = path.join(root, digest);
  const destination = path.join(directory, APP_NAME);
  const matches = async () => {
    try {
      return (await bundleDigest(destination)) === digest;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  };
  if (await matches()) return destination;
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const staging = await fs.mkdtemp(path.join(root, ".install-"));
  try {
    const candidate = path.join(staging, APP_NAME);
    await fs.cp(source, candidate, { recursive: true, verbatimSymlinks: true });
    if ((await bundleDigest(candidate)) !== digest)
      throw new Error("Computer Use changed during installation. Restart Ditto and try again.");
    try {
      await fs.rename(staging, directory);
    } catch (error) {
      // Another Ditto instance may have installed this exact bundle first.
      // Never use or overwrite an existing copy with different contents.
      if (!["EEXIST", "ENOTEMPTY"].includes(error.code) || !(await matches()))
        throw error;
    }
    return destination;
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
}

module.exports = { installComputerHelper };

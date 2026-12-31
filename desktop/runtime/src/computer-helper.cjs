const { closeSync, openSync } = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");
const { execFile } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const { createHash } = require("node:crypto");

const APP_NAME = "Ditto Computer Use.app";
const CURRENT = "current";
const RETIRED = ".retired-";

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
async function matchesDigest(app, digest) {
  try {
    return (await bundleDigest(app)) === digest;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

// Copy the helper beside its destination and check it before anyone can see it.
async function stage(source, root, digest) {
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  const staging = await fs.mkdtemp(path.join(root, ".install-"));
  try {
    const candidate = path.join(staging, APP_NAME);
    await fs.cp(source, candidate, { recursive: true, verbatimSymlinks: true });
    if ((await bundleDigest(candidate)) !== digest)
      throw new Error("Computer Use changed during installation. Restart Ditto and try again.");
    return staging;
  } catch (error) {
    await fs.rm(staging, { recursive: true, force: true });
    throw error;
  }
}

async function installComputerHelper(source, root) {
  const digest = await bundleDigest(source);
  const directory = path.join(root, digest);
  const destination = path.join(directory, APP_NAME);
  const matches = () => matchesDigest(destination, digest);
  if (await matches()) return destination;
  const staging = await stage(source, root, digest);
  try {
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

// macOS shows its screen-capture notice once per helper path, so a path that
// changes with every helper version repeats the notice after those updates.
// Keep one path, root/current, and take a kernel lock on it: shared while a
// helper may run from it, exclusive while replacing it. The kernel drops the
// lock if Ditto crashes, so it can never be left stale.
const O_SHLOCK = 0x10;
const O_EXLOCK = 0x20;
const O_NONBLOCK = 0x4;
const O_NOFOLLOW = 0x100;
const O_CREAT = 0x200;
const O_RDWR = 0x2;

// Returns a release function, or null while another holder is in the way.
function lock(root, mode) {
  let fd;
  try {
    const flags = O_RDWR | O_CREAT | O_NOFOLLOW | O_NONBLOCK | mode;
    fd = openSync(path.join(root, ".current.lock"), flags, 0o600);
  } catch (error) {
    if (error.code === "EAGAIN" || error.code === "EWOULDBLOCK") return null;
    throw error;
  }
  return () => {
    if (fd === undefined) return;
    closeSync(fd);
    fd = undefined;
  };
}

function runningExecutables() {
  return new Promise((resolve, reject) => {
    execFile(
      "/bin/ps",
      ["-axwwo", "comm="],
      { maxBuffer: 16 << 20, timeout: 5000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout.split("\n"))),
    );
  });
}

// A helper can outlive its Ditto, and so the lock, by a moment.
async function isRunningFrom(directory, executables) {
  let real;
  try {
    real = await fs.realpath(directory);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  const prefixes = [directory + path.sep, real + path.sep];
  return (await executables()).some((file) => prefixes.some((prefix) => file.startsWith(prefix)));
}

async function matchesCurrent(root, digest) {
  const directory = path.join(root, CURRENT);
  const stat = await fs.lstat(directory).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  // Never run a helper through a link: its target is not under this lock.
  return !!stat?.isDirectory() && matchesDigest(path.join(directory, APP_NAME), digest);
}

// Only call with the exclusive lock. An interruption leaves either a whole
// helper or none at root/current, never a partial one.
async function replaceCurrent(root, staging, executables) {
  const directory = path.join(root, CURRENT);
  const retired = path.join(root, `${RETIRED}${path.basename(staging)}`);
  if (await isRunningFrom(directory, executables)) return false;
  let moved = false;
  try {
    await fs.rename(directory, retired);
    moved = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  try {
    await fs.rename(staging, directory);
  } catch (error) {
    if (moved) await fs.rename(retired, directory);
    throw error;
  }
  // Best effort: the new helper is in place even if an old one cannot go yet.
  for (const name of await fs.readdir(root).catch(() => []))
    if (name.startsWith(RETIRED))
      await fs.rm(path.join(root, name), { recursive: true, force: true }).catch(() => {});
  return true;
}

// Returns { app, release }. Hold the lease from before launch until the helper
// has been told to exit. If another Ditto is using a different helper at the
// fixed path, leave it alone and use a separate versioned copy instead.
async function leaseComputerHelper(
  source,
  root,
  { executables = runningExecutables, wait = 1500 } = {},
) {
  const versioned = async () => ({
    app: await installComputerHelper(source, root),
    release: () => {},
  });
  if (process.platform !== "darwin") return versioned();
  const digest = await bundleDigest(source);
  const app = path.join(root, CURRENT, APP_NAME);
  await fs.mkdir(root, { recursive: true, mode: 0o700 });
  let staging = null;
  try {
    let deadline = Date.now() + wait;
    let replaced = false;
    do {
      const release = lock(root, O_SHLOCK);
      if (release) {
        let matches = false;
        try {
          matches = await matchesCurrent(root, digest);
        } finally {
          if (!matches) release();
        }
        if (matches) return { app, release };
        if (!staging) {
          if (replaced) break;
          staging = await stage(source, root, digest);
          deadline = Date.now() + wait; // Copying does not use up the wait.
        }
        const unlock = lock(root, O_EXLOCK);
        if (unlock) {
          try {
            // Another Ditto may have installed this helper since the check.
            if (!(await matchesCurrent(root, digest))) {
              if (await replaceCurrent(root, staging, executables)) {
                staging = null;
                replaced = true;
                deadline = Date.now() + wait;
              }
            }
          } finally {
            unlock();
          }
          // Go round again without waiting, to verify it under a shared lock.
          if (!staging) continue;
        }
      }
      await delay(50);
    } while (Date.now() < deadline);
  } catch (error) {
    // The fixed path only avoids a repeated notice. The versioned copy has the
    // same checks, so a full or unwritable folder still fails there.
    console.warn("[computer-use] fixed helper path unavailable", error?.code ?? "unknown");
  } finally {
    if (staging) await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
  return versioned();
}

module.exports = { installComputerHelper, leaseComputerHelper };

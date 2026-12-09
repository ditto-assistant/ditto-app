import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { basename, join, resolve } from "node:path"

const packageManifest = JSON.parse(readFileSync("package.json", "utf8"))
const version = packageManifest.version
const tempRoot = mkdtempSync(join(tmpdir(), "ditto-desktop-install-smoke-"))
const cleanupRetryDelayMs = process.platform === "win32" ? 250 : 100
const cleanupMaxAttempts = process.platform === "win32" ? 120 : 20

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: options.stdio ?? "pipe",
    ...options,
  })

  if (result.status === 0) return result

  throw new Error(
    [
      `${command} ${args.join(" ")} failed with status ${result.status}`,
      result.stdout,
      result.stderr,
    ]
      .filter(Boolean)
      .join("\n")
  )
}

function findArtifact(predicate) {
  const releaseDir = resolve("release/desktop")
  if (!existsSync(releaseDir)) return undefined

  return walkFiles(releaseDir).find((path) => predicate(basename(path), path))
}

function walkFiles(root) {
  const entries = readdirSync(root, { withFileTypes: true })
  const files = []

  for (const entry of entries) {
    const entryPath = join(root, entry.name)
    if (entry.isFile()) {
      files.push(entryPath)
    } else if (entry.isDirectory()) {
      files.push(...walkFiles(entryPath))
    }
  }

  return files
}

function findDirectory(root, name) {
  const entries = readdirSync(root, { withFileTypes: true })

  for (const entry of entries) {
    const entryPath = join(root, entry.name)
    if (entry.isDirectory() && entry.name === name) return entryPath
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue

    const found = findDirectory(join(root, entry.name), name)
    if (found) return found
  }

  return null
}

function findExecutable(root, names) {
  const entries = readdirSync(root, { withFileTypes: true })

  for (const entry of entries) {
    const entryPath = join(root, entry.name)
    if (entry.isFile() && names.includes(entry.name)) return entryPath
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue

    const found = findExecutable(join(root, entry.name), names)
    if (found) return found
  }

  return null
}

function assertExecutable(path, description) {
  assert.ok(existsSync(path), `${description} exists`)

  if (process.platform !== "win32") {
    assert.ok(statSync(path).mode & 0o111, `${description} is executable`)
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

function isRetriableRemovalError(error) {
  return ["EBUSY", "ENOTEMPTY", "EPERM", "EACCES"].includes(error?.code)
}

function removePathWithRetries(path, description) {
  let lastError

  for (let attempt = 0; attempt < cleanupMaxAttempts; attempt += 1) {
    try {
      rmSync(path, { force: true, recursive: true })
      if (!existsSync(path)) return
    } catch (error) {
      if (!isRetriableRemovalError(error)) throw error
      lastError = error
    }

    sleepSync(cleanupRetryDelayMs)
  }

  try {
    rmSync(path, {
      force: true,
      maxRetries: 10,
      recursive: true,
      retryDelay: cleanupRetryDelayMs,
    })
  } catch (error) {
    if (lastError && error && typeof error === "object") {
      error.cause ??= lastError
    }
    throw error
  }

  assert.equal(existsSync(path), false, description)
}

function runInstalledSmoke(executable, env = {}) {
  const result = spawnSync("node", ["scripts/tests/desktop-smoke.mjs"], {
    encoding: "utf8",
    env: {
      ...process.env,
      ...env,
      DITTO_DESKTOP_EXECUTABLE: executable,
    },
    stdio: "inherit",
  })

  assert.equal(result.status, 0, `Installed app smoke passed for ${executable}`)
}

function waitForRemoval(path) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (!existsSync(path)) return
    sleepSync(100)
  }

  assert.equal(existsSync(path), false, `${path} was removed`)
}

function smokeMacOSInstall() {
  const arch = process.arch === "arm64" ? "arm64" : "x64"
  const dmgPath = resolve(`release/desktop/Ditto-${version}-mac-${arch}.dmg`)
  const zipPath = resolve(`release/desktop/Ditto-${version}-mac-${arch}.zip`)

  if (!existsSync(dmgPath) || !existsSync(zipPath)) {
    console.error(`Missing macOS desktop artifacts for ${arch}.`)
    console.error("Run `bun run desktop:dist` before the install smoke.")
    process.exit(1)
  }

  const mountPoint = join(tempRoot, "mounted-dmg")
  const installDir = join(tempRoot, "Installed")
  const zipExtractDir = join(tempRoot, "zip")
  const installedApp = join(installDir, "Ditto.app")
  const installedExecutable = join(installedApp, "Contents/MacOS/Ditto")
  let didAttachDmg = false

  try {
    run("mkdir", ["-p", mountPoint, installDir, zipExtractDir])
    run("hdiutil", [
      "attach",
      dmgPath,
      "-mountpoint",
      mountPoint,
      "-nobrowse",
      "-readonly",
      "-quiet",
    ])
    didAttachDmg = true

    const mountedApp = findDirectory(mountPoint, "Ditto.app")
    assert.ok(mountedApp, `Expected Ditto.app inside ${dmgPath}`)

    run("/usr/bin/ditto", [mountedApp, installedApp])
    assertExecutable(installedExecutable, "Installed macOS app executable")

    run("unzip", ["-q", zipPath, "-d", zipExtractDir])
    assert.ok(
      findDirectory(zipExtractDir, "Ditto.app"),
      `Expected Ditto.app inside ${zipPath}`
    )

    runInstalledSmoke(installedExecutable)

    removePathWithRetries(installDir, "Temporary macOS install removed")

    console.log("Desktop macOS install smoke passed")
  } finally {
    if (didAttachDmg) {
      spawnSync("hdiutil", ["detach", mountPoint, "-quiet"], {
        stdio: "ignore",
      })
    }
  }
}

function smokeLinuxInstall() {
  const appImagePath = findArtifact((name) =>
    new RegExp(`^Ditto-${version}-linux-.*\\.AppImage$`).test(name)
  )
  const debPath = findArtifact((name) =>
    new RegExp(`^Ditto-${version}-linux-.*\\.deb$`).test(name)
  )

  if (!appImagePath || !debPath) {
    console.error("Missing Linux desktop AppImage or deb artifact.")
    console.error("Run `bun run desktop:dist` before the install smoke.")
    process.exit(1)
  }

  assertExecutable(appImagePath, "Linux AppImage artifact")

  const debExtractDir = join(tempRoot, "deb")
  mkdirSync(debExtractDir, { recursive: true })
  run("dpkg-deb", ["--extract", debPath, debExtractDir])

  const installedExecutable = findExecutable(debExtractDir, ["Ditto", "ditto"])
  assert.ok(installedExecutable, `Expected executable inside ${debPath}`)
  assertExecutable(installedExecutable, "Extracted Linux deb executable")

  runInstalledSmoke(installedExecutable, {
    DITTO_DESKTOP_EXTRA_ARGS:
      process.env.DITTO_DESKTOP_EXTRA_ARGS ?? "--no-sandbox",
  })

  removePathWithRetries(debExtractDir, "Temporary Linux install removed")

  console.log("Desktop Linux install smoke passed")
}

function smokeWindowsInstall() {
  const installerPath = findArtifact((name) =>
    new RegExp(`^Ditto-${version}-win-.*\\.exe$`).test(name)
  )

  if (!installerPath) {
    console.error("Missing Windows desktop NSIS installer artifact.")
    console.error("Run `bun run desktop:dist` before the install smoke.")
    process.exit(1)
  }

  const windowsEnv = {
    ...process.env,
    APPDATA: join(tempRoot, "AppData", "Roaming"),
    LOCALAPPDATA: join(tempRoot, "AppData", "Local"),
    USERPROFILE: join(tempRoot, "UserProfile"),
  }
  const installDir = join(tempRoot, "Installed", "Ditto")

  mkdirSync(windowsEnv.APPDATA, { recursive: true })
  mkdirSync(windowsEnv.LOCALAPPDATA, { recursive: true })
  mkdirSync(windowsEnv.USERPROFILE, { recursive: true })
  run(installerPath, ["/S", `/D=${installDir}`], {
    env: windowsEnv,
    stdio: "ignore",
    timeout: 120_000,
  })

  const installedExecutable = findExecutable(installDir, ["Ditto.exe"])
  assert.ok(
    installedExecutable,
    `Expected installed Ditto.exe from ${installerPath}`
  )
  assertExecutable(installedExecutable, "Installed Windows app executable")

  runInstalledSmoke(installedExecutable, windowsEnv)

  const uninstaller = findExecutable(installDir, ["Uninstall Ditto.exe"])
  assert.ok(uninstaller, "Expected Windows uninstaller")
  run(uninstaller, ["/S"], {
    env: windowsEnv,
    stdio: "ignore",
    timeout: 120_000,
  })
  waitForRemoval(installedExecutable)
  removePathWithRetries(installDir, "Temporary Windows install removed")

  console.log("Desktop Windows install smoke passed")
}

try {
  if (process.platform === "darwin") {
    smokeMacOSInstall()
  } else if (process.platform === "linux") {
    smokeLinuxInstall()
  } else if (process.platform === "win32") {
    smokeWindowsInstall()
  } else {
    throw new Error(
      `Unsupported desktop install smoke platform: ${process.platform}`
    )
  }
} finally {
  removePathWithRetries(tempRoot, "Temporary install smoke root removed")
}

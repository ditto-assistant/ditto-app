// Packaged Windows smoke test for CI and local Windows QA (DITTO-3683).
// Verifies the NSIS installer, unpacked Windows bundle layout, ASAR contents
// (ensuring Windows backslash normalization excluded tests/vendor/native-src),
// bundled Windows Go sidecars, packaged NsisUpdater bundle, update metadata
// generation, and launching the packaged Ditto.exe in bundled mode.
import { strict as assert } from "node:assert"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parse } from "yaml"

if (process.platform !== "win32") {
  console.error("desktop-windows-smoke.mjs must run on Windows.")
  process.exit(1)
}

const packageManifest = JSON.parse(readFileSync("package.json", "utf8"))
const version = packageManifest.version
const arch = process.arch === "arm64" ? "arm64" : "x64"
const releaseDir = resolve("release/desktop")
const installerPath = join(releaseDir, `Ditto-${version}-win-${arch}.exe`)
const unpackedDir = join(
  releaseDir,
  arch === "arm64" ? "win-arm64-unpacked" : "win-unpacked"
)
const executablePath = join(unpackedDir, "Ditto.exe")
const resourcesDir = join(unpackedDir, "resources")
const asarPath = join(resourcesDir, "app.asar")
const sidecarsDir = join(resourcesDir, "channel-sidecars")

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: options.stdio ?? "pipe",
    ...options,
  })
  if (result.status !== 0) {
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
  return result
}

assert.ok(existsSync(installerPath), `Missing NSIS installer: ${installerPath}`)
assert.ok(
  statSync(installerPath).size > 1_000_000,
  "NSIS installer is non-empty"
)
assert.ok(
  existsSync(executablePath),
  `Missing unpacked Ditto.exe: ${executablePath}`
)
assert.ok(existsSync(asarPath), `Missing packaged app.asar: ${asarPath}`)

// 1. Inspect app.asar entries to verify required files and excluded dev trees.
const asarBin = resolve("node_modules/@electron/asar/bin/asar.js")
const asarList = run(process.execPath, [asarBin, "list", asarPath])
const asarEntries = new Set(
  asarList.stdout
    .split(/\r?\n/)
    .map((line) => line.trim().replaceAll("\\", "/"))
    .filter(Boolean)
)

for (const requiredEntry of [
  "/dist-renderer/index.html",
  "/dist-electron/main/main.js",
  "/dist-electron/preload/preload.cjs",
  "/desktop/runtime/updater.cjs",
  "/desktop/runtime/update-config.yml",
  "/public/icons/desktop/icon.ico",
  "/node_modules/@heyditto/cli/package.json",
  "/node_modules/@lydell/node-pty/index.js",
]) {
  assert.ok(
    asarEntries.has(requiredEntry),
    `Expected ${requiredEntry} in app.asar`
  )
}

for (const unpackedRel of [
  "node_modules/@heyditto/cli/dist/cli.js",
  "node_modules/@heyditto/cli/dist/remote/hook.js",
  "node_modules/@lydell/node-pty/index.js",
  `node_modules/@lydell/node-pty-win32-${arch}/package.json`,
]) {
  const unpackedPath = join(resourcesDir, "app.asar.unpacked", unpackedRel)
  assert.ok(
    existsSync(unpackedPath),
    `Expected unpacked runtime file: ${unpackedPath}`
  )
}

for (const forbiddenPrefix of [
  "/desktop/runtime/tests/",
  "/desktop/runtime/vendor/",
  "/desktop/runtime/native-src/",
  "/dist-renderer/sw.js",
]) {
  for (const entry of asarEntries) {
    assert.ok(
      !entry.startsWith(forbiddenPrefix) &&
        entry !== forbiddenPrefix.slice(0, -1),
      `Forbidden dev/web-only entry bundled in app.asar: ${entry}`
    )
  }
}

// 2. Verify Windows native Go sidecars and license notices.
for (const sidecar of [
  "ditto-discord-sidecar.exe",
  "ditto-telegram-sidecar.exe",
  "ditto-security-key.exe",
  "ditto-codemode-sidecar.exe",
]) {
  const fullPath = join(sidecarsDir, sidecar)
  assert.ok(
    existsSync(fullPath),
    `Expected bundled Windows sidecar: ${sidecar}`
  )
  assert.ok(
    statSync(fullPath).size > 0,
    `Bundled sidecar is non-empty: ${sidecar}`
  )
}

for (const forbidden of [
  "ditto-google-messages-bridge",
  "ditto-google-messages-bridge.exe",
]) {
  assert.equal(
    existsSync(join(sidecarsDir, forbidden)),
    false,
    `AGPL bridge must never be bundled: ${forbidden}`
  )
}

for (const licenseDir of [
  "licenses/discord",
  "licenses/telegram",
  "licenses/updater",
]) {
  assert.ok(
    existsSync(join(sidecarsDir, licenseDir)),
    `Expected bundled license directory: ${licenseDir}`
  )
}

const tempRoot = mkdtempSync(join(tmpdir(), "ditto-win-smoke-"))
try {
  // 3. Exercise the packaged NsisUpdater bundle extracted from app.asar.
  const updaterDir = join(tempRoot, "updater")
  mkdirSync(updaterDir, { recursive: true })
  const extractedUpdater = join(updaterDir, "updater.cjs")
  const extractedConfig = join(updaterDir, "update-config.yml")
  // asar splits the filename on path.sep. A forward-slash path stays one
  // segment on Windows, so extract-file would miss the file that list found.
  const updaterInAsar = join("desktop", "runtime", "updater.cjs")
  const updaterConfigInAsar = join("desktop", "runtime", "update-config.yml")
  run(process.execPath, [asarBin, "extract-file", asarPath, updaterInAsar], {
    cwd: updaterDir,
  })
  run(
    process.execPath,
    [asarBin, "extract-file", asarPath, updaterConfigInAsar],
    { cwd: updaterDir }
  )
  assert.ok(existsSync(extractedUpdater), "Extracted packaged updater.cjs")
  assert.ok(existsSync(extractedConfig), "Extracted packaged update-config.yml")
  run(process.execPath, ["scripts/tests/desktop-updater-bundle-smoke.cjs"], {
    env: {
      ...process.env,
      DITTO_DESKTOP_UPDATER_BUNDLE: extractedUpdater,
      DITTO_DESKTOP_UPDATER_CONFIG: extractedConfig,
    },
    stdio: "inherit",
  })

  // 4. Verify latest.yml metadata generation for the Windows NSIS installer.
  const latestYmlPath = join(tempRoot, "latest.yml")
  run(process.execPath, [
    "scripts/desktop-update-metadata.mjs",
    version,
    installerPath,
    latestYmlPath,
  ])
  const latestMeta = parse(readFileSync(latestYmlPath, "utf8"))
  assert.equal(latestMeta.version, version)
  assert.equal(latestMeta.path, `Ditto-${version}-win-${arch}.exe`)
  assert.equal(
    latestMeta.sha512,
    createHash("sha512").update(readFileSync(installerPath)).digest("base64")
  )

  // 5. Launch the packaged Ditto.exe in bundled mode and run desktop-smoke.mjs.
  run(process.execPath, ["scripts/tests/desktop-smoke.mjs", "--bundled"], {
    env: {
      ...process.env,
      DITTO_DESKTOP_EXECUTABLE: executablePath,
    },
    stdio: "inherit",
  })

  console.log(
    `Desktop Windows packaged smoke passed (${installerPath}, ${asarEntries.size} asar entries)`
  )
} finally {
  rmSync(tempRoot, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 250,
  })
}

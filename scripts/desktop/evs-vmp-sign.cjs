"use strict"

const path = require("node:path")

function resolveEvsCredentials(env = process.env) {
  const accountName = String(
    env.CASTLABS_EVS_ACCOUNT_NAME || env.EVS_ACCOUNT_NAME || ""
  ).trim()
  const password = String(
    env.CASTLABS_EVS_PASSWORD || env.EVS_PASSWD || ""
  ).trim()
  return { accountName, password }
}

function resolveEvsPython(platform, env = process.env) {
  const override = String(env.CASTLABS_EVS_PYTHON || "").trim()
  if (override) return override
  return platform === "win32" ? "python" : "python3"
}

/**
 * Runs Castlabs EVS VMP signing (`castlabs_evs.vmp sign-pkg`) and verification
 * (`verify-pkg`) on an unpacked Castlabs Electron application directory.
 *
 * Platform signing order (per Castlabs EVS specification):
 * - macOS (`darwin`): runs in `afterPack`, BEFORE Apple Developer ID codesign
 *   and notarization so codesign seals the generated `.sig` files inside Ditto.app.
 * - Windows (`win32`): runs in `afterSign`, AFTER Authenticode signing of
 *   Ditto.exe and BEFORE NSIS installer packaging.
 * - Linux (`linux`): skipped (Linux Widevine CDM does not use VMP).
 */
function runEvsVmpSign({
  appOutDir,
  platform = process.platform,
  env = process.env,
  spawnSyncImpl = null,
  log = console.log,
  warn = console.warn,
} = {}) {
  if (platform !== "darwin" && platform !== "win32") {
    return { status: "skipped", reason: "unsupported_platform" }
  }
  if (typeof appOutDir !== "string" || !appOutDir.trim()) {
    throw new Error("Castlabs EVS VMP signing requires appOutDir")
  }

  const requireVmp = env.DITTO_DESKTOP_REQUIRE_VMP_SIGNING === "true"
  const { accountName, password } = resolveEvsCredentials(env)
  if (!accountName || !password) {
    if (requireVmp) {
      throw new Error(
        "Castlabs EVS VMP signing is required (DITTO_DESKTOP_REQUIRE_VMP_SIGNING=true), but CASTLABS_EVS_ACCOUNT_NAME / CASTLABS_EVS_PASSWORD are missing."
      )
    }
    warn(
      "Skipping Castlabs EVS production VMP signing: CASTLABS_EVS_ACCOUNT_NAME / CASTLABS_EVS_PASSWORD are not configured."
    )
    return { status: "skipped", reason: "missing_credentials" }
  }

  const spawnSync = spawnSyncImpl || require("node:child_process").spawnSync
  const pythonBin = resolveEvsPython(platform, env)
  const targetDir = path.resolve(appOutDir)
  // Pass credentials only via child process environment, never CLI argv.
  const childEnv = {
    ...env,
    EVS_ACCOUNT_NAME: accountName,
    EVS_PASSWD: password,
    EVS_NO_ASK: "1",
  }

  const runEvsCommand = (subcommand) => {
    const args = ["-m", "castlabs_evs.vmp", "--no-ask", subcommand, targetDir]
    const res = spawnSync(pythonBin, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: childEnv,
      maxBuffer: 16 * 1024 * 1024,
    })
    if (res.error) {
      throw new Error(
        `Castlabs EVS ${subcommand} could not launch ${path.basename(pythonBin)} (${res.error.code ?? "error"})`
      )
    }
    if (res.status !== 0) {
      const output = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim()
      if (output) console.error(output)
      throw new Error(
        `Castlabs EVS ${subcommand} failed with exit code ${res.status}`
      )
    }
    return (res.stdout ?? "").trim()
  }

  log(`Castlabs EVS: VMP-signing ${targetDir} (${platform})`)
  runEvsCommand("sign-pkg")
  runEvsCommand("verify-pkg")
  log(`Castlabs EVS: VMP signature verified for ${targetDir}`)
  return { status: "signed", targetDir, platform }
}

module.exports = {
  resolveEvsCredentials,
  resolveEvsPython,
  runEvsVmpSign,
}

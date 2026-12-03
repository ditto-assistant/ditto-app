// Custom macOS signing hook for electron-builder (DITTO-3255).
//
// Signs Ditto Computer Use.app and every bundled native sidecar under
// Contents/Resources/channel-sidecars/ with the same Developer ID Application
// identity, hardened runtime, secure timestamp, and minimal sidecar
// entitlements (desktop/entitlements.sidecar.plist — no JIT, no unsigned
// executable memory, no disable-library-validation, no audio-input).
//
// When notarization credentials are present, submits and staples
// Ditto Computer Use.app BEFORE @electron/osx-sign seals the outer Ditto.app so
// the helper carries its own stapled ticket when computer-helper.cjs copies it
// out to ~/Library/Application Support/Ditto/computer-use/<digest>/ and
// launches it independently via LaunchServices, while keeping Ditto.app's outer
// deep signature completely valid.
const { spawnSync } = require("node:child_process")
const { existsSync, mkdtempSync, rmSync } = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const CODESIGN = "/usr/bin/codesign"
const DITTO = "/usr/bin/ditto"
const XCRUN = "/usr/bin/xcrun"
const HELPER_BUNDLE_ID = "ai.heyditto.computer-use"
const HELPER_APP_NAME = "Ditto Computer Use.app"
const SIDECARS_REL = path.join("Contents", "Resources", "channel-sidecars")
const SIDECAR_ENTITLEMENTS = path.resolve(
  __dirname,
  "../../desktop/entitlements.sidecar.plist"
)

function normalizePosix(filePath) {
  return filePath.split(path.sep).join("/")
}

function isSidecarPath(appPath, filePath) {
  const rel = normalizePosix(path.relative(appPath, filePath))
  return (
    rel === "Contents/Resources/channel-sidecars" ||
    rel.startsWith("Contents/Resources/channel-sidecars/")
  )
}

function isHelperAppPath(appPath, filePath) {
  const helperRel = `Contents/Resources/channel-sidecars/${HELPER_APP_NAME}`
  const rel = normalizePosix(path.relative(appPath, filePath))
  return rel === helperRel || rel.startsWith(`${helperRel}/`)
}

function resolveNotaryCredentials(env = process.env) {
  if (env.APPLE_API_KEY || env.APPLE_API_KEY_ID || env.APPLE_API_ISSUER) {
    if (!(env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER)) {
      throw new Error(
        "APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER must all be set"
      )
    }
    if (!existsSync(env.APPLE_API_KEY)) {
      throw new Error(
        "APPLE_API_KEY must be the path to the App Store Connect .p8 key"
      )
    }
    return [
      "--key",
      env.APPLE_API_KEY,
      "--key-id",
      env.APPLE_API_KEY_ID,
      "--issuer",
      env.APPLE_API_ISSUER,
    ]
  }
  if (env.APPLE_NOTARY_KEYCHAIN_PROFILE) {
    return ["--keychain-profile", env.APPLE_NOTARY_KEYCHAIN_PROFILE]
  }
  if (env.APPLE_ID || env.APPLE_APP_SPECIFIC_PASSWORD) {
    throw new Error(
      "Use APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER or APPLE_NOTARY_KEYCHAIN_PROFILE for helper notarization instead of passing APPLE_APP_SPECIFIC_PASSWORD on notarytool argv"
    )
  }
  return null
}

// Never surface raw spawn errors directly: argv may carry notary credentials.
function runTool(command, args) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.error) {
    throw new Error(
      `${path.basename(command)} could not run (${result.error.code ?? "error"})`
    )
  }
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
  }
}

function signHelperApp(helperAppPath, { identity, keychain, entitlements }) {
  const args = [
    "--force",
    "--sign",
    identity,
    "--options",
    "runtime",
    "--timestamp",
    "--entitlements",
    entitlements,
    "--identifier",
    HELPER_BUNDLE_ID,
  ]
  if (keychain) args.push("--keychain", keychain)
  args.push(helperAppPath)
  const signed = runTool(CODESIGN, args)
  if (signed.status !== 0) {
    console.error(signed.output)
    throw new Error(`Failed to sign ${HELPER_APP_NAME}`)
  }
  const verified = runTool(CODESIGN, [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    helperAppPath,
  ])
  if (verified.status !== 0) {
    console.error(verified.output)
    throw new Error(`${HELPER_APP_NAME} failed signature verification`)
  }
}

function notarizeAndStapleHelperApp(helperAppPath, credentials) {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "ditto-helper-notary-"))
  const zipPath = path.join(workDir, "DittoComputerUse.zip")
  try {
    const zipped = runTool(DITTO, [
      "-c",
      "-k",
      "--keepParent",
      helperAppPath,
      zipPath,
    ])
    if (zipped.status !== 0) {
      console.error(zipped.output)
      throw new Error(`Failed to archive ${HELPER_APP_NAME} for notarization`)
    }
    console.log(`${HELPER_APP_NAME}: submitting for notarization`)
    const submit = runTool(XCRUN, [
      "notarytool",
      "submit",
      zipPath,
      ...credentials,
      "--wait",
      "--timeout",
      "30m",
      "--output-format",
      "json",
    ])
    let outcome
    try {
      outcome = JSON.parse(submit.stdout)
    } catch {
      console.error(submit.output)
      throw new Error(`notarytool did not return JSON for ${HELPER_APP_NAME}`)
    }
    console.log(
      `${HELPER_APP_NAME}: notarization ${outcome.id ?? "(no id)"} ${outcome.status ?? "(no status)"}`
    )
    if (outcome.status !== "Accepted") {
      if (/^[0-9a-f-]{36}$/i.test(outcome.id ?? "")) {
        const log = runTool(XCRUN, [
          "notarytool",
          "log",
          outcome.id,
          ...credentials,
        ])
        console.error(log.output)
      } else {
        console.error(submit.output)
      }
      throw new Error(
        `Apple did not accept ${HELPER_APP_NAME} for notarization`
      )
    }

    let stapled
    for (let attempt = 1; attempt <= 5; attempt++) {
      stapled = runTool(XCRUN, ["stapler", "staple", helperAppPath])
      if (stapled.status === 0) break
      if (attempt < 5) {
        console.error(
          `${HELPER_APP_NAME}: stapler attempt ${attempt} failed (exit ${stapled.status}); retrying`
        )
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000)
      }
    }
    if (stapled.status !== 0) {
      console.error(stapled.output)
      throw new Error(
        `Could not staple notarization ticket to ${HELPER_APP_NAME}`
      )
    }
    const validate = runTool(XCRUN, ["stapler", "validate", helperAppPath])
    if (validate.status !== 0) {
      console.error(validate.output)
      throw new Error(`Stapled ticket on ${HELPER_APP_NAME} failed validation`)
    }
    console.log(`${HELPER_APP_NAME}: signed, notarized and stapled`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

function buildAdjustedSignOptions(
  opts,
  { sidecarEntitlements = SIDECAR_ENTITLEMENTS, skipHelperApp = false } = {}
) {
  const baseIgnore = opts.ignore
  const baseOptionsForFile = opts.optionsForFile

  const matchIgnoreEntry = (entry, filePath) => {
    if (typeof entry === "function") return Boolean(entry(filePath))
    if (entry instanceof RegExp) return entry.test(filePath)
    if (typeof entry === "string") {
      try {
        return new RegExp(entry).test(filePath)
      } catch {
        return filePath === entry
      }
    }
    return false
  }

  const ignore = (filePath) => {
    if (skipHelperApp && isHelperAppPath(opts.app, filePath)) return true
    if (Array.isArray(baseIgnore)) {
      return baseIgnore.some((entry) => matchIgnoreEntry(entry, filePath))
    }
    return matchIgnoreEntry(baseIgnore, filePath)
  }

  const optionsForFile = (filePath) => {
    const base =
      typeof baseOptionsForFile === "function"
        ? { ...(baseOptionsForFile(filePath) ?? {}) }
        : {}
    if (isSidecarPath(opts.app, filePath)) {
      return {
        ...base,
        entitlements: sidecarEntitlements,
        hardenedRuntime: true,
      }
    }
    return base
  }

  return {
    ...opts,
    ignore,
    optionsForFile,
  }
}

async function signMac(opts) {
  if (!existsSync(SIDECAR_ENTITLEMENTS)) {
    throw new Error(
      `Missing sidecar entitlements plist: ${SIDECAR_ENTITLEMENTS}`
    )
  }
  const helperAppPath = path.join(opts.app, SIDECARS_REL, HELPER_APP_NAME)
  const hasHelperApp = existsSync(helperAppPath)
  const notaryCredentials = resolveNotaryCredentials(process.env)

  let helperNotarized = false
  if (hasHelperApp && opts.identity && notaryCredentials) {
    signHelperApp(helperAppPath, {
      identity: opts.identity,
      keychain: opts.keychain,
      entitlements: SIDECAR_ENTITLEMENTS,
    })
    notarizeAndStapleHelperApp(helperAppPath, notaryCredentials)
    helperNotarized = true
  } else if (hasHelperApp && opts.identity) {
    console.warn(
      `${HELPER_APP_NAME}: notarization credentials absent; signing without notarizing/stapling (quarantined standalone copies may be blocked by Gatekeeper)`
    )
  }

  const adjusted = buildAdjustedSignOptions(opts, {
    sidecarEntitlements: SIDECAR_ENTITLEMENTS,
    skipHelperApp: helperNotarized,
  })
  const appBuilderMacCodeSign = require("app-builder-lib/out/codeSign/macCodeSign")
  return appBuilderMacCodeSign.sign(adjusted)
}

module.exports = signMac
module.exports.sign = signMac
module.exports.isSidecarPath = isSidecarPath
module.exports.isHelperAppPath = isHelperAppPath
module.exports.buildAdjustedSignOptions = buildAdjustedSignOptions
module.exports.resolveNotaryCredentials = resolveNotaryCredentials
module.exports.SIDECAR_ENTITLEMENTS = SIDECAR_ENTITLEMENTS
module.exports.HELPER_BUNDLE_ID = HELPER_BUNDLE_ID

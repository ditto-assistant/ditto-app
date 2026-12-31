// Custom macOS signing hook for electron-builder (DITTO-3255, DITTO-3617).
//
// Signs Ditto Computer Use.app, Ditto Browser.app, and every bundled native
// sidecar under Contents/Resources/channel-sidecars/ with the same Developer ID
// Application identity, hardened runtime, secure timestamp, and minimal sidecar
// entitlements (desktop/entitlements.sidecar.plist — no JIT, no unsigned
// executable memory, no disable-library-validation, no audio-input).
//
// When notarization credentials are present, submits and staples each embedded
// .app bundle BEFORE @electron/osx-sign seals the outer Ditto.app so standalone
// copies (Ditto Computer Use.app copied out for TCC persistence, or Ditto
// Browser.app copied into /Applications on user action) carry their own stapled
// tickets while keeping Ditto.app's outer deep signature completely valid.
const { execFile, spawnSync } = require("node:child_process")
const {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
} = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { setTimeout: delay } = require("node:timers/promises")

const CODESIGN = "/usr/bin/codesign"
const DITTO = "/usr/bin/ditto"
const XCRUN = "/usr/bin/xcrun"
const HELPER_BUNDLE_ID = "ai.heyditto.computer-use"
const HELPER_APP_NAME = "Ditto Computer Use.app"
const BROWSER_LAUNCHER_BUNDLE_ID = "ai.heyditto.browser"
const BROWSER_LAUNCHER_APP_NAME = "Ditto Browser.app"
const EMBEDDED_HELPER_APPS = Object.freeze([
  Object.freeze({
    name: HELPER_APP_NAME,
    bundleId: HELPER_BUNDLE_ID,
    archiveName: "DittoComputerUse.zip",
  }),
  Object.freeze({
    name: BROWSER_LAUNCHER_APP_NAME,
    bundleId: BROWSER_LAUNCHER_BUNDLE_ID,
    archiveName: "DittoBrowser.zip",
  }),
])
// Code nested inside a helper app that needs its own signature first.
const HELPER_ENGINE_REL = path.join("Contents", "Helpers", "cua-driver")
const HELPER_ENGINE_ID = `${HELPER_BUNDLE_ID}.engine`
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

function isEmbeddedAppPath(appPath, filePath, appName) {
  const helperRel = `Contents/Resources/channel-sidecars/${appName}`
  const rel = normalizePosix(path.relative(appPath, filePath))
  return rel === helperRel || rel.startsWith(`${helperRel}/`)
}

function isHelperAppPath(appPath, filePath) {
  return isEmbeddedAppPath(appPath, filePath, HELPER_APP_NAME)
}

function isBrowserLauncherAppPath(appPath, filePath) {
  return isEmbeddedAppPath(appPath, filePath, BROWSER_LAUNCHER_APP_NAME)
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

// runTool without blocking, so both helpers can wait on Apple at once.
function runToolAsync(command, args) {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(
            new Error(
              `${path.basename(command)} could not run (${error.code ?? error.signal ?? "error"})`
            )
          )
          return
        }
        resolve({
          status: error ? error.code : 0,
          stdout,
          output: `${stdout}${stderr}`.trim(),
        })
      }
    )
  })
}

const MACH_O_MAGICS = new Set([
  "feedface",
  "feedfacf",
  "cefaedfe",
  "cffaedfe",
  "cafebabe",
  "cafebabf",
  "bebafeca",
  "bfbafeca",
])

function isMachO(filePath) {
  const magic = Buffer.alloc(4)
  const file = openSync(filePath, "r")
  try {
    return (
      readSync(file, magic, 0, 4, 0) === 4 &&
      MACH_O_MAGICS.has(magic.toString("hex"))
    )
  } finally {
    closeSync(file)
  }
}

// @electron/osx-sign runs codesign, with a round trip to Apple's timestamp
// server, for every binary file it finds: each font, image, model and locale
// pack, and framework files again through each symlink. Only code needs its own
// signature. Resources are sealed by the hash the enclosing bundle's signature
// records, and `codesign --verify --deep --strict` still checks them.
// Anything outside a Resources folder is signed as before.
function needsNoSignature(appPath, filePath) {
  if (!existsSync(filePath)) return false
  const rel = path.relative(appPath, filePath)
  if (realpathSync(filePath) !== path.join(realpathSync(appPath), rel))
    return true
  return (
    normalizePosix(rel).includes("/Resources/") &&
    statSync(filePath).isFile() &&
    !isMachO(filePath)
  )
}

function signEmbeddedApp(
  embeddedAppPath,
  { appName, bundleId, identity, keychain, entitlements }
) {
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
    bundleId,
  ]
  if (keychain) args.push("--keychain", keychain)
  args.push(embeddedAppPath)
  const signed = runTool(CODESIGN, args)
  if (signed.status !== 0) {
    console.error(signed.output)
    throw new Error(`Failed to sign ${appName}`)
  }
  const verified = runTool(CODESIGN, [
    "--verify",
    "--deep",
    "--strict",
    "--verbose=2",
    embeddedAppPath,
  ])
  if (verified.status !== 0) {
    console.error(verified.output)
    throw new Error(`${appName} failed signature verification`)
  }
}

async function notarizeAndStapleEmbeddedApp(
  embeddedAppPath,
  { appName, archiveName },
  credentials
) {
  const workDir = mkdtempSync(path.join(os.tmpdir(), "ditto-helper-notary-"))
  const zipPath = path.join(workDir, archiveName)
  try {
    const zipped = await runToolAsync(DITTO, [
      "-c",
      "-k",
      "--keepParent",
      embeddedAppPath,
      zipPath,
    ])
    if (zipped.status !== 0) {
      console.error(zipped.output)
      throw new Error(`Failed to archive ${appName} for notarization`)
    }
    console.log(`${appName}: submitting for notarization`)
    const submit = await runToolAsync(XCRUN, [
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
      throw new Error(`notarytool did not return JSON for ${appName}`)
    }
    console.log(
      `${appName}: notarization ${outcome.id ?? "(no id)"} ${outcome.status ?? "(no status)"}`
    )
    if (outcome.status !== "Accepted") {
      if (/^[0-9a-f-]{36}$/i.test(outcome.id ?? "")) {
        const log = await runToolAsync(XCRUN, [
          "notarytool",
          "log",
          outcome.id,
          ...credentials,
        ])
        console.error(log.output)
      } else {
        console.error(submit.output)
      }
      throw new Error(`Apple did not accept ${appName} for notarization`)
    }

    let stapled
    for (let attempt = 1; attempt <= 5; attempt++) {
      stapled = await runToolAsync(XCRUN, [
        "stapler",
        "staple",
        embeddedAppPath,
      ])
      if (stapled.status === 0) break
      if (attempt < 5) {
        console.error(
          `${appName}: stapler attempt ${attempt} failed (exit ${stapled.status}); retrying`
        )
        await delay(15_000)
      }
    }
    if (stapled.status !== 0) {
      console.error(stapled.output)
      throw new Error(`Could not staple notarization ticket to ${appName}`)
    }
    const validate = await runToolAsync(XCRUN, [
      "stapler",
      "validate",
      embeddedAppPath,
    ])
    if (validate.status !== 0) {
      console.error(validate.output)
      throw new Error(`Stapled ticket on ${appName} failed validation`)
    }
    console.log(`${appName}: signed, notarized and stapled`)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

function buildAdjustedSignOptions(
  opts,
  {
    sidecarEntitlements = SIDECAR_ENTITLEMENTS,
    skipHelperApp = false,
    skipBrowserLauncherApp = false,
    skipEmbeddedApps = [],
  } = {}
) {
  const baseIgnore = opts.ignore
  const baseOptionsForFile = opts.optionsForFile
  const skippedApps = new Set(skipEmbeddedApps)
  if (skipHelperApp) skippedApps.add(HELPER_APP_NAME)
  if (skipBrowserLauncherApp) skippedApps.add(BROWSER_LAUNCHER_APP_NAME)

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
    for (const appName of skippedApps) {
      if (isEmbeddedAppPath(opts.app, filePath, appName)) return true
    }
    if (needsNoSignature(opts.app, filePath)) return true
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
  const notaryCredentials = resolveNotaryCredentials(process.env)
  const notarizations = []

  for (const embedded of EMBEDDED_HELPER_APPS) {
    const embeddedAppPath = path.join(opts.app, SIDECARS_REL, embedded.name)
    if (!existsSync(embeddedAppPath)) continue
    if (opts.identity && notaryCredentials) {
      const engine = path.join(embeddedAppPath, HELPER_ENGINE_REL)
      if (existsSync(engine))
        signEmbeddedApp(engine, {
          appName: `${embedded.name} engine`,
          bundleId: HELPER_ENGINE_ID,
          identity: opts.identity,
          keychain: opts.keychain,
          entitlements: SIDECAR_ENTITLEMENTS,
        })
      signEmbeddedApp(embeddedAppPath, {
        appName: embedded.name,
        bundleId: embedded.bundleId,
        identity: opts.identity,
        keychain: opts.keychain,
        entitlements: SIDECAR_ENTITLEMENTS,
      })
      notarizations.push({ ...embedded, embeddedAppPath })
    } else if (opts.identity) {
      console.warn(
        `${embedded.name}: notarization credentials absent; signing without notarizing/stapling (quarantined standalone copies may be blocked by Gatekeeper)`
      )
    }
  }

  // Both must be stapled before the outer signature seals them. Let each finish
  // (and clean up) before reporting a failure.
  const outcomes = await Promise.allSettled(
    notarizations.map(({ name, archiveName, embeddedAppPath }) =>
      notarizeAndStapleEmbeddedApp(
        embeddedAppPath,
        { appName: name, archiveName },
        notaryCredentials
      )
    )
  )
  const failed = outcomes.find(({ status }) => status === "rejected")
  if (failed) throw failed.reason

  const adjusted = buildAdjustedSignOptions(opts, {
    sidecarEntitlements: SIDECAR_ENTITLEMENTS,
    skipEmbeddedApps: notarizations.map(({ name }) => name),
  })
  const appBuilderMacCodeSign = require("app-builder-lib/out/codeSign/macCodeSign")
  return appBuilderMacCodeSign.sign(adjusted)
}

module.exports = signMac
module.exports.sign = signMac
module.exports.isSidecarPath = isSidecarPath
module.exports.needsNoSignature = needsNoSignature
module.exports.isEmbeddedAppPath = isEmbeddedAppPath
module.exports.isHelperAppPath = isHelperAppPath
module.exports.isBrowserLauncherAppPath = isBrowserLauncherAppPath
module.exports.buildAdjustedSignOptions = buildAdjustedSignOptions
module.exports.resolveNotaryCredentials = resolveNotaryCredentials
module.exports.SIDECAR_ENTITLEMENTS = SIDECAR_ENTITLEMENTS
module.exports.HELPER_BUNDLE_ID = HELPER_BUNDLE_ID
module.exports.HELPER_ENGINE_ID = HELPER_ENGINE_ID
module.exports.BROWSER_LAUNCHER_BUNDLE_ID = BROWSER_LAUNCHER_BUNDLE_ID
module.exports.BROWSER_LAUNCHER_APP_NAME = BROWSER_LAUNCHER_APP_NAME
module.exports.EMBEDDED_HELPER_APPS = EMBEDDED_HELPER_APPS

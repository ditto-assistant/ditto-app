import { build } from "esbuild"
import { parse, stringify } from "yaml"
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { createHash } from "node:crypto"
import { createRequire } from "node:module"
import { delimiter, dirname, join, relative, resolve } from "node:path"
import { execFileSync, spawnSync } from "node:child_process"
import {
  bundleNativeRuntime,
  verifyNativeRuntime,
} from "./desktop-native-runtime.mjs"
import { buildDesktopUpdateConfig } from "./desktop-update-config.mjs"
import {
  resolveStagedCliVersion,
  stageHeydittoCli,
} from "./desktop-heyditto-cli.mjs"
import { LIVE_PIXEL } from "./desktop/build-live-pixel.mjs"

const root = resolve(".")
if (!existsSync("build/index.html"))
  throw new Error(
    "Built web renderer is missing. Run bun run desktop:build:renderer before packaging."
  )
if (!existsSync(LIVE_PIXEL))
  throw new Error(
    "The Live window's 3D Pixel is missing. Run bun run desktop:build before packaging."
  )
if (
  process.platform === "darwin" &&
  !existsSync(
    "desktop/runtime/native/bin/Ditto Computer Use.app/Contents/MacOS/DittoComputerUse"
  )
)
  throw new Error(
    "Computer Use engine is missing. Run bun run desktop:build:computer before packaging."
  )
if (
  process.platform === "darwin" &&
  readFileSync(
    "desktop/runtime/native/bin/Ditto Computer Use.app/Contents/Info.plist",
    "utf8"
  ).includes("ai.heyditto.computer-use.dev")
)
  throw new Error(
    "This is the Computer Use build for local testing. Run bun run desktop:build:computer before packaging."
  )
if (
  process.platform === "darwin" &&
  !existsSync(
    "desktop/runtime/native/bin/Ditto Browser.app/Contents/MacOS/DittoBrowser"
  )
)
  throw new Error(
    "Ditto Browser launcher is missing. Run bun run desktop:build:browser-launcher before packaging."
  )
if (
  process.platform === "darwin" &&
  !existsSync("desktop/runtime/native/bin/ditto-device-key")
)
  throw new Error(
    "Device key helper is missing. Run bun run desktop:build:device-key before packaging."
  )
if (
  process.platform === "darwin" &&
  (!existsSync("desktop/installer/dmg-background.png") ||
    !existsSync("desktop/installer/dmg-background@2x.png"))
)
  throw new Error(
    "DMG installer assets are missing. Run bun run generate:desktop-dmg-assets before packaging."
  )
// --release builds the distributable installer/archive from the same immutable
// snapshot; without it the package is an unpacked app for local smokes.
const release = process.argv.includes("--release")
const env = { ...process.env }
const isMac = process.platform === "darwin"
const isWin = process.platform === "win32"
// macOS Developer ID signing needs a certificate + notarization credentials.
// Windows signing uses either a PFX certificate (WIN_CSC_LINK / CSC_LINK) or
// Azure Trusted Signing (WIN_AZURE_SIGNING_*).
const azureSigning = Boolean(
  env.WIN_AZURE_SIGNING_ENDPOINT &&
  env.WIN_AZURE_SIGNING_ACCOUNT &&
  env.WIN_AZURE_SIGNING_CERT_PROFILE &&
  env.WIN_PUBLISHER_NAME
)
const winPfxSigning = Boolean(
  env.WIN_CSC_LINK || env.CSC_LINK || env.WIN_CERTIFICATE_SUBJECT_NAME
)
const signing = isWin
  ? azureSigning || winPfxSigning
  : Boolean(env.CSC_LINK || env.CSC_NAME)
const notarizing =
  isMac &&
  Boolean(
    (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) ||
    (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID)
  )
if (
  release &&
  env.DITTO_DESKTOP_REQUIRE_SIGNING === "true" &&
  (isMac ? !(signing && notarizing) : !signing)
)
  throw new Error(
    isWin
      ? "Signed Windows release requested, but WIN_CSC_LINK/CSC_LINK or Azure Trusted Signing credentials are missing."
      : "Signed release requested, but Developer ID (CSC_LINK) or notarization credentials are missing."
  )
const desktopUpdateConfigYaml = buildDesktopUpdateConfig({
  isWin,
  release,
  signing,
  publisherName: env.WIN_PUBLISHER_NAME,
})
mkdirSync(".tmp", { recursive: true })
const snapshot = mkdtempSync(resolve(".tmp/desktop-package-"))
const app = join(snapshot, "app")
const resources = join(snapshot, "resources")
const installer = join(snapshot, "installer")
const copy = (source, destination, options = {}) => {
  mkdirSync(dirname(destination), { recursive: true })
  cpSync(source, destination, { recursive: true, ...options })
}
copy("desktop/installer", installer)
copy("dist-electron", join(app, "dist-electron"))
// Bundle the locally built Vite renderer into the signed app ASAR so packaged
// Desktop never loads executable UI code from a remote origin. Exclude web-only
// PWA service worker artifacts and iOS splash screens.
copy("build", join(app, "dist-renderer"), {
  filter: (source) => {
    const rel = relative("build", source).replaceAll("\\", "/")
    if (!rel) return true
    return !(
      rel === "sw.js" ||
      rel === "registerSW.js" ||
      /^workbox-[^/]+\.js$/.test(rel) ||
      /^icons\/splash(\/|$)/.test(rel)
    )
  },
})
copy("public/icons", join(app, "public/icons"), {
  // iOS launch images.
  filter: (source) =>
    !/^splash(\/|$)/.test(
      relative("public/icons", source).replaceAll("\\", "/")
    ),
})
copy("desktop/runtime", join(app, "desktop/runtime"), {
  filter: (source) =>
    !/^(tests|vendor|native-src)(\/|$)/.test(
      relative("desktop/runtime", source).replaceAll("\\", "/")
    ),
})
// Google Messages is excluded from the desktop build (its bridge is AGPL through
// libgm; owner decision 2026-10-29). Refuse a stale local copy instead of shipping it.
if (
  existsSync("desktop/runtime/native/bin/ditto-google-messages-bridge") ||
  existsSync("desktop/runtime/native/bin/ditto-google-messages-bridge.exe")
)
  throw new Error(
    "Remove desktop/runtime/native/bin/ditto-google-messages-bridge or desktop/runtime/native/bin/ditto-google-messages-bridge.exe before packaging."
  )
copy("desktop/runtime/native/bin", join(resources, "channel-sidecars"))
// The terminal's pseudo-terminal is a native addon and cannot be bundled; ship
// the package and this platform's prebuild unpacked beside the ASAR.
for (const dependency of [
  "@lydell/node-pty",
  `@lydell/node-pty-${process.platform}-${process.arch}`,
]) {
  const directory = resolve("node_modules", dependency)
  if (existsSync(directory))
    copy(directory, join(app, "node_modules", dependency), {
      dereference: true,
    })
}
for (const service of ["discord", "telegram"]) {
  const source = resolve(`desktop/runtime/native-src/${service}-sidecar`)
  copy(source, join(resources, "licenses", service), {
    filter: (file) =>
      statSync(file).isDirectory() ||
      /(^|\/)(LICENSE|NOTICE\.md|THIRD_PARTY_LICENSES\/.*)$/.test(
        relative(source, file).replaceAll("\\", "/")
      ),
  })
}
// Computer Use: the cua-driver engine's MIT notice also ships inside its app.
copy(
  "desktop/runtime/native-src/computer-use/ENGINE-LICENSE",
  join(resources, "licenses", "computer-use", "ENGINE-LICENSE")
)
const packageData = JSON.parse(readFileSync("package.json", "utf8"))
const metadata = Object.fromEntries(
  ["name", "version", "type", "main"].map((key) => [key, packageData[key]])
)
metadata.description = "Ditto Desktop private migration build"
metadata.author = "Ditto"
metadata.private = true
metadata.dependencies = {}
writeFileSync(
  join(app, "package.json"),
  JSON.stringify(metadata, null, 2) + "\n"
)

// Main and provider workers are already bundled. These activated native CJS
// modules need QR and archive libraries; bundle those closures into the snapshot.
await bundleNativeRuntime(root, app)
verifyNativeRuntime(app)
// The updater depends on Node libraries absent from the slim snapshot. Bundle
// its closure, preserving Electron as the runtime supplied by the app.
const updaterBundle = await build({
  entryPoints: [resolve("desktop/runtime/updater-entry.cjs")],
  outfile: join(app, "desktop/runtime/updater.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  legalComments: "eof",
  metafile: true,
})
// Preserve the notices from the exact package versions esbuild resolved,
// including nested Bun dependencies (which can differ from the top-level one).
const updaterPackages = new Set()
for (const input of Object.keys(updaterBundle.metafile.inputs)) {
  if (!input.replaceAll("\\", "/").includes("node_modules/")) continue
  let dir = dirname(resolve(input))
  while (
    dir.startsWith(join(root, "node_modules")) &&
    !existsSync(join(dir, "package.json"))
  )
    dir = dirname(dir)
  if (existsSync(join(dir, "package.json"))) updaterPackages.add(dir)
}
for (const dir of updaterPackages) {
  const info = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))
  const target = join(
    resources,
    "licenses",
    "updater",
    `${info.name.replaceAll("/", "_")}@${info.version}`
  )
  copy(join(dir, "package.json"), join(target, "package.json"))
  const notices = readdirSync(dir).filter((name) =>
    /^(licen[cs]e|copying)(\.|$)/i.test(name)
  )
  // lazy-val 1.0.5 publishes MIT metadata without a license file; preserve its
  // README as well so that omission stays visible in the shipped notices.
  if (!notices.length && existsSync(join(dir, "readme.md")))
    notices.push("readme.md")
  for (const name of notices) copy(join(dir, name), join(target, name))
}
// electron-updater reads this even when its feed URL is set programmatically.
// On signed Windows releases, publisherName enables NsisUpdater's runtime
// Authenticode publisher verification.
writeFileSync(
  join(app, "desktop/runtime/update-config.yml"),
  desktopUpdateConfigYaml
)
// Remote Control, Teleport and Ditto-started coding sessions run the pinned
// Ditto CLI as a child process. Stage it with its dependency closure under the
// app's node_modules (unpacked below); see desktop-heyditto-cli.mjs.
const stagedCliPackages = stageHeydittoCli({
  root,
  app,
  licenses: join(resources, "licenses", "heyditto-cli"),
})
const stagedCliVersion = resolveStagedCliVersion(stagedCliPackages)
for (const dependency of [
  "ws",
  "qrcode",
  "pngjs",
  "dijkstrajs",
  "yazl",
  "buffer-crc32",
  "@anthropic-ai/claude-agent-sdk",
  "@lydell/node-pty",
  "electron-updater",
  "builder-util-runtime",
  "fs-extra",
  "js-yaml",
  "lazy-val",
  "lodash.escaperegexp",
  "lodash.isequal",
  "semver",
  "tiny-typed-emitter",
  "electron-chrome-extensions",
  "electron-chrome-web-store",
  "adm-zip",
  "debug",
  "pbf",
]) {
  const directory = resolve("node_modules", dependency)
  for (const name of ["LICENSE", "LICENSE.md", "LICENSE.txt"]) {
    if (existsSync(join(directory, name)))
      copy(
        join(directory, name),
        join(resources, "licenses", dependency.replaceAll("/", "_"), name)
      )
  }
}
const config = parse(readFileSync("electron-builder.yml", "utf8"))
config.directories.app = app
// electron-builder's default collector falls back to the root web package when
// an app has no dependencies. Its supported beforeBuild=false contract marks
// dependencies as handled externally; every JS runtime dependency is bundled.
const beforeBuild = join(snapshot, "before-build.cjs")
writeFileSync(beforeBuild, "module.exports = async () => false\n")
config.npmRebuild = true
config.beforeBuild = beforeBuild
const afterPack = join(snapshot, "after-pack-update.cjs")
copy("scripts/desktop/after-pack-update.cjs", afterPack)
copy("scripts/desktop/evs-vmp-sign.cjs", join(snapshot, "evs-vmp-sign.cjs"))
const afterSign = join(snapshot, "after-sign-evs.cjs")
copy("scripts/desktop/after-sign-evs.cjs", afterSign)
config.afterPack = afterPack
config.afterSign = afterSign
// node-pty is a native addon, and the Ditto CLI hands its own hook and server
// scripts to coding harnesses by path, so both must be real files.
// electron-builder's default AppFileWalker skips a root `node_modules` dir
// (app-builder-lib `createFilter`), and `beforeBuild = () => false` disables
// its external dependency collector so the web app's node_modules can never
// leak in. Pointing a FileMatcher directly at `from: "node_modules"` packs
// our curated snapshot `node_modules/`, and `asarUnpack` unpacks every file
// into `app.asar.unpacked/node_modules/`.
config.files = [
  ...(Array.isArray(config.files) ? config.files : []),
  { from: "node_modules", to: "node_modules", filter: ["**/*"] },
]
// The ASAR is one compressed entry in the update ZIP, so any change to the app
// downloads all of it again. Keep models, fonts and images beside it: they
// rarely change, and an update then reuses the installed copy's bytes. Code
// stays inside.
config.asarUnpack = [
  "node_modules/**",
  "dist-renderer/**/*.{safetensors,onnx,wasm,woff,woff2,ttf,jpg,png,mp3}",
]
config.extraResources = [
  { from: join(resources, "channel-sidecars"), to: "channel-sidecars" },
  { from: join(resources, "licenses"), to: "channel-sidecars/licenses" },
]
for (const [platform, icon] of [
  ["mac", "icon.icns"],
  ["win", "icon.ico"],
  ["linux", "icon.png"],
])
  config[platform].icon = join(app, "public/icons/desktop", icon)
if (config.dmg) {
  config.dmg = {
    ...config.dmg,
    background: join(installer, "dmg-background.png"),
    badgeIcon: join(app, "public/icons/desktop/icon.icns"),
  }
}
const touchIdProfile = env.DITTO_DESKTOP_WEBAUTHN_PROFILE
if (isMac && (touchIdProfile || env.DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP)) {
  if (
    !release ||
    !signing ||
    !touchIdProfile ||
    !env.DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP
  )
    throw new Error(
      "Touch ID requires a signed Mac release, profile and keychain group"
    )
}
if (release) {
  // The native helpers are built for the host architecture only, so a release
  // is Apple silicon only until they are built universal.
  config.mac.target = [
    { target: "dmg", arch: ["arm64"] },
    { target: "zip", arch: ["arm64"] },
  ]
  if (isMac && signing) {
    delete config.mac.identity
    config.mac.hardenedRuntime = true
    config.mac.gatekeeperAssess = false
    config.mac.entitlements = join(root, "desktop/entitlements.mac.plist")
    config.mac.entitlementsInherit = join(
      root,
      "desktop/entitlements.mac.plist"
    )
    // Never give Electron helpers or sidecars the app's WebAuthn group.
    if (touchIdProfile) {
      const profile = join(snapshot, "touch-id.provisionprofile")
      copy(touchIdProfile, profile)
      const plist = join(snapshot, "touch-id.plist")
      execFileSync("/usr/bin/python3", [
        join(root, "scripts/desktop/touch_id_signing.py"),
        "stage",
        profile,
        plist,
      ])
      config.mac.provisioningProfile = profile
      config.mac.entitlements = plist
    }
    // Sign Ditto Computer Use.app and every sidecar with minimal hardened-runtime
    // entitlements (desktop/entitlements.sidecar.plist) and staple the helper
    // before sealing the outer Ditto.app (DITTO-3255).
    config.mac.sign = join(root, "scripts/desktop/sign-mac.cjs")
    config.mac.notarize = notarizing
    // The DMG is the file people download, and Gatekeeper assesses it before
    // the app inside (DITTO-2435). Sign it with the same Developer ID here;
    // the hook notarizes and staples it while the ZIP is still compressing.
    // Stapling rewrites the DMG, so skip its blockmap, which nothing ships or
    // reads.
    config.dmg = { ...config.dmg, sign: true, writeUpdateInfo: false }
    if (notarizing)
      config.artifactBuildCompleted = join(
        root,
        "scripts/desktop/notarize-built-dmg.cjs"
      )
  }
  if (isWin) {
    const winArch = process.arch === "arm64" ? "arm64" : "x64"
    config.win.target = [{ target: "nsis", arch: [winArch] }]
    if (azureSigning) {
      delete config.win.signtoolOptions
      config.win.azureSignOptions = {
        endpoint: env.WIN_AZURE_SIGNING_ENDPOINT,
        codeSigningAccountName: env.WIN_AZURE_SIGNING_ACCOUNT,
        certificateProfileName: env.WIN_AZURE_SIGNING_CERT_PROFILE,
        publisherName: env.WIN_PUBLISHER_NAME,
        fileDigest: "SHA256",
        timestampDigest: "SHA256",
        timestampRfc3161:
          env.WIN_TIMESTAMP_URL || "http://timestamp.acs.microsoft.com",
      }
      config.win.forceCodeSigning = true
    } else if (winPfxSigning) {
      config.win.signtoolOptions = {
        ...(config.win.signtoolOptions ?? {}),
        signingHashAlgorithms: ["sha256"],
        ...(env.WIN_PUBLISHER_NAME
          ? { publisherName: [env.WIN_PUBLISHER_NAME] }
          : {}),
        ...(env.WIN_CERTIFICATE_SUBJECT_NAME
          ? { certificateSubjectName: env.WIN_CERTIFICATE_SUBJECT_NAME }
          : {}),
        ...(env.WIN_TIMESTAMP_URL
          ? { rfc3161TimeStampServer: env.WIN_TIMESTAMP_URL }
          : {}),
      }
      config.win.forceCodeSigning = true
    } else {
      config.win.forceCodeSigning = false
      config.win.verifyUpdateCodeSignature = false
    }
  }
}
const configFile = join(snapshot, "electron-builder.yml")
writeFileSync(configFile, stringify(config))
const files = []
const inventory = (directory) => {
  for (const name of readdirSync(directory).sort()) {
    const file = join(directory, name)
    if (statSync(file).isDirectory()) inventory(file)
    else
      files.push({
        file: relative(snapshot, file),
        sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
      })
  }
}
inventory(app)
inventory(resources)
inventory(installer)
writeFileSync(
  join(snapshot, "snapshot.json"),
  JSON.stringify(
    {
      sourceHead: spawnSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).stdout.trim(),
      capturedAt: new Date().toISOString(),
      files,
    },
    null,
    2
  ) + "\n"
)
console.log(
  `Immutable desktop package snapshot: ${snapshot}; files: ${files.length}`
)
if (release)
  console.log(
    `Desktop release: signing=${signing} notarization=${signing && notarizing}`
  )
writeFileSync(".tmp/desktop-package-path.txt", snapshot + "\n")
const require = createRequire(import.meta.url)
// Notarization zips the app with Apple's /usr/bin/ditto, but package runners
// put node_modules/.bin first on PATH, where `ditto` is our own @heyditto/cli.
const builderPath = (env.PATH ?? "")
  .split(delimiter)
  .filter(
    (dir) => !dir.replace(/[\\/]+$/, "").endsWith(join("node_modules", ".bin"))
  )
  .join(delimiter)
const releasePlatformArgs = isWin
  ? ["--win", process.arch === "arm64" ? "--arm64" : "--x64"]
  : isMac
    ? ["--mac", "--arm64"]
    : ["--linux"]
if (isWin && !signing) {
  env.CSC_IDENTITY_AUTO_DISCOVERY = "false"
}
env.DITTO_DESKTOP_RELEASE = release ? "true" : "false"
env.DITTO_DESKTOP_MAC_SIGNING = isMac && signing ? "true" : "false"
env.DITTO_DESKTOP_WIN_SIGNING = isWin && signing ? "true" : "false"
env.DITTO_DESKTOP_EXPECTED_CLI_VERSION = stagedCliVersion
const result = spawnSync(
  process.execPath,
  [
    require.resolve("electron-builder/cli.js"),
    "--config",
    configFile,
    "--publish",
    "never",
    ...(release ? releasePlatformArgs : ["--dir"]),
  ],
  { cwd: root, stdio: "inherit", env: { ...env, PATH: builderPath } }
)
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
if (isMac && release && signing && notarizing) {
  // Never hand over a DMG the hook above did not notarize and staple.
  const dmg = join(
    root,
    config.directories.output,
    `Ditto-${packageData.version}-mac-arm64.dmg`
  )
  const stapled = spawnSync(
    "/bin/bash",
    [
      join(root, "scripts/desktop/apple-online-check.sh"),
      "xcrun",
      "stapler",
      "validate",
      dmg,
    ],
    { cwd: root, stdio: "inherit" }
  )
  if (stapled.error) throw new Error("Could not check the DMG's ticket")
  process.exitCode = stapled.status ?? 1
}

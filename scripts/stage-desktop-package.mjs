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
import { spawnSync } from "node:child_process"
import {
  bundleNativeRuntime,
  verifyNativeRuntime,
} from "./desktop-native-runtime.mjs"

const root = resolve(".")
if (!existsSync("build/index.html"))
  throw new Error(
    "Built web renderer is missing. Run bun run desktop:build:renderer before packaging."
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
// --release builds the distributable DMG and ZIP from the same immutable
// snapshot; without it the package is an unpacked app for local smokes.
const release = process.argv.includes("--release")
const env = process.env
// Developer ID signing needs a certificate; notarization needs either an App
// Store Connect API key or an Apple ID app-specific password.
const signing = Boolean(env.CSC_LINK || env.CSC_NAME)
const windowsSigning =
  process.platform === "win32" && Boolean(env.WIN_CSC_LINK || env.CSC_LINK)
const notarizing = Boolean(
  (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) ||
  (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID)
)
if (
  release &&
  process.platform === "darwin" &&
  env.DITTO_DESKTOP_REQUIRE_SIGNING === "true" &&
  !(signing && notarizing)
)
  throw new Error(
    "Signed release requested, but Developer ID (CSC_LINK) or notarization credentials are missing."
  )
if (
  release &&
  process.platform === "win32" &&
  env.DITTO_DESKTOP_REQUIRE_SIGNING === "true" &&
  !windowsSigning
)
  throw new Error(
    "Signed Windows release requested, but WIN_CSC_LINK or CSC_LINK is missing."
  )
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
copy("public/icons", join(app, "public/icons"))
const posixRelative = (from, file) => relative(from, file).replaceAll("\\", "/")
copy("desktop/runtime", join(app, "desktop/runtime"), {
  filter: (source) =>
    !/^(tests|vendor|native-src)(\/|$)/.test(
      posixRelative("desktop/runtime", source)
    ),
})
// Google Messages is excluded from the desktop build (its bridge is AGPL through
// libgm; owner decision 2026-10-29). Refuse a stale local copy instead of shipping it.
if (existsSync("desktop/runtime/native/bin/ditto-google-messages-bridge"))
  throw new Error(
    "Remove desktop/runtime/native/bin/ditto-google-messages-bridge before packaging."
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
        posixRelative(source, file)
      ),
  })
}
// Computer Use: the cmux-cua engine's MIT notice also ships inside its app.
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
  if (!input.includes("node_modules/")) continue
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
writeFileSync(
  join(app, "desktop/runtime/update-config.yml"),
  "updaterCacheDirName: ditto-desktop-updater\n"
)
// Remote Control and Teleport run the bundled Ditto CLI as a child process.
// The builder's file patterns exclude node_modules, so stage it as one
// self-contained file beside the runtime, where remote.cjs falls back to it.
const cliPackage = JSON.parse(
  readFileSync("node_modules/@heyditto/cli/package.json", "utf8")
)
const cliDir = join(app, "desktop/runtime/cli")
await build({
  entryPoints: [resolve("node_modules/@heyditto/cli/dist/cli.js")],
  outfile: join(cliDir, "dist/cli.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  legalComments: "eof",
  banner: {
    js: 'import { createRequire as __dittoCreateRequire } from "node:module"; const require = __dittoCreateRequire(import.meta.url);',
  },
})
writeFileSync(
  join(cliDir, "package.json"),
  JSON.stringify(
    {
      name: cliPackage.name,
      version: cliPackage.version,
      type: "module",
      license: cliPackage.license,
    },
    null,
    2
  ) + "\n"
)
for (const dependency of [
  "@heyditto/cli",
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
config.afterPack = afterPack
config.asarUnpack = ["node_modules/@lydell/**"]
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
if (release && process.platform === "win32") {
  // Windows installers are x64 NSIS. Unsigned CI builds must not pick up a
  // machine certificate or download the winCodeSign toolchain. A signed build
  // (WIN_CSC_LINK or CSC_LINK) edits and signs the executable. Auto-update
  // metadata is not published; see docs/desktop-release.md.
  config.win = {
    ...config.win,
    target: [{ target: "nsis", arch: ["x64"] }],
    verifyUpdateCodeSignature: true,
    signAndEditExecutable: windowsSigning,
    signDlls: windowsSigning,
  }
}
if (release && process.platform === "darwin") {
  // The native helpers are built for the host architecture only, so a release
  // is Apple silicon only until they are built universal.
  config.mac.target = [
    { target: "dmg", arch: ["arm64"] },
    { target: "zip", arch: ["arm64"] },
  ]
  if (signing) {
    delete config.mac.identity
    config.mac.hardenedRuntime = true
    config.mac.gatekeeperAssess = false
    config.mac.entitlements = join(root, "desktop/entitlements.mac.plist")
    config.mac.entitlementsInherit = join(
      root,
      "desktop/entitlements.mac.plist"
    )
    // Sign Ditto Computer Use.app and every sidecar with minimal hardened-runtime
    // entitlements (desktop/entitlements.sidecar.plist) and staple the helper
    // before sealing the outer Ditto.app (DITTO-3255).
    config.mac.sign = join(root, "scripts/desktop/sign-mac.cjs")
    config.mac.notarize = notarizing
    // The DMG is the file people download, and Gatekeeper assesses it before
    // the app inside (DITTO-2435). Sign it with the same Developer ID here;
    // it is notarized and stapled after electron-builder finishes. Stapling
    // rewrites the DMG, so skip its blockmap, which nothing ships or reads.
    config.dmg = { ...config.dmg, sign: true, writeUpdateInfo: false }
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
    process.platform === "win32"
      ? `Desktop release: platform=win32 signing=${windowsSigning} autoUpdate=off`
      : `Desktop release: signing=${signing} notarization=${signing && notarizing}`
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
const builderEnv = { ...env, PATH: builderPath }
if (process.platform === "win32" && !windowsSigning) {
  builderEnv.CSC_IDENTITY_AUTO_DISCOVERY = "false"
}
const result = spawnSync(
  process.execPath,
  [
    require.resolve("electron-builder/cli.js"),
    "--config",
    configFile,
    "--publish",
    "never",
    ...(release
      ? process.platform === "win32"
        ? ["--win", "--x64"]
        : ["--mac", "--arm64"]
      : ["--dir"]),
  ],
  { cwd: root, stdio: "inherit", env: builderEnv }
)
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)
if (release && signing && notarizing) {
  // electron-builder notarized the app only; notarize and staple the DMG too.
  const dmg = join(
    root,
    config.directories.output,
    `Ditto-${packageData.version}-mac-arm64.dmg`
  )
  const notarized = spawnSync(
    process.execPath,
    [join(root, "scripts/desktop/notarize-dmg.mjs"), dmg],
    { cwd: root, stdio: "inherit", env }
  )
  if (notarized.error) throw new Error("Could not run DMG notarization")
  process.exitCode = notarized.status ?? 1
}

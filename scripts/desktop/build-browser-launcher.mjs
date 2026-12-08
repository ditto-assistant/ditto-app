#!/usr/bin/env node
/**
 * Builds Ditto Desktop's macOS `Ditto Browser.app` launcher shim (DITTO-3617):
 * - macOS: compiles `desktop/runtime/native-src/browser-launcher/main.swift`
 *   into `desktop/runtime/native/bin/Ditto Browser.app`, renders a custom
 *   `DittoBrowser.icns` icon, writes `Info.plist` (`ai.heyditto.browser`,
 *   `LSUIElement=true`), and ad-hoc signs locally.
 * - Release builds (`scripts/stage-desktop-package.mjs --release`) re-sign
 *   `Ditto Browser.app` with the Omni Aura Developer ID Application identity,
 *   hardened runtime, minimal sidecar entitlements
 *   (`desktop/entitlements.sidecar.plist`), notarization, and stapling.
 * - Other platforms: exits cleanly (macOS-only app bundle).
 */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const sourceDir = path.join(root, "desktop/runtime/native-src/browser-launcher")
const binDir = path.join(root, "desktop/runtime/native/bin")
const baseIcon = path.join(root, "public/icons/desktop/icon.png")
const appDir = path.join(binDir, "Ditto Browser.app")
const BUNDLE_ID = "ai.heyditto.browser"
const EXECUTABLE_NAME = "DittoBrowser"
const ICON_FILE = "DittoBrowser.icns"

function resolveAppVersion() {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8")
    )
    const match =
      typeof pkg.version === "string"
        ? /^((?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*))/.exec(
            pkg.version
          )
        : null
    if (match) {
      return match[1]
    }
  } catch {
    // Fall through to default version.
  }
  return "1.0.0"
}

function buildIcns(workDir, outIcnsPath) {
  const renderedPng = path.join(workDir, "DittoBrowser.png")
  const iconRenderer = path.join(sourceDir, "render-icon.swift")
  let iconSource = baseIcon
  if (fs.existsSync("/usr/bin/swift") && fs.existsSync(iconRenderer)) {
    execFileSync("/usr/bin/swift", [iconRenderer, baseIcon, renderedPng], {
      stdio: "inherit",
    })
    iconSource = renderedPng
  }
  const iconsetDir = path.join(workDir, "DittoBrowser.iconset")
  fs.mkdirSync(iconsetDir, { recursive: true })
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      execFileSync(
        "/usr/bin/sips",
        [
          "-z",
          String(size * scale),
          String(size * scale),
          iconSource,
          "--out",
          path.join(
            iconsetDir,
            `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`
          ),
        ],
        { stdio: "ignore" }
      )
    }
  }
  execFileSync("/usr/bin/iconutil", [
    "-c",
    "icns",
    iconsetDir,
    "-o",
    outIcnsPath,
  ])
}

function build() {
  if (os.platform() !== "darwin") {
    console.log(
      `[browser-launcher] platform ${os.platform()} does not build Ditto Browser.app; skipping`
    )
    return
  }
  if (!fs.existsSync("/usr/bin/swiftc")) {
    fs.rmSync(appDir, { recursive: true, force: true })
    console.error(
      "[browser-launcher] /usr/bin/swiftc not found; install Xcode Command Line Tools before building macOS desktop helpers."
    )
    process.exit(1)
  }

  fs.mkdirSync(binDir, { recursive: true })
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-browser-app-"))
  try {
    const stagedApp = path.join(staging, "Ditto Browser.app")
    const contents = path.join(stagedApp, "Contents")
    const macOSDir = path.join(contents, "MacOS")
    const resourcesDir = path.join(contents, "Resources")
    fs.mkdirSync(macOSDir, { recursive: true })
    fs.mkdirSync(resourcesDir, { recursive: true })

    const binaryPath = path.join(macOSDir, EXECUTABLE_NAME)
    execFileSync(
      "/usr/bin/swiftc",
      [
        "-O",
        "-framework",
        "AppKit",
        "-framework",
        "Foundation",
        path.join(sourceDir, "main.swift"),
        "-o",
        binaryPath,
      ],
      { stdio: "inherit" }
    )
    fs.chmodSync(binaryPath, 0o755)

    buildIcns(staging, path.join(resourcesDir, ICON_FILE))

    const version = resolveAppVersion()
    fs.writeFileSync(
      path.join(contents, "Info.plist"),
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${BUNDLE_ID}</string>
<key>CFBundleExecutable</key><string>${EXECUTABLE_NAME}</string>
<key>CFBundleName</key><string>Ditto Browser</string>
<key>CFBundleDisplayName</key><string>Ditto Browser</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>CFBundleIconFile</key><string>${ICON_FILE}</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
</dict></plist>
`
    )

    execFileSync("/usr/bin/codesign", [
      "--force",
      "--sign",
      "-",
      "--identifier",
      BUNDLE_ID,
      stagedApp,
    ])

    fs.rmSync(appDir, { recursive: true, force: true })
    fs.cpSync(stagedApp, appDir, { recursive: true, verbatimSymlinks: true })
    console.log(
      `[browser-launcher] Built Ditto Browser.app ${version} (ad-hoc signed) at ${appDir}`
    )
  } finally {
    fs.rmSync(staging, { recursive: true, force: true })
  }
}

build()

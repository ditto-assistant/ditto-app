// Ditto Computer Use helper for the desktop shell (DITTO-1606, DITTO-1001).
//
// Adapted from ditto-desktop feat/desktop-computer-use@d30f753
// apps/desktop/scripts/build-computer.cjs and build-computer-sidecar.mjs:
// source/output paths follow desktop/runtime, the icon comes from the app's
// canonical desktop icon, and fetching the third-party engine is opt-in.
//
//   node scripts/desktop/build-computer-sidecar.mjs           Swift helpers only
//   node scripts/desktop/build-computer-sidecar.mjs --with-engine
//                                                              also the pinned,
//                                                              checksum-verified
//                                                              cua-driver engine
//                                                              inside its own app
//   ... --with-engine --dev                                    the same, with its
//                                                              own macOS permission
//
// Local build output is ad-hoc signed so macOS can track its TCC identity during
// development. Release builds (`scripts/stage-desktop-package.mjs --release`)
// re-sign Ditto Computer Use.app and every sidecar with the Developer ID
// Application identity, hardened runtime, minimal sidecar entitlements
// (desktop/entitlements.sidecar.plist), notarization, and stapling (DITTO-3255).
import { execFileSync } from "node:child_process"
import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..")
const source = path.join(root, "desktop/runtime/native-src/computer-use")
const bin = path.join(root, "desktop/runtime/native/bin")
const icon = path.join(root, "public/icons/desktop/icon.png")
const version = "0.87.0"
const archiveName = `cua-driver-rs-${version}-darwin-universal-binary.tar.gz`
const sha256 =
  "e76bb4bda0a75246a23b89bf8145975d622545f9a0c79b6e00ef2eba7d34a24d"
const cache = path.join(root, ".tmp/computer-use")
const archive = path.join(cache, archiveName)
const app = path.join(bin, "Ditto Computer Use.app")
// macOS keeps one permission per app id and ties it to the signature. A local
// build under the released id is refused, and breaks the installed app's grant.
const dev = process.argv.includes("--dev")
const name = dev ? "Ditto Computer Use Dev" : "Ditto Computer Use"
const id = dev ? "ai.heyditto.computer-use.dev" : "ai.heyditto.computer-use"

function swift(files, output) {
  execFileSync(
    "/usr/bin/swiftc",
    [
      "-O",
      ...files.map((file) => path.join(source, file)),
      "-o",
      path.join(bin, output),
    ],
    { stdio: "inherit" }
  )
}

async function buildEngine() {
  fs.mkdirSync(cache, { recursive: true })
  if (!fs.existsSync(archive)) {
    const response = await fetch(
      `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${version}/${archiveName}`
    )
    if (!response.ok)
      throw new Error(`Computer Use download failed (${response.status}).`)
    fs.writeFileSync(archive, Buffer.from(await response.arrayBuffer()))
  }
  if (
    crypto
      .createHash("sha256")
      .update(fs.readFileSync(archive))
      .digest("hex") !== sha256
  )
    throw new Error(
      "Computer Use archive checksum mismatch; remove the cached archive and retry."
    )
  const contents = path.join(app, "Contents")
  // Rebuild from nothing so files from an earlier engine cannot stay behind.
  fs.rmSync(app, { recursive: true, force: true })
  for (const directory of ["MacOS", "Helpers", "Resources"])
    fs.mkdirSync(path.join(contents, directory), { recursive: true })
  const unpack = fs.mkdtempSync(path.join(cache, "unpack-"))
  try {
    // Only the engine itself: the archive also holds SDK libraries, and the
    // separately distributed perception extension (AGPL) must never ship here.
    execFileSync("tar", ["-xzf", archive, "-C", unpack, "cua-driver"])
    // The archive is universal; ship only the slice this app can run.
    execFileSync("/usr/bin/lipo", [
      path.join(unpack, "cua-driver"),
      "-thin",
      process.arch === "arm64" ? "arm64" : "x86_64",
      "-output",
      path.join(contents, "Helpers", "cua-driver"),
    ])
  } finally {
    fs.rmSync(unpack, { recursive: true, force: true })
  }
  fs.chmodSync(path.join(contents, "Helpers", "cua-driver"), 0o755)
  // Ditto's host is the app macOS grants permissions to. The engine is its
  // child, so it uses those grants and has no socket of its own.
  execFileSync(
    "/usr/bin/swiftc",
    [
      "-O",
      path.join(source, "engine-host.swift"),
      "-o",
      path.join(contents, "MacOS", "DittoComputerUse"),
    ],
    { stdio: "inherit" }
  )
  fs.copyFileSync(icon, path.join(contents, "Resources", "Ditto.png"))
  const icons = fs.mkdtempSync(path.join(cache, "icons-"))
  const iconset = path.join(icons, "Ditto.iconset")
  fs.mkdirSync(iconset)
  try {
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        execFileSync(
          "/usr/bin/sips",
          [
            "-z",
            String(size * scale),
            String(size * scale),
            icon,
            "--out",
            path.join(
              iconset,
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
      iconset,
      "-o",
      path.join(contents, "Resources", "Ditto.icns"),
    ])
  } finally {
    fs.rmSync(icons, { recursive: true, force: true })
  }
  for (const file of ["ENGINE-LICENSE", "engine-policy.yaml"])
    fs.copyFileSync(
      path.join(source, file),
      path.join(contents, "Resources", file)
    )
  fs.writeFileSync(
    path.join(contents, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${id}</string>
<key>CFBundleExecutable</key><string>DittoComputerUse</string>
<key>CFBundleName</key><string>${name}</string>
<key>CFBundleDisplayName</key><string>${name}</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>CFBundleIconFile</key><string>Ditto.icns</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>LSUIElement</key><true/>
<key>NSAccessibilityUsageDescription</key><string>Control apps when you ask a Ditto agent to use your Mac.</string>
<key>NSScreenCaptureUsageDescription</key><string>Let Ditto agents see the app you ask them to use.</string>
</dict></plist>`
  )
  // Inside out: the outer signature seals the engine and its pointer policy.
  execFileSync("/usr/bin/codesign", [
    "--force",
    "--sign",
    "-",
    "--options",
    "runtime",
    "--identifier",
    `${id}.engine`,
    path.join(contents, "Helpers", "cua-driver"),
  ])
  execFileSync("/usr/bin/codesign", [
    "--force",
    "--sign",
    "-",
    "--identifier",
    id,
    app,
  ])
  console.log(
    `Built ${name} ${version} (verified SHA-256, ad-hoc signed) at ${app}`
  )
}

async function build() {
  if (os.platform() !== "darwin") return
  fs.mkdirSync(bin, { recursive: true })
  swift(
    ["main.swift", "clipboard.swift", "settings.swift"],
    "ditto-computer-use"
  )
  swift(["launch.swift"], "ditto-computer-launcher")
  console.log(`Built unsigned Ditto Computer Use helpers in ${bin}`)
  if (process.argv.includes("--with-engine")) await buildEngine()
}

build().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})

#!/usr/bin/env node
/**
 * Builds Ditto Desktop's native macOS Secure Enclave device-key helper
 * (`ditto-device-key`, DITTO-3254 / DITTO-3256):
 * - macOS: compiles `desktop/runtime/native-src/device-key/main.swift` via swiftc
 * - Other platforms: exits cleanly (non-macOS installs use AccountVault Ed25519)
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, "../..")
const srcDir = join(repoRoot, "desktop/runtime/native-src/device-key")
const outDir = join(repoRoot, "desktop/runtime/native/bin")

mkdirSync(outDir, { recursive: true })

if (process.platform === "darwin") {
  const src = join(srcDir, "main.swift")
  const out = join(outDir, "ditto-device-key")
  if (!existsSync("/usr/bin/swiftc")) {
    rmSync(out, { force: true })
    console.error(
      "[device-key] /usr/bin/swiftc not found; install Xcode Command Line Tools before building macOS desktop helpers."
    )
    process.exit(1)
  }
  execFileSync(
    "/usr/bin/swiftc",
    [
      "-O",
      "-framework",
      "Foundation",
      "-framework",
      "Security",
      src,
      "-o",
      out,
    ],
    { stdio: "inherit" }
  )
  console.log(`[device-key] built macOS helper at ${out}`)
} else {
  console.log(
    `[device-key] platform ${process.platform} does not use the macOS Secure Enclave helper; skipping helper build`
  )
}

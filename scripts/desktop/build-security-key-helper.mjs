#!/usr/bin/env node
/**
 * Builds Ditto Desktop's native hardware security key helper:
 * - macOS: compiles main.swift via swiftc (IOKit HID CTAP2/FIDO2)
 * - Windows: compiles win_webauthn.go via go build (native webauthn.dll)
 * - Linux: exits cleanly (hardware security key passthrough is unsupported on Linux)
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(__dirname, "../..")
const srcDir = join(repoRoot, "desktop/runtime/native-src/security-key")
const outDir = join(repoRoot, "desktop/runtime/native/bin")

mkdirSync(outDir, { recursive: true })

if (process.platform === "darwin") {
  const src = join(srcDir, "main.swift")
  const out = join(outDir, "ditto-security-key")
  if (!existsSync("/usr/bin/swiftc")) {
    rmSync(out, { force: true })
    console.warn(
      "[security-key] /usr/bin/swiftc not found; removed any stale binary and skipping macOS helper build"
    )
    process.exit(0)
  }
  execFileSync(
    "/usr/bin/swiftc",
    ["-O", "-framework", "IOKit", "-framework", "Foundation", src, "-o", out],
    { stdio: "inherit" }
  )
  console.log(`[security-key] built macOS helper at ${out}`)
} else if (process.platform === "win32") {
  const out = join(outDir, "ditto-security-key.exe")
  try {
    execFileSync(
      "go",
      ["build", "-trimpath", "-ldflags=-s -w", "-o", out, "."],
      {
        cwd: srcDir,
        env: {
          ...process.env,
          CGO_ENABLED: "0",
          GOOS: "windows",
          GOARCH: process.arch === "arm64" ? "arm64" : "amd64",
          GOTOOLCHAIN: "local",
        },
        stdio: "inherit",
      }
    )
    console.log(`[security-key] built Windows helper at ${out}`)
  } catch (err) {
    if (err && typeof err === "object" && err.code === "ENOENT") {
      rmSync(out, { force: true })
      console.warn(
        "[security-key] Go toolchain not found in PATH; removed any stale binary and skipping optional Windows helper build"
      )
      process.exit(0)
    }
    throw err
  }
} else {
  console.log(
    `[security-key] platform ${process.platform} does not support hardware security key passthrough; skipping helper build`
  )
}

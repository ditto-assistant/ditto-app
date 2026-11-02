import { spawnSync } from "node:child_process"
import { existsSync } from "node:fs"

const executableByPlatform = {
  darwin:
    process.arch === "arm64"
      ? "release/desktop/mac-arm64/Ditto.app/Contents/MacOS/Ditto"
      : "release/desktop/mac/Ditto.app/Contents/MacOS/Ditto",
  linux: "release/desktop/linux-unpacked/Ditto",
  win32: "release/desktop/win-unpacked/Ditto.exe",
}

const executable = executableByPlatform[process.platform]

if (!executable) {
  console.error(`Unsupported desktop metrics platform: ${process.platform}`)
  process.exit(1)
}

if (!existsSync(executable)) {
  console.error(`Missing packaged desktop executable: ${executable}`)
  console.error("Run `bun run desktop:pack` or `bun run desktop:dist` first.")
  process.exit(1)
}

const env = {
  ...process.env,
  DITTO_DESKTOP_EXECUTABLE: executable,
  DITTO_DESKTOP_METRICS_PATH:
    process.env.DITTO_DESKTOP_METRICS_PATH ?? "release/desktop/metrics.json",
}

if (process.platform === "linux" && !env.DITTO_DESKTOP_EXTRA_ARGS) {
  env.DITTO_DESKTOP_EXTRA_ARGS = "--no-sandbox"
}

const result = spawnSync("node", ["scripts/tests/desktop-smoke.mjs"], {
  env,
  stdio: "inherit",
})

process.exit(result.status ?? 1)

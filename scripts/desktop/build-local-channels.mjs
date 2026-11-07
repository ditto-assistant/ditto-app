import { spawnSync } from "node:child_process"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const directory = dirname(fileURLToPath(import.meta.url))
const env = { ...process.env, GOMAXPROCS: process.env.GOMAXPROCS ?? "2" }
// Ordinary builds are intentionally unconfigured for Telegram. A credentialed
// build is a separate explicit operation, never a cloud-secret fallback.
if (!process.argv.includes("--with-telegram-app-credentials")) {
  delete env.DITTO_TELEGRAM_API_ID
  delete env.DITTO_TELEGRAM_API_HASH
}
for (const service of ["discord", "telegram"]) {
  const result = spawnSync(
    process.execPath,
    [resolve(directory, `build-${service}-sidecar.mjs`)],
    {
      env,
      stdio: "inherit",
    }
  )
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

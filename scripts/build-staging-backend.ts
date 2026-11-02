import { spawnSync } from "node:child_process"

import { backendAliases } from "./preview-backend"

const supportedAliases = [...backendAliases]

const alias = process.argv[2] ?? "prod"
const normalizedAlias = alias.trim().toLowerCase()

if (
  !supportedAliases.includes(normalizedAlias) &&
  !/^https:\/\/(pr|be)-[1-9][0-9]*-api\.heyditto\.ai$/.test(normalizedAlias)
) {
  console.error(`Unsupported Ditto backend alias: ${alias}`)
  console.error(`Supported aliases: ${supportedAliases.join(", ")}`)
  process.exit(1)
}

const result = spawnSync("bun", ["run", "vite", "build", "--mode", "staging"], {
  stdio: "inherit",
  env: {
    ...process.env,
    VITE_DITTO_BACKEND_ALIAS: normalizedAlias,
  },
})

process.exit(result.status ?? 1)

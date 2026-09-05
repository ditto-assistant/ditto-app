import { spawnSync } from "node:child_process"

const supportedAliases = [
  "prod",
  "production",
  "staging",
  "staging-1",
  "staging-2",
  "staging-3",
  "staging-4",
  "staging-5",
  "staging-6",
  "staging-7",
  "staging-8",
]

const alias = process.argv[2] ?? "prod"
const normalizedAlias = alias.trim().toLowerCase()

if (
  !supportedAliases.includes(normalizedAlias) &&
  !/^https:\/\/pr-[1-9][0-9]*-api\.heyditto\.ai$/.test(normalizedAlias)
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

#!/usr/bin/env bun
/**
 * Runs a dev tool with the pinned version from package.json
 * Usage: bun scripts/run-tool.ts <tool-name> [args...]
 *
 * Examples:
 *   bun scripts/run-tool.ts oxlint
 *   bun scripts/run-tool.ts oxfmt --check
 *   bun scripts/run-tool.ts knip
 */

import { $ } from "bun"
import { readFileSync } from "fs"
import { join } from "path"

// Map of tool names to their package names in package.json
const TOOL_PACKAGES: Record<string, string> = {
  faircopy: "@faircopy/cli",
  oxlint: "oxlint",
  oxfmt: "oxfmt",
  knip: "knip",
}

function getPackageVersion(packageName: string): string {
  const packageJsonPath = join(import.meta.dir, "..", "package.json")
  const packageJson = JSON.parse(readFileSync(packageJsonPath, "utf-8"))

  const version =
    packageJson.devDependencies?.[packageName] ||
    packageJson.dependencies?.[packageName]

  if (!version) {
    console.error(`Error: Package "${packageName}" not found in package.json`)
    process.exit(1)
  }

  // Remove any version prefix (^, ~, etc.) to get exact version
  return version.replace(/^[\^~>=<]/, "")
}

async function main() {
  const [toolName, ...args] = process.argv.slice(2)

  if (!toolName) {
    console.error("Usage: bun scripts/run-tool.ts <tool-name> [args...]")
    console.error("")
    console.error("Available tools:")
    for (const [name, pkg] of Object.entries(TOOL_PACKAGES)) {
      console.error(`  ${name} -> ${pkg}`)
    }
    process.exit(1)
  }

  const packageName = TOOL_PACKAGES[toolName]
  if (!packageName) {
    console.error(`Error: Unknown tool "${toolName}"`)
    console.error("")
    console.error("Available tools:")
    for (const [name, pkg] of Object.entries(TOOL_PACKAGES)) {
      console.error(`  ${name} -> ${pkg}`)
    }
    process.exit(1)
  }

  const version = getPackageVersion(packageName)
  const fullPackage = `${packageName}@${version}`

  // Run bunx with the pinned version
  const result = await $`bunx ${fullPackage} ${args}`.nothrow()
  process.exit(result.exitCode)
}

main()

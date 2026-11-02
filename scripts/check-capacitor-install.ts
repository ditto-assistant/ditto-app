#!/usr/bin/env bun
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"

const capacitorPackages = [
  "@capacitor/core",
  "@capacitor/ios",
  "@capacitor/android",
  "@capacitor/cli",
] as const

const rootDir = join(import.meta.dir, "..")
const packageJsonPath = join(rootDir, "package.json")
const lockfilePath = join(rootDir, "bun.lock")

type PackageJson = {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}

function readJSON<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T
}

function expectedVersionFromLockfile(packageName: string): string | null {
  if (!existsSync(lockfilePath)) return null

  const lockfile = readFileSync(lockfilePath, "utf8")
  const escaped = packageName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const match = lockfile.match(
    new RegExp(`"${escaped}"\\s*:\\s*\\["${escaped}@([^"]+)"`)
  )
  return match?.[1] ?? null
}

function declaredVersion(packageJson: PackageJson, packageName: string) {
  return (
    packageJson.dependencies?.[packageName] ??
    packageJson.devDependencies?.[packageName] ??
    null
  )
}

function installedVersion(packageName: string): string | null {
  const packageJsonPath = join(
    rootDir,
    "node_modules",
    packageName,
    "package.json"
  )
  if (!existsSync(packageJsonPath)) return null

  const packageJson = readJSON<{ version?: string }>(packageJsonPath)
  return packageJson.version ?? null
}

function findMismatches(): string[] {
  const packageJson = readJSON<PackageJson>(packageJsonPath)
  const mismatches: string[] = []

  for (const packageName of capacitorPackages) {
    const expected =
      expectedVersionFromLockfile(packageName) ??
      declaredVersion(packageJson, packageName)?.replace(/^[~^]/, "") ??
      null
    const installed = installedVersion(packageName)

    if (!expected) {
      mismatches.push(`${packageName}: missing from package.json/bun.lock`)
      continue
    }

    if (!installed) {
      mismatches.push(`${packageName}: not installed, expected ${expected}`)
      continue
    }

    if (installed !== expected) {
      mismatches.push(
        `${packageName}: installed ${installed}, expected ${expected}`
      )
    }
  }

  return mismatches
}

function reportMismatches(mismatches: string[]) {
  console.error("Capacitor install is out of sync with bun.lock.")
  console.error("")
  for (const mismatch of mismatches) {
    console.error(`- ${mismatch}`)
  }
  console.error("")
  console.error(
    "Run `bun install --frozen-lockfile` before running Capacitor commands."
  )
  console.error(
    "This prevents stale node_modules from rewriting iOS SPM files."
  )
}

let mismatches = findMismatches()
if (mismatches.length > 0) {
  reportMismatches(mismatches)
  console.error("")
  console.error("Attempting to repair the local install now...")

  const result = spawnSync("bun", ["install", "--frozen-lockfile"], {
    cwd: rootDir,
    stdio: "inherit",
  })

  if (result.status !== 0) {
    console.error("")
    console.error("Unable to repair Capacitor install automatically.")
    process.exit(result.status ?? 1)
  }

  mismatches = findMismatches()
}

if (mismatches.length > 0) {
  console.error("")
  reportMismatches(mismatches)
  process.exit(1)
}

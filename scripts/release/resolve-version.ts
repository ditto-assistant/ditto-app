#!/usr/bin/env bun
/**
 * Resolves the version the web deploy bakes into VITE_APP_VERSION
 * (.github/workflows/firebase-hosting-merge.yml), in order:
 *
 *   1. RELEASED — the release job's output, when the build job passes it on;
 *   2. the newest strict vX.Y.Z tag in the checkout;
 *   3. package.json, when no release tag exists at all.
 *
 * It logs which source it used and writes `version` and `source` to
 * $GITHUB_OUTPUT. Anything but a plain x.y.z fails the step, so the build can
 * never receive an empty or garbage version. Callers fetch and prune tags
 * first: only tags the remote has may stand in for a release.
 *
 * Usage: RELEASED=<x.y.z or empty> bun scripts/release/resolve-version.ts
 */
import { execFileSync } from "node:child_process"
import { appendFileSync, readFileSync } from "node:fs"

export type VersionSource = "release job" | "release tag" | "package.json"

const strictVersion = /^\d+\.\d+\.\d+$/
const strictTag = /^v(\d+)\.(\d+)\.(\d+)$/

/** The newest strict vX.Y.Z tag, without its "v", or "" when there is none. */
export function newestTagVersion(tags: readonly string[]): string {
  let newest: number[] | undefined
  for (const tag of tags) {
    const match = strictTag.exec(tag.trim())
    if (!match) continue
    const parts = match.slice(1).map(Number)
    // Numeric, not lexical: v2.10.0 is newer than v2.9.0 (as `sort -V`).
    const i = newest ? parts.findIndex((part, j) => part !== newest![j]) : 0
    if (!newest || (i !== -1 && parts[i]! > newest[i]!)) newest = parts
  }
  return newest ? newest.join(".") : ""
}

export function resolveVersion(input: {
  released: string
  tags: readonly string[]
  packageVersion: string
}): { version: string; source: VersionSource } {
  const released = input.released.trim()
  const tagged = newestTagVersion(input.tags)
  const resolved: { version: string; source: VersionSource } = released
    ? { version: released, source: "release job" }
    : tagged
      ? { version: tagged, source: "release tag" }
      : { version: input.packageVersion.trim(), source: "package.json" }
  if (!strictVersion.test(resolved.version)) {
    throw new Error(
      `Version '${resolved.version}' from ${resolved.source} is not a plain x.y.z`
    )
  }
  return resolved
}

if (import.meta.main) {
  try {
    const tags = execFileSync("git", ["tag", "--list", "v*"], {
      encoding: "utf8",
    }).split("\n")
    const packageVersion = String(
      JSON.parse(readFileSync("package.json", "utf8")).version ?? ""
    )
    const { version, source } = resolveVersion({
      released: process.env.RELEASED ?? "",
      tags,
      packageVersion,
    })
    if (source === "package.json") {
      console.log(
        `::warning::No release tag found; falling back to package.json version ${version}.`
      )
    }
    console.log(`Resolved version ${version} from ${source}.`)
    const output = process.env.GITHUB_OUTPUT
    if (output) appendFileSync(output, `version=${version}\nsource=${source}\n`)
  } catch (error) {
    console.log(`::error::${(error as Error).message}`)
    process.exit(1)
  }
}

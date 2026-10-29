#!/usr/bin/env bun
/**
 * Sets package.json's "version" field in place, touching only that line, so
 * the release-notes PR can bring package.json up to the released tag
 * (.github/workflows/release-notes.yml). The release-notes publish gate
 * (check-release-notes-diff.ts) relies on exactly one line changing.
 *
 * Usage: bun scripts/release/set-package-version.ts <x.y.z>
 */
import { readFileSync, writeFileSync } from "node:fs"

export function setPackageVersion(source: string, version: string): string {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`'${version}' is not a plain x.y.z version`)
  }
  // Only a top-level key sits at two-space indent, so a nested "version"
  // (in an overrides block, say) can never be the one rewritten.
  const updated = source.replace(
    /^ {2}"version": "[^"]+"/m,
    `  "version": "${version}"`
  )
  if (JSON.parse(updated).version !== version) {
    throw new Error("package.json has no top-level version field to update")
  }
  return updated
}

if (import.meta.main) {
  const version = process.argv[2] ?? ""
  writeFileSync(
    "package.json",
    setPackageVersion(readFileSync("package.json", "utf8"), version)
  )
}

#!/usr/bin/env bun
/**
 * One-shot codemod: migrate What's New release notes from per-version TSX
 * components (src/components/WhatsNew/versions/V<x_y_z>.tsx) to per-version
 * JSON data files (src/components/WhatsNew/versions/<x.y.z>.json).
 *
 * Every legacy V*.tsx file has the exact shape:
 *
 *   const sections: Section[] = [ ...pure object/string literals... ]
 *   const V0_42_0 = () => ( <For each={sections}>... )
 *   export default V0_42_0
 *
 * The `sections` initializer is a pure literal (no identifiers, no JSX), so we
 * extract its source text, evaluate it, validate the result with the shared
 * Zod schema, and write `{ "sections": [...] }` JSON.
 *
 * Usage:
 *   bun scripts/migrate-whats-new-to-json.ts           # write JSON files
 *   bun scripts/migrate-whats-new-to-json.ts --delete  # also delete the TSX sources
 *
 * Kept in the repo as a record of how the 80 legacy files were converted.
 */
import { readdirSync, readFileSync, unlinkSync, writeFileSync } from "fs"
import { join } from "path"
import { VersionNotesSchema } from "../src/components/WhatsNew/versions/schema"

const VERSIONS_DIR = "./src/components/WhatsNew/versions"
const deleteSources = process.argv.includes("--delete")

const versionFiles = readdirSync(VERSIONS_DIR)
  .filter((f) => /^V\d+(_\d+)*\.tsx$/.test(f))
  .sort()

if (versionFiles.length === 0) {
  console.log("No legacy V*.tsx version files found; nothing to migrate.")
  process.exit(0)
}

const extractSectionsSource = (content: string, fileName: string): string => {
  const marker = "const sections: Section[] = "
  const markerIdx = content.indexOf(marker)
  if (markerIdx === -1) {
    throw new Error(`${fileName}: could not find "${marker}"`)
  }
  const start = markerIdx + marker.length
  if (content[start] !== "[") {
    throw new Error(`${fileName}: sections initializer is not an array literal`)
  }
  // The component definition always follows the sections literal.
  const componentMatch = /\nconst V\d+(_\d+)* = \(\) =>/.exec(content)
  if (!componentMatch || componentMatch.index < start) {
    throw new Error(`${fileName}: could not find trailing component definition`)
  }
  const end = content.lastIndexOf("]", componentMatch.index)
  if (end <= start) {
    throw new Error(`${fileName}: could not find end of sections array`)
  }
  return content.slice(start, end + 1)
}

let migrated = 0
for (const fileName of versionFiles) {
  const filePath = join(VERSIONS_DIR, fileName)
  const content = readFileSync(filePath, "utf-8")
  const version = fileName
    .replace(/^V/, "")
    .replace(/\.tsx$/, "")
    .replace(/_/g, ".")

  const sectionsSource = extractSectionsSource(content, fileName)
  // Pure literals only (verified by the Zod parse below) — evaluate directly.
  const sections: unknown = new Function(`return (${sectionsSource})`)()
  const notes = VersionNotesSchema.parse({ sections })

  const jsonPath = join(VERSIONS_DIR, `${version}.json`)
  writeFileSync(jsonPath, `${JSON.stringify(notes, null, 2)}\n`)
  if (deleteSources) unlinkSync(filePath)
  migrated++
  console.log(`${fileName} -> ${version}.json`)
}

console.log(
  `\nMigrated ${migrated} version file(s)${deleteSources ? " (TSX sources deleted)" : ""}.`
)

#!/usr/bin/env bun
/**
 * Scaffolds the What's New release-notes JSON file for the current
 * package.json version at src/components/WhatsNew/versions/<version>.json.
 *
 * The versions list (src/components/WhatsNew/versionsList.ts) discovers JSON
 * files automatically via import.meta.glob — no other file needs updating.
 * Edit the generated JSON with real user-facing notes, then run
 * `bun run format` and `bun run lint`.
 */
import { existsSync, readFileSync, writeFileSync } from "fs"
import { join } from "path"
import { VersionNotesSchema } from "../src/components/WhatsNew/versions/schema"

// Read the current version from package.json
const packageJson = JSON.parse(readFileSync("./package.json", "utf-8"))
const version: string = packageJson.version

const versionsDir = "./src/components/WhatsNew/versions"
const targetPath = join(versionsDir, `${version}.json`)

if (existsSync(targetPath)) {
  console.error(`Version file ${version}.json already exists!`)
  process.exit(1)
}

const template = VersionNotesSchema.parse({
  sections: [
    {
      title: "New Features",
      features: [
        {
          type: "new",
          title: "New Feature",
          description: "Description of the new feature",
        },
      ],
    },
    {
      title: "Improvements",
      features: [
        {
          type: "improved",
          title: "Improvement",
          description: "Description of the improvement",
        },
      ],
    },
    {
      title: "Bug Fixes",
      features: [
        {
          type: "fixed",
          title: "Bug Fix",
          description: "Description of the bug fix",
        },
      ],
    },
  ],
})

writeFileSync(targetPath, `${JSON.stringify(template, null, 2)}\n`)

console.log(`Generated release notes template for version ${version}:`)
console.log(`Created: ${targetPath}`)
console.log(
  "Replace the placeholder text with plain-language release notes. Do not add decorative emoji."
)

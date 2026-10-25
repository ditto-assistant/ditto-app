#!/usr/bin/env bun
/**
 * Renders a release's What's New JSON as the markdown list used in the body
 * of the automated release-notes PR (.github/workflows/release-notes.yml).
 *
 * Usage: bun scripts/release/release-notes-pr-body.ts <notes.json>
 */
import { readFileSync } from "node:fs"
import type { VersionNotes } from "../../src/components/WhatsNew/versions/schema"

export function renderReleaseNotesMarkdown(notes: VersionNotes): string {
  const lines: string[] = []
  for (const section of notes.sections) {
    lines.push(`### ${section.title}`)
    for (const feature of section.features) {
      lines.push(`- **${feature.title}** — ${feature.description}`)
    }
    lines.push("")
  }
  return lines.join("\n").trimEnd()
}

if (import.meta.main) {
  const path = process.argv[2]
  if (!path) {
    console.error(
      "Usage: bun scripts/release/release-notes-pr-body.ts <notes.json>"
    )
    process.exit(1)
  }
  console.log(
    renderReleaseNotesMarkdown(JSON.parse(readFileSync(path, "utf8")))
  )
}

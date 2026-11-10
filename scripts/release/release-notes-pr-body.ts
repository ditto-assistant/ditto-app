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
  const paths = process.argv.slice(2)
  if (paths.length === 0) {
    console.error(
      "Usage: bun scripts/release/release-notes-pr-body.ts <notes.json>"
    )
    process.exit(1)
  }
  console.log(
    paths
      .map((path) => {
        const notes = renderReleaseNotesMarkdown(
          JSON.parse(readFileSync(path, "utf8"))
        )
        const version = path
          .split("/")
          .at(-1)
          ?.replace(/\.json$/, "")
        return paths.length > 1 ? `## v${version}\n\n${notes}` : notes
      })
      .join("\n\n")
  )
}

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

// Keep PR bodies safely below GitHub's 65,536-character limit even on multi-release backfills.
export const MAX_PR_BODY_CHARS = 55_000

export function renderReleaseNotesPrBody(
  entries: readonly { version: string; notes: VersionNotes }[],
  maxChars = MAX_PR_BODY_CHARS
): string {
  const sections = entries.map(({ version, notes }) => {
    const body = renderReleaseNotesMarkdown(notes)
    return entries.length > 1 ? `## v${version}\n\n${body}` : body
  })
  const full = sections.join("\n\n")
  if (full.length <= maxChars) return full
  const kept: string[] = []
  let length = 0
  for (let i = 0; i < sections.length; i++) {
    const remaining = sections.length - i
    const notice = `\n\n_…and ${remaining} more release(s) included in this PR (truncated to fit GitHub's PR body limit)._`
    const next = sections[i]
    const separator = kept.length > 0 ? 2 : 0
    if (length + separator + next.length + notice.length > maxChars) {
      if (kept.length === 0) {
        const singleNotice =
          remaining > 1
            ? `\n\n_…truncated (+ ${remaining - 1} more release(s)) to fit GitHub's PR body limit._`
            : "\n\n_…truncated to fit GitHub's PR body limit._"
        const budget = Math.max(0, maxChars - singleNotice.length)
        return next.slice(0, budget).trimEnd() + singleNotice
      }
      return kept.join("\n\n") + notice
    }
    kept.push(next)
    length += separator + next.length
  }
  return kept.join("\n\n")
}

if (import.meta.main) {
  const paths = process.argv.slice(2)
  if (paths.length === 0) {
    console.error(
      "Usage: bun scripts/release/release-notes-pr-body.ts <notes.json>"
    )
    process.exit(1)
  }
  const entries = paths.map((path) => ({
    version:
      path
        .split("/")
        .at(-1)
        ?.replace(/\.json$/, "") ?? "",
    notes: JSON.parse(readFileSync(path, "utf8")) as VersionNotes,
  }))
  console.log(renderReleaseNotesPrBody(entries))
}

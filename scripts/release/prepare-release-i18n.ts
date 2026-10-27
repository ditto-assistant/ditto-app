/** Turn JSON note prose into extraction-only msg() markers. Never imported by the app. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { VersionNotesSchema } from "../../src/components/WhatsNew/versions/schema"

export function releaseNoteStrings(cwd = process.cwd()): string[] {
  const directory = join(cwd, "src/components/WhatsNew/versions")
  const strings = new Set<string>()
  for (const file of readdirSync(directory).sort()) {
    if (!/^\d+\.\d+\.\d+\.json$/.test(file)) continue
    const notes = VersionNotesSchema.parse(
      JSON.parse(readFileSync(join(directory, file), "utf8"))
    )
    for (const section of notes.sections) {
      strings.add(section.title)
      for (const feature of section.features) {
        strings.add(feature.title)
        strings.add(feature.description)
      }
    }
  }
  return [...strings].sort()
}

export function prepareReleaseI18n(cwd = process.cwd()): void {
  const directory = join(cwd, ".tmp/i18n")
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, "release-notes.ts"),
    'import { msg } from "solid-translate"\n' +
      releaseNoteStrings(cwd)
        .map((text) => `msg(${JSON.stringify(text)})`)
        .join("\n") +
      "\n"
  )
}

if (import.meta.main) prepareReleaseI18n()

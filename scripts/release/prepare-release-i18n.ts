/**
 * Turn JSON prose into extraction-only msg() markers: release notes, and the
 * branded connector catalog the backend serves (whose descriptions the app
 * translates by their exact text). Never imported by the app.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { VersionNotesSchema } from "../../src/components/WhatsNew/versions/schema"
import { BrandedConnectorsResponseSchema } from "../../src/lib/brandedConnectorSchema"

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

/**
 * The branded connector copy people read: each description. The fixture is
 * the backend's own catalog (backend pkg/mcp/connectors), copied here when a
 * connector is added (docs/branded-connectors.md in the backend).
 */
export function brandedConnectorStrings(cwd = process.cwd()): string[] {
  const catalog = BrandedConnectorsResponseSchema.parse(
    JSON.parse(
      readFileSync(
        join(
          cwd,
          "src/components/connectors/branded-connectors.generated.json"
        ),
        "utf8"
      )
    )
  )
  return [...new Set(catalog.connectors.map((c) => c.description))].sort()
}

const markers = (strings: string[]) =>
  'import { msg } from "solid-translate"\n' +
  strings.map((text) => `msg(${JSON.stringify(text)})`).join("\n") +
  "\n"

export function prepareReleaseI18n(cwd = process.cwd()): void {
  const directory = join(cwd, ".tmp/i18n")
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, "release-notes.ts"),
    markers(releaseNoteStrings(cwd))
  )
  writeFileSync(
    join(directory, "branded-connectors.ts"),
    markers(brandedConnectorStrings(cwd))
  )
}

if (import.meta.main) prepareReleaseI18n()

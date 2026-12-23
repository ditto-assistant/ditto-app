import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  brandedConnectorStrings,
  prepareReleaseI18n,
  releaseNoteStrings,
} from "./prepare-release-i18n"

const writeConnectors = (cwd: string, descriptions: string[]) => {
  const directory = join(cwd, "src/components/connectors")
  mkdirSync(directory, { recursive: true })
  writeFileSync(
    join(directory, "branded-connectors.generated.json"),
    JSON.stringify({
      connectors: descriptions.map((description, i) => ({
        id: `partner-${i}`,
        name: `Partner ${i}`,
        description,
        categories: ["Sales"],
        auth: "oauth",
        url: `https://mcp.partner-${i}.example/mcp`,
        tools: { holds_undeclared_writes: false },
      })),
    })
  )
}

describe("release-note extraction", () => {
  it("covers all visible prose, escapes quotes and deduplicates shared strings", () => {
    const cwd = mkdtempSync(join(tmpdir(), "notes-i18n-"))
    try {
      const directory = join(cwd, "src/components/WhatsNew/versions")
      mkdirSync(directory, { recursive: true })
      writeFileSync(
        join(directory, "1.0.0.json"),
        JSON.stringify({
          sections: [
            {
              title: "Chat",
              features: [
                { type: "fixed", title: 'Save "drafts"', description: "Chat" },
              ],
            },
          ],
        })
      )
      writeConnectors(cwd, [])
      const strings = releaseNoteStrings(cwd)
      expect(strings).toEqual(["Chat", 'Save "drafts"'])
      prepareReleaseI18n(cwd)
      const source = readFileSync(
        join(cwd, ".tmp/i18n/release-notes.ts"),
        "utf8"
      )
      expect(source).toContain('msg("Save \\"drafts\\"")')
      expect(source).not.toContain('msg("fixed")')
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it("marks every branded connector description for translation", () => {
    const cwd = mkdtempSync(join(tmpdir(), "connectors-i18n-"))
    try {
      mkdirSync(join(cwd, "src/components/WhatsNew/versions"), {
        recursive: true,
      })
      writeConnectors(cwd, ['Find "leads".', "Search notes.", "Search notes."])
      expect(brandedConnectorStrings(cwd)).toEqual([
        'Find "leads".',
        "Search notes.",
      ])
      prepareReleaseI18n(cwd)
      const source = readFileSync(
        join(cwd, ".tmp/i18n/branded-connectors.ts"),
        "utf8"
      )
      expect(source).toContain('msg("Find \\"leads\\".")')
      expect(source).not.toContain("Partner 0")
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it("covers the shipped catalog", () => {
    expect(brandedConnectorStrings().length).toBeGreaterThan(0)
  })
})

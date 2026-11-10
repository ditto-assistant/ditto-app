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
import { prepareReleaseI18n, releaseNoteStrings } from "./prepare-release-i18n"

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
})

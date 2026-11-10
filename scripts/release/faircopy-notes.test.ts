import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { faircopyNotes } from "./tools/faircopy-notes"

describe("required Faircopy CLI gate", () => {
  it("inspects every title and description and rejects a known writing defect", () => {
    const directory = mkdtempSync(join(tmpdir(), "faircopy-notes-test-"))
    const file = join(directory, "notes.json")
    const write = (description: string) =>
      writeFileSync(
        file,
        JSON.stringify({
          sections: [
            {
              title: "Chat",
              features: [{ type: "fixed", title: "Drafts", description }],
            },
          ],
        })
      )
    try {
      write("Your draft is safe — actually, it really is.")
      const bad = faircopyNotes([file])
      expect(bad.status).toBe(1)
      expect(bad.output).toContain("no-em-dash")
      expect(bad.output).toContain("inspected=1 segments=3")
      write("Your draft survives a page reload.")
      const good = faircopyNotes([file])
      expect(good.status).toBe(0)
      expect(good.output).toContain("inspected=1 segments=3")
      expect(() => faircopyNotes([])).toThrow("No release notes")
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

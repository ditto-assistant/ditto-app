import { describe, expect, it } from "vitest"
import { VersionNotesSchema } from "./schema"

// Eager glob so the test validates every release-notes JSON file in this
// directory against the schema (the app itself lazy-loads them).
const versionModules = import.meta.glob<{ default: unknown }>("./*.json", {
  eager: true,
})

describe("What's New version JSON files", () => {
  const entries = Object.entries(versionModules)

  it("finds at least one version JSON file", () => {
    expect(entries.length).toBeGreaterThan(0)
  })

  it("names every file <major>.<minor>.<patch>.json", () => {
    for (const [path] of entries) {
      expect(path).toMatch(/^\.\/\d+\.\d+\.\d+\.json$/)
    }
  })

  it("validates every file against VersionNotesSchema", () => {
    for (const [path, mod] of entries) {
      const result = VersionNotesSchema.safeParse(mod.default)
      expect(
        result.success,
        `${path}: ${result.success ? "" : result.error.message}`
      ).toBe(true)
    }
  })
})

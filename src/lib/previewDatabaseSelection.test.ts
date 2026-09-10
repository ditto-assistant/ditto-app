import { describe, expect, it } from "vitest"
import {
  describeDatabaseMode,
  parseBackendSelection,
  parseDatabaseSelection,
} from "../../scripts/preview-backend"

describe("parseDatabaseSelection", () => {
  it("defaults to the trimmed tester database", () => {
    expect(parseDatabaseSelection("fix: something")).toBe("trimmed")
    expect(parseDatabaseSelection("")).toBe("trimmed")
  })

  it("opts into the full production clone with [db:full] or [database:full]", () => {
    expect(parseDatabaseSelection("feat: x [db:full]")).toBe("full")
    expect(parseDatabaseSelection("feat: x [DATABASE: Full]")).toBe("full")
    expect(parseDatabaseSelection("feat: x [db=full]")).toBe("full")
  })

  it("accepts the explicit trimmed spellings", () => {
    expect(parseDatabaseSelection("[db:trimmed] x")).toBe("trimmed")
    expect(parseDatabaseSelection("[db:testers] x")).toBe("trimmed")
  })

  it("coexists with the backend marker without confusing either parser", () => {
    const title = "feat: t [backend:feat/teleport-capsules] [db:full]"
    expect(parseDatabaseSelection(title)).toBe("full")
    expect(parseBackendSelection(title)).toEqual({
      kind: "branch",
      value: "feat/teleport-capsules",
    })
    expect(parseBackendSelection("[db:full] plain")).toEqual({
      kind: "alias",
      value: "qa",
      implicit: true,
    })
  })

  it("rejects duplicate, unclosed and unknown markers", () => {
    expect(() => parseDatabaseSelection("[db:full] [db:full]")).toThrow(
      /only one/
    )
    expect(() => parseDatabaseSelection("[db:full")).toThrow(/Unclosed/)
    expect(() => parseDatabaseSelection("[db:everything]")).toThrow(/Invalid/)
  })

  it("describes both modes for summaries", () => {
    expect(describeDatabaseMode("full")).toMatch(/full production clone/)
    expect(describeDatabaseMode("trimmed")).toMatch(/\[db:full\]/)
  })
})

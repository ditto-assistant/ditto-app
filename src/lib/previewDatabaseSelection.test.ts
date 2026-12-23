import { describe, expect, it } from "vitest"
import {
  describeDatabaseMode,
  ignoredDatabaseMarkerNote,
  isTesterDatabaseScope,
  parseBackendSelection,
} from "../../scripts/preview-backend"

describe("removed database title markers", () => {
  it.each([
    "[db:full]",
    "[database:full]",
    "[DATABASE: Full]",
    "[db=full]",
    "[db:full] [db:full]",
    "[db:full",
    "[db:everything]",
  ])("ignores %s without changing backend selection", (marker) => {
    expect(ignoredDatabaseMarkerNote(marker)).toMatch(
      /ignored.*synthetic tester data/
    )
    expect(parseBackendSelection(marker)).toEqual({
      kind: "alias",
      value: "prod",
    })
    expect(parseBackendSelection(`[backend:feature/test] ${marker}`)).toEqual({
      kind: "branch",
      value: "feature/test",
    })
  })
  it("does not claim a marker was ignored when none exists", () => {
    expect(ignoredDatabaseMarkerNote("fix: preview")).toBeNull()
  })
  it("describes trimmed databases and a leftover full clone without offering an opt-in", () => {
    expect(describeDatabaseMode("full")).toMatch(
      /predates the DITTO-2772 trim.*only a redeploy under the tester-only coordinator/
    )
    expect(describeDatabaseMode("trimmed")).toMatch(/allowlisted testers/)
    expect(describeDatabaseMode("trimmed")).not.toContain("[db:full]")
    // Named previews share this text, so it must not name the QA lane.
    expect(describeDatabaseMode("full")).not.toMatch(/QA lane/)
    expect(ignoredDatabaseMarkerNote("[db:full]")).not.toMatch(/remain full/)
  })
})

describe("isolated preview database provenance", () => {
  it("rejects imported and unknown databases even for shared links", () => {
    for (const scope of ["trimmed", "full", undefined, null, "unknown"]) {
      expect(isTesterDatabaseScope(scope)).toBe(false)
    }
    expect(isTesterDatabaseScope("synthetic")).toBe(true)
  })
})

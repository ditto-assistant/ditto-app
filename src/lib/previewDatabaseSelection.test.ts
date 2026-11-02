import { describe, expect, it } from "vitest"
import {
  describeDatabaseMode,
  ignoredDatabaseMarkerNote,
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
      /ignored.*migration rehearsal/
    )
    expect(parseBackendSelection(marker)).toEqual({
      kind: "alias",
      value: "qa",
      implicit: true,
    })
    expect(parseBackendSelection(`[backend:feature/test] ${marker}`)).toEqual({
      kind: "branch",
      value: "feature/test",
    })
  })
  it("does not claim a marker was ignored when none exists", () => {
    expect(ignoredDatabaseMarkerNote("fix: preview")).toBeNull()
  })
  it("describes trimmed previews and full compatibility lanes without offering an opt-in", () => {
    expect(describeDatabaseMode("full")).toMatch(/compatibility lane only/)
    expect(describeDatabaseMode("trimmed")).toMatch(/migration rehearsal/)
    expect(describeDatabaseMode("trimmed")).not.toContain("[db:full]")
  })
})

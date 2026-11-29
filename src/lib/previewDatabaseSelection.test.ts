import { describe, expect, it } from "vitest"
import {
  describeDatabaseMode,
  ignoredDatabaseMarkerNote,
  laneDatabaseMode,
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
  it("describes trimmed databases and a leftover full clone without offering an opt-in", () => {
    expect(describeDatabaseMode("full")).toMatch(
      /predates the DITTO-2772 trim.*only a redeploy under the tester-only coordinator/
    )
    expect(describeDatabaseMode("trimmed")).toMatch(/migration rehearsal/)
    expect(describeDatabaseMode("trimmed")).not.toContain("[db:full]")
    // Named previews share this text, so it must not name the QA lane.
    expect(describeDatabaseMode("full")).not.toMatch(/QA lane/)
    expect(ignoredDatabaseMarkerNote("[db:full]")).not.toMatch(/remain full/)
  })
})

// DITTO-2772: the QA lane is trimmed like every preview, but a lane deployed
// before that still holds a full clone, so its scope is read, never assumed.
describe("QA lane database provenance", () => {
  it("reports the scope the lane's last deploy recorded", () => {
    const requests: Record<string, unknown>[] = []
    const status = (request: Record<string, unknown>) => {
      requests.push(request)
      return { status: "ready", database_scope: "trimmed" }
    }
    expect(laneDatabaseMode(1, status)).toBe("trimmed")
    expect(requests).toEqual([{ action: "status", lane: 1 }])
    expect(
      laneDatabaseMode(1, () => ({ status: "ready", database_scope: "full" }))
    ).toBe("full")
  })

  it.each([
    ["no scope recorded", () => ({ status: "ready" })],
    ["absent lane", () => ({ status: "absent" })],
    [
      "a starting candidate",
      () => ({ status: "starting", database_scope: "trimmed" }),
    ],
    ["a non-string scope", () => ({ status: "ready", database_scope: 1 })],
    [
      "text that is not a scope",
      () => ({ status: "ready", database_scope: "<b>trimmed</b>" }),
    ],
    [
      "an unreachable coordinator",
      () => {
        throw new Error("Preview host operation failed")
      },
    ],
  ])("is unknown, not a guess, for %s", (_name, status) => {
    expect(laneDatabaseMode(1, status)).toBe("unknown")
  })
})

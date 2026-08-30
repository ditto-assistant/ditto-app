import { describe, expect, it } from "vitest"
import { searchHistoryAge } from "@/components/v2/V2SearchHistorySidebar"
import { searchHistoryCardOutput } from "@/api/searchHistory"

const NOW = Date.parse("2026-08-29T18:00:00.000Z")

describe("searchHistoryAge", () => {
  it("compresses each unit into a scannable label", () => {
    expect(searchHistoryAge("2026-08-29T17:59:30.000Z", NOW)).toBe("now")
    expect(searchHistoryAge("2026-08-29T17:30:00.000Z", NOW)).toBe("30m")
    expect(searchHistoryAge("2026-08-29T13:00:00.000Z", NOW)).toBe("5h")
    expect(searchHistoryAge("2026-08-27T18:00:00.000Z", NOW)).toBe("2d")
    expect(searchHistoryAge("2026-08-08T18:00:00.000Z", NOW)).toBe("3w")
  })

  // A row with an unparseable timestamp must still render its query rather than
  // showing "NaN" next to it.
  it("renders nothing for an unparseable timestamp", () => {
    expect(searchHistoryAge("not a date", NOW)).toBe("")
  })
})

describe("searchHistoryCardOutput", () => {
  // Every Gen UI consumer takes the raw tool-output STRING; the API returns the
  // stored JSONB as an object. Restoring goes through the same renderer as a
  // live card, so the round trip has to end in a string.
  it("re-serializes a stored card for the renderer", () => {
    const output = searchHistoryCardOutput({
      id: "1",
      query: "q",
      uiId: "call_x",
      kgId: "",
      createdAt: NOW.toString(),
      card: { kind: "gen_ui", uiId: "call_x" },
    })
    expect(output).not.toBeNull()
    expect(JSON.parse(output!)).toMatchObject({ kind: "gen_ui" })
  })

  // A row whose card did not survive the round trip must be skippable, not
  // rendered as an empty panel.
  it("returns null when there is no card", () => {
    expect(
      searchHistoryCardOutput({
        id: "1",
        query: "q",
        uiId: "",
        kgId: "",
        createdAt: NOW.toString(),
        card: null,
      })
    ).toBeNull()
  })
})

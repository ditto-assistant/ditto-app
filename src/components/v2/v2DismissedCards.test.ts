import { afterEach, describe, expect, it } from "vitest"
import {
  clearDismissedCardIDs,
  loadDismissedCardIDs,
  saveDismissedCardIDs,
} from "./v2DismissedCards"

afterEach(() => {
  clearDismissedCardIDs("user-a")
  clearDismissedCardIDs("user-b")
})

describe("v2DismissedCards", () => {
  // The actual bug: cards are re-derived from history, so a dismissal that is
  // not recorded means the card returns on refresh.
  it("round-trips dismissed ids across a reload", () => {
    saveDismissedCardIDs("user-a", new Set(["msg1:call1:gen_ui"]))
    expect(loadDismissedCardIDs("user-a")).toEqual(
      new Set(["msg1:call1:gen_ui"])
    )
  })

  // A shared device must not carry one account's dismissals into another's.
  it("scopes dismissals per user", () => {
    saveDismissedCardIDs("user-a", new Set(["card-a"]))
    expect(loadDismissedCardIDs("user-b").size).toBe(0)
  })

  it("returns an empty set for a signed-out user rather than throwing", () => {
    expect(loadDismissedCardIDs("").size).toBe(0)
    // Writing without a user must be a no-op, not a crash or a shared bucket.
    saveDismissedCardIDs("", new Set(["card-a"]))
    expect(loadDismissedCardIDs("").size).toBe(0)
  })

  it("caps growth, keeping the most recent ids", () => {
    const many = new Set(
      Array.from({ length: 600 }, (_, index) => `card-${index}`)
    )
    saveDismissedCardIDs("user-a", many)

    const loaded = loadDismissedCardIDs("user-a")
    expect(loaded.size).toBe(500)
    // Newest survive; oldest fall off.
    expect(loaded.has("card-599")).toBe(true)
    expect(loaded.has("card-0")).toBe(false)
  })

  // Corrupt storage should degrade to "nothing dismissed", never crash the
  // drawer on boot.
  it("survives malformed stored data", () => {
    localStorage.setItem("ditto:v2:dismissed-cards:user-a", "{not json")
    expect(loadDismissedCardIDs("user-a").size).toBe(0)

    localStorage.setItem("ditto:v2:dismissed-cards:user-a", '{"a":1}')
    expect(loadDismissedCardIDs("user-a").size).toBe(0)

    localStorage.setItem("ditto:v2:dismissed-cards:user-a", '["ok", 5, null]')
    expect(loadDismissedCardIDs("user-a")).toEqual(new Set(["ok"]))
  })
})

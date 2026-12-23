import { describe, expect, it } from "vitest"
import { teleportSessionGraphAlias } from "./teleport"

describe("teleportSessionGraphAlias", () => {
  it("prefers the explicit graph alias", () => {
    expect(
      teleportSessionGraphAlias({
        graphAlias: "omniaura/ditto",
        threadUrl: "https://app.heyditto.ai/chat/t?graph=main",
      })
    ).toBe("omniaura/ditto")
  })

  it("falls back to the thread URL from older backends", () => {
    expect(
      teleportSessionGraphAlias({
        graphAlias: "",
        threadUrl: "https://app.heyditto.ai/chat/t?graph=omniaura%2Fditto",
      })
    ).toBe("omniaura/ditto")
  })

  it("reports unknown when neither is usable", () => {
    expect(teleportSessionGraphAlias({ graphAlias: "", threadUrl: "" })).toBe(
      ""
    )
  })
})

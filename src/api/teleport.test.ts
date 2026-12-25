import { describe, expect, it } from "vitest"
import { teleportSessionGraphAlias, teleportTargetLabel } from "./teleport"

describe("teleportTargetLabel", () => {
  it("uses Ditto's names for its own stores, not the vendor label", () => {
    expect(
      teleportTargetLabel({ target: "ditto-primary", label: "Ditto (hippius)" })
    ).toBe("Ditto storage")
    expect(
      teleportTargetLabel({
        target: "ditto-secondary",
        label: "Ditto (backblaze)",
      })
    ).toBe("Ditto backup")
  })

  it("keeps the API label for other targets", () => {
    expect(teleportTargetLabel({ target: "user:b1", label: "My R2" })).toBe(
      "My R2"
    )
    expect(teleportTargetLabel({ target: "user:b1", label: "" })).toBe(
      "Your bucket b1"
    )
  })
})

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

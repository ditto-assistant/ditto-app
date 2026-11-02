import { describe, expect, it } from "vitest"
import { planTierDisplayName, planTierPresentationText } from "./planTierNames"

describe("planTierDisplayName", () => {
  it("maps the three paid tier contracts to their current display names", () => {
    expect(planTierDisplayName(1)).toBe("Flex")
    expect(planTierDisplayName(2)).toBe("Plus")
    expect(planTierDisplayName(3)).toBe("Pro")
  })

  it("preserves backend presentation for an unknown future tier", () => {
    expect(planTierDisplayName(4, "Enterprise")).toBe("Enterprise")
    expect(planTierDisplayName(4)).toBe("Tier 4")
  })

  it("keeps the free tier distinct from the three paid plans", () => {
    expect(planTierDisplayName(0)).toBe("Free")
    expect(planTierDisplayName(0, "Legacy free tier")).toBe("Free")
  })

  it("rebrands legacy plan names in provider presentation copy", () => {
    expect(planTierPresentationText(1, "Spark Ditto monthly access")).toBe(
      "Flex monthly access"
    )
    expect(planTierPresentationText(2, "Strong plan benefits")).toBe(
      "Plus plan benefits"
    )
    expect(planTierPresentationText(3, "Hero Ditto annual access")).toBe(
      "Pro annual access"
    )
  })

  it("does not rewrite ordinary words or descriptive prose", () => {
    expect(planTierPresentationText(1, "Sparkling collaboration")).toBe(
      "Sparkling collaboration"
    )
    expect(planTierPresentationText(2, "Strongly encrypted")).toBe(
      "Strongly encrypted"
    )
    expect(planTierPresentationText(3, "Heroic reliability")).toBe(
      "Heroic reliability"
    )
    expect(planTierPresentationText(2, "Strong security")).toBe(
      "Strong security"
    )
  })
})

import { render } from "@solidjs/testing-library"
import { describe, expect, it } from "vitest"
import V2PaperAvatar, {
  PAPER_TINTS,
  paperLookFor,
  storedPaperLook,
} from "./V2PaperAvatar"

describe("V2PaperAvatar", () => {
  it("gives each bot a stable look derived from its id", () => {
    expect(paperLookFor("ops")).toEqual(paperLookFor("ops"))
    const looks = new Set(
      [
        "ops",
        "research",
        "coding",
        "planning",
        "launch",
        "work",
        "scratch",
      ].map((id) => JSON.stringify(paperLookFor(id)))
    )
    expect(looks.size).toBeGreaterThan(4)
  })

  it("keeps every derived look within the family", () => {
    for (let i = 0; i < 200; i++) {
      const look = paperLookFor(`agent-${i}`)
      expect(look.body).toBeLessThan(7)
      expect(look.tint).toBeLessThan(PAPER_TINTS.length)
      expect(look.eyewear).toBeLessThan(4)
      expect(look.headwear).toBeLessThan(7)
      expect(look.extra).toBeLessThan(4)
    }
  })

  it("lets a persisted look override the derived one and ignores junk", () => {
    expect(storedPaperLook({ body: 2, tint: 4, eyewear: "x" })).toEqual({
      body: 2,
      tint: 4,
      eyewear: undefined,
      headwear: undefined,
      extra: undefined,
    })
    expect(storedPaperLook("nope")).toEqual({})
    const { container } = render(() => (
      <V2PaperAvatar id="ops" size={36} look={{ body: 2, tint: 4 }} />
    ))
    const svg = container.querySelector("svg")!
    expect(svg).toHaveAttribute("data-body", "2")
    expect(svg).toHaveAttribute("data-tint", "carbon")
    expect(svg).toHaveAttribute("aria-hidden", "true")
  })
})

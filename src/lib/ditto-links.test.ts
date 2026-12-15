import { describe, expect, it } from "vitest"
import { parseDittoLink, parseDittoLinkInCode } from "@/lib/ditto-links"

describe("parseDittoLink", () => {
  it("reads a Ditto link written with a web scheme in front (FB-148)", () => {
    for (const href of [
      "https://ditto://artifact/main/trip-plan",
      "http://ditto://artifact/main/trip-plan",
      "HTTPS://ditto://artifact/main/trip-plan",
    ]) {
      expect(parseDittoLink(href)).toEqual({
        kind: "artifact",
        id: "trip-plan",
        agentId: "main",
      })
    }
  })

  it("leaves ordinary web links alone", () => {
    expect(parseDittoLink("https://heyditto.ai/artifact/main/x")).toBeNull()
    expect(parseDittoLink("https://ditto.example/artifact/x")).toBeNull()
  })
})

describe("parseDittoLinkInCode", () => {
  it("reads a whole markdown link or bare URI in code", () => {
    expect(
      parseDittoLinkInCode("[Trip plan](ditto://artifact/main/trip-plan)")
    ).toEqual({
      link: { kind: "artifact", id: "trip-plan", agentId: "main" },
      label: "Trip plan",
    })
    expect(parseDittoLinkInCode(" ditto://memory/pair-1 ")).toEqual({
      link: { kind: "memory", id: "pair-1" },
    })
    expect(
      parseDittoLinkInCode("https://ditto://artifact/main/trip-plan")
    ).toEqual({
      link: { kind: "artifact", id: "trip-plan", agentId: "main" },
    })
    expect(
      parseDittoLinkInCode("[Plan](<ditto://artifact/main/trip-plan>)")?.label
    ).toBe("Plan")
  })

  it("ignores code that is more than a link, or a placeholder format", () => {
    expect(parseDittoLinkInCode("ditto://artifact/{agentID}/{id}")).toBeNull()
    expect(parseDittoLinkInCode("open ditto://artifact/main/x")).toBeNull()
    expect(parseDittoLinkInCode("[a](https://heyditto.ai)")).toBeNull()
    expect(parseDittoLinkInCode("ditto://unknown/x")).toBeNull()
    expect(parseDittoLinkInCode("const x = 1")).toBeNull()
  })
})

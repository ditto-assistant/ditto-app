import { describe, expect, it } from "vitest"
import { homeTurnCardRecord } from "./homeTurnCard"

describe("homeTurnCardRecord", () => {
  it("parses valid historical home_panels cards with defaults and optional body", () => {
    const parsed = homeTurnCardRecord(
      JSON.stringify({
        kind: "home_panels",
        data: {
          plan: {
            message: "Summary",
            panels: [
              { id: "brief-1", title: "Today", body: "All clear." },
              { id: "live-1", title: "Live metric", layout: "table" },
            ],
          },
        },
      })
    )
    expect(parsed).toEqual({
      plan: {
        message: "Summary",
        panels: [
          {
            id: "brief-1",
            title: "Today",
            layout: "brief",
            body: "All clear.",
          },
          { id: "live-1", title: "Live metric", layout: "table" },
        ],
      },
    })
  })

  it("rejects oversized fields and panel arrays", () => {
    const oversizedMessage = JSON.stringify({
      kind: "home_panels",
      data: { plan: { message: "a".repeat(2001), panels: [] } },
    })
    expect(homeTurnCardRecord(oversizedMessage)).toBeNull()

    const oversizedBody = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          panels: [{ id: "p1", title: "T", body: "b".repeat(2001) }],
        },
      },
    })
    expect(homeTurnCardRecord(oversizedBody)).toBeNull()

    const oversizedId = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          panels: [{ id: "i".repeat(81), title: "T" }],
        },
      },
    })
    expect(homeTurnCardRecord(oversizedId)).toBeNull()

    const tooManyPanels = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          panels: Array.from({ length: 7 }, (_, i) => ({
            id: `p-${i}`,
            title: `Card ${i}`,
          })),
        },
      },
    })
    expect(homeTurnCardRecord(tooManyPanels)).toBeNull()
  })
})

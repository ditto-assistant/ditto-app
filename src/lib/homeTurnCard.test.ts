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
          message: "Summary",
          panels: [{ id: "p1", title: "T", body: "b".repeat(2001) }],
        },
      },
    })
    expect(homeTurnCardRecord(oversizedBody)).toBeNull()

    const oversizedId = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          message: "Summary",
          panels: [{ id: "i".repeat(81), title: "T" }],
        },
      },
    })
    expect(homeTurnCardRecord(oversizedId)).toBeNull()

    const tooManyPanels = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          message: "Summary",
          panels: Array.from({ length: 7 }, (_, i) => ({
            id: `p-${i}`,
            title: `Card ${i}`,
          })),
        },
      },
    })
    expect(homeTurnCardRecord(tooManyPanels)).toBeNull()
  })

  it("rejects blank titles, blank messages, and duplicate panel IDs", () => {
    const blankMessage = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          message: "   ",
          panels: [{ id: "p1", title: "Today", body: "All clear." }],
        },
      },
    })
    expect(homeTurnCardRecord(blankMessage)).toBeNull()

    const blankTitle = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          message: "Summary",
          panels: [{ id: "p1", title: "  \t ", body: "All clear." }],
        },
      },
    })
    expect(homeTurnCardRecord(blankTitle)).toBeNull()

    const duplicatePanelIds = JSON.stringify({
      kind: "home_panels",
      data: {
        plan: {
          message: "Summary",
          panels: [
            { id: "dup", title: "First", body: "One" },
            { id: "dup", title: "Second", body: "Two" },
          ],
        },
      },
    })
    expect(homeTurnCardRecord(duplicatePanelIds)).toBeNull()
  })
})

import { describe, expect, it } from "vitest"
import {
  findDropSlotIndex,
  previewReorderedEntries,
  type SlotRect,
} from "./chatAppsDrag"

describe("chatAppsDrag", () => {
  const rowRects: SlotRect[] = [
    { left: 0, top: 0, right: 40, bottom: 40 },
    { left: 48, top: 0, right: 88, bottom: 40 },
    { left: 96, top: 0, right: 136, bottom: 40 },
    { left: 0, top: 48, right: 40, bottom: 88 },
    { left: 48, top: 48, right: 88, bottom: 88 },
  ]

  it("resolves exact slot hits and nearest-center hits across grid gaps", () => {
    expect(findDropSlotIndex(rowRects, 20, 20, 0)).toBe(0)
    expect(findDropSlotIndex(rowRects, 110, 15, 0)).toBe(2)
    expect(findDropSlotIndex(rowRects, 60, 70, 0)).toBe(4)

    // In the 8px gap between slot 0 (right=40) and slot 1 (left=48):
    expect(findDropSlotIndex(rowRects, 42, 20, 2)).toBe(0)
    expect(findDropSlotIndex(rowRects, 46, 20, 2)).toBe(1)

    // Slightly outside the grid within padding snaps to nearest edge slot:
    expect(findDropSlotIndex(rowRects, 150, 20, 0)).toBe(2)

    // Far outside the grid retains the fallback index:
    expect(findDropSlotIndex(rowRects, 500, 500, 3)).toBe(3)
  })

  it("returns -1 when rects have no measurable geometry", () => {
    const emptyRects: SlotRect[] = [
      { left: 0, top: 0, right: 0, bottom: 0 },
      { left: 0, top: 0, right: 0, bottom: 0 },
    ]
    expect(findDropSlotIndex(emptyRects, 10, 10, 0)).toBe(-1)
  })

  it("previews live reordered entries without mutating the source array", () => {
    const items = [{ key: "a" }, { key: "b" }, { key: "c" }, { key: "d" }]
    expect(previewReorderedEntries(items, null, 2).map((i) => i.key)).toEqual([
      "a",
      "b",
      "c",
      "d",
    ])
    expect(previewReorderedEntries(items, "d", 1).map((i) => i.key)).toEqual([
      "a",
      "d",
      "b",
      "c",
    ])
    expect(previewReorderedEntries(items, "a", 99).map((i) => i.key)).toEqual([
      "b",
      "c",
      "d",
      "a",
    ])
    expect(items.map((i) => i.key)).toEqual(["a", "b", "c", "d"])
  })
})

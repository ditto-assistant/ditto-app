import { describe, expect, it } from "vitest"
import {
  computeMentionPopoverPosition,
  rectsOverlap,
} from "@/lib/chat/mentionPopoverPosition"

const rect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
  width,
  height,
})

describe("computeMentionPopoverPosition", () => {
  it("places the popover above the composer card with clear separation from input and Tab/Esc hint chips", () => {
    const composerRect = rect(120, 620, 640, 96)
    const rowRect = rect(164, 660, 520, 44)
    const inputRect = rect(164, 660, 520, 44)
    const tabChip = rect(310, 668, 34, 18)
    const escChip = rect(350, 668, 32, 18)
    const attachmentTray = rect(132, 626, 616, 28)

    const pos = computeMentionPopoverPosition({
      rowRect,
      composerRect,
      inputRect,
      hintRects: [tabChip, escChip, attachmentTray],
      viewportWidth: 1280,
      viewportHeight: 800,
      safeTop: 56,
    })

    expect(pos.placement).toBe("above")
    expect(pos.maxHeightPx).toBe(320)
    // Horizontally aligned to full composer card, not squeezed into compact pill column 2
    expect(pos.widthPx).toBe(640)
    expect(pos.leftPx).toBe(-44)
    // Popover clears the composer top by 8px and never overlaps input, hints, or tray
    expect(pos.popoverRect.bottom).toBe(612)
    expect(rectsOverlap(pos.popoverRect, composerRect)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, inputRect)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, tabChip)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, escChip)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, attachmentTray)).toBe(false)
  })

  it("flips below the composer when space above is too tight (e.g. top-positioned Home composer)", () => {
    const composerRect = rect(120, 80, 640, 88)
    const rowRect = rect(132, 92, 616, 44)
    const inputRect = rect(132, 92, 616, 44)
    const tabChip = rect(240, 102, 34, 18)
    const escChip = rect(280, 102, 32, 18)

    const pos = computeMentionPopoverPosition({
      rowRect,
      composerRect,
      inputRect,
      hintRects: [tabChip, escChip],
      viewportWidth: 1280,
      viewportHeight: 800,
      safeTop: 56,
    })

    expect(pos.placement).toBe("below")
    expect(pos.topPx).toBeDefined()
    expect(pos.popoverRect.top).toBe(176)
    expect(rectsOverlap(pos.popoverRect, composerRect)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, inputRect)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, tabChip)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, escChip)).toBe(false)
  })

  it("clears hint chips positioned above or below the composer card", () => {
    const composerRect = rect(100, 500, 500, 60)
    const rowRect = rect(100, 500, 500, 60)
    const floatingHintAbove = rect(120, 468, 140, 24)

    const pos = computeMentionPopoverPosition({
      rowRect,
      composerRect,
      inputRect: rowRect,
      hintRects: [floatingHintAbove],
      viewportWidth: 1024,
      viewportHeight: 768,
      safeTop: 56,
    })

    expect(pos.placement).toBe("above")
    expect(pos.popoverRect.bottom).toBeLessThanOrEqual(
      floatingHintAbove.top - 8
    )
    expect(rectsOverlap(pos.popoverRect, floatingHintAbove)).toBe(false)
    expect(rectsOverlap(pos.popoverRect, rowRect)).toBe(false)
  })

  it("clamps maxHeight to available viewport room so the popover never overflows off-screen", () => {
    const composerRect = rect(40, 260, 500, 80)
    const rowRect = rect(40, 260, 500, 80)

    const pos = computeMentionPopoverPosition({
      rowRect,
      composerRect,
      inputRect: rowRect,
      viewportWidth: 800,
      viewportHeight: 420,
      safeTop: 60,
    })

    // spaceAbove = 260 - 60 - 8 = 192px (>= 160 preferred threshold)
    expect(pos.placement).toBe("above")
    expect(pos.maxHeightPx).toBe(192)
    expect(pos.popoverRect.top).toBeGreaterThanOrEqual(60)
    expect(rectsOverlap(pos.popoverRect, composerRect)).toBe(false)
  })
})

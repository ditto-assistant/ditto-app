import { describe, expect, it } from "vitest"

import { computeMentionPopoverPosition } from "./mentionPopoverPosition"

describe("computeMentionPopoverPosition", () => {
  it("anchors above the full composer and clears Tab/Esc hint chips", () => {
    const pos = computeMentionPopoverPosition({
      rowRect: {
        top: 660,
        bottom: 704,
        left: 164,
        right: 684,
        width: 520,
        height: 44,
      },
      composerRect: {
        top: 620,
        bottom: 716,
        left: 120,
        right: 760,
        width: 640,
        height: 96,
      },
      inputRect: {
        top: 660,
        bottom: 704,
        left: 164,
        right: 684,
        width: 520,
        height: 44,
      },
      hintRects: [
        { top: 668, bottom: 686, left: 300, right: 334, width: 34, height: 18 },
      ],
      viewportWidth: 1280,
      viewportHeight: 800,
      safeTop: 64,
    })

    expect(pos.placement).toBe("above")
    expect(pos.leftPx).toBe(-44)
    expect(pos.widthPx).toBe(640)
    expect(pos.bottomPx).toBe(92)
    expect(pos.maxHeightPx).toBe(320)
  })

  it("flips below the composer when space above is too small", () => {
    const pos = computeMentionPopoverPosition({
      rowRect: {
        top: 84,
        bottom: 128,
        left: 132,
        right: 748,
        width: 616,
        height: 44,
      },
      composerRect: {
        top: 72,
        bottom: 160,
        left: 120,
        right: 760,
        width: 640,
        height: 88,
      },
      viewportWidth: 1280,
      viewportHeight: 800,
      safeTop: 64,
    })

    expect(pos.placement).toBe("below")
    expect(pos.topPx).toBe(84)
    expect(pos.maxHeightPx).toBe(320)
  })

  it("clamps width and horizontal offset inside narrow viewports", () => {
    const pos = computeMentionPopoverPosition({
      rowRect: {
        top: 500,
        bottom: 544,
        left: 30,
        right: 330,
        width: 300,
        height: 44,
      },
      composerRect: {
        top: 492,
        bottom: 552,
        left: 8,
        right: 352,
        width: 344,
        height: 60,
      },
      viewportWidth: 360,
      viewportHeight: 740,
    })

    expect(pos.widthPx).toBeLessThanOrEqual(336)
    expect(pos.leftPx).toBeGreaterThanOrEqual(-18)
  })
})

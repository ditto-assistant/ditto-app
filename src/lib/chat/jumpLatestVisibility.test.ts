import { describe, expect, it } from "vitest"
import { AT_LATEST_TOLERANCE_PX } from "./scrollController"
import {
  JUMP_LATEST_SHOW_MIN_PX,
  JUMP_LATEST_STREAMING_SHOW_MIN_PX,
  jumpLatestShowThresholdPx,
  nextJumpToLatestVisible,
} from "./jumpLatestVisibility"

describe("nextJumpToLatestVisible", () => {
  it("keeps the pill hidden for small offsets while streaming to prevent flicker", () => {
    // 40px exceeds AT_LATEST_TOLERANCE_PX (24px) but is well below the streaming threshold.
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: false,
        fromLatest: 40,
        maxScroll: 1200,
        clientHeight: 600,
        isStreaming: true,
      })
    ).toBe(false)

    // Fluctuations between 20px and 90px while streaming never flicker the pill.
    let visible = false
    for (const offset of [20, 32, 22, 48, 28, 90, 35]) {
      visible = nextJumpToLatestVisible({
        currentlyVisible: visible,
        fromLatest: offset,
        maxScroll: 1200,
        clientHeight: 600,
        isStreaming: true,
      })
      expect(visible).toBe(false)
    }
  })

  it("shows once past the threshold and holds via hysteresis until back at the live edge", () => {
    const threshold = jumpLatestShowThresholdPx(600, true)
    expect(threshold).toBe(JUMP_LATEST_STREAMING_SHOW_MIN_PX)

    // Crosses show threshold -> becomes visible.
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: false,
        fromLatest: threshold,
        maxScroll: 1200,
        clientHeight: 600,
        isStreaming: true,
      })
    ).toBe(true)

    // Bouncing back into the hysteresis deadband (between 24px and 160px) stays visible.
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: true,
        fromLatest: 64,
        maxScroll: 1200,
        clientHeight: 600,
        isStreaming: true,
      })
    ).toBe(true)

    // Returning within AT_LATEST_TOLERANCE_PX hides the pill cleanly.
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: true,
        fromLatest: AT_LATEST_TOLERANCE_PX,
        maxScroll: 1200,
        clientHeight: 600,
        isStreaming: true,
      })
    ).toBe(false)
  })

  it("uses the idle threshold when not streaming and hides when non-scrollable", () => {
    expect(jumpLatestShowThresholdPx(500, false)).toBe(JUMP_LATEST_SHOW_MIN_PX)
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: false,
        fromLatest: 119,
        maxScroll: 800,
        clientHeight: 500,
        isStreaming: false,
      })
    ).toBe(false)
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: false,
        fromLatest: 120,
        maxScroll: 800,
        clientHeight: 500,
        isStreaming: false,
      })
    ).toBe(true)
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: true,
        fromLatest: 200,
        maxScroll: 0,
        clientHeight: 500,
        isStreaming: false,
      })
    ).toBe(false)
  })

  it("clamps the show threshold to maxScroll on short scrollable feeds", () => {
    // Streaming threshold for an 800px viewport is 200px, but maxScroll is 150px.
    // Reaching the top of the short feed must still reveal the pill.
    expect(
      nextJumpToLatestVisible({
        currentlyVisible: false,
        fromLatest: 150,
        maxScroll: 150,
        clientHeight: 800,
        isStreaming: true,
      })
    ).toBe(true)
  })
})

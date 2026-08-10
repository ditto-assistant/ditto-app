import { describe, expect, it } from "vitest"
import {
  setV2CardAttentionCount,
  showV2Cards,
  showV2Chat,
  toggleV2CardSurface,
  v2CardAttentionCount,
  v2CardSurfaceView,
} from "./v2CardSurfaceState"

describe("v2CardSurfaceState", () => {
  it("switches the stable V2 stage between Chat and Cards", () => {
    setV2CardAttentionCount(3)
    showV2Cards()
    expect(v2CardSurfaceView()).toBe("cards")

    toggleV2CardSurface()
    expect(v2CardSurfaceView()).toBe("chat")

    showV2Chat()
    setV2CardAttentionCount(0)
  })

  it("returns to Chat when the attention queue clears", () => {
    setV2CardAttentionCount(1)
    showV2Cards()
    setV2CardAttentionCount(0)

    expect(v2CardAttentionCount()).toBe(0)
    expect(v2CardSurfaceView()).toBe("chat")
  })
})

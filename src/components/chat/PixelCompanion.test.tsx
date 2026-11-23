import { flush } from "solid-js"
import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it } from "vitest"
import { applyChatEmoteEvent, resetChatEmotes } from "@/lib/chatEmote"
import { PixelCompanion } from "./PixelCompanion"
import { computePixelRenderVals } from "./pixelEngine"

describe("PixelCompanion", () => {
  beforeEach(() => {
    resetChatEmotes()
    flush()
  })

  it("peeks bashfully on an empty unfocused chat and warms up on focus", () => {
    const { unmount } = render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={false}
        hasMessages={false}
      />
    ))
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "bashful"
    )
    unmount()

    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={true}
        draftText=""
        isStreaming={false}
        hasMessages={false}
      />
    ))
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "warm"
    )
  })

  it("reacts live to server chat.emote frames streamed over WebSocket", () => {
    render(() => (
      <PixelCompanion
        graphId=""
        sessionId="main"
        composerFocused={false}
        draftText=""
        isStreaming={true}
        hasMessages={true}
      />
    ))
    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "thinking"
    )

    applyChatEmoteEvent("main", "", {
      mood: "determined",
      phase: "response",
      confidence: 0.91,
    })
    flush()

    expect(screen.getByTestId("pixel-companion")).toHaveAttribute(
      "data-pixel-mood",
      "determined"
    )
  })

  it("computes 3D projected SVG paths for every key mood including focused book/math", () => {
    const focused = computePixelRenderVals({
      mood: "focused",
      yaw: -14,
      pitch: 6,
      size: 112,
      uid: "test-px",
      animPhaseSeconds: 1.2,
    })
    expect(focused.bookOn).toBe(true)
    expect(focused.mathBits.length).toBeGreaterThan(0)
    expect(focused.gridFront.length).toBeGreaterThan(0)

    const cool = computePixelRenderVals({
      mood: "cool",
      yaw: 0,
      pitch: 0,
      size: 112,
      uid: "test-px2",
      animPhaseSeconds: 0.5,
    })
    expect(cool.fxFace.length).toBeGreaterThan(0)
  })
})

/** @vitest-environment jsdom */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  captureMessageHeightFreezes,
  clearMessageHeightFreezes,
  expandFrozenMessage,
  finalizeMessageHeightFreezes,
  getMessageHeightFreeze,
} from "./message-height-preservation"

function mockPairHeight(element: HTMLElement, height: number) {
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    bottom: height,
    right: 0,
    width: 400,
    height,
    toJSON: () => ({}),
  } as DOMRect)
}

describe("message-height-preservation", () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div class="messages-scroll-view">
        <div class="message-pair" data-message-id="msg-1">
          <div class="message-body">Short message</div>
        </div>
        <div class="message-pair" data-message-id="msg-2">
          <div class="message-body">Tall message</div>
        </div>
        <div class="message-pair" data-message-id="msg-stream" data-streaming="true">
          <div>Streaming</div>
        </div>
      </div>
    `

    mockPairHeight(
      document.querySelector('[data-message-id="msg-1"]') as HTMLElement,
      120
    )
    mockPairHeight(
      document.querySelector('[data-message-id="msg-2"]') as HTMLElement,
      200
    )
    mockPairHeight(
      document.querySelector('[data-message-id="msg-stream"]') as HTMLElement,
      80
    )

    clearMessageHeightFreezes()
  })

  afterEach(() => {
    clearMessageHeightFreezes()
    document.body.innerHTML = ""
  })

  it("captures heights for non-streaming message pairs", () => {
    captureMessageHeightFreezes(".messages-scroll-view")

    expect(getMessageHeightFreeze("msg-1")?.height).toBe(120)
    expect(getMessageHeightFreeze("msg-2")?.height).toBe(200)
    expect(getMessageHeightFreeze("msg-stream")).toBeUndefined()
  })

  it("marks overflow when reflowed content exceeds the captured height", () => {
    captureMessageHeightFreezes(".messages-scroll-view")

    const pair = document.querySelector<HTMLElement>(
      '[data-message-id="msg-2"]'
    )!
    pair.style.maxHeight = "200px"
    pair.style.overflow = "hidden"
    Object.defineProperty(pair, "scrollHeight", {
      configurable: true,
      value: 320,
    })

    finalizeMessageHeightFreezes(".messages-scroll-view")

    expect(getMessageHeightFreeze("msg-2")?.overflow).toBe(true)
  })

  it("drops freezes that no longer overflow after reflow", () => {
    captureMessageHeightFreezes(".messages-scroll-view")

    const pair = document.querySelector<HTMLElement>(
      '[data-message-id="msg-1"]'
    )!
    pair.style.maxHeight = "120px"
    pair.style.overflow = "hidden"
    Object.defineProperty(pair, "scrollHeight", {
      configurable: true,
      value: 80,
    })

    finalizeMessageHeightFreezes(".messages-scroll-view")

    expect(getMessageHeightFreeze("msg-1")).toBeUndefined()
  })

  it("clears a freeze when the user expands a clipped message", () => {
    captureMessageHeightFreezes(".messages-scroll-view")

    const pair = document.querySelector<HTMLElement>(
      '[data-message-id="msg-2"]'
    )!
    pair.style.maxHeight = "200px"
    pair.style.overflow = "hidden"
    Object.defineProperty(pair, "scrollHeight", {
      configurable: true,
      value: 320,
    })
    finalizeMessageHeightFreezes(".messages-scroll-view")

    expandFrozenMessage("msg-2")

    expect(getMessageHeightFreeze("msg-2")).toBeUndefined()
  })
})

import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import ActivitySummary from "./ActivitySummary"

const scrollMocks = vi.hoisted(() => ({
  capture: vi.fn(() => ({ scrollTop: 120 })),
  restore: vi.fn(),
}))

vi.mock("@/lib/chat-scroll", () => ({
  captureChatScrollState: scrollMocks.capture,
  restoreReaderScrollAfterLayout: scrollMocks.restore,
}))

describe("ActivitySummary", () => {
  it("uses one full-row disclosure target and restores the reader anchor", () => {
    const onOpenChange = vi.fn()
    render(() => (
      <ActivitySummary
        open={false}
        onOpenChange={onOpenChange}
        title="Voice session summary"
        metadata="Session complete"
      >
        <p>Summary content</p>
      </ActivitySummary>
    ))

    const trigger = screen.getByRole("button", {
      name: /Voice session summary.*Session complete/,
    })
    expect(trigger).toHaveClass("activity-summary-trigger")
    expect(trigger).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(trigger)
    expect(scrollMocks.capture).toHaveBeenCalledOnce()
    expect(onOpenChange).toHaveBeenCalledWith(true)
    expect(scrollMocks.restore).toHaveBeenCalledWith(
      { scrollTop: 120 },
      { frames: 2 }
    )
  })
})

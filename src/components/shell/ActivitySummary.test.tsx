import { fireEvent, render, screen } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"
import ActivitySummary from "./ActivitySummary"

describe("ActivitySummary", () => {
  it("uses one full-row disclosure target", () => {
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
    expect(onOpenChange).toHaveBeenCalledWith(true)
  })
})

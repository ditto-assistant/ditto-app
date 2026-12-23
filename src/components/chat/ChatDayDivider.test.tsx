import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ChatDayDivider } from "./ChatDayDivider"

afterEach(cleanup)

const daysAgo = (days: number) => {
  const at = new Date()
  at.setHours(12, 0, 0, 0)
  at.setDate(at.getDate() - days)
  return at
}

describe("ChatDayDivider", () => {
  it("names the day relative to now", () => {
    render(() => <ChatDayDivider at={daysAgo(1)} />)

    const divider = screen.getByRole("separator")
    expect(divider).toHaveTextContent("Yesterday")
    expect(divider.getAttribute("aria-label")).toBe("Yesterday")
  })

  it("carries the day it opens, for the jump menu to land on", () => {
    const at = daysAgo(40)
    render(() => <ChatDayDivider at={at} />)

    const month = String(at.getMonth() + 1).padStart(2, "0")
    const day = String(at.getDate()).padStart(2, "0")
    expect(screen.getByTestId("chat-day-divider").dataset.chatDay).toBe(
      `${at.getFullYear()}-${month}-${day}`
    )
  })

  it("is not a scroll anchor row", () => {
    render(() => <ChatDayDivider at={new Date()} />)

    // The scroll machinery and the simulator probe anchor on `message-pair`.
    expect(screen.getByTestId("chat-day-divider")).not.toHaveClass(
      "message-pair"
    )
  })

  it("runs one shared clock, and only while a divider is mounted", () => {
    vi.useFakeTimers()
    try {
      const first = render(() => <ChatDayDivider at={new Date()} />)
      const second = render(() => <ChatDayDivider at={daysAgo(1)} />)
      expect(vi.getTimerCount()).toBe(1)

      first.unmount()
      expect(vi.getTimerCount()).toBe(1)
      second.unmount()
      expect(vi.getTimerCount()).toBe(0)

      render(() => <ChatDayDivider at={new Date()} />)
      expect(vi.getTimerCount()).toBe(1)
    } finally {
      cleanup()
      vi.useRealTimers()
    }
  })
})

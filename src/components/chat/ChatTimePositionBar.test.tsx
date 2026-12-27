import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { ChatTimePositionBar } from "./ChatTimePositionBar"

afterEach(() => {
  vi.unstubAllGlobals()
})
it.each(["Enter", " ", "pointer"])(
  "hands focus to the composer only for a keyboard Latest jump (%s)",
  async (key) => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
        unobserve() {}
      }
    )
    const feed = document.createElement("div")
    Object.defineProperties(feed, {
      scrollHeight: { value: 1200 },
      clientHeight: { value: 400 },
    })
    feed.scrollTop = -500
    const row = document.createElement("div")
    row.className = "message-pair"
    row.dataset.messageTime = String(Date.now() - 7_200_000)
    row.getBoundingClientRect = () => new DOMRect(0, 0, 300, 100)
    feed.append(row)
    const jump = vi.fn(() => {
      feed.scrollTop = 0
      fireEvent.scroll(feed)
    })
    render(() => (
      <div>
        {feed}
        <ChatTimePositionBar
          container={() => feed}
          scrollToLatest={jump}
          scrollToOffset={vi.fn()}
        />
        <textarea data-testid="chat-composer-textarea" />
      </div>
    ))
    const composer = screen.getByTestId("chat-composer-textarea")
    const trigger = await screen.findByTestId("chat-time-position-trigger")
    trigger.focus()
    fireEvent.keyDown(trigger, { key: "Enter" })
    const latest = await screen.findByRole("menuitem", { name: "Latest" })
    latest.focus()
    if (key === "pointer")
      fireEvent.pointerUp(latest, { button: 0, pointerType: "mouse" })
    else fireEvent.keyDown(latest, { key })
    expect(jump).toHaveBeenCalledOnce()
    await waitFor(() => expect(trigger.isConnected).toBe(false))
    await waitFor(() =>
      expect(document.activeElement === composer).toBe(key !== "pointer")
    )
  }
)

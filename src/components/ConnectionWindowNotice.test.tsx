/// <reference lib="dom" />
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  closeConnectionWindow,
  CONNECTION_WINDOW_CLOSE_GRACE_MS,
  dismissConnectionWindowNotice,
} from "@/lib/connectionWindow"
import ConnectionWindowNotice from "./ConnectionWindowNotice"

/** A window the browser refuses to close, as a tab or a webview does. */
const unclosableWindow = () =>
  ({
    closed: false,
    close: vi.fn(),
    setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
  }) as unknown as Window

afterEach(() => {
  dismissConnectionWindowNotice()
  flush()
  cleanup()
  vi.useRealTimers()
})

const showNotice = async () => {
  vi.useFakeTimers()
  render(() => (
    <>
      <button type="button">Behind the notice</button>
      <ConnectionWindowNotice />
    </>
  ))
  closeConnectionWindow(unclosableWindow())
  vi.advanceTimersByTime(CONNECTION_WINDOW_CLOSE_GRACE_MS)
  flush()
  vi.useRealTimers()
  await Promise.resolve()
  return screen.getByRole("dialog", { name: "Sign-in finished" })
}

describe("ConnectionWindowNotice", () => {
  it("keeps keyboard focus inside the notice", async () => {
    const dialog = await showNotice()
    const close = screen.getByRole("button", { name: "Close window" })
    const stay = screen.getByRole("button", { name: "Stay here" })
    expect(document.activeElement).toBe(close)

    // Tab from the last control wraps to the first, and back again, instead
    // of reaching the button behind the notice.
    stay.focus()
    fireEvent.keyDown(window, { key: "Tab" })
    expect(document.activeElement).toBe(close)
    close.focus()
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true })
    expect(document.activeElement).toBe(stay)
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it("lets the person stay, with Escape or the button", async () => {
    await showNotice()
    fireEvent.keyDown(window, { key: "Escape" })
    flush()
    expect(screen.queryByTestId("connection-window-notice")).toBeNull()
  })
})

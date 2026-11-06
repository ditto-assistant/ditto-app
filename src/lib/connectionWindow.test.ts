import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  closeConnectionWindow,
  CONNECTION_WINDOW_CLOSE_GRACE_MS,
  connectionWindowNoticeVisible,
  dismissConnectionWindowNotice,
} from "./connectionWindow"

/** A window whose close() the browser either honours or ignores. */
const windowThat = (closes: boolean) => {
  const win = {
    closed: false,
    close: vi.fn(() => {
      if (closes) win.closed = true
    }),
    setTimeout: (handler: () => void, ms: number) => setTimeout(handler, ms),
  }
  return win as unknown as Window & typeof win
}

afterEach(() => {
  dismissConnectionWindowNotice()
  flush()
  vi.useRealTimers()
})

describe("closeConnectionWindow", () => {
  it("closes the window whether or not it still has an opener", () => {
    vi.useFakeTimers()
    const win = windowThat(true)
    closeConnectionWindow(win)
    vi.advanceTimersByTime(CONNECTION_WINDOW_CLOSE_GRACE_MS)
    flush()

    expect(win.close).toHaveBeenCalledTimes(1)
    expect(connectionWindowNoticeVisible()).toBe(false)
  })

  it("tells the person they can close a window the browser kept open", () => {
    vi.useFakeTimers()
    const win = windowThat(false)
    closeConnectionWindow(win)
    expect(connectionWindowNoticeVisible()).toBe(false)

    vi.advanceTimersByTime(CONNECTION_WINDOW_CLOSE_GRACE_MS)
    flush()
    expect(connectionWindowNoticeVisible()).toBe(true)
  })

  it("survives a browser that throws on close", () => {
    vi.useFakeTimers()
    const win = windowThat(false)
    win.close.mockImplementation(() => {
      throw new Error("not allowed")
    })
    expect(() => closeConnectionWindow(win)).not.toThrow()
    vi.advanceTimersByTime(CONNECTION_WINDOW_CLOSE_GRACE_MS)
    flush()
    expect(connectionWindowNoticeVisible()).toBe(true)
  })
})

import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { closeWindowsForRestart } from "./updateRestart"

// A window as Electron drives it: close() asks the page's beforeunload guard
// through will-prevent-unload, and goes ahead only when that is prevented.
function fakeWindow(guarded: boolean) {
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  })
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    destroyed: false,
    isDestroyed() {
      return this.destroyed
    },
    close: vi.fn(() => {
      if (guarded) {
        let allowed = false
        contents.emit("will-prevent-unload", {
          preventDefault: () => {
            allowed = true
          },
        })
        if (!allowed) return
      }
      window.destroyed = true
      window.emit("closed")
    }),
  })
  return window
}
type Win = Parameters<typeof closeWindowsForRestart>[0]["windows"][number]
const asWindows = (windows: ReturnType<typeof fakeWindow>[]) =>
  windows as unknown as Win[]

describe("closeWindowsForRestart", () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it("closes nothing after a declined guarded window", async () => {
    const guarded = fakeWindow(true)
    const later = fakeWindow(false)
    const onAllClosed = vi.fn()
    const confirm = vi.fn(() => false)
    await expect(
      closeWindowsForRestart({
        windows: asWindows([guarded, later]),
        confirm,
        onAllClosed,
      })
    ).resolves.toBe("declined")
    expect(confirm).toHaveBeenCalledOnce()
    expect(later.close).not.toHaveBeenCalled()
    expect(guarded.isDestroyed() || later.isDestroyed()).toBe(false)
    expect(onAllClosed).not.toHaveBeenCalled()
  })

  it("closes windows in order and restarts in the last one's closed event", async () => {
    const order: string[] = []
    const first = fakeWindow(false)
    const second = fakeWindow(true)
    first.on("closed", () => order.push("first closed"))
    second.on("closed", () => order.push("second closed"))
    const close = second.close.getMockImplementation()!
    second.close.mockImplementation(() => {
      close()
      order.push("close returned")
    })
    const result = await closeWindowsForRestart({
      windows: asWindows([first, second]),
      confirm: () => true,
      onAllClosed: () => order.push("restart"),
    })
    expect(result).toBe("closed")
    // Electron's window-all-closed follows the last closed event; the
    // restart must already have started by then.
    expect(order).toEqual([
      "first closed",
      "second closed",
      "restart",
      "close returned",
    ])
  })

  it("fails the restart when the consent dialog throws", async () => {
    const guarded = fakeWindow(true)
    const onAllClosed = vi.fn()
    await expect(
      closeWindowsForRestart({
        windows: asWindows([guarded]),
        confirm: () => {
          throw new Error("window gone")
        },
        onAllClosed,
      })
    ).rejects.toThrow("window gone")
    expect(onAllClosed).not.toHaveBeenCalled()
    expect(guarded.listenerCount("closed")).toBe(0)
    expect(guarded.webContents.listenerCount("will-prevent-unload")).toBe(0)
  })

  it("rejects when the install cannot start after the windows closed", async () => {
    await expect(
      closeWindowsForRestart({
        windows: asWindows([fakeWindow(false)]),
        confirm: () => true,
        onAllClosed: () => {
          throw new Error("squirrel refused")
        },
      })
    ).rejects.toThrow("squirrel refused")
  })
})

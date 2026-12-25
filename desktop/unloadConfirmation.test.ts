import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"
import { installUnloadConfirmation } from "./unloadConfirmation"
import { closeWindowsForRestart, isClosingForRestart } from "./updateRestart"

type Win = Parameters<typeof installUnloadConfirmation>[0]

// A guarded window as Electron drives it: close() asks through
// will-prevent-unload, and goes ahead only when that is prevented.
function guardedWindow(answer: number) {
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  })
  const window = Object.assign(new EventEmitter(), {
    webContents: contents,
    destroyed: false,
    isDestroyed() {
      return this.destroyed
    },
    close() {
      let allowed = false
      contents.emit("will-prevent-unload", {
        preventDefault: () => {
          allowed = true
        },
      })
      if (!allowed) return
      window.destroyed = true
      window.emit("closed")
    },
  })
  const confirm = vi.fn((..._args: unknown[]) => answer)
  installUnloadConfirmation(window as unknown as Win, {
    confirm,
    isHandledElsewhere: isClosingForRestart,
  })
  return { window, confirm }
}

describe("installUnloadConfirmation", () => {
  it("keeps the window open when the person stays", () => {
    const { window, confirm } = guardedWindow(0)
    window.close()
    expect(confirm).toHaveBeenCalledOnce()
    expect(window.isDestroyed()).toBe(false)
  })

  it("closes the window when the person leaves anyway", () => {
    const { window } = guardedWindow(1)
    window.close()
    expect(window.isDestroyed()).toBe(true)
  })

  it("treats Escape as staying", () => {
    const { window, confirm } = guardedWindow(0)
    window.close()
    const options = confirm.mock.calls[0]?.[1]
    expect(options).toMatchObject({ cancelId: 0, defaultId: 0 })
    expect((options as { buttons: string[] }).buttons[0]).toBe("Stay")
  })

  it.each([true, false])(
    "leaves the question to an update restart (allowed: %s)",
    async (allowed) => {
      const { window, confirm } = guardedWindow(0)
      const restartConfirm = vi.fn(() => allowed)
      await expect(
        closeWindowsForRestart({
          windows: [window as unknown as Win],
          confirm: restartConfirm,
          onAllClosed: vi.fn(),
        })
      ).resolves.toBe(allowed ? "closed" : "declined")
      expect(restartConfirm).toHaveBeenCalledOnce()
      expect(confirm).not.toHaveBeenCalled()
    }
  )

  it("asks again once an update restart was declined", async () => {
    const { window, confirm } = guardedWindow(0)
    await closeWindowsForRestart({
      windows: [window as unknown as Win],
      confirm: () => false,
      onAllClosed: vi.fn(),
    })
    window.close()
    expect(confirm).toHaveBeenCalledOnce()
  })
})

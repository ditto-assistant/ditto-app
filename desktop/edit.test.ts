import type { WebContents } from "electron"
import { describe, expect, it, vi } from "vitest"
import { runDesktopEditCommand } from "./edit"

describe("desktop editor history", () => {
  it.each(["undo", "redo"] as const)(
    "lets the focused custom editor consume %s",
    async (command) => {
      const contents = {
        isDestroyed: () => false,
        executeJavaScript: vi.fn().mockResolvedValue(true),
        undo: vi.fn(),
        redo: vi.fn(),
      }
      await runDesktopEditCommand(
        contents as unknown as WebContents,
        command,
        true
      )
      expect(contents.undo).not.toHaveBeenCalled()
      expect(contents.redo).not.toHaveBeenCalled()
    }
  )

  it.each(["undo", "redo"] as const)(
    "falls back to native %s when the editor does not consume it",
    async (command) => {
      const contents = {
        isDestroyed: () => false,
        executeJavaScript: vi.fn().mockResolvedValue(false),
        undo: vi.fn(),
        redo: vi.fn(),
      }
      await runDesktopEditCommand(
        contents as unknown as WebContents,
        command,
        false
      )
      expect(contents[command]).toHaveBeenCalledExactlyOnceWith()
    }
  )

  it("stops if the window closes while the renderer is handling the command", async () => {
    const handled = Promise.withResolvers<boolean>()
    let destroyed = false
    const contents = {
      isDestroyed: () => destroyed,
      executeJavaScript: vi.fn(() => handled.promise),
      undo: vi.fn(),
    }
    const result = runDesktopEditCommand(
      contents as unknown as WebContents,
      "undo",
      true
    )
    destroyed = true
    handled.resolve(false)
    await result
    expect(contents.undo).not.toHaveBeenCalled()
  })
})

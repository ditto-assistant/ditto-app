import { describe, expect, it, vi } from "vitest"
import { installDesktopCommandHandler } from "./desktopCommands"
import type { DittoDesktopAPI, DittoDesktopCommand } from "@/types/desktop"

function createDesktopAPI() {
  const listeners: Array<(command: DittoDesktopCommand) => void> = []
  const unsubscribe = vi.fn()
  const desktopAPI: DittoDesktopAPI = {
    clearAuthSession: vi.fn(),
    platform: "electron",
    openExternal: vi.fn(),
    persistWindowStateForSmoke: vi.fn(),
    onCommand: vi.fn((callback) => {
      listeners.push(callback)
      return unsubscribe
    }),
  }

  return {
    desktopAPI,
    emit(command: DittoDesktopCommand) {
      for (const listener of listeners) listener(command)
    },
    unsubscribe,
  }
}

describe("installDesktopCommandHandler", () => {
  it("maps the desktop new-chat command to the new chat action", () => {
    const { desktopAPI, emit } = createDesktopAPI()
    const openNewChat = vi.fn()
    const openSettings = vi.fn()

    installDesktopCommandHandler({
      desktopAPI,
      openNewChat,
      openSettings,
    })
    emit("new-chat")

    expect(openNewChat).toHaveBeenCalledTimes(1)
    expect(openSettings).not.toHaveBeenCalled()
  })

  it("maps the desktop settings command to the settings action", () => {
    const { desktopAPI, emit } = createDesktopAPI()
    const openNewChat = vi.fn()
    const openSettings = vi.fn()

    installDesktopCommandHandler({
      desktopAPI,
      openNewChat,
      openSettings,
    })
    emit("settings")

    expect(openSettings).toHaveBeenCalledTimes(1)
    expect(openNewChat).not.toHaveBeenCalled()
  })

  it("returns the bridge unsubscribe function", () => {
    const { desktopAPI, unsubscribe } = createDesktopAPI()

    const cleanup = installDesktopCommandHandler({
      desktopAPI,
      openNewChat: vi.fn(),
      openSettings: vi.fn(),
    })
    cleanup()

    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it("is a no-op outside the desktop shell", () => {
    const openNewChat = vi.fn()
    const openSettings = vi.fn()
    const cleanup = installDesktopCommandHandler({
      desktopAPI: undefined,
      openNewChat,
      openSettings,
    })
    cleanup()
    expect(openNewChat).not.toHaveBeenCalled()
    expect(openSettings).not.toHaveBeenCalled()
  })
})

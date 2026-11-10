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
    const requestNewChat = vi.fn()
    const requestSettings = vi.fn()
    const setActiveThreadId = vi.fn()

    installDesktopCommandHandler({
      desktopAPI,
      requestNewChatFn: requestNewChat,
      requestSettingsFn: requestSettings,
      setActiveThreadId,
    })
    emit("new-chat")

    expect(setActiveThreadId).toHaveBeenCalledWith(null)
    expect(requestNewChat).toHaveBeenCalledTimes(1)
    expect(requestSettings).not.toHaveBeenCalled()
  })

  it("maps the desktop settings command to the settings action", () => {
    const { desktopAPI, emit } = createDesktopAPI()
    const requestNewChat = vi.fn()
    const requestSettings = vi.fn()
    const setActiveThreadId = vi.fn()

    installDesktopCommandHandler({
      desktopAPI,
      requestNewChatFn: requestNewChat,
      requestSettingsFn: requestSettings,
      setActiveThreadId,
    })
    emit("settings")

    expect(requestSettings).toHaveBeenCalledTimes(1)
    expect(requestNewChat).not.toHaveBeenCalled()
    expect(setActiveThreadId).not.toHaveBeenCalled()
  })

  it("returns the bridge unsubscribe function", () => {
    const { desktopAPI, unsubscribe } = createDesktopAPI()

    const cleanup = installDesktopCommandHandler({
      desktopAPI,
      setActiveThreadId: vi.fn(),
    })
    cleanup()

    expect(unsubscribe).toHaveBeenCalledTimes(1)
  })

  it("is a no-op outside the desktop shell", () => {
    const setActiveThreadId = vi.fn()

    const cleanup = installDesktopCommandHandler({
      desktopAPI: undefined,
      setActiveThreadId,
    })
    cleanup()

    expect(setActiveThreadId).not.toHaveBeenCalled()
  })
})

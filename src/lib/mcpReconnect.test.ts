/// <reference lib="dom" />
import { flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import * as home from "@/hooks/useHomeScreen"
import {
  clearMCPReconnect,
  mcpReconnectServerId,
  openMCPReconnect,
  pendingReconnect,
} from "./mcpReconnect"
import { answerHeldSettingsRequests, setSettingsHeld } from "./settingsHold"
import { registerSurfaceLeaveGuard } from "./surfaceLeaveGuard"

vi.mock("@/lib/chat/scrollController", () => ({
  rememberChatSurfaceDeparture: vi.fn(),
}))

describe("mcpReconnectServerId", () => {
  // The backend writes /connections/mcp; MCP is a Settings page now
  // (DITTO-2472), so its own URL and the /customize alias count too.
  it.each(["/connections/mcp", "/settings/mcp", "/customize/mcp"])(
    "reads the server a reconnect notice links to at %s",
    (path) => {
      expect(mcpReconnectServerId(`${path}?reconnect=srv-1`)).toBe("srv-1")
      expect(mcpReconnectServerId(`${path}?reconnect=%20srv-2%20`)).toBe(
        "srv-2"
      )
    }
  )

  it("is not fooled by other links", () => {
    expect(mcpReconnectServerId("/settings/mcp")).toBeUndefined()
    expect(mcpReconnectServerId("/settings/mcp?reconnect=")).toBeUndefined()
    expect(
      mcpReconnectServerId("/settings/apps?reconnect=srv-1")
    ).toBeUndefined()
    expect(
      mcpReconnectServerId("https://elsewhere.example/settings/mcp?reconnect=x")
    ).toBeUndefined()
  })
})

it("opens no window and leaves the notice alone while setup holds Settings", () => {
  const open = vi.fn()
  const onLeave = vi.fn()
  const told = vi.fn()
  vi.stubGlobal("open", open)
  const stop = answerHeldSettingsRequests(told)
  home.setMainSurface("chat")
  setSettingsHeld(true)
  flush()
  try {
    expect(
      openMCPReconnect("/connections/mcp?reconnect=srv-1", undefined, onLeave)
    ).toBe(true)
    flush()
    expect(told).toHaveBeenCalledExactlyOnceWith("mcp")
    expect(open).not.toHaveBeenCalled()
    expect(onLeave).not.toHaveBeenCalled()
    expect(pendingReconnect()).toBeNull()
  } finally {
    setSettingsHeld(false)
    stop()
    flush()
    vi.unstubAllGlobals()
  }
})

describe("openMCPReconnect with unsaved changes open", () => {
  const popup = { closed: false, close: vi.fn() }
  let answer: (leave: boolean) => void
  let fail: (error: Error) => void
  let unregister = () => {}

  beforeEach(() => {
    vi.useFakeTimers()
    popup.close.mockReset()
    vi.stubGlobal(
      "open",
      vi.fn(() => popup)
    )
    home.setMainSurface("chat")
    flush()
    let dirty = true
    unregister = registerSurfaceLeaveGuard({
      shouldBlock: () => dirty,
      beforeLeave: () =>
        new Promise((resolve, reject) => {
          answer = (leave) => {
            if (leave) dirty = false
            resolve(leave)
          }
          fail = reject
        }),
    })
  })
  afterEach(() => {
    unregister()
    clearMCPReconnect()
    home.setMainSurface("chat")
    flush()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  const reconnect = () => {
    const onLeave = vi.fn()
    openMCPReconnect("/connections/mcp?reconnect=srv-1", undefined, onLeave)
    flush()
    expect(popup.close).not.toHaveBeenCalled()
    expect(onLeave).not.toHaveBeenCalled()
    return onLeave
  }
  const settle = async () => {
    await vi.advanceTimersByTimeAsync(0)
    flush()
  }

  it.each([
    ["the person stays", () => answer(false)],
    ["the save fails", () => fail(new Error("save failed"))],
    ["the editor goes away", () => unregister()],
    ["they go somewhere else instead", () => home.requestSettings("usage")],
  ])("closes the window at once when %s", async (_, act) => {
    const onLeave = reconnect()
    act()
    await settle()
    expect(popup.close).toHaveBeenCalledOnce()
    expect(pendingReconnect()).toBeNull()
    expect(onLeave).not.toHaveBeenCalled()
    expect(home.mainSurface()).not.toBe("settings")
  })

  it("keeps the window for however long the person takes to agree", async () => {
    const onLeave = reconnect()
    await vi.advanceTimersByTimeAsync(60_000)
    answer(true)
    await settle()
    expect(home.mainSurface()).toBe("settings")
    expect(home.settingsSurfaceTab()).toBe("mcp")
    expect(onLeave).toHaveBeenCalledOnce()
    expect(pendingReconnect()?.serverId).toBe("srv-1")
    expect(popup.close).not.toHaveBeenCalled()

    // Settings that never finishes loading still can't strand it.
    await vi.advanceTimersByTimeAsync(30_000)
    expect(popup.close).toHaveBeenCalledOnce()
  })

  it("a second reconnect replaces the first without closing its own window", () => {
    reconnect()
    const second = { closed: false, close: vi.fn() }
    vi.mocked(window.open).mockReturnValue(second as unknown as Window)
    openMCPReconnect("/connections/mcp?reconnect=srv-2")
    flush()
    expect(popup.close).toHaveBeenCalledOnce()
    expect(second.close).not.toHaveBeenCalled()
    expect(pendingReconnect()?.serverId).toBe("srv-2")
  })
})

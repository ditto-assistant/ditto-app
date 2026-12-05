import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import {
  GSC_CONNECTOR_SLUG,
  openDesktopExternalComposioConnectWindow,
} from "@/lib/desktopComposioConnect"

describe("desktopComposioConnect", () => {
  const originalDesktop = window.dittoDesktop
  const openExternal = vi.fn()
  const windowOpen = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    openExternal.mockResolvedValue({ ok: true })
    windowOpen.mockReturnValue({
      closed: false,
      location: { href: "" },
      close: vi.fn(),
    })
    vi.stubGlobal("open", windowOpen)
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        openExternal,
      },
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: originalDesktop,
    })
  })

  it("opens Google Search Console auth in the Desktop system browser when opted in", async () => {
    const handle = openComposioConnectPopup(GSC_CONNECTOR_SLUG, {
      useDesktopSystemBrowser: true,
    })
    expect(handle).not.toBeNull()
    expect(windowOpen).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()

    handle!.location.href = "https://backend.composio.dev/link/gsc-session"
    await Promise.resolve()

    expect(openExternal).toHaveBeenCalledExactlyOnceWith(
      "https://backend.composio.dev/link/gsc-session"
    )
    expect(handle!.closed).toBe(false)
  })

  it("keeps other connectors on the existing popup flow in Desktop", () => {
    const handle = openComposioConnectPopup("notion")
    expect(handle).not.toBeNull()
    expect(windowOpen).toHaveBeenCalledTimes(1)
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("marks handle closed and notifies when Desktop openExternal fails", async () => {
    openExternal.mockResolvedValueOnce({ ok: false, error: "blocked" })
    const failed = Promise.withResolvers<void>()
    const onOpenFailed = vi.fn(() => failed.resolve())
    const handle = openDesktopExternalComposioConnectWindow({ onOpenFailed })

    handle.location.href = "https://backend.composio.dev/link/gsc-session"
    await failed.promise
    expect(onOpenFailed).toHaveBeenCalledTimes(1)
    expect(handle.closed).toBe(true)
  })
})

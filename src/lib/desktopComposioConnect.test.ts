import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openComposioConnectPopup } from "@/lib/composioConnectFlow"
import {
  bindDesktopComposioConnection,
  DESKTOP_COMPOSIO_CONNECT_LIFETIME_MS,
  GSC_CONNECTOR_SLUG,
  notifyDesktopComposioConnectionSettled,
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

  it("closes handle when the bound connection settles in the renderer", async () => {
    const handle = openComposioConnectPopup(GSC_CONNECTOR_SLUG, {
      useDesktopSystemBrowser: true,
    })
    expect(handle).not.toBeNull()
    bindDesktopComposioConnection(handle, "ca-gsc-42")
    handle!.location.href = "https://backend.composio.dev/link/gsc-session"
    await Promise.resolve()
    expect(handle!.closed).toBe(false)

    // Unrelated connection settlement does not close this handle.
    notifyDesktopComposioConnectionSettled("ca-other")
    expect(handle!.closed).toBe(false)

    notifyDesktopComposioConnectionSettled("ca-gsc-42")
    expect(handle!.closed).toBe(true)
  })

  it("bounds an abandoned desktop handle lifetime and clears timers on close", async () => {
    vi.useFakeTimers()
    try {
      const handle = openDesktopExternalComposioConnectWindow()
      handle.location.href = "https://backend.composio.dev/link/gsc-session"
      await Promise.resolve()
      expect(handle.closed).toBe(false)
      expect(vi.getTimerCount()).toBe(1)

      await vi.advanceTimersByTimeAsync(DESKTOP_COMPOSIO_CONNECT_LIFETIME_MS)
      expect(handle.closed).toBe(true)
      expect(vi.getTimerCount()).toBe(0)

      const closedEarly = openDesktopExternalComposioConnectWindow()
      closedEarly.location.href = "https://backend.composio.dev/link/gsc-early"
      await Promise.resolve()
      expect(vi.getTimerCount()).toBe(1)
      closedEarly.close()
      expect(closedEarly.closed).toBe(true)
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it("uses the desktop OAuth bridge with onReturn on bundled ditto-desktop://app", async () => {
    const originalLocation = window.location
    const pending = Promise.withResolvers<
      | { ok: true; callbackUrl: string }
      | { ok: false; code: "cancelled" | "timeout" | "failed" | "invalid" }
    >()
    const authorize = vi.fn(() => pending.promise)
    const cancel = vi.fn(async () => ({ ok: true }))
    const onReturn = vi.fn()

    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        openExternal,
        oauth: { authorize, cancel },
      },
    })

    const handle = openComposioConnectPopup("google-workspace", { onReturn })
    expect(handle).not.toBeNull()
    expect(windowOpen).not.toHaveBeenCalled()

    handle!.location.href = "https://connect.composio.dev/gmail"
    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        authorizationUrl: "https://connect.composio.dev/gmail",
        redirectUri: "https://app.heyditto.ai/settings/apps",
        flowId: expect.any(String),
      })
    )
    expect(handle!.closed).toBe(false)

    pending.resolve({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/settings/apps?composio_connection=complete",
    })
    await Promise.resolve()

    expect(handle!.closed).toBe(true)
    expect(onReturn).toHaveBeenCalledExactlyOnceWith("callback")
  })

  it("cancels the active desktop OAuth flow on close() without firing onReturn", async () => {
    const originalLocation = window.location
    const pending = Promise.withResolvers<
      | { ok: true; callbackUrl: string }
      | { ok: false; code: "cancelled" | "timeout" | "failed" | "invalid" }
    >()
    const authorize = vi.fn(() => pending.promise)
    const cancel = vi.fn(async () => ({ ok: true }))
    const onReturn = vi.fn()

    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        openExternal,
        oauth: { authorize, cancel },
      },
    })

    const handle = openComposioConnectPopup("google-workspace", { onReturn })
    handle!.location.href = "https://connect.composio.dev/gmail"
    const flowId = (
      authorize.mock.calls[0] as unknown as [{ flowId: string }]
    )[0].flowId

    handle!.close()
    expect(handle!.closed).toBe(true)
    expect(cancel).toHaveBeenCalledExactlyOnceWith(flowId)

    pending.resolve({ ok: false, code: "cancelled" })
    await Promise.resolve()
    expect(onReturn).not.toHaveBeenCalled()
  })

  it("returns null on bundled ditto-desktop://app when the OAuth bridge is absent", () => {
    const originalLocation = window.location
    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        openExternal,
      },
    })

    expect(openComposioConnectPopup("google-workspace")).toBeNull()
    expect(windowOpen).not.toHaveBeenCalled()
  })

  it("opens the system browser on bundled desktop when useDesktopSystemBrowser is enabled, settles on backend completion, and falls back to bundled popup if openExternal fails", async () => {
    const originalLocation = window.location
    const pending = Promise.withResolvers<
      | { ok: true; callbackUrl: string }
      | {
          ok: false
          code: "cancelled" | "timeout" | "failed" | "invalid" | "open_failed"
        }
    >()
    const authorize = vi.fn(() => pending.promise)
    const cancel = vi.fn(async () => ({ ok: true }))
    const onReturn = vi.fn()

    vi.stubGlobal("location", {
      ...originalLocation,
      origin: "ditto-desktop://app",
      protocol: "ditto-desktop:",
    })
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: {
        platform: "electron",
        openExternal,
        oauth: { authorize, cancel },
      },
    })

    const handle = openComposioConnectPopup("google-workspace", {
      onReturn,
      useDesktopSystemBrowser: true,
    })
    expect(handle).not.toBeNull()
    bindDesktopComposioConnection(handle, "ca-google-1")
    handle!.location.href = "https://connect.composio.dev/gmail"
    await Promise.resolve()

    expect(openExternal).toHaveBeenCalledExactlyOnceWith(
      "https://connect.composio.dev/gmail"
    )
    expect(authorize).not.toHaveBeenCalled()

    notifyDesktopComposioConnectionSettled("ca-google-1")
    expect(handle!.closed).toBe(true)
    expect(onReturn).toHaveBeenCalledExactlyOnceWith("callback")

    // When openExternal fails on bundled desktop, fall back to the bundled OAuth popup.
    openExternal.mockResolvedValueOnce({ ok: false, error: "blocked" })
    const onReturnFallback = vi.fn()
    const onOpenFailed = vi.fn()
    const fallbackHandle = openComposioConnectPopup("google-workspace", {
      onReturn: onReturnFallback,
      onDesktopOpenFailed: onOpenFailed,
      useDesktopSystemBrowser: true,
    })
    bindDesktopComposioConnection(fallbackHandle, "ca-google-2")
    fallbackHandle!.location.href = "https://connect.composio.dev/drive"
    await Promise.resolve()
    await Promise.resolve()

    expect(authorize).toHaveBeenCalledWith(
      expect.objectContaining({
        authorizationUrl: "https://connect.composio.dev/drive",
        redirectUri: "https://app.heyditto.ai/settings/apps",
        flowId: expect.any(String),
      })
    )
    expect(onOpenFailed).not.toHaveBeenCalled()

    pending.resolve({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/settings/apps?composio_connection=complete",
    })
    await Promise.resolve()
    expect(fallbackHandle!.closed).toBe(true)
    expect(onReturnFallback).toHaveBeenCalledExactlyOnceWith("callback")
  })
})

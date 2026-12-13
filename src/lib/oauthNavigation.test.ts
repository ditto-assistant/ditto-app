import { afterEach, describe, expect, it, vi } from "vitest"
import {
  isDesktopExternalSignInPopup,
  openSignInPopup,
  requireSafeAuthorizationURL,
  safeAuthorizationURL,
  severOpener,
  UnsafeAuthorizationURLError,
} from "./oauthNavigation"

describe("safeAuthorizationURL (DITTO-3203)", () => {
  it("follows https", () => {
    expect(
      safeAuthorizationURL("https://auth.example.com/authorize?state=s")
    ).toBe("https://auth.example.com/authorize?state=s")
  })

  it("follows http only on this machine", () => {
    expect(safeAuthorizationURL("http://127.0.0.1:3001/x")).toBeDefined()
    expect(safeAuthorizationURL("http://localhost/x")).toBeDefined()
    expect(safeAuthorizationURL("http://auth.example.com/x")).toBeUndefined()
  })

  it("follows same-origin LAN http only in a simulator build", () => {
    vi.stubGlobal("window", { location: new URL("http://192.168.1.5:5173") })
    const lan = "http://192.168.1.5:5173/settings/apps"
    try {
      vi.stubEnv("VITE_SIMULATOR", "")
      expect(safeAuthorizationURL(lan)).toBeUndefined()
      vi.stubEnv("VITE_SIMULATOR", "true")
      expect(safeAuthorizationURL(lan)).toBe(lan)
      expect(
        safeAuthorizationURL("http://192.168.1.6:5173/settings/apps")
      ).toBeUndefined()
      expect(safeAuthorizationURL("javascript:alert(1)")).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
      vi.unstubAllGlobals()
    }
  })

  it.each([
    "javascript://x%0Aalert(document.domain)%2F%2F@evil.example/authorize",
    "JavaScript:alert(1)",
    " javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "vbscript:msgbox(1)",
    "blob:https://app.heyditto.ai/1234",
    "file:///etc/passwd",
    "//evil.example/authorize",
    "not a url",
    "",
  ])("refuses %s", (raw) => {
    expect(safeAuthorizationURL(raw)).toBeUndefined()
    expect(() => requireSafeAuthorizationURL(raw)).toThrow(
      UnsafeAuthorizationURLError
    )
  })
})

describe("openSignInPopup", () => {
  afterEach(() => vi.restoreAllMocks())

  it("cuts the popup's link back to this tab", () => {
    const popup = { opener: window } as unknown as Window
    vi.spyOn(window, "open").mockReturnValue(popup)
    expect(openSignInPopup()).toBe(popup)
    expect(popup.opener).toBeNull()
  })

  it("returns null when the popup is blocked", () => {
    vi.spyOn(window, "open").mockReturnValue(null)
    expect(openSignInPopup()).toBeNull()
  })

  it("opens the default system browser on Electron when useDesktopSystemBrowser is enabled", async () => {
    const originalDesktop = window.dittoDesktop
    const openExternal = vi.fn().mockResolvedValue({ ok: true })
    const windowOpen = vi.spyOn(window, "open")
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })

    try {
      const handle = openSignInPopup("width=600,height=720", {
        useDesktopSystemBrowser: true,
      })
      expect(handle).not.toBeNull()
      expect(isDesktopExternalSignInPopup(handle)).toBe(true)
      expect(windowOpen).not.toHaveBeenCalled()

      handle!.location.href = "https://mcp.example/authorize?state=s1"
      await Promise.resolve()

      expect(openExternal).toHaveBeenCalledExactlyOnceWith(
        "https://mcp.example/authorize?state=s1"
      )
      expect(windowOpen).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })

  it("falls back to window.open popup when Electron openExternal fails", async () => {
    const originalDesktop = window.dittoDesktop
    const openExternal = vi.fn().mockResolvedValue({ ok: false })
    const fallbackPopup = {
      opener: window,
      closed: false,
      close: vi.fn(),
      focus: vi.fn(),
    } as unknown as Window
    const windowOpen = vi.spyOn(window, "open").mockReturnValue(fallbackPopup)
    const onFallbackToPopup = vi.fn()
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })

    try {
      const handle = openSignInPopup("width=600,height=720", {
        useDesktopSystemBrowser: true,
        onFallbackToPopup,
      })
      handle!.location.href = "http://127.0.0.1:4123/authorize?state=s2"
      await Promise.resolve()
      await Promise.resolve()

      expect(openExternal).toHaveBeenCalledTimes(1)
      expect(onFallbackToPopup).toHaveBeenCalledTimes(1)
      expect(windowOpen).toHaveBeenCalledWith(
        "http://127.0.0.1:4123/authorize?state=s2",
        "_blank",
        "width=600,height=720"
      )
      expect(fallbackPopup.opener).toBeNull()
    } finally {
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })

  it("marks handle closed and notifies onOpenFailed without invoking onFallbackToPopup when fallback window.open is blocked", async () => {
    const originalDesktop = window.dittoDesktop
    const openExternal = vi.fn().mockResolvedValue({ ok: false })
    vi.spyOn(window, "open").mockReturnValue(null)
    const onFallbackToPopup = vi.fn()
    const onOpenFailed = vi.fn()
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })

    try {
      const handle = openSignInPopup("width=600,height=720", {
        useDesktopSystemBrowser: true,
        onFallbackToPopup,
        onOpenFailed,
      })
      handle!.location.href = "https://mcp.example/authorize?state=s3"
      await Promise.resolve()
      await Promise.resolve()

      expect(onFallbackToPopup).not.toHaveBeenCalled()
      expect(onOpenFailed).toHaveBeenCalledTimes(1)
      expect(handle!.closed).toBe(true)
    } finally {
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })

  it("keeps the embedded popup when useDesktopSystemBrowser is false on Electron", () => {
    const originalDesktop = window.dittoDesktop
    const openExternal = vi.fn().mockResolvedValue({ ok: true })
    const popup = { opener: window } as unknown as Window
    const windowOpen = vi.spyOn(window, "open").mockReturnValue(popup)
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { platform: "electron", openExternal },
    })

    try {
      const handle = openSignInPopup("width=600,height=720", {
        useDesktopSystemBrowser: false,
      })
      expect(handle).toBe(popup)
      expect(isDesktopExternalSignInPopup(handle)).toBe(false)
      expect(windowOpen).toHaveBeenCalledTimes(1)
      expect(openExternal).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(window, "dittoDesktop", {
        configurable: true,
        value: originalDesktop,
      })
    }
  })
})

describe("severOpener", () => {
  it("cuts a handed-in popup's opener and ignores a missing one", () => {
    const popup = { opener: window } as unknown as Window
    severOpener(popup)
    expect(popup.opener).toBeNull()
    expect(() => severOpener(null)).not.toThrow()
    expect(() => severOpener(undefined)).not.toThrow()
  })
})

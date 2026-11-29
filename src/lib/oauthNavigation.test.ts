import { afterEach, describe, expect, it, vi } from "vitest"
import {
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

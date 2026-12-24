import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { openXLink, preferredXHref, resolveXLink } from "./xLinks"

const platformMock = vi.hoisted(() => ({
  desktop: false,
  native: false,
  openInExternalBrowser: vi.fn(),
}))

vi.mock("@/lib/platform", () => ({
  isDesktopApp: () => platformMock.desktop,
  isNativePlatform: () => platformMock.native,
}))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: platformMock.openInExternalBrowser,
  },
}))

describe("xLinks", () => {
  const originalOpen = window.open

  beforeEach(() => {
    platformMock.desktop = false
    platformMock.native = false
    platformMock.openInExternalBrowser.mockReset()
    delete (window as unknown as Record<string, unknown>).dittoDesktop
    window.open = vi.fn()
  })

  afterEach(() => {
    window.open = originalOpen
  })

  it("resolves strictly view-only deep link and web URL from applied X post result", () => {
    const link = resolveXLink({
      account: "@heyditto",
      result: { sent: true, data: { id: "1900123456789012345" } },
    })
    expect(link).toEqual({
      provider: "x",
      appName: "X",
      deepLink: "twitter://status?id=1900123456789012345",
      webUrl: "https://x.com/heyditto/status/1900123456789012345",
    })
  })

  it("falls back to /i/web/status/<id> when handle is missing or invalid", () => {
    const link = resolveXLink({
      account: "not a valid handle!",
      result: { tweet_id: "1900123456789012345" },
    })
    expect(link).toEqual({
      provider: "x",
      appName: "X",
      deepLink: "twitter://status?id=1900123456789012345",
      webUrl: "https://x.com/i/web/status/1900123456789012345",
    })
  })

  it("rejects compose/write intents and non-X hosts", () => {
    expect(
      resolveXLink({
        openTarget: {
          deepLink: "twitter://post?message=auto",
          webUrl: "https://x.com/intent/tweet?text=auto",
        },
      })
    ).toBeNull()

    expect(
      resolveXLink({
        openTarget: {
          webUrl: "https://evil.example/heyditto/status/12345",
        },
      })
    ).toBeNull()
  })

  it("resolves web-only DM conversation URL without message text", () => {
    const link = resolveXLink({
      action: "dm",
      result: { dm_conversation_id: "conv_123-456" },
    })
    expect(link).toEqual({
      provider: "x",
      appName: "X",
      deepLink: undefined,
      webUrl: "https://x.com/messages/conv_123-456",
    })

    // Numeric DM event id alongside dm_conversation_id must open the DM
    // conversation rather than a bogus status URL.
    const dmWithEventId = resolveXLink({
      action: "dm",
      result: {
        data: { id: "1234567890", dm_conversation_id: "00-abc" },
      },
    })
    expect(dmWithEventId).toEqual({
      provider: "x",
      appName: "X",
      deepLink: undefined,
      webUrl: "https://x.com/messages/00-abc",
    })
  })

  it("returns false in browsers when only a deepLink is present", async () => {
    const deepLinkOnly = {
      provider: "x" as const,
      appName: "X" as const,
      deepLink: "twitter://status?id=1900123456789012345",
      webUrl: undefined,
    }
    expect(await openXLink(deepLinkOnly)).toBe(false)
    expect(window.open).not.toHaveBeenCalled()
  })

  it("prefers native deep link on Desktop and Mobile with HTTPS web fallback", async () => {
    const target = {
      provider: "x" as const,
      appName: "X" as const,
      deepLink: "twitter://status?id=1900123456789012345",
      webUrl: "https://x.com/heyditto/status/1900123456789012345",
    }

    // Web prefers HTTPS URL
    expect(preferredXHref(target)).toBe(target.webUrl)
    expect(await openXLink(target)).toBe(true)
    expect(window.open).toHaveBeenCalledWith(
      target.webUrl,
      "_blank",
      "noopener,noreferrer"
    )

    // Desktop tries deepLink first, falls back to webUrl when app not installed
    platformMock.desktop = true
    expect(preferredXHref(target)).toBe(target.deepLink)
    const openExternal = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
    ;(window as unknown as Record<string, unknown>).dittoDesktop = {
      openExternal,
    }
    expect(await openXLink(target)).toBe(true)
    expect(openExternal).toHaveBeenNthCalledWith(1, target.deepLink)
    expect(openExternal).toHaveBeenNthCalledWith(2, target.webUrl)

    // Mobile Capacitor tries deepLink first, falls back to webUrl on error
    platformMock.desktop = false
    platformMock.native = true
    expect(preferredXHref(target)).toBe(target.deepLink)
    platformMock.openInExternalBrowser
      .mockRejectedValueOnce(new Error("no handler"))
      .mockResolvedValueOnce(undefined)
    expect(await openXLink(target)).toBe(true)
    expect(platformMock.openInExternalBrowser).toHaveBeenNthCalledWith(1, {
      url: target.deepLink,
    })
    expect(platformMock.openInExternalBrowser).toHaveBeenNthCalledWith(2, {
      url: target.webUrl,
    })
  })
})

import { describe, expect, it } from "vitest"
import {
  buildDesktopOAuthCallbackUrl,
  DESKTOP_OAUTH_CALLBACK_URL_BASE,
  isDesktopBrowserPlatform,
  resolveOAuthReturnUrl,
} from "./desktopOAuthReturn"

describe("desktopOAuthReturn", () => {
  it("distinguishes desktop browsers from mobile browsers", () => {
    expect(
      isDesktopBrowserPlatform(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36"
      )
    ).toBe(true)
    expect(
      isDesktopBrowserPlatform(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/136.0.0.0 Safari/537.36"
      )
    ).toBe(true)
    expect(
      isDesktopBrowserPlatform(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148"
      )
    ).toBe(false)
    expect(
      isDesktopBrowserPlatform(
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Mobile Safari/537.36"
      )
    ).toBe(false)
    expect(
      isDesktopBrowserPlatform(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
        5
      )
    ).toBe(false)
    expect(isDesktopBrowserPlatform("")).toBe(false)
  })

  it("builds ditto://oauth/callback URLs only for clean HTTP(S) callback URLs", () => {
    const hosted =
      "https://assistant.heyditto.ai/google/callback?code=abc&state=xyz"
    const built = buildDesktopOAuthCallbackUrl(hosted)
    expect(built).toBe(
      `${DESKTOP_OAUTH_CALLBACK_URL_BASE}?callback_url=${encodeURIComponent(hosted)}`
    )
    expect(buildDesktopOAuthCallbackUrl("javascript:alert(1)")).toBeNull()
    expect(
      buildDesktopOAuthCallbackUrl(
        "https://user:pass@assistant.heyditto.ai/google/callback"
      )
    ).toBeNull()
  })

  it("routes desktop browsers to ditto://oauth/callback and preserves mobile custom scheme on phones", () => {
    const hosted =
      "https://assistant.heyditto.ai/slack/callback?code=c1&state=s1"
    const mobile = "ai.omniaura.ditto://slack/callback?code=c1&state=s1"

    expect(
      resolveOAuthReturnUrl({
        hostedCallbackUrl: hosted,
        nativeMobileUrl: mobile,
        userAgent:
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15",
      })
    ).toBe(
      `${DESKTOP_OAUTH_CALLBACK_URL_BASE}?callback_url=${encodeURIComponent(hosted)}`
    )

    expect(
      resolveOAuthReturnUrl({
        hostedCallbackUrl: hosted,
        nativeMobileUrl: mobile,
        userAgent:
          "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148",
      })
    ).toBe(mobile)
  })
})

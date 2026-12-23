import { EventEmitter } from "node:events"
import { describe, expect, it, vi } from "vitest"
import {
  type DesktopOAuthPopupWindowLike,
  extractDesktopOAuthCallbackUrlFromArgv,
  isAllowedDesktopOAuthRedirectUri,
  isAllowedSystemBrowserOAuthAuthorizationUrl,
  matchesDesktopOAuthRedirect,
  parseDesktopOAuthCallbackUrl,
  startDesktopOAuthAuthorize,
} from "./oauthConnect"

function createMockPopupWindow() {
  const winEmitter = new EventEmitter()
  const wcEmitter = new EventEmitter()
  let destroyed = false
  let loadedUrl = ""
  let loadedUserAgent: string | undefined

  const popup: DesktopOAuthPopupWindowLike = {
    isDestroyed: () => destroyed,
    close: vi.fn(() => {
      if (destroyed) return
      destroyed = true
      winEmitter.emit("closed")
    }),
    show: vi.fn(),
    focus: vi.fn(),
    loadURL: vi.fn(async (url: string, options?: { userAgent?: string }) => {
      loadedUrl = url
      loadedUserAgent = options?.userAgent
    }),
    on: (event, listener) => {
      winEmitter.on(event, listener)
    },
    webContents: {
      on: ((event: string, listener: (...args: unknown[]) => void) => {
        wcEmitter.on(event, listener)
        return wcEmitter as never
      }) as Electron.WebContents["on"],
      getUserAgent: () =>
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/136.0.0.0 Electron/43.0.0 Ditto/3.268.0 Safari/537.36",
    },
  }

  return {
    popup,
    winEmitter,
    wcEmitter,
    getLoadedUrl: () => loadedUrl,
    getLoadedUserAgent: () => loadedUserAgent,
  }
}

describe("desktop OAuth connector helper", () => {
  it("accepts only registered Ditto HTTPS OAuth callback redirect URIs", () => {
    for (const uri of [
      "https://assistant.heyditto.ai/google/callback",
      "https://assistant.heyditto.ai/slack/callback",
      "https://assistant.heyditto.ai/discord/callback",
      "https://assistant.heyditto.ai/github/callback",
      "https://assistant.heyditto.ai/connect/oauth/slack",
      "https://staging-app.heyditto.ai/connect/oauth/discord",
      "https://pr-4870-app.heyditto.ai/connect/oauth/slack",
      "https://app.heyditto.ai/settings/apps",
      "https://assistant.heyditto.ai/settings/apps",
      "https://ditto-app-dev--pr4870-feat.web.app/settings/apps",
    ]) {
      expect(isAllowedDesktopOAuthRedirectUri(uri), uri).toBe(true)
    }

    for (const uri of [
      "ditto-desktop://app/google/callback",
      "https://evil.example/google/callback",
      "https://assistant.heyditto.ai/chat",
      "https://assistant.heyditto.ai/google/callback?extra=1",
      "https://user:pass@assistant.heyditto.ai/google/callback",
      "http://assistant.heyditto.ai/google/callback",
      "http://127.0.0.1:3000/google/callback",
    ]) {
      expect(isAllowedDesktopOAuthRedirectUri(uri), uri).toBe(false)
    }

    expect(
      isAllowedDesktopOAuthRedirectUri(
        "http://127.0.0.1:3000/google/callback",
        {
          allowLoopback: true,
        }
      )
    ).toBe(true)
  })

  it("matches exact callback origin and pathname while preserving query params", () => {
    const redirectUri = "https://assistant.heyditto.ai/google/callback"
    expect(
      matchesDesktopOAuthRedirect(
        "https://assistant.heyditto.ai/google/callback?code=abc&state=xyz",
        redirectUri
      )
    ).toBe(true)
    expect(
      matchesDesktopOAuthRedirect(
        "https://assistant.heyditto.ai/google/callback/?code=abc",
        redirectUri
      )
    ).toBe(true)
    expect(
      matchesDesktopOAuthRedirect(
        "https://accounts.google.com/o/oauth2/v2/auth",
        redirectUri
      )
    ).toBe(false)
    expect(
      matchesDesktopOAuthRedirect(
        "https://evil.example/google/callback?code=abc",
        redirectUri
      )
    ).toBe(false)

    // Composio callbacks may land on any allowlisted Ditto host configured as
    // the backend's AppBaseURL(), and must carry composio_connection=complete.
    const composioRedirect = "https://app.heyditto.ai/settings/apps"
    expect(
      matchesDesktopOAuthRedirect(
        "https://assistant.heyditto.ai/settings/apps?composio_connection=complete",
        composioRedirect
      )
    ).toBe(true)
    expect(
      matchesDesktopOAuthRedirect(
        "https://staging-app.heyditto.ai/settings/apps?composio_connection=complete&composio_reconnect_id=ca-1",
        composioRedirect
      )
    ).toBe(true)
    expect(
      matchesDesktopOAuthRedirect(
        "https://app.heyditto.ai/settings/apps",
        composioRedirect
      )
    ).toBe(false)
    expect(
      matchesDesktopOAuthRedirect(
        "https://evil.example/settings/apps?composio_connection=complete",
        composioRedirect
      )
    ).toBe(false)
  })

  it("intercepts will-redirect before remote callback loads and strips Electron UA tokens", async () => {
    const mock = createMockPopupWindow()
    const registered = vi.fn()
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=s1",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      registerWebContents: registered,
      createWindow: () => mock.popup,
    })

    expect(registered).toHaveBeenCalledTimes(1)
    expect(mock.getLoadedUrl()).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth?state=s1"
    )
    expect(mock.getLoadedUserAgent()).not.toContain("Electron/")
    expect(mock.getLoadedUserAgent()).not.toContain("Ditto/")

    const preventDefault = vi.fn()
    mock.wcEmitter.emit(
      "will-redirect",
      { preventDefault },
      "https://assistant.heyditto.ai/google/callback?code=auth-code-1&state=s1"
    )

    const result = await handle.result
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(mock.popup.close).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/google/callback?code=auth-code-1&state=s1",
    })
  })

  it("returns cancelled when the user closes the OAuth popup", async () => {
    const mock = createMockPopupWindow()
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl: "https://slack.com/oauth/v2/authorize?state=s2",
      redirectUri: "https://assistant.heyditto.ai/slack/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      createWindow: () => mock.popup,
    })

    mock.winEmitter.emit("closed")
    expect(await handle.result).toEqual({ ok: false, code: "cancelled" })
  })

  it("ignores subframe did-fail-load errors and fails only on main-frame load failures", async () => {
    const mock = createMockPopupWindow()
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl: "https://slack.com/oauth/v2/authorize?state=s3",
      redirectUri: "https://assistant.heyditto.ai/slack/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      createWindow: () => mock.popup,
    })

    // Subframe load failure must not close or fail the OAuth flow.
    mock.wcEmitter.emit(
      "did-fail-load",
      {},
      -105,
      "ERR_NAME_NOT_RESOLVED",
      "https://analytics.example/frame",
      false
    )
    expect(mock.popup.close).not.toHaveBeenCalled()

    // Main-frame load failure settles as failed.
    mock.wcEmitter.emit(
      "did-fail-load",
      {},
      -105,
      "ERR_NAME_NOT_RESOLVED",
      "https://slack.com/oauth/v2/authorize?state=s3",
      true
    )
    expect(await handle.result).toEqual({ ok: false, code: "failed" })
  })

  it("rejects untrusted authorization URLs or non-allowlisted redirect URIs without creating a window", async () => {
    const createWindow = vi.fn()
    const badAuth = startDesktopOAuthAuthorize({
      authorizationUrl: "javascript:alert(1)",
      redirectUri: "https://assistant.heyditto.ai/slack/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      createWindow,
    })
    expect(await badAuth.result).toEqual({ ok: false, code: "invalid" })

    const badRedirect = startDesktopOAuthAuthorize({
      authorizationUrl: "https://slack.com/oauth/v2/authorize",
      redirectUri: "https://evil.example/slack/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      createWindow,
    })
    expect(await badRedirect.result).toEqual({ ok: false, code: "invalid" })
    expect(createWindow).not.toHaveBeenCalled()

    const openExternal = vi.fn(async () => {})
    const missingStateAuth = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=c1",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      createWindow,
      openExternal,
    })
    expect(await missingStateAuth.result).toEqual({
      ok: false,
      code: "invalid",
    })
    expect(openExternal).not.toHaveBeenCalled()
  })

  it("opens the system default browser and completes on a valid ditto://oauth/callback with matching state", async () => {
    const createWindow = vi.fn()
    const openExternal = vi.fn(async () => {})
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=c1&state=expected-state-123&code_challenge=abc&code_challenge_method=S256",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      createWindow,
      openExternal,
    })

    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(
      "https://accounts.google.com/o/oauth2/v2/auth?client_id=c1&state=expected-state-123&code_challenge=abc&code_challenge_method=S256"
    )
    expect(createWindow).not.toHaveBeenCalled()

    const hostedCallback =
      "https://assistant.heyditto.ai/google/callback?code=auth-code-99&state=expected-state-123"
    const deepLink = `ditto://oauth/callback?callback_url=${encodeURIComponent(hostedCallback)}`
    const dispatched = handle.handleCallbackUrl?.(deepLink)
    expect(dispatched).toEqual({ handled: true, accepted: true })

    expect(await handle.result).toEqual({
      ok: true,
      callbackUrl: hostedCallback,
    })
  })

  it("rejects state mismatch and wrong redirect URI on ditto://oauth/callback without resolving as ok", async () => {
    const openExternal = vi.fn(async () => {})
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=c1&state=real-state-abc",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      createWindow: vi.fn(),
      openExternal,
    })

    // Wrong host or callback path is rejected without aborting the live flow.
    const wrongHost = `ditto://oauth/callback?callback_url=${encodeURIComponent(
      "https://evil.example/google/callback?code=c1&state=real-state-abc"
    )}`
    expect(handle.handleCallbackUrl?.(wrongHost)).toEqual({
      handled: true,
      accepted: false,
      reason: "redirect_mismatch",
    })

    // Non-callback ditto:// URLs are ignored so other deep links still work.
    expect(handle.handleCallbackUrl?.("ditto://open/settings")).toEqual({
      handled: false,
      accepted: false,
      reason: "ignored",
    })

    // Mismatched OAuth state is rejected immediately and settles with state_mismatch.
    const badState = `ditto://oauth/callback?callback_url=${encodeURIComponent(
      "https://assistant.heyditto.ai/google/callback?code=c1&state=attacker-state"
    )}`
    expect(handle.handleCallbackUrl?.(badState)).toEqual({
      handled: true,
      accepted: false,
      reason: "state_mismatch",
    })
    expect(await handle.result).toEqual({
      ok: false,
      code: "state_mismatch",
    })

    // Missing state when expectedState was sent is also rejected immediately.
    const missingStateHandle = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?client_id=c1&state=real-state-abc",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      createWindow: vi.fn(),
      openExternal,
    })
    const missingState = `ditto://oauth/callback?callback_url=${encodeURIComponent(
      "https://assistant.heyditto.ai/google/callback?code=c1"
    )}`
    expect(missingStateHandle.handleCallbackUrl?.(missingState)).toEqual({
      handled: true,
      accepted: false,
      reason: "state_mismatch",
    })
    expect(await missingStateHandle.result).toEqual({
      ok: false,
      code: "state_mismatch",
    })
  })

  it("accepts a validated ditto://oauth/callback even after fallbackToPopup opened and cancels the fallback popup", async () => {
    const mock = createMockPopupWindow()
    const openExternal = vi.fn(async () => {
      throw new Error("openExternal returned late error")
    })
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?state=state-late-1",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      fallbackToPopup: true,
      createWindow: () => mock.popup,
      openExternal,
    })

    await Promise.resolve()
    await Promise.resolve()

    const callbackUrl =
      "https://assistant.heyditto.ai/google/callback?code=from-browser&state=state-late-1"
    expect(
      handle.handleCallbackUrl?.(
        `ditto://oauth/callback?callback_url=${encodeURIComponent(callbackUrl)}`
      )
    ).toEqual({ handled: true, accepted: true })
    expect(await handle.result).toEqual({
      ok: true,
      callbackUrl,
    })
    expect(mock.popup.close).toHaveBeenCalledTimes(1)
  })

  it("falls back to the embedded popup when openExternal fails and fallbackToPopup is true", async () => {
    const mock = createMockPopupWindow()
    const openExternal = vi.fn(async () => {
      throw new Error("no default browser configured")
    })
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=s9",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      fallbackToPopup: true,
      createWindow: () => mock.popup,
      openExternal,
    })

    await Promise.resolve()
    await Promise.resolve()

    expect(openExternal).toHaveBeenCalledTimes(1)
    expect(mock.getLoadedUrl()).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth?state=s9"
    )

    const preventDefault = vi.fn()
    mock.wcEmitter.emit(
      "will-redirect",
      { preventDefault },
      "https://assistant.heyditto.ai/google/callback?code=fallback-code&state=s9"
    )

    expect(await handle.result).toEqual({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/google/callback?code=fallback-code&state=s9",
      usedFallbackPopup: true,
    })
  })

  it("returns open_failed when openExternal fails and fallbackToPopup is false", async () => {
    const createWindow = vi.fn()
    const openExternal = vi.fn(async () => {
      throw new Error("openExternal unavailable")
    })
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?state=s10",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      mode: "system-browser",
      fallbackToPopup: false,
      createWindow,
      openExternal,
    })

    expect(await handle.result).toEqual({ ok: false, code: "open_failed" })
    expect(createWindow).not.toHaveBeenCalled()
  })

  it("defaults to popup mode and never calls openExternal when mode is omitted", async () => {
    const mock = createMockPopupWindow()
    const openExternal = vi.fn(async () => {})
    const handle = startDesktopOAuthAuthorize({
      authorizationUrl:
        "https://accounts.google.com/o/oauth2/v2/auth?state=s11",
      redirectUri: "https://assistant.heyditto.ai/google/callback",
      desktopAppOrigin: "ditto-desktop://app",
      isPackaged: true,
      createWindow: () => mock.popup,
      openExternal,
    })

    expect(openExternal).not.toHaveBeenCalled()
    expect(mock.getLoadedUrl()).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth?state=s11"
    )
    mock.winEmitter.emit("closed")
    expect(await handle.result).toEqual({ ok: false, code: "cancelled" })
  })

  it("validates system-browser authorization URLs and ditto://oauth/callback parsing strictly", () => {
    expect(
      isAllowedSystemBrowserOAuthAuthorizationUrl(
        "https://accounts.google.com/o/oauth2/v2/auth?state=1"
      )
    ).toBe(true)
    expect(
      isAllowedSystemBrowserOAuthAuthorizationUrl("ditto-desktop://app/login")
    ).toBe(false)
    expect(
      isAllowedSystemBrowserOAuthAuthorizationUrl("file:///etc/passwd")
    ).toBe(false)
    expect(
      isAllowedSystemBrowserOAuthAuthorizationUrl(
        "https://user:pass@accounts.google.com/o/oauth2/v2/auth"
      )
    ).toBe(false)

    const validDeepLink = `ditto://oauth/callback?callback_url=${encodeURIComponent(
      "https://assistant.heyditto.ai/slack/callback?code=1&state=2"
    )}`
    expect(parseDesktopOAuthCallbackUrl(validDeepLink)).toEqual({
      ok: true,
      callbackUrl:
        "https://assistant.heyditto.ai/slack/callback?code=1&state=2",
    })
    expect(
      parseDesktopOAuthCallbackUrl(
        "ditto://other/callback?callback_url=https://assistant.heyditto.ai/slack/callback"
      )
    ).toEqual({ ok: false })
    expect(parseDesktopOAuthCallbackUrl("ditto://oauth/callback")).toEqual({
      ok: false,
    })
    expect(
      extractDesktopOAuthCallbackUrlFromArgv([
        "Ditto.exe",
        "--flag",
        validDeepLink,
      ])
    ).toBe(validDeepLink)
    expect(
      extractDesktopOAuthCallbackUrlFromArgv(["Ditto.exe", "ditto://open"])
    ).toBeNull()
  })
})

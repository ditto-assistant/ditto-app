import { describe, expect, it } from "vitest"
import {
  classifyNavigationURL,
  classifyWindowOpenURL,
  createSecureWebPreferences,
  DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS,
  getDesktopContentSecurityPolicy,
  isAllowedDesktopAppURL,
  isAllowedExternalURL,
  isAuthPopupNavigationURL,
  isAuthPopupURL,
  isTeamSnapPopupNavigation,
  isTrustedAppURL,
  nativeAppPopupNavigation,
  resolveDesktopAppURL,
  shouldGrantDesktopPermissionCheck,
  shouldGrantDesktopPermissionRequest,
  shouldInjectDesktopContentSecurityPolicy,
  teamSnapPopupCallback,
  withDesktopContentSecurityPolicy,
} from "./security"

const hostedOrigin = "https://assistant.heyditto.ai"

describe("desktop security policy", () => {
  it("defaults packaged builds to the hosted Ditto app", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
      }).toString()
    ).toBe("https://assistant.heyditto.ai/")
  })

  it("defaults development builds to the local Vite server", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: false,
      }).toString()
    ).toBe("http://localhost:3000/")
  })

  it("allows an explicit desktop URL override", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        runtimeOverride: "https://staging-app.heyditto.ai",
      }).toString()
    ).toBe("https://staging-app.heyditto.ai/")
  })

  it("rejects desktop URL overrides outside trusted app and loopback origins", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        runtimeOverride: "https://example.com",
      }).toString()
    ).toBe("https://assistant.heyditto.ai/")
    expect(
      resolveDesktopAppURL({
        buildOverride: "file:///tmp/ditto.html",
        isPackaged: false,
      }).toString()
    ).toBe("http://localhost:3000/")
  })

  it("uses a build-time desktop URL when no runtime override is present", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "https://app.heyditto.ai",
        isPackaged: true,
      }).toString()
    ).toBe("https://app.heyditto.ai/")
  })

  it("uses a packaged release channel when no explicit URL is present", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        releaseChannel: "production",
      }).toString()
    ).toBe("https://assistant.heyditto.ai/")
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        releaseChannel: "staging",
      }).toString()
    ).toBe("https://staging-app.heyditto.ai/")
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        releaseChannel: "dev",
      }).toString()
    ).toBe("https://ditto-app-dev.web.app/")
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        releaseChannel: " STAGING ",
      }).toString()
    ).toBe("https://staging-app.heyditto.ai/")
  })

  it("ignores release channels for development builds without an explicit URL", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: false,
        releaseChannel: "staging",
      }).toString()
    ).toBe("http://localhost:3000/")
  })

  it("falls back from an unknown release channel to the packaged default", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        releaseChannel: "preview",
      }).toString()
    ).toBe("https://assistant.heyditto.ai/")
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        releaseChannel: "development",
      }).toString()
    ).toBe("https://assistant.heyditto.ai/")
  })

  it("prefers the runtime desktop URL over the build-time URL", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "https://app.heyditto.ai",
        isPackaged: true,
        releaseChannel: "staging",
        runtimeOverride: "http://127.0.0.1:4100",
      }).toString()
    ).toBe("http://127.0.0.1:4100/")
  })

  it("uses the release channel when the runtime desktop URL is empty", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "",
        isPackaged: true,
        releaseChannel: "staging",
        runtimeOverride: "",
      }).toString()
    ).toBe("https://staging-app.heyditto.ai/")
  })

  it("falls back from an invalid runtime URL to a valid build-time URL", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "https://staging-app.heyditto.ai",
        isPackaged: true,
        runtimeOverride: "https://example.com",
      }).toString()
    ).toBe("https://staging-app.heyditto.ai/")
  })

  it("allows only trusted app and loopback URLs as wrapped desktop app URLs", () => {
    expect(
      isAllowedDesktopAppURL(new URL("https://assistant.heyditto.ai"))
    ).toBe(true)
    expect(isAllowedDesktopAppURL(new URL("https://app.heyditto.ai"))).toBe(
      true
    )
    expect(isAllowedDesktopAppURL(new URL("http://localhost:3000"))).toBe(true)
    expect(isAllowedDesktopAppURL(new URL("http://127.0.0.1:4100"))).toBe(true)
    expect(isAllowedDesktopAppURL(new URL("https://example.com"))).toBe(false)
    expect(isAllowedDesktopAppURL(new URL("http://app.heyditto.ai"))).toBe(
      false
    )
  })

  it("allows trusted app origins in the Electron window", () => {
    expect(
      isTrustedAppURL("https://assistant.heyditto.ai/chat", hostedOrigin)
    ).toBe(true)
    expect(isTrustedAppURL("https://app.heyditto.ai/chat", hostedOrigin)).toBe(
      true
    )
    expect(
      isTrustedAppURL("https://staging-app.heyditto.ai/chat", hostedOrigin)
    ).toBe(true)
  })

  it("does not treat lookalike app domains as trusted app origins", () => {
    expect(
      isTrustedAppURL(
        "https://assistant.heyditto.ai.evil.example",
        hostedOrigin
      )
    ).toBe(false)
    expect(isTrustedAppURL("http://app.heyditto.ai/chat", hostedOrigin)).toBe(
      false
    )
  })

  it("allows only HTTPS OAuth popup routes and app URLs", () => {
    expect(
      isAuthPopupURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        hostedOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://github.com/login/oauth/authorize", hostedOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://api.twitter.com/oauth/authenticate", hostedOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://appleid.apple.com/auth/authorize", hostedOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://twitter.com/i/oauth2/authorize", hostedOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://x.com/i/oauth2/authorize", hostedOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://github.com/ditto-assistant", hostedOrigin)
    ).toBe(false)
    expect(isAuthPopupURL("https://github.com/login", hostedOrigin)).toBe(false)
    expect(
      isAuthPopupURL("https://accounts.google.com/profile", hostedOrigin)
    ).toBe(false)
    expect(
      isAuthPopupURL("http://accounts.google.com/oauth", hostedOrigin)
    ).toBe(false)
  })

  it("allows only trusted app auth callbacks as auth popup URLs", () => {
    expect(
      isAuthPopupURL(
        "https://assistant.heyditto.ai/__/auth/handler",
        hostedOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL(
        "https://ditto-app-dev.firebaseapp.com/__/auth/handler",
        hostedOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://heyditto.ai/__/auth/handler", hostedOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL(
        "https://ditto-app-dev.firebaseapp.com/__/auth/iframe?apiKey=test",
        hostedOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://assistant.heyditto.ai/chat", hostedOrigin)
    ).toBe(false)
    expect(isTrustedAppURL("https://heyditto.ai/chat", hostedOrigin)).toBe(
      false
    )
  })

  it("allows provider login redirects only after an auth popup is created", () => {
    for (const url of [
      "https://accounts.google.com/v3/signin/identifier",
      "https://github.com/login?return_to=%2Flogin%2Foauth%2Fauthorize",
      "https://github.com/session",
      "https://api.twitter.com/oauth/authenticate?oauth_token=test",
      "https://twitter.com/i/flow/login",
      "https://x.com/i/flow/login",
      "https://appleid.apple.com/sign-in",
    ]) {
      expect(isAuthPopupNavigationURL(url, hostedOrigin)).toBe(true)
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowAuthNavigation: true,
        })
      ).toBe("allow-in-app")
    }

    expect(
      classifyNavigationURL("https://github.com/login", hostedOrigin)
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL("https://github.com/login", hostedOrigin)
    ).toBe("open-external")
  })

  it("allowlists trusted HTTPS external domains and subdomains", () => {
    for (const url of [
      "https://checkout.stripe.com/session/test",
      "https://docs.heyditto.ai/start",
      "https://github.com/ditto-assistant",
      "https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp",
      "https://code.claude.com/docs/en/mcp",
      "https://developers.openai.com/codex/mcp",
      "https://platform.openai.com/api-keys",
      "https://opencode.ai/docs/cli/#add",
      "https://cursor.com/docs/mcp",
      "https://antigravity.google/docs/mcp",
      "https://console.anthropic.com/settings/keys",
      "https://openrouter.ai/keys",
      "https://build.nvidia.com/",
      "https://cloud.cerebras.ai/platform/",
      "https://chutes.ai/app/api",
      "https://aistudio.google.com/app/apikey",
      "https://www.desearch.ai/docs/guide/apis/api-keys",
      "https://api.search.brave.com/app/keys",
      "https://www.perplexity.ai/settings/api",
      "https://console.cloud.google.com/apis/credentials",
      "https://platform.parallel.ai/settings/api-keys",
      "https://dashboard.exa.ai/api-keys",
      "https://jina.ai/api-dashboard/",
      "https://www.firecrawl.dev/app/api-keys",
      "https://clawhub.ai/ditto/ditto",
      "https://docs.openclaw.ai/",
      "https://documentation.openclaw.ai/clawhub",
      "https://heyditto.ai/docs/openclaw",
    ]) {
      expect(isAllowedExternalURL(url), url).toBe(true)
    }
  })

  it("blocks unsafe external protocols and lookalike domains", () => {
    expect(
      isAllowedExternalURL("http://checkout.stripe.com/session/test")
    ).toBe(false)
    expect(isAllowedExternalURL("https://stripe.com.evil.example")).toBe(false)
    expect(isAllowedExternalURL("https://openai.com.evil.example")).toBe(false)
    expect(isAllowedExternalURL("https://claude.com.evil.example")).toBe(false)
    expect(isAllowedExternalURL("file:///etc/passwd")).toBe(false)
    expect(isAllowedExternalURL("ditto://auth/callback")).toBe(false)
  })

  it("classifies main-window navigation separately from external handoffs", () => {
    expect(
      classifyNavigationURL("https://assistant.heyditto.ai/chat", hostedOrigin)
    ).toBe("allow-in-app")
    expect(
      classifyNavigationURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        hostedOrigin
      )
    ).toBe("open-external")
    expect(
      classifyNavigationURL(
        "https://checkout.stripe.com/session/test",
        hostedOrigin
      )
    ).toBe("open-external")
    expect(classifyNavigationURL("https://example.com", hostedOrigin)).toBe(
      "block"
    )
  })

  it("allows OAuth provider navigation only inside auth popup windows", () => {
    expect(
      classifyNavigationURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        hostedOrigin,
        {
          allowAuthNavigation: true,
        }
      )
    ).toBe("allow-in-app")
  })

  it("allows OAuth popups but hands normal external windows to the browser", () => {
    expect(
      classifyWindowOpenURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        hostedOrigin
      )
    ).toBe("allow-auth-popup")
    expect(
      classifyWindowOpenURL("https://github.com/ditto-assistant", hostedOrigin)
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL("https://assistant.heyditto.ai/chat", hostedOrigin)
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL(
        "https://checkout.stripe.com/session/test",
        hostedOrigin
      )
    ).toBe("open-external")
    expect(classifyWindowOpenURL("https://example.com", hostedOrigin)).toBe(
      "block"
    )
  })

  it("restricts the TeamSnap authorization popup to its registered callback and sign-in origins", () => {
    const callback =
      "https://api.heyditto.ai/api/v5/connected-apps/teamsnap/oauth/callback"
    const authorization = (target: string) =>
      "https://auth.teamsnap.com/oauth/authorize?redirect_uri=" +
      encodeURIComponent(target)
    const parsed = teamSnapPopupCallback(authorization(callback))
    expect(parsed?.href).toBe(callback)
    expect(
      teamSnapPopupCallback(
        authorization(
          callback.replace("api.heyditto.ai", "staging-api.heyditto.ai")
        )
      )?.hostname
    ).toBe("staging-api.heyditto.ai")
    expect(teamSnapPopupCallback(authorization(callback + "/other"))).toBeNull()
    expect(
      teamSnapPopupCallback(authorization("https://example.org/oauth/callback"))
    ).toBeNull()
    expect(teamSnapPopupCallback("https://auth.teamsnap.com/login")).toBeNull()
    expect(
      teamSnapPopupCallback(authorization(callback) + "&redirect_uri=")
    ).toBeNull()
    expect(classifyNavigationURL(authorization(callback), hostedOrigin)).toBe(
      "block"
    )

    expect(isTeamSnapPopupNavigation(callback + "?code=example", parsed!)).toBe(
      true
    )
    expect(
      isTeamSnapPopupNavigation("https://identity.teamsnap.com/login", parsed!)
    ).toBe(true)
    expect(
      isTeamSnapPopupNavigation("https://api.heyditto.ai/other", parsed!)
    ).toBe(false)
    expect(
      isTeamSnapPopupNavigation("https://example.org/login", parsed!)
    ).toBe(false)
  })

  it("keeps GroupMe authorization and confirmation on the initiating API origin", () => {
    const base = "https://api.heyditto.ai/api/v5/connected-apps/groupme"
    const authorize = base + "/authorize?state=" + "a".repeat(64)
    const navigate = nativeAppPopupNavigation(authorize, hostedOrigin)
    expect(navigate).not.toBeNull()
    expect(
      nativeAppPopupNavigation(
        authorize.replace("api.", "staging-api."),
        hostedOrigin
      )
    ).not.toBeNull()
    expect(
      nativeAppPopupNavigation(
        authorize.replace("api.heyditto.ai", "other.example"),
        hostedOrigin
      )
    ).toBeNull()
    expect(
      nativeAppPopupNavigation(authorize + "&state=other", hostedOrigin)
    ).toBeNull()
    expect(nativeAppPopupNavigation(base + "/confirm", hostedOrigin)).toBeNull()
    expect(
      nativeAppPopupNavigation(
        authorize.replace("https:", "http:"),
        hostedOrigin
      )
    ).toBeNull()
    expect(
      nativeAppPopupNavigation(
        authorize.replace("https://", "https://name@"),
        hostedOrigin
      )
    ).toBeNull()

    expect(navigate?.("https://oauth.groupme.com/oauth/authorize")).toBe(true)
    expect(navigate?.(base + "/oauth/callback?access_token=placeholder")).toBe(
      true
    )
    expect(navigate?.(base + "/confirm?state=example")).toBe(true)
    expect(navigate?.(hostedOrigin + "/connections/apps")).toBe(true)
    expect(navigate?.(hostedOrigin + "/chat")).toBe(false)
    expect(navigate?.(base + "/providers/groupme-native/connect")).toBe(false)
    expect(navigate?.(base.replace("api.", "staging-api.") + "/confirm")).toBe(
      false
    )
    expect(navigate?.("https://oauth.groupme.com.other.example/")).toBe(false)
    expect(navigate?.("https://user@oauth.groupme.com/")).toBe(false)
  })

  it("creates locked-down Electron webPreferences", () => {
    expect(
      createSecureWebPreferences({
        devTools: false,
        preload: "/app/preload.js",
      })
    ).toEqual({
      contextIsolation: true,
      devTools: false,
      nodeIntegration: false,
      preload: "/app/preload.js",
      sandbox: true,
      webSecurity: true,
    })
  })

  it("allows trusted main-frame audio media permission requests for live mode", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(true)

    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        mediaType: "audio",
        permission: "media",
        requestingOrigin: hostedOrigin,
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(true)
  })

  it("denies desktop permission requests outside trusted audio capture", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        mediaTypes: ["video"],
        permission: "media",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "https://evil.example/chat",
        securityOrigin: "https://evil.example",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: false,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "geolocation",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        mediaType: "video",
        permission: "media",
        requestingOrigin: hostedOrigin,
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(false)
  })

  it("allows trusted main-frame clipboard writes", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "clipboard-sanitized-write",
        requestingUrl: "https://assistant.heyditto.ai/chat",
      })
    ).toBe(true)

    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "clipboard-sanitized-write",
        requestingOrigin: hostedOrigin,
        requestingUrl: "https://assistant.heyditto.ai/chat",
      })
    ).toBe(true)
  })

  it("denies clipboard access outside trusted main-frame writes", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "clipboard-read",
        requestingUrl: "https://assistant.heyditto.ai/chat",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "clipboard-sanitized-write",
        requestingUrl: "https://evil.example/chat",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: false,
        permission: "clipboard-sanitized-write",
        requestingOrigin: hostedOrigin,
        requestingUrl: "https://assistant.heyditto.ai/chat",
      })
    ).toBe(false)
  })

  it("defines a desktop CSP that blocks high-risk document capabilities", () => {
    expect(getDesktopContentSecurityPolicy()).toContain("default-src 'self'")
    expect(getDesktopContentSecurityPolicy()).toContain("object-src 'none'")
    expect(getDesktopContentSecurityPolicy()).toContain("base-uri 'self'")
    expect(getDesktopContentSecurityPolicy()).toContain(
      "frame-ancestors 'none'"
    )
    expect(getDesktopContentSecurityPolicy()).toContain(
      "connect-src 'self' https: wss: ws:"
    )
  })

  it("allows Firebase Auth's Google popup loader scripts in desktop CSP", () => {
    expect(getDesktopContentSecurityPolicy()).toContain(
      "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com https://plausible.io"
    )
  })

  it("enumerates only OAuth provider origins for desktop sign-out cleanup", () => {
    expect(DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS).toEqual([
      "https://accounts.google.com",
      "https://github.com",
      "https://appleid.apple.com",
      "https://api.twitter.com",
      "https://api.x.com",
      "https://twitter.com",
      "https://x.com",
    ])
    expect(DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS).not.toContain(hostedOrigin)
  })

  it("injects desktop CSP only for trusted wrapped app documents", () => {
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "https://assistant.heyditto.ai/",
        hostedOrigin
      )
    ).toBe(true)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "http://127.0.0.1:3000/",
        hostedOrigin
      )
    ).toBe(true)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "https://accounts.google.com/o/oauth2/v2/auth",
        hostedOrigin
      )
    ).toBe(false)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "https://example.com/",
        hostedOrigin
      )
    ).toBe(false)
  })

  it("does not inject desktop CSP into Firebase auth widget routes", () => {
    for (const url of [
      "https://assistant.heyditto.ai/__/auth/iframe?apiKey=test",
      "https://assistant.heyditto.ai/__/auth/handler?apiKey=test",
      "https://ditto-app-dev.firebaseapp.com/__/auth/iframe?apiKey=test",
      "https://ditto-app-dev.firebaseapp.com/__/auth/handler?apiKey=test",
    ]) {
      expect(
        shouldInjectDesktopContentSecurityPolicy(url, hostedOrigin),
        url
      ).toBe(false)
    }
  })

  it("preserves an existing CSP header from the wrapped hosted app", () => {
    const headers = {
      "content-security-policy": ["default-src 'self'"],
    }

    expect(
      withDesktopContentSecurityPolicy(
        headers,
        "https://assistant.heyditto.ai/",
        hostedOrigin
      )
    ).toBe(headers)
  })

  it("adds CSP to wrapped app responses when the hosted app does not send one", () => {
    expect(
      withDesktopContentSecurityPolicy(
        {
          "cache-control": ["no-store"],
        },
        "https://assistant.heyditto.ai/",
        hostedOrigin
      )
    ).toEqual({
      "Content-Security-Policy": [getDesktopContentSecurityPolicy()],
      "cache-control": ["no-store"],
    })
  })
})

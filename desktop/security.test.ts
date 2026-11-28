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
  isTrustedAppURL,
  resolveDesktopAppURL,
  shouldGrantDesktopPermissionCheck,
  shouldGrantDesktopPermissionRequest,
  shouldInjectDesktopContentSecurityPolicy,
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

  describe("Slack bot installation", () => {
    const authorization = (callback: string) =>
      new URL(
        "https://slack.com/oauth/v2/authorize?" +
          new URLSearchParams({
            client_id: "123456789.987654321",
            scope: "commands,chat:write",
            user_scope: "search:read",
            redirect_uri: callback,
            state: "fixture-state",
          })
      )

    it.each([hostedOrigin, "https://app.heyditto.ai", "http://localhost:3000"])(
      "opens workspace authorization for an app callback on %s",
      (origin) => {
        const url = authorization(origin + "/slack/callback")
        expect(classifyWindowOpenURL(url.href, origin)).toBe("allow-auth-popup")
        expect(classifyNavigationURL(url.href, origin)).toBe("block")
      }
    )

    it.each([
      "https://example.com/slack/callback",
      "https://assistant.heyditto.ai.evil.example/slack/callback",
      "https://assistant.heyditto.ai:444/slack/callback",
      "https://user@assistant.heyditto.ai/slack/callback",
      hostedOrigin + "/connect/oauth/slack",
      hostedOrigin + "/slack/callback?next=unauthorized",
      "http://localhost:9999/slack/callback",
    ])("blocks a Slack install popup with callback %s", (callback) => {
      expect(
        classifyWindowOpenURL(authorization(callback).href, hostedOrigin)
      ).toBe("block")
    })

    it.each([hostedOrigin, "https://app.heyditto.ai", "http://localhost:3000"])(
      "opens Slack history authorization on %s when it requests user scopes",
      (origin) => {
        const url = authorization(origin + "/connect/oauth/slack")
        url.searchParams.delete("scope")
        expect(classifyWindowOpenURL(url.href, origin)).toBe("allow-auth-popup")
        expect(classifyNavigationURL(url.href, origin)).toBe("block")
        url.searchParams.delete("user_scope")
        expect(classifyWindowOpenURL(url.href, origin)).toBe("block")
      }
    )

    it("requires state and an unambiguous redirect URL", () => {
      const url = authorization(hostedOrigin + "/slack/callback")
      url.searchParams.delete("state")
      expect(classifyWindowOpenURL(url.href, hostedOrigin)).toBe("block")
      url.searchParams.set("state", "fixture-state")
      url.searchParams.append(
        "redirect_uri",
        "https://example.com/slack/callback"
      )
      expect(classifyWindowOpenURL(url.href, hostedOrigin)).toBe("block")
    })

    it.each([
      "https://workspace.slack.com/oauth?selected_team_id=T0TEST",
      "https://slack.com/signin",
      "https://workspace.slack.com/sign_in",
    ])("keeps %s in an active Slack install popup", (url) => {
      expect(classifyWindowOpenURL(url, hostedOrigin)).toBe("block")
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowAuthNavigation: true,
        })
      ).toBe("block")
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowAuthNavigation: true,
          allowConnectorAuthorizationNavigation: "slack",
        })
      ).toBe("allow-in-app")
    })

    it.each([
      "http://workspace.slack.com/oauth",
      "https://workspace.slack.com:444/oauth",
      "https://user@workspace.slack.com/oauth",
      "https://workspace.slack.com.example.com/oauth",
      "https://workspace.slack.com/archives",
      "https://example.com/signin",
    ])("blocks %s even inside a Slack install popup", (url) => {
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowAuthNavigation: true,
          allowConnectorAuthorizationNavigation: "slack",
        })
      ).toBe("block")
    })
  })

  describe("Discord chat history authorization", () => {
    const authorize = (callback: string, scope = "identify guilds"): URL =>
      new URL(
        "https://discord.com/oauth2/authorize?" +
          new URLSearchParams({
            client_id: "1533995187397722212",
            response_type: "code",
            scope,
            state: "fixture-state",
            redirect_uri: callback,
          })
      )

    it.each([hostedOrigin, "https://app.heyditto.ai", "http://localhost:3000"])(
      "allows a clean Discord chat history callback on %s",
      (origin) => {
        const url = authorize(origin + "/connect/oauth/discord")
        expect(classifyWindowOpenURL(url.href, origin)).toBe("allow-auth-popup")
        expect(classifyNavigationURL(url.href, origin)).toBe("block")
      }
    )

    it.each([
      ["identify", hostedOrigin + "/connect/oauth/discord"],
      ["identify guilds bot", hostedOrigin + "/connect/oauth/discord"],
      ["identify guilds", hostedOrigin + "/connect/oauth/slack"],
      ["identify guilds", hostedOrigin + "/connect/oauth/discord?next=bad"],
      ["identify guilds", "https://example.test/connect/oauth/discord"],
    ])(
      "blocks Discord history authorization for scope %s and callback %s",
      (scope, callback) => {
        expect(
          classifyWindowOpenURL(authorize(callback, scope).href, hostedOrigin)
        ).toBe("block")
      }
    )

    it("follows a matching Discord login only inside the Discord history window", () => {
      const expected = authorize(hostedOrigin + "/connect/oauth/discord")
      const login = new URL("https://discord.com/login")
      login.searchParams.set("redirect_to", expected.pathname + expected.search)
      expect(classifyWindowOpenURL(login.href, hostedOrigin)).toBe("block")
      expect(
        classifyNavigationURL(login.href, hostedOrigin, {
          allowAuthNavigation: true,
          allowConnectorAuthorizationNavigation: "slack",
        })
      ).toBe("block")
      expect(
        classifyNavigationURL(login.href, hostedOrigin, {
          allowConnectorAuthorizationNavigation: "discord",
        })
      ).toBe("allow-in-app")
      login.searchParams.set(
        "redirect_to",
        "https://example.test/oauth2/authorize"
      )
      expect(
        classifyNavigationURL(login.href, hostedOrigin, {
          allowConnectorAuthorizationNavigation: "discord",
        })
      ).toBe("block")
    })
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
    expect(isAllowedExternalURL("discord://-/channels/@me/12345678901234567")).toBe(true)
    expect(isAllowedExternalURL("Discord://-/channels/@me/12345678901234567")).toBe(true)
    expect(isAllowedExternalURL("discord:\n//-/channels/@me/12345678901234567")).toBe(false)
    expect(isAllowedExternalURL("https://discord.com/channels/@me/12345678901234567")).toBe(true)
    expect(isAllowedExternalURL("https://discord.com/channels/@me/12345678901234567?redirect=evil")).toBe(false)
    expect(isAllowedExternalURL("https://discord.com:8080/channels/@me/12345678901234567")).toBe(false)
    expect(isAllowedExternalURL("https://user:pass@discord.com/channels/@me/12345678901234567")).toBe(false)
    expect(isAllowedExternalURL("discord://-/channels/12345678901234567/12345678901234568/threads/12345678901234569")).toBe(true)
    expect(isAllowedExternalURL("discord://-/channels/@me/12345678901234567/../../evil")).toBe(false)
    expect(isAllowedExternalURL("discord://evil.example/channels/12345678901234567")).toBe(false)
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

  it("allows the wrapped app to fetch blob URLs for attachment previews", () => {
    const connectSources = getDesktopContentSecurityPolicy()
      .split("; ")
      .find((directive) => directive.startsWith("connect-src "))
      ?.split(" ")

    expect(connectSources).toContain("blob:")
  })

  it("allows Firebase Auth's Google popup loader scripts in desktop CSP", () => {
    expect(getDesktopContentSecurityPolicy()).toContain(
      "script-src 'self' 'unsafe-inline' https://apis.google.com https://www.gstatic.com https://plausible.io"
    )
  })

  it("enumerates only OAuth provider origins for desktop sign-out cleanup", () => {
    expect(DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS).toEqual([
      "https://discord.com",
      "https://accounts.google.com",
      "https://github.com",
      "https://appleid.apple.com",
      "https://api.twitter.com",
      "https://api.x.com",
      "https://twitter.com",
      "https://x.com",
      "https://slack.com",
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

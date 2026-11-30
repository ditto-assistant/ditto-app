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
  isConnectionPopupNavigationURL,
  isTrustedAppURL,
  resolveDesktopAppURL,
  isDesktopClipboardReadConsentRequest,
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

  describe("desktop Home link handoffs", () => {
    it("opens Slack message permalinks from workspace hosts", () => {
      for (const url of [
        "https://heyditto.slack.com/archives/C08QW3RTY7ZK/p1762560431227839?thread_ts=1762560012.112939&cid=C08QW3RTY7ZK",
        "https://another-workspace.slack.com/archives/D01234567/p1762560431227839",
      ]) {
        expect(classifyWindowOpenURL(url, hostedOrigin), url).toBe(
          "open-external"
        )
        expect(classifyNavigationURL(url, hostedOrigin), url).toBe(
          "open-external"
        )
      }
    })

    it("blocks other Slack routes and lookalike workspace hosts", () => {
      for (const url of [
        "https://heyditto.slack.com/archives/C08QW3RTY7ZK",
        "https://heyditto.slack.com/archives/C08QW3RTY7ZK/not-a-message",
        "https://heyditto.slack.com/redirect",
        "https://heyditto.slack.com.example/archives/C08QW3RTY7ZK/p1762560431227839",
        "https://heyditto.slack.com:8443/archives/C08QW3RTY7ZK/p1762560431227839",
      ]) {
        expect(isAllowedExternalURL(url), url).toBe(false)
      }
    })

    it("hands Linear issue links to the external browser", () => {
      for (const url of [
        "https://linear.app/ditto/issue/ENG-42",
        "https://linear.app/ditto/issue/ENG-42/fix-sync?view=activity#comment",
      ]) {
        expect(isAllowedExternalURL(url), url).toBe(true)
        expect(classifyWindowOpenURL(url, hostedOrigin), url).toBe(
          "open-external"
        )
      }
    })

    it("blocks other Linear routes and noncanonical issue origins", () => {
      for (const url of [
        "http://linear.app/ditto/issue/ENG-42",
        "https://linear.app:8443/ditto/issue/ENG-42",
        "https://user@linear.app/ditto/issue/ENG-42",
        "https://linear.app.example.com/ditto/issue/ENG-42",
        "https://workspace.linear.app/ditto/issue/ENG-42",
        "https://linear.app/ditto/settings",
        "https://linear.app/ditto/issue/",
        "https://linear.app/ditto%2Fsettings/issue/ENG-42",
      ]) {
        expect(isAllowedExternalURL(url), url).toBe(false)
        expect(classifyWindowOpenURL(url, hostedOrigin), url).toBe("block")
      }
    })

    it("hands Home's Jira issues, Figma files and YouTube videos to the browser", () => {
      for (const url of [
        "https://omniaura-team.atlassian.net/browse/DITTO-2397#comment-12",
        "https://another-team.atlassian.net/browse/ENG-42",
        "https://www.figma.com/design/AbC123/Home-Links-v2?node-id=1-2",
        "https://www.figma.com/file/AbC123",
        "https://www.figma.com/board/AbC123/Home-Links-v2",
        "https://www.figma.com/proto/AbC123/Preview",
        "https://www.figma.com/slides/AbC123/Slides",
        "https://www.figma.com/deck/AbC123/Slides",
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30",
        "https://www.youtube.com/shorts/dQw4w9WgXcQ",
      ]) {
        expect(classifyWindowOpenURL(url, hostedOrigin), url).toBe(
          "open-external"
        )
      }
    })

    it("limits those Home handoffs to known provider hosts and content routes", () => {
      for (const url of [
        "https://omniaura-team.atlassian.net.evil.example/browse/DITTO-2397",
        "https://omniaura-team.atlassian.net/browse/not-an-issue",
        "https://omniaura-team.atlassian.net/plugins/servlet/redirect",
        "https://www.figma.com/settings",
        "https://www.figma.com/design/",
        "https://user@www.figma.com/design/AbC123/Home-Links-v2",
        "https://www.figma.com:8443/design/AbC123/Home-Links-v2",
        "http://www.youtube.com/watch?v=dQw4w9WgXcQ",
        "https://www.youtube.com/redirect?v=dQw4w9WgXcQ",
        "https://www.youtube.com/watch?v=not-a-video-id",
      ]) {
        expect(classifyWindowOpenURL(url, hostedOrigin), url).toBe("block")
      }
    })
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
      isAllowedExternalURL("discord://-/channels/@me/12345678901234567")
    ).toBe(true)
    expect(
      isAllowedExternalURL("Discord://-/channels/@me/12345678901234567")
    ).toBe(true)
    expect(
      isAllowedExternalURL("discord:\n//-/channels/@me/12345678901234567")
    ).toBe(false)
    expect(
      isAllowedExternalURL("https://discord.com/channels/@me/12345678901234567")
    ).toBe(true)
    expect(
      isAllowedExternalURL(
        "https://discord.com/channels/@me/12345678901234567?redirect=evil"
      )
    ).toBe(false)
    expect(
      isAllowedExternalURL(
        "https://discord.com:8080/channels/@me/12345678901234567"
      )
    ).toBe(false)
    expect(
      isAllowedExternalURL(
        "https://user:pass@discord.com/channels/@me/12345678901234567"
      )
    ).toBe(false)
    expect(
      isAllowedExternalURL(
        "discord://-/channels/12345678901234567/12345678901234568/threads/12345678901234569"
      )
    ).toBe(true)
    expect(
      isAllowedExternalURL(
        "discord://-/channels/@me/12345678901234567/../../evil"
      )
    ).toBe(false)
    expect(
      isAllowedExternalURL("discord://evil.example/channels/12345678901234567")
    ).toBe(false)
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

  it("routes only trusted main-frame clipboard reads to the user prompt", () => {
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "clipboard-read",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(true)
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "clipboard-read",
        requestingUrl: "https://evil.example/chat",
        securityOrigin: "https://evil.example",
      })
    ).toBe(false)
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: false,
        permission: "clipboard-read",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
      })
    ).toBe(false)
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: hostedOrigin,
        isMainFrame: true,
        permission: "geolocation",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: hostedOrigin,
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

  it("restricts Google Messages sign-in window navigation to HTTPS Google auth and Messages hosts", () => {
    for (const url of [
      "https://accounts.google.com/AccountChooser?continue=https://messages.google.com/web/config",
      "https://accounts.google.co.uk/v3/signin/identifier",
      "https://messages.google.com/web/config",
      "https://myaccount.google.com/security",
      "https://consent.google.com/m",
      "https://accounts.youtube.com/accounts/SetSID",
    ]) {
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowGoogleMessagesSignIn: true,
        }),
        url
      ).toBe("allow-in-app")
    }

    for (const url of [
      "http://accounts.google.com/AccountChooser",
      "https://accounts.google.cab/v3/signin/identifier",
      "https://example.com/",
      "https://assistant.heyditto.ai/",
      "https://messages.google.com.evil.example/web",
      "https://user:pass@messages.google.com/web/config",
      "javascript:alert(1)",
    ]) {
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowGoogleMessagesSignIn: true,
        }),
        url
      ).toBe("block")
    }
  })

  // FB-13: a connect button (Jira via Composio, connector OAuth, MCP sign-in)
  // opens a blank window inside the click and only later points it at the
  // provider. Denying the blank open made window.open return null, so the
  // web app stopped at "Allow pop-ups" and the sign-in never opened.
  it("lets the app window open a blank connection popup", () => {
    for (const url of ["", "about:blank"]) {
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { openerIsDesktopApp: true })
      ).toBe("allow-connection-popup")
      // A popup or third-party page may not chain further blank windows.
      expect(classifyWindowOpenURL(url, hostedOrigin)).toBe("block")
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { openerIsDesktopApp: false })
      ).toBe("block")
    }
    // Only the exact blank URL qualifies.
    for (const url of ["about:blank#x", "about:srcdoc", "javascript:alert(1)"])
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { openerIsDesktopApp: true })
      ).toBe("block")
    // A real URL is still classified as before, whoever opened it.
    expect(
      classifyWindowOpenURL("https://example.com/x", hostedOrigin, {
        openerIsDesktopApp: true,
      })
    ).toBe("block")
  })

  it("opens a provider authorize popup in-app only for app popups", () => {
    const slack = "https://slack.com/oauth/v2/authorize?client_id=x&state=y"
    const discord = "https://discord.com/oauth2/authorize?client_id=x"
    for (const url of [slack, discord]) {
      expect(
        classifyWindowOpenURL(url, hostedOrigin, {
          openerIsDesktopApp: true,
          popupWindow: true,
        })
      ).toBe("allow-connection-popup")
      // Before FB-13 these were denied outright.
      expect(classifyWindowOpenURL(url, hostedOrigin)).toBe("block")
      // A tab-style link is not a popup; a third-party page is not the app.
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { openerIsDesktopApp: true })
      ).toBe("block")
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { popupWindow: true })
      ).toBe("block")
    }
    // Links keep going to the system browser.
    expect(
      classifyWindowOpenURL("https://docs.heyditto.ai/start", hostedOrigin, {
        openerIsDesktopApp: true,
      })
    ).toBe("open-external")
    // Auth popups keep their own, narrower category.
    expect(
      classifyWindowOpenURL(
        "https://github.com/login/oauth/authorize?client_id=x",
        hostedOrigin,
        { openerIsDesktopApp: true, popupWindow: true }
      )
    ).toBe("allow-auth-popup")
    expect(
      classifyWindowOpenURL("http://slack.com/oauth", hostedOrigin, {
        openerIsDesktopApp: true,
        popupWindow: true,
      })
    ).toBe("block")
  })

  it("lets a connection popup reach the provider and come back", () => {
    for (const url of [
      "https://connect.composio.dev/link/lk_test",
      "https://backend.composio.dev/api/v3/s/abc",
      "https://auth.atlassian.com/authorize?client_id=x&state=y",
      "https://id.atlassian.com/login",
      "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
      "https://mcp.example.com/oauth/authorize",
      `${hostedOrigin}/settings/apps?composio_connection=complete`,
      // A local MCP server's sign-in, as the web app's safeAuthorizationURL allows.
      "http://localhost:8080/authorize?state=x",
      "http://127.0.0.1:3000/oauth/authorize",
      "http://[::1]:3000/oauth/authorize",
    ]) {
      expect(isConnectionPopupNavigationURL(url, hostedOrigin)).toBe(true)
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowConnectionNavigation: true,
        })
      ).toBe("allow-in-app")
    }
    for (const url of [
      "http://connect.composio.dev/link/lk_test",
      "http://192.168.1.10/authorize",
      "http://localhost.evil.com/authorize",
      "http://user:pass@localhost:8080/authorize",
      "https://user:pass@auth.atlassian.com/authorize",
      "javascript:alert(1)",
      "data:text/html,hi",
      "file:///etc/passwd",
      "https://auth.atlassian.com/\u0000x",
    ]) {
      expect(isConnectionPopupNavigationURL(url, hostedOrigin)).toBe(false)
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowConnectionNavigation: true,
        })
      ).toBe("block")
    }
    // The main window and other popups keep the old, narrow policy.
    expect(
      classifyNavigationURL(
        "https://connect.composio.dev/link/lk_test",
        hostedOrigin
      )
    ).toBe("block")
  })
})

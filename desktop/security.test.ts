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
  isDiscordCaptchaNavigationURL,
  isTrustedAppURL,
  resolveDesktopAppURL,
  isDesktopClipboardReadConsentRequest,
  shouldGrantDesktopPermissionCheck,
  shouldGrantDesktopPermissionRequest,
  shouldInjectDesktopContentSecurityPolicy,
  withDesktopContentSecurityPolicy,
} from "./security"

const hostedOrigin = "https://assistant.heyditto.ai"
const discordAuthorizationURL = (callback: string) =>
  new URL(
    "https://discord.com/oauth2/authorize?" +
      new URLSearchParams({
        client_id: "1533995187397722212",
        permissions: "536939520",
        response_type: "code",
        scope: "bot applications.commands identify",
        redirect_uri: callback,
        state: "fixture-state",
      })
  )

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

  it.each([
    hostedOrigin,
    "https://app.heyditto.ai",
    "https://staging-app.heyditto.ai",
    "http://localhost:3000",
  ])(
    "opens Discord bot installation for the matching callback on %s",
    (origin) => {
      const callback = origin + "/discord/callback"
      const authorization = discordAuthorizationURL(callback)
      expect(classifyWindowOpenURL(authorization.href, origin)).toBe(
        "allow-auth-popup"
      )
      expect(classifyNavigationURL(authorization.href, origin)).toBe("block")
      expect(classifyNavigationURL(callback + "?code=fixture", origin)).toBe(
        "allow-in-app"
      )
    }
  )

  it("allows Discord login navigation only when it returns to the install flow", () => {
    const authorization = discordAuthorizationURL(
      hostedOrigin + "/discord/callback"
    )
    const login = new URL("https://discord.com/login")
    login.searchParams.set(
      "redirect_to",
      authorization.pathname + authorization.search
    )
    expect(isAuthPopupNavigationURL(login.href, hostedOrigin)).toBe(true)
    expect(classifyWindowOpenURL(login.href, hostedOrigin)).toBe("block")
    expect(classifyNavigationURL(login.href, hostedOrigin)).toBe("block")
    expect(
      classifyNavigationURL(login.href, hostedOrigin, {
        allowAuthNavigation: true,
      })
    ).toBe("allow-in-app")

    login.searchParams.set("redirect_to", "https://example.com/unsafe")
    expect(isAuthPopupNavigationURL(login.href, hostedOrigin)).toBe(false)
    expect(
      isAuthPopupNavigationURL(login.origin + login.pathname, hostedOrigin)
    ).toBe(false)
  })

  it.each([
    "https://example.com/discord/callback",
    "https://assistant.heyditto.ai.evil.example/discord/callback",
    "https://assistant.heyditto.ai:444/discord/callback",
    "https://user@assistant.heyditto.ai/discord/callback",
    "https://assistant.heyditto.ai/redirect",
    "https://assistant.heyditto.ai/discord/callback?next=elsewhere",
    "http://localhost:9999/discord/callback",
  ])("rejects Discord authorization with callback %s", (callback) => {
    expect(
      classifyWindowOpenURL(
        discordAuthorizationURL(callback).href,
        hostedOrigin
      )
    ).toBe("block")
  })

  it("keeps non-install Discord routes outside the auth popup policy", () => {
    const authorization = discordAuthorizationURL(
      hostedOrigin + "/discord/callback"
    )
    authorization.searchParams.delete("state")
    expect(classifyWindowOpenURL(authorization.href, hostedOrigin)).toBe(
      "block"
    )
    authorization.searchParams.set("state", "fixture-state")
    authorization.searchParams.append(
      "redirect_uri",
      "https://example.com/discord/callback"
    )
    expect(classifyWindowOpenURL(authorization.href, hostedOrigin)).toBe(
      "block"
    )
    expect(
      classifyWindowOpenURL("https://discord.com/channels/@me", hostedOrigin)
    ).toBe("block")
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

  it("opens any credential-free web link in the system browser", () => {
    for (const url of [
      // Links people paste in chats go anywhere, not to a known list.
      "https://cadmind.ai/",
      "https://example.com",
      "http://example.com/plain-http",
      "https://discord.gg/invite-code",
      "https://discord.com/invite/abc?ref=chat",
      "https://news.ycombinator.com/item?id=1#comments",
      "mailto:support@heyditto.ai",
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
    expect(isAllowedExternalURL("https://user:pass@example.com")).toBe(false)
    expect(isAllowedExternalURL("https://stripe.com@evil.example/")).toBe(false)
    expect(isAllowedExternalURL("https://example.com/\nnext")).toBe(false)
    expect(isAllowedExternalURL("file:///etc/passwd")).toBe(false)
    expect(isAllowedExternalURL("ditto://auth/callback")).toBe(false)
    expect(isAllowedExternalURL("javascript:alert(1)")).toBe(false)
    expect(isAllowedExternalURL("data:text/html,<script>1</script>")).toBe(
      false
    )
    expect(isAllowedExternalURL("smb://evil.example/share")).toBe(false)
    expect(isAllowedExternalURL("ms-msdt:/id PCWDiagnostic")).toBe(false)
    expect(isAllowedExternalURL("vscode://file/etc/passwd")).toBe(false)
    expect(isAllowedExternalURL("mailto:")).toBe(false)
    expect(isAllowedExternalURL("mailto:a@b.example\nBcc:x@y")).toBe(false)
    expect(isAllowedExternalURL("not a url")).toBe(false)
    // A mailto query can prefill hidden recipients.
    expect(
      isAllowedExternalURL("mailto:a@b.example?bcc=attacker@evil.example")
    ).toBe(false)
    expect(isAllowedExternalURL("mailto:a@b.example?subject=Hi")).toBe(false)
    expect(
      isAllowedExternalURL(
        "mailto:me@example.com%0d%0aBcc:attacker@evil.example"
      )
    ).toBe(false)
    // Links to this machine would reach local services through the browser.
    for (const url of [
      "http://localhost:3000/",
      "https://LOCALHOST/",
      "http://localhost./",
      "http://app.localhost/",
      "http://127.0.0.1:8545/",
      "http://127.1.2.3/",
      "http://[::1]:8080/",
      "http://[::ffff:127.0.0.1]/",
      "http://2130706433/",
      "http://127.1/",
      "http://0x7f000001/",
      "http://0/",
      "http://localhost.localdomain:3000/",
      "http://[::]/",
      "http://[::7f00:1]/",
      "http://[::127.0.0.1]/",
      "http://[::ffff:0.0.0.0]/",
      "http://[0:0:0:0:0:0:0:1]/",
      "http://[::1%25eth0]:8545/",
      "http://ip6-localhost:3000/",
      "http://ip6-loopback/",
      "http://localhost6/",
      "http://[2606:4700:4700::1111]/",
      "http://0.0.0.0:3000/",
    ])
      expect(isAllowedExternalURL(url), url).toBe(false)
    expect(isAllowedExternalURL("https://localhost.example.com/")).toBe(true)
    expect(isAllowedExternalURL("https://127.example.com/")).toBe(true)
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
    expect(classifyNavigationURL("https://cadmind.ai/", hostedOrigin)).toBe(
      "open-external"
    )
    expect(classifyNavigationURL("file:///etc/passwd", hostedOrigin)).toBe(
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
    // A target="_blank" chat link goes to the browser, whatever its host.
    expect(classifyWindowOpenURL("https://cadmind.ai/", hostedOrigin)).toBe(
      "open-external"
    )
    expect(classifyWindowOpenURL("javascript:alert(1)", hostedOrigin)).toBe(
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
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://apis.google.com https://www.gstatic.com https://plausible.io"
    )
  })

  it("allows WebAssembly compilation but not JavaScript eval", () => {
    const scriptSources = getDesktopContentSecurityPolicy()
      .split("; ")
      .find((directive) => directive.startsWith("script-src "))
      ?.split(" ")
    expect(scriptSources).toContain("'wasm-unsafe-eval'")
    expect(scriptSources).not.toContain("'unsafe-eval'")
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
    // A real URL is a link, whoever opened it: it goes to the system browser.
    expect(
      classifyWindowOpenURL("https://example.com/x", hostedOrigin, {
        openerIsDesktopApp: true,
      })
    ).toBe("open-external")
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
      // Anything short of an app popup never opens in-app: a tab-style link
      // or a third-party page's popup is an ordinary link for the browser.
      expect(classifyWindowOpenURL(url, hostedOrigin)).toBe("open-external")
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { openerIsDesktopApp: true })
      ).toBe("open-external")
      expect(
        classifyWindowOpenURL(url, hostedOrigin, { popupWindow: true })
      ).toBe("open-external")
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
    // Plain HTTP never opens in-app; it is handed to the browser instead.
    expect(
      classifyWindowOpenURL("http://slack.com/oauth", hostedOrigin, {
        openerIsDesktopApp: true,
        popupWindow: true,
      })
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL("file:///etc/passwd", hostedOrigin, {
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
    // The main window never navigates there in-app; it is a browser link.
    expect(
      classifyNavigationURL(
        "https://connect.composio.dev/link/lk_test",
        hostedOrigin
      )
    ).toBe("open-external")
  })

  it("restricts the Discord CAPTCHA verification window to its synthetic routes and CAPTCHA widget origins", () => {
    for (const url of [
      "https://discord.com/__ditto_captcha__",
      "https://discord.com/__ditto_captcha_done__#P1_token",
      "https://hcaptcha.com/1/api.js",
      "https://js.hcaptcha.com/1/api.js",
      "https://newassets.hcaptcha.com/captcha/v1/frame.html",
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
    ]) {
      expect(isDiscordCaptchaNavigationURL(url)).toBe(true)
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowDiscordCaptcha: true,
        })
      ).toBe("allow-in-app")
    }
    for (const url of [
      "https://discord.com/login",
      "https://discord.com/channels/@me",
      "https://evil.example/__ditto_captcha__",
      "http://js.hcaptcha.com/1/api.js",
      "https://user:pass@js.hcaptcha.com/1/api.js",
      "javascript:alert(1)",
      "file:///etc/passwd",
    ]) {
      expect(isDiscordCaptchaNavigationURL(url)).toBe(false)
      expect(
        classifyNavigationURL(url, hostedOrigin, {
          allowDiscordCaptcha: true,
        })
      ).toBe("block")
    }
    // Main window never allows Discord CAPTCHA routes in-app.
    expect(
      classifyNavigationURL(
        "https://discord.com/__ditto_captcha__",
        hostedOrigin
      )
    ).toBe("open-external")
  })
})

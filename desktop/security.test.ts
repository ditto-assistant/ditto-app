import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  classifyNavigationURL,
  classifyWindowOpenURL,
  createSecureWebPreferences,
  DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS,
  DESKTOP_CONNECTOR_SESSION_ORIGINS,
  getDesktopContentSecurityPolicy,
  isAllowedDesktopAppURL,
  isAllowedDesktopMediaDownloadURL,
  isAllowedExternalURL,
  isAllowedRedirectURL,
  isAuthPopupNavigationURL,
  isAuthPopupURL,
  isConnectionPopupNavigationURL,
  isDesktopClipboardReadConsentRequest,
  isDiscordCaptchaNavigationURL,
  isTrustedAppURL,
  isXSignInNavigationURL,
  isXSignInPopupURL,
  resolveDesktopAppURL,
  shouldGrantDesktopPermissionCheck,
  shouldGrantDesktopPermissionRequest,
  shouldInjectDesktopContentSecurityPolicy,
  withDesktopContentSecurityPolicy,
} from "./security"

const bundledOrigin = "ditto-desktop://app"

const hostedOrigin = "https://assistant.heyditto.ai"

describe("desktop security policy", () => {
  it("defaults packaged builds to the local bundled Ditto app", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
      }).toString()
    ).toBe("ditto-desktop://app/")
  })

  it("defaults development builds to the local Vite server", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: false,
      }).toString()
    ).toBe("http://localhost:3000/")
  })

  it("refuses remote main-window URLs in packaged builds", () => {
    for (const remoteURL of [
      "https://assistant.heyditto.ai",
      "https://app.heyditto.ai",
      "https://staging-app.heyditto.ai",
      "https://ditto-app-dev.web.app",
      "https://example.com",
    ]) {
      expect(
        resolveDesktopAppURL({
          isPackaged: true,
          runtimeOverride: remoteURL,
        }).toString(),
        remoteURL
      ).toBe("ditto-desktop://app/")
      expect(
        resolveDesktopAppURL({
          buildOverride: remoteURL,
          isPackaged: true,
        }).toString(),
        remoteURL
      ).toBe("ditto-desktop://app/")
    }
  })

  it("refuses loopback overrides in packaged builds unless smoke hooks opt in", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: true,
        runtimeOverride: "http://127.0.0.1:4100",
      }).toString()
    ).toBe("ditto-desktop://app/")
    expect(
      resolveDesktopAppURL({
        allowLoopbackOverride: true,
        isPackaged: true,
        runtimeOverride: "http://127.0.0.1:4100",
      }).toString()
    ).toBe("http://127.0.0.1:4100/")
    // Even with smoke hooks enabled, remote URLs stay refused in packaged builds.
    expect(
      resolveDesktopAppURL({
        allowLoopbackOverride: true,
        isPackaged: true,
        runtimeOverride: "https://assistant.heyditto.ai",
      }).toString()
    ).toBe("ditto-desktop://app/")
  })

  it("rejects file and remote URLs in unpackaged development builds", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "file:///tmp/ditto.html",
        isPackaged: false,
      }).toString()
    ).toBe("http://localhost:3000/")
    expect(
      resolveDesktopAppURL({
        isPackaged: false,
        runtimeOverride: "https://assistant.heyditto.ai",
      }).toString()
    ).toBe("http://localhost:3000/")
  })

  it("keeps packaged builds on the bundled local origin across release channels", () => {
    for (const releaseChannel of [
      "production",
      "staging",
      "dev",
      " STAGING ",
      "preview",
      "development",
    ]) {
      expect(
        resolveDesktopAppURL({
          isPackaged: true,
          releaseChannel,
        }).toString(),
        releaseChannel
      ).toBe("ditto-desktop://app/")
    }
  })

  it("ignores release channels for development builds without an explicit URL", () => {
    expect(
      resolveDesktopAppURL({
        isPackaged: false,
        releaseChannel: "staging",
      }).toString()
    ).toBe("http://localhost:3000/")
  })

  it("allows loopback and bundled overrides in unpackaged dev builds", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "http://localhost:4100",
        isPackaged: false,
        runtimeOverride: "http://127.0.0.1:4200",
      }).toString()
    ).toBe("http://127.0.0.1:4200/")
    expect(
      resolveDesktopAppURL({
        isPackaged: false,
        runtimeOverride: "ditto-desktop://app/",
      }).toString()
    ).toBe("ditto-desktop://app/")
  })

  it("falls back from an invalid runtime URL to a valid build-time loopback URL in dev", () => {
    expect(
      resolveDesktopAppURL({
        buildOverride: "http://127.0.0.1:4173",
        isPackaged: false,
        runtimeOverride: "https://example.com",
      }).toString()
    ).toBe("http://127.0.0.1:4173/")
  })

  it("allows only the bundled origin and opted-in loopback URLs as desktop app URLs", () => {
    expect(isAllowedDesktopAppURL(new URL("ditto-desktop://app/"))).toBe(true)
    expect(isAllowedDesktopAppURL(new URL("ditto-desktop://evil/"))).toBe(false)
    expect(
      isAllowedDesktopAppURL(new URL("https://assistant.heyditto.ai"))
    ).toBe(false)
    expect(isAllowedDesktopAppURL(new URL("https://app.heyditto.ai"))).toBe(
      false
    )
    expect(
      isAllowedDesktopAppURL(new URL("http://localhost:3000"), {
        isPackaged: true,
      })
    ).toBe(false)
    expect(
      isAllowedDesktopAppURL(new URL("http://localhost:3000"), {
        allowLoopbackOverride: true,
        isPackaged: true,
      })
    ).toBe(true)
    expect(
      isAllowedDesktopAppURL(new URL("http://127.0.0.1:4100"), {
        isPackaged: false,
      })
    ).toBe(true)
    expect(isAllowedDesktopAppURL(new URL("https://example.com"))).toBe(false)
    expect(isAllowedDesktopAppURL(new URL("http://app.heyditto.ai"))).toBe(
      false
    )
  })

  it("locks trusted app URLs strictly to the active desktop app origin", () => {
    expect(isTrustedAppURL("ditto-desktop://app/chat", bundledOrigin)).toBe(
      true
    )
    expect(isTrustedAppURL("ditto-desktop://app/settings", bundledOrigin)).toBe(
      true
    )
    // Remote Ditto hosts must never be treated as trusted in-app origins when
    // the desktop window runs from the local bundled scheme.
    expect(
      isTrustedAppURL("https://assistant.heyditto.ai/chat", bundledOrigin)
    ).toBe(false)
    expect(isTrustedAppURL("https://app.heyditto.ai/chat", bundledOrigin)).toBe(
      false
    )
    expect(
      isTrustedAppURL("https://staging-app.heyditto.ai/chat", bundledOrigin)
    ).toBe(false)
  })

  it("does not treat lookalike app domains as trusted app origins", () => {
    expect(isTrustedAppURL("ditto-desktop://evil/chat", bundledOrigin)).toBe(
      false
    )
    expect(
      isTrustedAppURL(
        "https://assistant.heyditto.ai.evil.example",
        bundledOrigin
      )
    ).toBe(false)
    expect(isTrustedAppURL("http://app.heyditto.ai/chat", bundledOrigin)).toBe(
      false
    )
    expect(isTrustedAppURL("ditto-desktop://app/chat", "null")).toBe(false)
  })

  it("allows only HTTPS OAuth popup routes and app URLs", () => {
    expect(
      isAuthPopupURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        bundledOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://github.com/login/oauth/authorize", bundledOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL(
        "https://api.twitter.com/oauth/authenticate",
        bundledOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://appleid.apple.com/auth/authorize", bundledOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://twitter.com/i/oauth2/authorize", bundledOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://x.com/i/oauth2/authorize", bundledOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL("https://github.com/ditto-assistant", bundledOrigin)
    ).toBe(false)
    expect(isAuthPopupURL("https://github.com/login", bundledOrigin)).toBe(
      false
    )
    expect(
      isAuthPopupURL("https://accounts.google.com/profile", bundledOrigin)
    ).toBe(false)
    expect(
      isAuthPopupURL("http://accounts.google.com/oauth", bundledOrigin)
    ).toBe(false)
  })

  it("allows only trusted app auth callbacks as auth popup URLs", () => {
    expect(
      isAuthPopupURL(
        "https://assistant.heyditto.ai/__/auth/handler",
        bundledOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL(
        "https://ditto-app-dev.firebaseapp.com/__/auth/handler",
        bundledOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://heyditto.ai/__/auth/handler", bundledOrigin)
    ).toBe(true)
    expect(
      isAuthPopupURL(
        "https://ditto-app-dev.firebaseapp.com/__/auth/iframe?apiKey=test",
        bundledOrigin
      )
    ).toBe(true)
    expect(
      isAuthPopupURL("https://assistant.heyditto.ai/chat", bundledOrigin)
    ).toBe(false)
    expect(isTrustedAppURL("https://heyditto.ai/chat", bundledOrigin)).toBe(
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
      expect(isAuthPopupNavigationURL(url, bundledOrigin)).toBe(true)
      expect(
        classifyNavigationURL(url, bundledOrigin, {
          allowAuthNavigation: true,
        })
      ).toBe("allow-in-app")
    }

    expect(
      classifyNavigationURL("https://github.com/login", bundledOrigin)
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL("https://github.com/login", bundledOrigin)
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

  it("hands off Ditto Code deployment URLs externally without trusting them as desktop app origins", () => {
    for (const value of [
      "https://ditto-app-5c1a9e27d04b-uc.a.run.app/dashboard?view=weekly#top",
      "https://ditto-app-5c1a9e27d04b-123456789012.us-central1.run.app/",
    ]) {
      expect(isAllowedDesktopAppURL(new URL(value))).toBe(false)
      expect(isTrustedAppURL(value, bundledOrigin)).toBe(false)
      expect(classifyWindowOpenURL(value, bundledOrigin)).toBe("open-external")
      expect(classifyNavigationURL(value, bundledOrigin)).toBe("open-external")
    }
    expect(
      isAllowedExternalURL("https://user@ditto-app-5c1a9e27d04b-uc.a.run.app/")
    ).toBe(false)
  })

  it("blocks unsafe external protocols and lookalike domains", () => {
    expect(
      isAllowedExternalURL("discord://-/channels/@me/12345678901234567")
    ).toBe(true)
    expect(
      isAllowedExternalURL(
        "discord://discord.com/channels/12345678901234567/12345678901234568"
      )
    ).toBe(true)
    expect(
      isAllowedExternalURL("slack://channel?team=T01234567&id=C01234567")
    ).toBe(true)
    expect(
      isAllowedExternalURL("slack://channel?team=T01234567&id=D01234567")
    ).toBe(false)
    expect(isAllowedExternalURL("slack://open?team=T01234567")).toBe(false)
    expect(
      isAllowedExternalURL("tg://privatepost?channel=1234567890&post=42")
    ).toBe(true)
    expect(isAllowedExternalURL("tg://user?id=987654321")).toBe(true)
    expect(isAllowedExternalURL("tg://resolve?domain=example_chat")).toBe(true)
    expect(isAllowedExternalURL("tg://evil?x=1")).toBe(false)
    expect(isAllowedExternalURL("whatsapp://send?phone=15550100001")).toBe(true)
    expect(
      isAllowedExternalURL("whatsapp://send?phone=15550100001&text=injected")
    ).toBe(false)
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

  it("allows loaded images from HTTPS, inline data and the app's own blobs", () => {
    for (const value of [
      "https://storage.example.com/diagram.png",
      "data:image/png;base64,placeholder",
      `blob:${hostedOrigin}/fixture`,
    ]) {
      expect(
        isAllowedDesktopMediaDownloadURL(value, hostedOrigin, "image")
      ).toBe(true)
    }
    const localOrigin = "http://127.0.0.1:3000"
    expect(
      isAllowedDesktopMediaDownloadURL(
        localOrigin + "/diagram.png",
        localOrigin,
        "image"
      )
    ).toBe(true)
  })

  it("allows media the packaged app serves or creates itself", () => {
    const packagedOrigin = "ditto-desktop://app"
    for (const value of [
      `${packagedOrigin}/diagram.png`,
      `blob:${packagedOrigin}/fixture`,
    ]) {
      expect(
        isAllowedDesktopMediaDownloadURL(value, packagedOrigin, "image")
      ).toBe(true)
    }
    for (const value of ["file:///images/diagram.png", "blob:null/fixture"]) {
      expect(
        isAllowedDesktopMediaDownloadURL(value, packagedOrigin, "image")
      ).toBe(false)
    }
  })

  it("keeps the native image save command limited to image source URLs", () => {
    for (const value of [
      "",
      "file:///images/diagram.png",
      "javascript:alert(1)",
      "http://storage.example.com/diagram.png",
      "https://user@storage.example.com/diagram.png",
      "https://localhost:8443/diagram.png",
      "https://127.0.0.1/diagram.png",
      "https://[::1]/diagram.png",
      "data:text/html,placeholder",
      "blob:https://example.com/fixture",
    ]) {
      expect(
        isAllowedDesktopMediaDownloadURL(value, hostedOrigin, "image")
      ).toBe(false)
    }
  })

  it.each([
    ["audio", "audio/wav", "voice.wav"],
    ["video", "video/mp4", "clip.mp4"],
  ] as const)(
    "limits native %s saves to supported source URLs",
    (type, mime, filename) => {
      const localOrigin = "http://127.0.0.1:3000"
      for (const source of [
        `https://storage.example.com/${filename}?signature=fixture`,
        `data:${mime};base64,placeholder`,
        `blob:${hostedOrigin}/fixture`,
      ]) {
        expect(
          isAllowedDesktopMediaDownloadURL(source, hostedOrigin, type)
        ).toBe(true)
      }
      expect(
        isAllowedDesktopMediaDownloadURL(
          `${localOrigin}/${filename}`,
          localOrigin,
          type
        )
      ).toBe(true)
      for (const source of [
        "",
        `file:///fixtures/${filename}`,
        `http://storage.example.com/${filename}`,
        `https://user:pass@storage.example.com/${filename}`,
        "data:image/png;base64,placeholder",
        "data:text/html,placeholder",
        "blob:https://unrelated.example/fixture",
      ]) {
        expect(
          isAllowedDesktopMediaDownloadURL(source, hostedOrigin, type)
        ).toBe(false)
      }
    }
  )

  it("classifies main-window navigation separately from external handoffs", () => {
    expect(
      classifyNavigationURL("ditto-desktop://app/chat", bundledOrigin)
    ).toBe("allow-in-app")
    // Navigating the packaged main window to a remote Ditto web origin hands
    // off to the system browser instead of loading remote UI into Electron.
    expect(
      classifyNavigationURL("https://assistant.heyditto.ai/chat", bundledOrigin)
    ).toBe("open-external")
    expect(
      classifyNavigationURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        bundledOrigin
      )
    ).toBe("open-external")
    expect(
      classifyNavigationURL(
        "https://checkout.stripe.com/session/test",
        bundledOrigin
      )
    ).toBe("open-external")
    expect(classifyNavigationURL("https://cadmind.ai/", bundledOrigin)).toBe(
      "open-external"
    )
    expect(classifyNavigationURL("file:///etc/passwd", bundledOrigin)).toBe(
      "block"
    )
  })

  it("allows OAuth provider navigation only inside auth popup windows", () => {
    expect(
      classifyNavigationURL(
        "https://accounts.google.com/o/oauth2/v2/auth",
        bundledOrigin,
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
        bundledOrigin
      )
    ).toBe("allow-auth-popup")
    expect(
      classifyWindowOpenURL("https://github.com/ditto-assistant", bundledOrigin)
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL("https://assistant.heyditto.ai/chat", bundledOrigin)
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL(
        "https://checkout.stripe.com/session/test",
        bundledOrigin
      )
    ).toBe("open-external")
    // A target="_blank" chat link goes to the browser, whatever its host.
    expect(classifyWindowOpenURL("https://cadmind.ai/", bundledOrigin)).toBe(
      "open-external"
    )
    expect(classifyWindowOpenURL("javascript:alert(1)", bundledOrigin)).toBe(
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
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)

    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaType: "audio",
        permission: "media",
        requestingOrigin: bundledOrigin,
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)
  })

  it("denies desktop permission requests outside trusted audio capture", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaTypes: ["video"],
        permission: "media",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "https://assistant.heyditto.ai/chat",
        securityOrigin: "https://assistant.heyditto.ai",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "https://evil.example/chat",
        securityOrigin: "https://evil.example",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: false,
        mediaTypes: ["audio"],
        permission: "media",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaTypes: ["audio"],
        permission: "geolocation",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        mediaType: "video",
        permission: "media",
        requestingOrigin: bundledOrigin,
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
  })

  it("allows trusted main-frame fullscreen so native video controls can expand", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "fullscreen",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)
    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "fullscreen",
        requestingOrigin: bundledOrigin,
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: false,
        permission: "fullscreen",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "fullscreen",
        requestingUrl: "https://evil.example/chat",
        securityOrigin: "https://evil.example",
      })
    ).toBe(false)
  })

  it("allows trusted main-frame notifications and denies untrusted or subframe notifications", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "notifications",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)
    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "notifications",
        requestingOrigin: bundledOrigin,
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: false,
        permission: "notifications",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "notifications",
        requestingUrl: "https://evil.example/chat",
        securityOrigin: "https://evil.example",
      })
    ).toBe(false)
  })

  it("allows trusted main-frame clipboard writes", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "clipboard-sanitized-write",
        requestingUrl: "ditto-desktop://app/chat",
      })
    ).toBe(true)

    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "clipboard-sanitized-write",
        requestingOrigin: bundledOrigin,
        requestingUrl: "ditto-desktop://app/chat",
      })
    ).toBe(true)
  })

  it("denies clipboard access outside trusted main-frame writes", () => {
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "clipboard-read",
        requestingUrl: "ditto-desktop://app/chat",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "clipboard-sanitized-write",
        requestingUrl: "https://evil.example/chat",
      })
    ).toBe(false)
    expect(
      shouldGrantDesktopPermissionCheck({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: false,
        permission: "clipboard-sanitized-write",
        requestingOrigin: bundledOrigin,
        requestingUrl: "ditto-desktop://app/chat",
      })
    ).toBe(false)
  })

  it("routes only trusted main-frame clipboard reads to the user prompt", () => {
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "clipboard-read",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(true)
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "clipboard-read",
        requestingUrl: "https://evil.example/chat",
        securityOrigin: "https://evil.example",
      })
    ).toBe(false)
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: false,
        permission: "clipboard-read",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
      })
    ).toBe(false)
    expect(
      isDesktopClipboardReadConsentRequest({
        desktopAppOrigin: bundledOrigin,
        isMainFrame: true,
        permission: "geolocation",
        requestingUrl: "ditto-desktop://app/chat",
        securityOrigin: bundledOrigin,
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
      "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://apis.google.com https://www.gstatic.com"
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
      "https://accounts.google.com",
      "https://github.com",
      "https://appleid.apple.com",
      "https://api.twitter.com",
      "https://api.x.com",
      "https://twitter.com",
      "https://x.com",
    ])
    expect(DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS).not.toContain(bundledOrigin)
  })

  it("clears connector sessions without letting those sites ask for a passkey", () => {
    expect(DESKTOP_CONNECTOR_SESSION_ORIGINS).toEqual([
      "https://discord.com",
      "https://slack.com",
    ])
    for (const origin of DESKTOP_CONNECTOR_SESSION_ORIGINS)
      expect(DESKTOP_AUTH_PROVIDER_SESSION_ORIGINS).not.toContain(origin)
  })

  it("injects desktop CSP only for trusted desktop app documents", () => {
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "ditto-desktop://app/",
        bundledOrigin
      )
    ).toBe(true)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "http://127.0.0.1:3000/",
        "http://127.0.0.1:3000"
      )
    ).toBe(true)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "https://assistant.heyditto.ai/",
        bundledOrigin
      )
    ).toBe(false)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "https://accounts.google.com/o/oauth2/v2/auth",
        bundledOrigin
      )
    ).toBe(false)
    expect(
      shouldInjectDesktopContentSecurityPolicy(
        "https://example.com/",
        bundledOrigin
      )
    ).toBe(false)
  })

  it("does not inject desktop CSP into Firebase auth widget routes", () => {
    for (const url of [
      "ditto-desktop://app/__/auth/iframe?apiKey=test",
      "https://assistant.heyditto.ai/__/auth/iframe?apiKey=test",
      "https://assistant.heyditto.ai/__/auth/handler?apiKey=test",
      "https://ditto-app-dev.firebaseapp.com/__/auth/iframe?apiKey=test",
      "https://ditto-app-dev.firebaseapp.com/__/auth/handler?apiKey=test",
    ]) {
      expect(
        shouldInjectDesktopContentSecurityPolicy(url, bundledOrigin),
        url
      ).toBe(false)
    }
  })

  it("preserves an existing CSP header from the desktop app document", () => {
    const headers = {
      "content-security-policy": ["default-src 'self'"],
    }

    expect(
      withDesktopContentSecurityPolicy(
        headers,
        "ditto-desktop://app/",
        bundledOrigin
      )
    ).toBe(headers)
  })

  it("appends desktop CSP when the document only sends frame-ancestors", () => {
    const headers = {
      "content-security-policy": ["frame-ancestors 'self' chrome-extension:"],
    }

    expect(
      withDesktopContentSecurityPolicy(
        headers,
        "ditto-desktop://app/",
        bundledOrigin
      )
    ).toEqual({
      "content-security-policy": [
        "frame-ancestors 'self' chrome-extension:",
        getDesktopContentSecurityPolicy(),
      ],
    })
  })

  it("adds CSP to desktop app responses when none is present", () => {
    expect(
      withDesktopContentSecurityPolicy(
        {
          "cache-control": ["no-store"],
        },
        "ditto-desktop://app/",
        bundledOrigin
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
        classifyNavigationURL(url, bundledOrigin, {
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
        classifyNavigationURL(url, bundledOrigin, {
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
        classifyWindowOpenURL(url, bundledOrigin, { openerIsDesktopApp: true })
      ).toBe("allow-connection-popup")
      // A popup or third-party page may not chain further blank windows.
      expect(classifyWindowOpenURL(url, bundledOrigin)).toBe("block")
      expect(
        classifyWindowOpenURL(url, bundledOrigin, { openerIsDesktopApp: false })
      ).toBe("block")
    }
    // Only the exact blank URL qualifies.
    for (const url of ["about:blank#x", "about:srcdoc", "javascript:alert(1)"])
      expect(
        classifyWindowOpenURL(url, bundledOrigin, { openerIsDesktopApp: true })
      ).toBe("block")
    // A real URL is a link, whoever opened it: it goes to the system browser.
    expect(
      classifyWindowOpenURL("https://example.com/x", bundledOrigin, {
        openerIsDesktopApp: true,
      })
    ).toBe("open-external")
  })

  it("opens a provider authorize popup in-app only for app popups", () => {
    const slack = "https://slack.com/oauth/v2/authorize?client_id=x&state=y"
    const discord = "https://discord.com/oauth2/authorize?client_id=x"
    for (const url of [slack, discord]) {
      expect(
        classifyWindowOpenURL(url, bundledOrigin, {
          openerIsDesktopApp: true,
          popupWindow: true,
        })
      ).toBe("allow-connection-popup")
      // Anything short of an app popup never opens in-app: a tab-style link
      // or a third-party page's popup is an ordinary link for the browser.
      expect(classifyWindowOpenURL(url, bundledOrigin)).toBe("open-external")
      expect(
        classifyWindowOpenURL(url, bundledOrigin, { openerIsDesktopApp: true })
      ).toBe("open-external")
      expect(
        classifyWindowOpenURL(url, bundledOrigin, { popupWindow: true })
      ).toBe("open-external")
    }
    // Links keep going to the system browser.
    expect(
      classifyWindowOpenURL("https://docs.heyditto.ai/start", bundledOrigin, {
        openerIsDesktopApp: true,
      })
    ).toBe("open-external")
    // Auth popups keep their own, narrower category.
    expect(
      classifyWindowOpenURL(
        "https://github.com/login/oauth/authorize?client_id=x",
        bundledOrigin,
        { openerIsDesktopApp: true, popupWindow: true }
      )
    ).toBe("allow-auth-popup")
    // Plain HTTP never opens in-app; it is handed to the browser instead.
    expect(
      classifyWindowOpenURL("http://slack.com/oauth", bundledOrigin, {
        openerIsDesktopApp: true,
        popupWindow: true,
      })
    ).toBe("open-external")
    expect(
      classifyWindowOpenURL("file:///etc/passwd", bundledOrigin, {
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
      `${bundledOrigin}/settings/apps?composio_connection=complete`,
      // A local MCP server's sign-in, as the web app's safeAuthorizationURL allows.
      "http://localhost:8080/authorize?state=x",
      "http://127.0.0.1:3000/oauth/authorize",
      "http://[::1]:3000/oauth/authorize",
    ]) {
      expect(isConnectionPopupNavigationURL(url, bundledOrigin)).toBe(true)
      expect(
        classifyNavigationURL(url, bundledOrigin, {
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
      expect(isConnectionPopupNavigationURL(url, bundledOrigin)).toBe(false)
      expect(
        classifyNavigationURL(url, bundledOrigin, {
          allowConnectionNavigation: true,
        })
      ).toBe("block")
    }
    // The main window never navigates there in-app; it is a browser link.
    expect(
      classifyNavigationURL(
        "https://connect.composio.dev/link/lk_test",
        bundledOrigin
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
        classifyNavigationURL(url, bundledOrigin, {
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
        classifyNavigationURL(url, bundledOrigin, {
          allowDiscordCaptcha: true,
        })
      ).toBe("block")
    }
    // Main window never allows Discord CAPTCHA routes in-app.
    expect(
      classifyNavigationURL(
        "https://discord.com/__ditto_captcha__",
        bundledOrigin
      )
    ).toBe("open-external")
  })

  it("allows X and regional Google account hosts in X sign-in while blocking unrelated hosts", () => {
    for (const url of [
      "https://x.com/i/flow/login",
      "https://accounts.google.com/o/oauth2/auth",
      "https://accounts.google.co.uk/signin/v2/identifier",
      "https://accounts.google.de/ServiceLogin",
      "https://appleid.apple.com/auth/authorize",
    ]) {
      expect(isXSignInNavigationURL(url)).toBe(true)
      expect(isXSignInPopupURL(url)).toBe(true)
      expect(
        classifyNavigationURL(url, bundledOrigin, {
          allowXSignIn: true,
        })
      ).toBe("allow-in-app")
    }
    expect(isXSignInPopupURL("about:blank")).toBe(true)

    for (const url of [
      "https://mail.google.com/mail/u/0/",
      "https://evil.example.com/login",
      "http://accounts.google.co.uk/signin",
      "https://user:pass@x.com/login",
    ]) {
      expect(isXSignInNavigationURL(url)).toBe(false)
      expect(isXSignInPopupURL(url)).toBe(false)
      expect(
        classifyNavigationURL(url, bundledOrigin, {
          allowXSignIn: true,
        })
      ).toBe("block")
    }
  })

  it("allows strictly view-only X status deep links and rejects compose/write intents", () => {
    expect(
      isAllowedExternalURL("twitter://status?id=1900123456789012345")
    ).toBe(true)
    expect(
      isAllowedExternalURL("https://x.com/heyditto/status/1900123456789012345")
    ).toBe(true)

    for (const blocked of [
      "twitter://post?message=auto+post",
      "twitter://messages?recipient_id=123",
      "twitter://status?id=123&extra=1",
      "twitter://status?id=not-a-number",
      "twitter://status?id=123\nfoo",
      "twitter://user?screen_name=heyditto",
    ]) {
      expect(isAllowedExternalURL(blocked)).toBe(false)
    }
  })
})

describe("server redirects", () => {
  const redirect = (url: string, kind = {}, isMainFrame = true) =>
    isAllowedRedirectURL(url, bundledOrigin, isMainFrame, kind)
  const outside = "https://outside.example/page"
  const unsafe = [
    "file:///etc/hosts",
    "chrome://settings",
    "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/page.html",
    "ditto-desktop://other/",
    "javascript:alert(1)",
    "data:text/html,hi",
    "not a url",
  ]

  it("keep the app's own window on the app", () => {
    const kind = { isDesktopApp: true }
    expect(redirect("ditto-desktop://app/settings", kind)).toBe(true)
    for (const url of [outside, "https://app.heyditto.ai/", ...unsafe])
      expect(redirect(url, kind), url).toBe(false)
  })

  it.each([
    [
      { allowAuthNavigation: true },
      [
        "https://github.com/login/oauth/authorize?client_id=1",
        "https://assistant.heyditto.ai/__/auth/handler?code=1",
        "https://accounts.google.co.za/accounts/SetSID?x=1",
        "https://accounts.youtube.com/accounts/SetSID?x=1",
      ],
    ],
    [
      { allowGoogleMessagesSignIn: true },
      [
        "https://messages.google.com/web/conversations",
        "https://accounts.google.cz/accounts/SetSID",
      ],
    ],
    [
      { allowXSignIn: true },
      [
        "https://x.com/home",
        "https://accounts.google.com.ar/accounts/SetSID",
        "https://appleid.apple.com/auth/authorize",
      ],
    ],
    [
      { allowDiscordCaptcha: true },
      ["https://newassets.hcaptcha.com/captcha/v1"],
    ],
  ])("keep a sign-in window with %o on its provider", (kind, allowed) => {
    for (const url of allowed) expect(redirect(url, kind), url).toBe(true)
    for (const url of [
      outside,
      "https://accounts.google.example/",
      "https://accounts.google.com.outside.example/",
      "https://user:pass@accounts.google.cz/",
      "http://accounts.google.cz/",
      ...unsafe,
    ])
      expect(redirect(url, kind), url).toBe(false)
  })

  it("do not add Google's country sites to the captcha window", () => {
    expect(
      redirect("https://accounts.google.cz/", { allowDiscordCaptcha: true })
    ).toBe(false)
  })

  it("let a connection popup reach any provider over HTTPS", () => {
    const kind = { allowConnectionNavigation: true }
    for (const url of [outside, "http://127.0.0.1:4100/callback?code=1"])
      expect(redirect(url, kind), url).toBe(true)
    for (const url of ["http://outside.example/", ...unsafe])
      expect(redirect(url, kind), url).toBe(false)
  })

  it("let browser tabs and frames reach any web page and nothing else", () => {
    for (const [kind, isMainFrame] of [
      [{}, true],
      [{ isDesktopApp: true }, false],
      [{ allowXSignIn: true }, false],
    ] as const) {
      for (const url of [outside, "http://outside.example/"])
        expect(redirect(url, kind, isMainFrame), url).toBe(true)
      for (const url of unsafe)
        expect(redirect(url, kind, isMainFrame), url).toBe(false)
    }
  })

  it("are guarded in every file that guards navigation", () => {
    const root = import.meta.dirname
    const sources = readdirSync(root, { recursive: true, encoding: "utf8" })
      .filter(
        (file) => /\.(ts|cjs)$/.test(file) && !/\.test\.ts$|tests/.test(file)
      )
      .map((file) => [file, readFileSync(join(root, file), "utf8")] as const)
    const count = (source: string, event: string) =>
      source.split(`.on("${event}"`).length - 1
    const guarded = sources.filter(([, source]) =>
      count(source, "will-navigate")
    )
    expect(guarded.length).toBeGreaterThan(10)
    for (const [file, source] of guarded)
      expect(count(source, "will-redirect"), file).toBe(
        count(source, "will-navigate")
      )
  })
})

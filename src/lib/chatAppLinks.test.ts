import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  openChatAppLink,
  preferredChatAppHref,
  resolveChatAppLink,
} from "./chatAppLinks"

const mocks = vi.hoisted(() => ({
  isDesktopApp: vi.fn(() => false),
  isNativePlatform: vi.fn(() => false),
  openInExternalBrowser: vi.fn(async (_opts: { url: string }) => {}),
}))

vi.mock("@/lib/platform", () => ({
  isDesktopApp: () => mocks.isDesktopApp(),
  isNativePlatform: () => mocks.isNativePlatform(),
}))

vi.mock("@capacitor/inappbrowser", () => ({
  InAppBrowser: {
    openInExternalBrowser: (opts: { url: string }) =>
      mocks.openInExternalBrowser(opts),
  },
}))

describe("resolveChatAppLink", () => {
  it("resolves Discord server channel deep link and web fallback from guild + channel ids", () => {
    const resolved = resolveChatAppLink({
      provider: "discord",
      arguments: {
        guild_id: "111222333444555666",
        channel_id: "999888777666555444",
      },
      destinationKind: "channel",
    })
    expect(resolved).toEqual({
      provider: "discord",
      appName: "Discord",
      deepLink:
        "discord://discord.com/channels/111222333444555666/999888777666555444",
      webUrl:
        "https://discord.com/channels/111222333444555666/999888777666555444",
    })
  })

  it("resolves Discord DM with @me guild segment even when a stale guild_id is supplied", () => {
    const resolved = resolveChatAppLink({
      provider: "discord",
      destinationKind: "dm",
      arguments: {
        guild_id: "111222333444555666",
        channel_id: "999888777666555444",
      },
    })
    expect(resolved).toEqual({
      provider: "discord",
      appName: "Discord",
      deepLink: "discord://discord.com/channels/@me/999888777666555444",
      webUrl: "https://discord.com/channels/@me/999888777666555444",
    })
  })

  it("returns null for Discord server channel when guild id is missing (no dead button)", () => {
    expect(
      resolveChatAppLink({
        provider: "discord",
        destinationKind: "channel",
        arguments: { channel_id: "999888777666555444" },
      })
    ).toBeNull()
  })

  it("resolves Slack deep link + web URL when team and channel ids exist, and web fallback when only channel id exists", () => {
    expect(
      resolveChatAppLink({
        provider: "slack",
        openTarget: {
          deepLink: "slack://channel?team=T01234567&id=C01234567",
          webUrl: "https://app.slack.com/client/T01234567/C01234567",
        },
      })
    ).toEqual({
      provider: "slack",
      appName: "Slack",
      deepLink: "slack://channel?team=T01234567&id=C01234567",
      webUrl: "https://app.slack.com/client/T01234567/C01234567",
    })

    expect(
      resolveChatAppLink({
        toolName: "SLACK_SEND_MESSAGE",
        arguments: { team_id: "T01234567", channel: "D01234567" },
      })
    ).toEqual({
      provider: "slack",
      appName: "Slack",
      deepLink: undefined,
      webUrl: "https://app.slack.com/client/T01234567/D01234567",
    })

    expect(
      resolveChatAppLink({
        toolName: "SLACK_SEND_MESSAGE",
        arguments: { channel: "C01234567" },
      })
    ).toEqual({
      provider: "slack",
      appName: "Slack",
      deepLink: undefined,
      webUrl: "https://slack.com/app_redirect?channel=C01234567",
    })
  })

  it("resolves Telegram username, signed channel/group IDs, and direct user links", () => {
    expect(
      resolveChatAppLink({
        provider: "telegram",
        arguments: { username: "@example_chat", message_id: 42 },
      })
    ).toEqual({
      provider: "telegram",
      appName: "Telegram",
      deepLink: "tg://resolve?domain=example_chat&post=42",
      webUrl: "https://t.me/example_chat/42",
    })

    expect(
      resolveChatAppLink({
        provider: "telegram",
        arguments: { chat_id: -1001234567890, message_id: 42 },
      })
    ).toEqual({
      provider: "telegram",
      appName: "Telegram",
      deepLink: undefined,
      webUrl: "https://web.telegram.org/a/#-1001234567890",
    })

    expect(
      resolveChatAppLink({
        provider: "telegram",
        arguments: { chat_id: -555444 },
      })
    ).toEqual({
      provider: "telegram",
      appName: "Telegram",
      deepLink: undefined,
      webUrl: "https://web.telegram.org/a/#-555444",
    })

    expect(
      resolveChatAppLink({
        provider: "telegram",
        openTarget: { conversationId: "987654321" },
      })
    ).toEqual({
      provider: "telegram",
      appName: "Telegram",
      deepLink: "tg://user?id=987654321",
      webUrl: "https://web.telegram.org/a/#987654321",
    })
  })

  it("resolves WhatsApp 1:1 DM and hides group/LID targets", () => {
    expect(
      resolveChatAppLink({
        provider: "whatsapp",
        arguments: { jid: "15550100001@s.whatsapp.net" },
      })
    ).toEqual({
      provider: "whatsapp",
      appName: "WhatsApp",
      deepLink: "whatsapp://send?phone=15550100001",
      webUrl: "https://wa.me/15550100001",
    })

    expect(
      resolveChatAppLink({
        provider: "whatsapp",
        arguments: { jid: "120363000000000000@g.us" },
      })
    ).toBeNull()
  })

  it("resolves web-only fallbacks for Google Messages, GroupMe, and TeamSnap", () => {
    expect(
      resolveChatAppLink({
        toolName: "google_messages_read_messages",
        arguments: { channel_id: "conv-99" },
      })
    ).toEqual({
      provider: "googlemessages",
      appName: "Google Messages",
      deepLink: undefined,
      webUrl: "https://messages.google.com/web/conversations/conv-99",
    })

    expect(
      resolveChatAppLink({
        toolName: "groupme_send_message",
        arguments: { group_id: "102938475" },
      })
    ).toEqual({
      provider: "groupme",
      appName: "GroupMe",
      deepLink: undefined,
      webUrl: "https://web.groupme.com/chats/102938475",
    })

    expect(
      resolveChatAppLink({
        toolName: "teamsnap_create_forum_post",
        arguments: { team_id: 42, forum_topic_id: 99 },
      })
    ).toEqual({
      provider: "teamsnap",
      appName: "TeamSnap",
      deepLink: undefined,
      webUrl: "https://go.teamsnap.com/42/messages/forum_topics/99",
    })

    // Unqualified generic `id` must not be treated as a TeamSnap forum topic ID.
    expect(
      resolveChatAppLink({
        toolName: "teamsnap_read_messages",
        arguments: { team_id: 42 },
        result: { id: 777 },
      })
    ).toEqual({
      provider: "teamsnap",
      appName: "TeamSnap",
      deepLink: undefined,
      webUrl: "https://go.teamsnap.com/42/messages/forum_topics",
    })
  })

  it("rejects unsafe schemes, inherited prototype keys, compose/share URLs, untrusted hosts, and path traversal", () => {
    expect(
      resolveChatAppLink({
        provider: "toString",
        openTarget: {
          deepLink:
            "discord://discord.com/channels/111222333444555666/999888777666555444",
          webUrl:
            "https://discord.com/channels/111222333444555666/999888777666555444",
        },
      })
    ).toBeNull()

    expect(
      resolveChatAppLink({
        provider: "whatsapp",
        openTarget: {
          webUrl: "https://wa.me/15550100001?text=Send%20this",
        },
      })
    ).toBeNull()

    expect(
      resolveChatAppLink({
        provider: "telegram",
        openTarget: {
          webUrl: "https://t.me/share/url?url=https://evil.example",
        },
      })
    ).toBeNull()

    expect(
      resolveChatAppLink({
        provider: "discord",
        openTarget: {
          deepLink: "javascript:alert(1)",
          webUrl: "https://evil.example/channels/1/2",
        },
      })
    ).toBeNull()

    expect(
      resolveChatAppLink({
        provider: "googlemessages",
        arguments: { channel_id: "../../etc/passwd" },
      })
    ).toBeNull()
  })
})

describe("openChatAppLink & preferredChatAppHref", () => {
  const discordTarget = {
    provider: "discord" as const,
    appName: "Discord",
    deepLink:
      "discord://discord.com/channels/111222333444555666/999888777666555444",
    webUrl:
      "https://discord.com/channels/111222333444555666/999888777666555444",
  }

  let openSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    mocks.isDesktopApp.mockReturnValue(false)
    mocks.isNativePlatform.mockReturnValue(false)
    mocks.openInExternalBrowser.mockReset().mockResolvedValue(undefined)
    openSpy = vi.spyOn(window, "open").mockReturnValue(null)
  })

  afterEach(() => {
    openSpy.mockRestore()
    delete (window as { dittoDesktop?: unknown }).dittoDesktop
  })

  it("opens the HTTPS web/Universal Link directly on native mobile via InAppBrowser.openInExternalBrowser", async () => {
    mocks.isNativePlatform.mockReturnValue(true)
    expect(preferredChatAppHref(discordTarget)).toBe(discordTarget.webUrl)

    const opened = await openChatAppLink(discordTarget)
    expect(opened).toBe(true)
    expect(mocks.openInExternalBrowser).toHaveBeenCalledTimes(1)
    expect(mocks.openInExternalBrowser).toHaveBeenCalledWith({
      url: discordTarget.webUrl,
    })
  })

  it("tries deep link first on Electron desktop and falls back to web URL when openExternal returns ok:false", async () => {
    mocks.isDesktopApp.mockReturnValue(true)
    const openExternal = vi
      .fn()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
    ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
      platform: "electron",
      openExternal,
    }

    expect(preferredChatAppHref(discordTarget)).toBe(discordTarget.deepLink)
    const opened = await openChatAppLink(discordTarget)
    expect(opened).toBe(true)
    expect(openExternal).toHaveBeenNthCalledWith(1, discordTarget.deepLink)
    expect(openExternal).toHaveBeenNthCalledWith(2, discordTarget.webUrl)
  })

  it("opens web URL in a new tab on web browser", async () => {
    expect(preferredChatAppHref(discordTarget)).toBe(discordTarget.webUrl)
    const opened = await openChatAppLink(discordTarget)
    expect(opened).toBe(true)
    expect(openSpy).toHaveBeenCalledWith(
      discordTarget.webUrl,
      "_blank",
      "noopener,noreferrer"
    )
  })
})

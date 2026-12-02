import { render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import {
  discordChannelPrefix,
  isSafeDiscordCDNURL,
  parseDiscordSessionDisplay,
} from "./discordMedia"
import { normalizePlatformMarkup } from "./connectorTranscript"
import { organizeCloudDiscordSessions } from "./cloudDiscordDirectory"
import {
  ExternalChatAvatar,
  externalChatAvatarSource,
} from "@/components/shell/ExternalChatAvatar"

const avatarFetchMock = vi.hoisted(() => vi.fn())

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  fetchConnectorAvatar: avatarFetchMock,
}))

function makeSession(
  id: string,
  title: string,
  metadata: Record<string, unknown>,
  updatedAt = "2026-11-20T12:00:00Z"
): Session {
  return {
    id,
    type: "external",
    title,
    status: "active",
    pinned: false,
    createdAt: updatedAt,
    updatedAt,
    lastActivityAt: updatedAt,
    metadata: metadata as Session["metadata"],
  }
}

describe("Discord cloud/desktop/mobile parity helpers", () => {
  beforeEach(() => {
    avatarFetchMock.mockReset()
  })

  it("allows safe Discord CDN URLs and rejects untrusted origins or embedded credentials", () => {
    expect(
      isSafeDiscordCDNURL("https://cdn.discordapp.com/avatars/1/hash.png")
    ).toBe(true)
    expect(
      isSafeDiscordCDNURL("https://media.discordapp.net/attachments/1/2/a.png")
    ).toBe(true)
    expect(
      isSafeDiscordCDNURL("http://cdn.discordapp.com/avatars/1/a.png")
    ).toBe(false)
    expect(isSafeDiscordCDNURL("https://evil.example/avatars/1/a.png")).toBe(
      false
    )
    expect(
      isSafeDiscordCDNURL(
        "https://user:pass@cdn.discordapp.com/avatars/1/a.png"
      )
    ).toBe(false)
  })

  it("renders Discord DM and server avatars directly in ExternalChatAvatar without authenticated /api/ fetch", () => {
    const dmSession = makeSession("external:discord-dm1", "Alex", {
      provider: "discord",
      source: "desktop-local",
      threadKind: "dm",
      avatarUrl: "https://cdn.discordapp.com/avatars/10/hash.png",
    })
    const source = externalChatAvatarSource(dmSession)
    expect(source.photo).toBe("https://cdn.discordapp.com/avatars/10/hash.png")

    const { container } = render(() => (
      <ExternalChatAvatar source={source} size={28} />
    ))
    const img = container.querySelector("img")
    expect(img?.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/avatars/10/hash.png"
    )
    expect(avatarFetchMock).not.toHaveBeenCalled()

    const channelSession = makeSession("external:discord-ch1", "general · HQ", {
      provider: "discord",
      source: "desktop-local",
      threadKind: "channel",
      guildName: "HQ",
      guildAvatarUrl: "https://cdn.discordapp.com/icons/99/icon.png",
    })
    expect(externalChatAvatarSource(channelSession).photo).toBe(
      "https://cdn.discordapp.com/icons/99/icon.png"
    )
  })

  it("normalizes Discord mentions with mentionNames and formats Discord <t:unix:style> timestamps", () => {
    const rendered = normalizePlatformMarkup(
      "Hey <@123456789> and <@!987654321>, deploy at <t:1700000000:d> <:ship_it:555>",
      "discord",
      { "123456789": "Alex Dev", "987654321": "Sam_Ops" }
    )
    expect(rendered).toContain("@Alex Dev")
    expect(rendered).toContain("@Sam\\_Ops")
    expect(rendered).toContain(":ship\\_it:")
    expect(rendered).not.toContain("<t:1700000000:d>")
    expect(rendered).toMatch(/2023/)
  })

  it("strips redundant guild suffixes and selects Desktop-matching prefixes", () => {
    expect(discordChannelPrefix("channel")).toBe("#")
    expect(discordChannelPrefix("announcement")).toBe("📢")
    expect(discordChannelPrefix("thread")).toBe("↳")
    expect(discordChannelPrefix("dm")).toBe("")

    const parsed = parseDiscordSessionDisplay(
      makeSession("external:discord-1", "#engineering · Ditto HQ", {
        provider: "discord",
        source: "desktop-local",
        threadKind: "channel",
        guildId: "g1",
        guildName: "Ditto HQ",
        guildAvatarUrl: "https://cdn.discordapp.com/icons/g1/icon.png",
        topic: "Daily ship log",
      })
    )
    expect(parsed.title).toBe("engineering")
    expect(parsed.guildName).toBe("Ditto HQ")
    expect(parsed.topic).toBe("Daily ship log")
    expect(parsed.isDirect).toBe(false)

    // Fallback parsing for older synced sessions that lack metadata.guildName.
    const legacy = parseDiscordSessionDisplay(
      makeSession("external:discord-legacy", "random · Legacy Server", {
        provider: "discord",
        source: "desktop-local",
        threadKind: "channel",
      })
    )
    expect(legacy.title).toBe("random")
    expect(legacy.guildName).toBe("Legacy Server")
  })

  it("organizes cloud Discord sessions into Direct Messages, Servers with Categories/Channels/Threads, and Ditto Bot", () => {
    const sessions: Session[] = [
      makeSession(
        "external:discord-dm",
        "Alex",
        {
          provider: "discord",
          source: "desktop-local",
          threadKind: "dm",
          avatarUrl: "https://cdn.discordapp.com/avatars/1/a.png",
          desktopAccountId: "acct-1",
          desktopAccountLabel: "Main (@main)",
        },
        "2026-11-20T15:00:00Z"
      ),
      makeSession(
        "external:discord-ch",
        "general · Ditto HQ",
        {
          provider: "discord",
          source: "desktop-local",
          threadKind: "channel",
          desktopChannelId: "ch-10",
          guildId: "guild-1",
          guildName: "Ditto HQ",
          guildAvatarUrl: "https://cdn.discordapp.com/icons/guild-1/i.png",
          guildPosition: "0",
          categoryId: "cat-1",
          categoryName: "Engineering",
          categoryPosition: "1",
          position: "1",
          desktopAccountId: "acct-1",
          desktopAccountLabel: "Main (@main)",
        },
        "2026-11-20T14:00:00Z"
      ),
      makeSession(
        "external:discord-th",
        "release-thread · Ditto HQ",
        {
          provider: "discord",
          source: "desktop-local",
          threadKind: "thread",
          desktopChannelId: "th-11",
          parentId: "ch-10",
          parentName: "general",
          guildId: "guild-1",
          guildName: "Ditto HQ",
          desktopAccountId: "acct-1",
          desktopAccountLabel: "Main (@main)",
        },
        "2026-11-20T14:30:00Z"
      ),
      makeSession(
        "external:discord-bot",
        "#bot-alerts",
        {
          provider: "discord",
          source: "discord",
          threadKind: "channel",
        },
        "2026-11-20T13:00:00Z"
      ),
    ]

    const model = organizeCloudDiscordSessions(sessions)
    expect(model.directMessages).toHaveLength(1)
    expect(model.directMessages[0].display.title).toBe("Alex")
    expect(model.servers).toHaveLength(1)
    expect(model.servers[0].guildName).toBe("Ditto HQ")
    expect(model.servers[0].categories[0].categoryName).toBe("Engineering")
    expect(model.servers[0].categories[0].channels).toHaveLength(1)
    expect(
      model.servers[0].categories[0].channels[0].channel.display.title
    ).toBe("general")
    expect(model.servers[0].categories[0].channels[0].threads).toHaveLength(1)
    expect(
      model.servers[0].categories[0].channels[0].threads[0].display.title
    ).toBe("release-thread")
    expect(model.botSessions).toHaveLength(1)
    expect(screen.queryByText("never")).toBeNull()
  })
})

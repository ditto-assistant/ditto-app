import { describe, expect, it, vi } from "vitest"
import {
  connectedLocalAccounts,
  discordConversationURLs,
  extractLocalMessageId,
  formatDiscordMentionsForDisplay,
  formatDiscordMentionsForSend,
  localConnectorMessage,
  type LocalConversation,
  localMessagePrefix,
  localSessionID,
  organizeDiscordDirectory,
  sendLocalMessage,
} from "./local-chat-model"

describe("Discord local conversation links", () => {
  it("opens a direct message in Discord with a web fallback", () => {
    expect(
      discordConversationURLs({
        id: "12345678901234567",
        title: "DM",
        kind: "direct",
      })
    ).toEqual({
      app: "discord://-/channels/@me/12345678901234567",
      web: "https://discord.com/channels/@me/12345678901234567",
    })
  })

  it("opens a server thread by its own channel ID", () => {
    expect(
      discordConversationURLs({
        id: "12345678901234569",
        title: "Thread",
        kind: "thread",
        guildId: "12345678901234567",
        parentId: "12345678901234568",
      })?.web
    ).toBe("https://discord.com/channels/12345678901234567/12345678901234569")
  })

  it("rejects untrusted channel IDs", () => {
    expect(
      discordConversationURLs({ id: "../evil", title: "Bad", kind: "direct" })
    ).toBeUndefined()
    expect(
      discordConversationURLs({
        id: "12345678901234567",
        title: "Thread",
        kind: "thread",
      })
    ).toBeUndefined()
    expect(
      discordConversationURLs({
        id: "12345678901234567",
        title: "Channel",
        kind: "channel",
      })
    ).toBeUndefined()
  })
})

describe("organizeDiscordDirectory", () => {
  const sampleRows: LocalConversation[] = [
    {
      id: "dm-old",
      title: "Alice",
      kind: "direct",
      lastMessageId: "100",
    },
    {
      id: "dm-new",
      title: "Team Group",
      kind: "group",
      lastMessageId: "999",
      hasUnread: true,
      mentionCount: 2,
    },
    {
      id: "ch-beta",
      title: "beta-general",
      kind: "channel",
      guildId: "g-beta",
      guildName: "Beta Server",
      guildPosition: 2,
      position: 0,
    },
    {
      id: "ch-top",
      title: "welcome",
      kind: "channel",
      guildId: "g-alpha",
      guildName: "Alpha Server",
      guildAvatarUrl: "https://cdn.discordapp.com/icons/g-alpha/icon.png",
      guildPosition: 1,
      position: 0,
    },
    {
      id: "ch-eng-2",
      title: "deployments",
      kind: "channel",
      guildId: "g-alpha",
      guildName: "Alpha Server",
      guildPosition: 1,
      categoryId: "cat-eng",
      categoryName: "Engineering",
      categoryPosition: 1,
      position: 2,
      hasUnread: true,
      mentionCount: 1,
    },
    {
      id: "ch-eng-1",
      title: "backend",
      kind: "channel",
      guildId: "g-alpha",
      guildName: "Alpha Server",
      guildPosition: 1,
      categoryId: "cat-eng",
      categoryName: "Engineering",
      categoryPosition: 1,
      position: 1,
    },
    {
      id: "th-1",
      title: "release-notes",
      kind: "thread",
      guildId: "g-alpha",
      guildName: "Alpha Server",
      parentId: "ch-eng-1",
      parentName: "backend",
      lastMessageId: "555",
      hasUnread: true,
      mentionCount: 3,
    },
    {
      id: "th-forum",
      title: "Forum Post",
      kind: "thread",
      guildId: "g-alpha",
      guildName: "Alpha Server",
      parentId: "forum-999",
      parentName: "Showcase",
      lastMessageId: "777",
    },
  ]

  it("separates DMs sorted by recency and organizes servers -> categories -> channels -> threads", () => {
    const dir = organizeDiscordDirectory(sampleRows)
    expect(dir.directMessages.map((d) => d.id)).toEqual(["dm-new", "dm-old"])
    expect(dir.servers.map((s) => s.guildId)).toEqual(["g-alpha", "g-beta"])

    const alpha = dir.servers[0]
    expect(alpha.guildAvatarUrl).toBe(
      "https://cdn.discordapp.com/icons/g-alpha/icon.png"
    )
    expect(alpha.unreadCount).toBe(2)
    expect(alpha.mentionCount).toBe(4)
    expect(alpha.channelCount).toBe(5)

    // Uncategorized channel first, then Engineering category, then forum orphan thread group
    expect(alpha.categories.map((c) => c.categoryName)).toEqual([
      "",
      "Engineering",
      "Showcase",
    ])
    const eng = alpha.categories.find((c) => c.categoryId === "cat-eng")!
    expect(eng.channels.map((n) => n.channel.id)).toEqual([
      "ch-eng-1",
      "ch-eng-2",
    ])
    expect(eng.channels[0].threads.map((t) => t.id)).toEqual(["th-1"])
    expect(alpha.categories[2].channels.map((n) => n.channel.id)).toEqual([
      "th-forum",
    ])
    expect(dir.totalCount).toBe(8)
  })

  it("filters across DMs, servers, channels, and nested threads while preserving parent channels for matching threads", () => {
    const byThread = organizeDiscordDirectory(sampleRows, "release-notes")
    expect(byThread.directMessages).toHaveLength(0)
    expect(byThread.servers).toHaveLength(1)
    expect(byThread.servers[0].categories[0].channels[0].channel.id).toBe(
      "ch-eng-1"
    )
    expect(
      byThread.servers[0].categories[0].channels[0].threads.map((t) => t.id)
    ).toEqual(["th-1"])

    const byDM = organizeDiscordDirectory(sampleRows, "alice")
    expect(byDM.directMessages.map((d) => d.id)).toEqual(["dm-old"])
    expect(byDM.servers).toHaveLength(0)
  })

  it("groups pinned server channels at the top in user-defined order without duplicating rows or double-counting badges", () => {
    const dir = organizeDiscordDirectory(sampleRows, "", (guildId) =>
      guildId === "g-alpha" ? ["ch-eng-2", "ch-top", "missing-channel"] : []
    )
    const alpha = dir.servers.find((s) => s.guildId === "g-alpha")!
    expect(alpha.pinnedChannels.map((n) => n.channel.id)).toEqual([
      "ch-eng-2",
      "ch-top",
    ])
    // Server totals remain identical (no double counting).
    expect(alpha.unreadCount).toBe(2)
    expect(alpha.mentionCount).toBe(4)
    expect(alpha.channelCount).toBe(5)

    // Pinned channels are removed from regular categories, and empty categories disappear.
    const remainingIds = alpha.categories.flatMap((c) =>
      c.channels.map((n) => n.channel.id)
    )
    expect(remainingIds).not.toContain("ch-eng-2")
    expect(remainingIds).not.toContain("ch-top")
    expect(alpha.categories.map((c) => c.categoryName)).toEqual([
      "Engineering",
      "Showcase",
    ])

    // Pinning a channel with child threads keeps its nested threads attached.
    const withThreadParentPinned = organizeDiscordDirectory(
      sampleRows,
      "",
      (guildId) => (guildId === "g-alpha" ? ["ch-eng-1"] : [])
    )
    const alpha2 = withThreadParentPinned.servers.find(
      (s) => s.guildId === "g-alpha"
    )!
    expect(alpha2.pinnedChannels.map((n) => n.channel.id)).toEqual(["ch-eng-1"])
    expect(alpha2.pinnedChannels[0].threads.map((t) => t.id)).toEqual(["th-1"])

    // Search filters pinned channels cleanly too.
    const searched = organizeDiscordDirectory(
      sampleRows,
      "deployments",
      (guildId) => (guildId === "g-alpha" ? ["ch-eng-2", "ch-top"] : [])
    )
    expect(searched.servers[0].pinnedChannels.map((n) => n.channel.id)).toEqual(
      ["ch-eng-2"]
    )
    expect(searched.servers[0].categories).toHaveLength(0)
  })

  it("applies custom server order, appends new servers at the end, and tolerates removed or renamed servers", () => {
    const multiServerRows: LocalConversation[] = [
      {
        id: "ch-1",
        title: "general",
        kind: "channel",
        guildId: "g-alpha",
        guildName: "Alpha Server",
        guildPosition: 1,
        position: 0,
      },
      {
        id: "ch-2",
        title: "general",
        kind: "channel",
        guildId: "g-beta",
        guildName: "Beta Server",
        guildPosition: 2,
        position: 0,
      },
      {
        id: "ch-3",
        title: "general",
        kind: "channel",
        guildId: "g-gamma",
        guildName: "Gamma Server",
        guildPosition: 3,
        position: 0,
      },
      {
        id: "ch-4",
        title: "general",
        kind: "channel",
        guildId: "g-new-a",
        guildName: "Delta New",
        guildPosition: 4,
        position: 0,
      },
      {
        id: "ch-5",
        title: "general",
        kind: "channel",
        guildId: "g-new-b",
        guildName: "Aaron New",
        guildPosition: 0,
        position: 0,
      },
    ]

    // Saved order puts gamma first, includes a disappeared server, then alpha.
    // Unsaved servers (beta, delta, aaron) append at the end in default order.
    const saved = ["g-gamma", "g-disappeared", "g-alpha"]
    const ordered = organizeDiscordDirectory(
      multiServerRows,
      "",
      undefined,
      (guildId) => saved.indexOf(guildId)
    )
    expect(ordered.servers.map((s) => s.guildId)).toEqual([
      "g-gamma",
      "g-alpha",
      "g-beta",
      "g-new-a",
      "g-new-b",
    ])

    // Renaming a server does not break its saved position (keyed by guildId).
    const renamedRows = multiServerRows.map((row) =>
      row.guildId === "g-gamma"
        ? { ...row, guildName: "ZZZ Renamed Gamma" }
        : row
    )
    const afterRename = organizeDiscordDirectory(
      renamedRows,
      "",
      undefined,
      (guildId) => saved.indexOf(guildId)
    )
    expect(afterRename.servers[0].guildId).toBe("g-gamma")
    expect(afterRename.servers[0].guildName).toBe("ZZZ Renamed Gamma")
    expect(afterRename.servers.map((s) => s.guildId)).toEqual([
      "g-gamma",
      "g-alpha",
      "g-beta",
      "g-new-a",
      "g-new-b",
    ])

    // Removing a previously ordered server keeps the remaining saved order intact.
    const afterRemoval = organizeDiscordDirectory(
      renamedRows.filter((row) => row.guildId !== "g-gamma"),
      "",
      undefined,
      (guildId) => saved.indexOf(guildId)
    )
    expect(afterRemoval.servers.map((s) => s.guildId)).toEqual([
      "g-alpha",
      "g-beta",
      "g-new-a",
      "g-new-b",
    ])
  })
})

describe("Discord mentions, embeds, and message conversion", () => {
  it("converts Discord wire mentions to readable display names and back on send", () => {
    expect(
      formatDiscordMentionsForDisplay("Hi <@1234567890> and <@!9876543210>", [
        { id: "1234567890", displayName: "Maya" },
        { id: "9876543210", handle: "bob" },
      ])
    ).toBe("Hi @Maya and @bob")

    expect(
      formatDiscordMentionsForSend("Hey @maya and @maya_2!", [
        { userId: "1234567890", label: "@maya" },
        { userId: "9876543210", label: "@maya_2" },
      ])
    ).toBe("Hey <@1234567890> and <@9876543210>!")

    // Email addresses must not be mangled by fallback @-mention matching.
    expect(
      formatDiscordMentionsForSend("email@bob.com ping @bob", [
        { userId: "1234567890", label: "@bob" },
      ])
    ).toBe("email@bob.com ping <@1234567890>")

    // Positioned offsets measured against a draft with leading whitespace stay aligned.
    expect(
      formatDiscordMentionsForSend("  @bob hi", [
        { id: "1234567890", offset: 2, length: 4 },
      ]).trim()
    ).toBe("<@1234567890> hi")

    // Overlapping positioned spans skip the intersecting earlier span instead of corrupting text.
    expect(
      formatDiscordMentionsForSend("hello @bob world", [
        { id: "1111111111", offset: 0, length: 10 },
        { id: "2222222222", offset: 6, length: 4 },
      ])
    ).toBe("hello <@2222222222> world")

    // Mixed positioned and labeled mentions convert both.
    expect(
      formatDiscordMentionsForSend("hi @alice and @bob", [
        { id: "1111111111", offset: 3, length: 6 },
        { userId: "2222222222", label: "@bob" },
      ])
    ).toBe("hi <@1111111111> and <@2222222222>")
  })

  it("maps reactions, embeds, mentions, and reply references in localConnectorMessage", () => {
    const mapped = localConnectorMessage("discord", "chan-1", {
      id: "msg-2",
      content: "Ping <@1234567890>",
      timestamp: "2026-10-09T14:22:31Z",
      editedAt: "2026-10-09T14:23:00Z",
      replyToId: "msg-1",
      author: {
        id: "55555",
        displayName: "Alex",
        avatarUrl: "https://cdn.discordapp.com/avatars/55555/a.png",
        isSelf: true,
      },
      mentions: [{ id: "1234567890", displayName: "Maya" }],
      reactions: [
        { emoji: "🔥", count: 2, byMe: true },
        {
          emoji: "",
          customEmojiId: "discord:party:111222333444",
          count: 1,
          byMe: false,
        },
      ],
      embeds: [
        {
          title: "Deploy Summary",
          description: "All checks green",
          url: "https://example.com/deploy",
          imageUrl: "https://cdn.example.com/chart.png",
          imageProxyUrl:
            "https://images-ext-1.discordapp.net/external/sig/https/cdn.example.com/chart.png",
          fields: [{ name: "Branch", value: "main", inline: true }],
        },
      ],
    })

    expect(mapped.text).toContain("Ping @Maya")
    expect(mapped.text).toContain(
      "[Deploy Summary](https://example.com/deploy)"
    )
    expect(mapped.text).toContain("All checks green")
    expect(mapped.text).toContain("**Branch**: main")
    expect(mapped.replyToMessageId).toBe(
      `${localMessagePrefix("discord", "chan-1")}msg-1`
    )
    expect(extractLocalMessageId("discord", "chan-1", mapped.messageId)).toBe(
      "msg-2"
    )
    expect(mapped.reactions).toEqual([
      { emoji: "🔥", customEmojiId: "", count: 2, byMe: true },
      {
        emoji: "",
        customEmojiId: "discord:party:111222333444",
        count: 1,
        byMe: false,
      },
    ])
    expect(mapped.attachments).toContainEqual({
      type: "image",
      name: "Deploy Summary",
      url: "https://images-ext-1.discordapp.net/external/sig/https/cdn.example.com/chart.png",
    })
  })

  it("never loads embed media from a host the sender controls", () => {
    const attachmentsFor = (embed: object) =>
      localConnectorMessage("discord", "chan-1", {
        id: "m-embed",
        content: "",
        timestamp: "2026-11-29T12:00:00Z",
        embeds: [embed],
      }).attachments

    expect(
      attachmentsFor({
        imageUrl: "https://sender.example/pixel.png",
        thumbnailUrl: "https://cdn.discordapp.com.sender.example/t.png",
        thumbnailProxyUrl: "https://",
      })
    ).toEqual([])
    for (const type of ["video", "gifv"]) {
      expect(
        attachmentsFor({
          type,
          videoUrl: "https://sender.example/clip.mp4",
          thumbnailUrl: "https://sender.example/still.png",
          thumbnailProxyUrl: "https://media.discordapp.net/still.png",
        })
      ).toEqual([
        {
          type: "image",
          name: "Embedded image",
          url: "https://media.discordapp.net/still.png",
        },
      ])
    }
  })
})

describe("sendLocalMessage for Discord vs non-Discord", () => {
  it("supports Discord replies, mentions, and attachment-only sends", async () => {
    const channelSend = vi.fn().mockResolvedValue({ id: "sent-1" })
    const file = new File(["hello"], "note.txt", { type: "text/plain" })
    const selection = {
      service: "discord" as const,
      conversation: {
        id: "chan-9",
        title: "general",
        kind: "channel",
        guildId: "guild-9",
      },
    }

    await sendLocalMessage({ channelSend }, selection, "Hey @maya", {
      files: [file],
      replyToMessageId: `${localMessagePrefix("discord", "chan-9")}orig-1`,
      mentions: [{ userId: "1234567890", label: "@maya" }],
      localAccountId: "me-1",
    })

    expect(channelSend).toHaveBeenCalledTimes(1)
    const call = channelSend.mock.calls[0]
    expect(call[0]).toBe("discord")
    expect(call[1]).toBe("chan-9")
    expect(call[2]).toBe("Hey <@1234567890>")
    expect(call[5]).toBe("me-1")
    expect(call[6]).toMatchObject({
      guildId: "guild-9",
      replyToId: "orig-1",
    })
    expect(call[6].attachments).toHaveLength(1)
    expect(call[6].attachments[0].name).toBe("note.txt")
    expect(new TextDecoder().decode(call[6].attachments[0].bytes)).toBe("hello")

    // Attachment-only Discord message succeeds with empty text.
    await sendLocalMessage({ channelSend }, selection, "   ", {
      files: [file],
      localAccountId: "me-1",
    })
    expect(channelSend).toHaveBeenCalledTimes(2)
    expect(channelSend.mock.calls[1][2]).toBe("")
  })
})

describe("Multi-account Discord session scoping and directory separation", () => {
  it("scopes session and message IDs per accountId while keeping legacy single-account IDs intact", () => {
    expect(localSessionID("discord", "chan-1")).toBe(
      "desktop-local:discord:chan-1"
    )
    expect(localSessionID("discord", "chan-1", "acct-a")).toBe(
      "desktop-local:discord:acct:acct-a:chan-1"
    )
    expect(localSessionID("discord", "chan-1", "acct-b")).toBe(
      "desktop-local:discord:acct:acct-b:chan-1"
    )
    const msgA = localConnectorMessage(
      "discord",
      "chan-1",
      { id: "m-1", content: "hi", timestamp: "2026-11-28T00:00:00Z" },
      "acct-a"
    )
    expect(
      extractLocalMessageId("discord", "chan-1", msgA.messageId, "acct-a")
    ).toBe("m-1")
  })

  it("keeps identical guildIds separated per account in organizeDiscordDirectory", () => {
    const dir = organizeDiscordDirectory([
      {
        id: "ch-1",
        accountId: "acct-a",
        title: "general",
        kind: "channel",
        guildId: "g-shared",
        guildName: "Shared HQ",
      },
      {
        id: "ch-1",
        accountId: "acct-b",
        title: "general",
        kind: "channel",
        guildId: "g-shared",
        guildName: "Shared HQ",
      },
    ])
    expect(dir.servers).toHaveLength(2)
    expect(dir.servers.map((s) => s.accountId).sort()).toEqual([
      "acct-a",
      "acct-b",
    ])
  })

  it("normalizes both multi-account status.accounts and legacy single-account status.user", () => {
    expect(
      connectedLocalAccounts({
        connected: true,
        accounts: [
          {
            accountId: "a1",
            connected: true,
            user: { id: "a1", displayName: "A1" },
          },
          {
            accountId: "a2",
            connected: true,
            user: { id: "a2", displayName: "A2" },
          },
        ],
      }).map((a) => a.accountId)
    ).toEqual(["a1", "a2"])

    expect(
      connectedLocalAccounts({
        connected: true,
        user: { id: "legacy-1", displayName: "Legacy" },
      }).map((a) => a.accountId)
    ).toEqual(["legacy-1"])
  })
})

describe("Discord attachments, stickers, embeds, and multi-account send checks", () => {
  it("maps images, videos, audio, PDFs, generic files, proxyUrl fallbacks, stickers, and playable embed videos", () => {
    const mapped = localConnectorMessage(
      "discord",
      "chan-media",
      {
        id: "m-media",
        content: "",
        timestamp: "2026-11-29T12:00:00Z",
        nonce: "action-uuid-123",
        attachments: [
          {
            id: "a1",
            filename: "photo.webp",
            contentType: "image/webp",
            size: 12000,
            width: 640,
            height: 480,
            url: "https://cdn.discordapp.com/attachments/chan-media/a1/photo.webp",
          },
          {
            id: "a2",
            filename: "clip.mp4",
            proxyUrl:
              "https://media.discordapp.net/attachments/chan-media/a2/clip.mp4",
          },
          {
            id: "a3",
            filename: "voice-message.ogg",
            contentType: "audio/ogg; codecs=opus",
            durationSecs: 9.4,
            url: "https://cdn.discordapp.com/attachments/chan-media/a3/voice-message.ogg",
          },
          {
            id: "a4",
            filename: "spec.pdf",
            size: 4096,
            url: "https://cdn.discordapp.com/attachments/chan-media/a4/spec.pdf",
          },
          {
            id: "a5",
            filename: "archive.zip",
            contentType: "application/zip",
            size: 8192,
            url: "https://cdn.discordapp.com/attachments/chan-media/a5/archive.zip",
          },
        ],
        stickers: [
          {
            id: "st-1",
            name: "Wave",
            formatType: 1,
            url: "https://cdn.discordapp.com/stickers/st-1.png",
          },
          {
            id: "st-2",
            name: "PartyLottie",
            formatType: 3,
          },
        ],
        embeds: [
          {
            type: "gifv",
            title: "Reaction GIF",
            videoUrl: "https://media.tenor.com/abc/clip.mp4",
            thumbnailProxyUrl: "https://media.discordapp.net/thumb.png",
          },
          {
            type: "video",
            title: "YouTube Link",
            videoUrl: "https://www.youtube.com/embed/dQw4w9WgXcQ",
          },
        ],
      },
      "acct-a"
    )

    expect(mapped.clientActionId).toBe("action-uuid-123")
    expect(mapped.attachments).toEqual([
      {
        type: "image",
        name: "photo.webp",
        url: "https://cdn.discordapp.com/attachments/chan-media/a1/photo.webp",
        sourceId: "a1",
        contentType: "image/webp",
        size: 12000,
        width: 640,
        height: 480,
      },
      {
        type: "video",
        name: "clip.mp4",
        url: "https://media.discordapp.net/attachments/chan-media/a2/clip.mp4",
        sourceId: "a2",
        proxyUrl:
          "https://media.discordapp.net/attachments/chan-media/a2/clip.mp4",
      },
      {
        type: "audio",
        name: "voice-message.ogg",
        url: "https://cdn.discordapp.com/attachments/chan-media/a3/voice-message.ogg",
        sourceId: "a3",
        contentType: "audio/ogg; codecs=opus",
        durationSecs: 9.4,
      },
      {
        type: "file",
        name: "spec.pdf",
        url: "https://cdn.discordapp.com/attachments/chan-media/a4/spec.pdf",
        sourceId: "a4",
        size: 4096,
      },
      {
        type: "file",
        name: "archive.zip",
        url: "https://cdn.discordapp.com/attachments/chan-media/a5/archive.zip",
        sourceId: "a5",
        contentType: "application/zip",
        size: 8192,
      },
      {
        type: "image",
        name: "Wave",
        url: "https://cdn.discordapp.com/stickers/st-1.png",
        sourceId: "st-1",
      },
      {
        type: "video",
        name: "Reaction GIF",
        url: "https://media.tenor.com/abc/clip.mp4",
      },
    ])
    // Non-playable YouTube iframe embed is NOT turned into a broken <video> attachment.
    expect(mapped.attachments.some((a) => a.url.includes("youtube.com"))).toBe(
      false
    )
  })

  it("renders a text fallback for Lottie stickers with or without message text", () => {
    const emptyText = localConnectorMessage("discord", "chan-1", {
      id: "m-lottie",
      content: "",
      timestamp: "2026-11-29T12:00:00Z",
      stickers: [{ id: "st-lottie", name: "Confetti", formatType: 3 }],
    })
    expect(emptyText.text).toBe("[Sticker: Confetti]")

    const withText = localConnectorMessage("discord", "chan-1", {
      id: "m-lottie-text",
      content: "Congrats!",
      timestamp: "2026-11-29T12:00:00Z",
      stickers: [{ id: "st-lottie", name: "Confetti", formatType: 3 }],
    })
    expect(withText.text).toBe("Congrats!\n\n[Sticker: Confetti]")

    // Lottie sticker (formatType=3) with a JSON URL must NOT become an image attachment.
    const lottieWithUrl = localConnectorMessage("discord", "chan-1", {
      id: "msg-lottie-url",
      content: "Party time",
      timestamp: "2026-11-29T12:00:02Z",
      author: { id: "u1", displayName: "Alice" },
      stickers: [
        {
          id: "st-3",
          name: "Balloon",
          formatType: 3,
          url: "https://media.discordapp.net/stickers/st-3.json",
        },
      ],
    })
    expect(lottieWithUrl.attachments).toEqual([])
    expect(lottieWithUrl.text).toBe("Party time\n\n[Sticker: Balloon]")

    // Duplicate non-Lottie sticker URL already present as an attachment must NOT append a text fallback.
    const dupStickerUrl = "https://media.discordapp.net/stickers/st-1.png"
    const dupSticker = localConnectorMessage("discord", "chan-1", {
      id: "msg-dup-sticker",
      content: "Hi",
      timestamp: "2026-11-29T12:00:03Z",
      author: { id: "u1", displayName: "Alice" },
      attachments: [
        {
          id: "a-st",
          filename: "st-1.png",
          contentType: "image/png",
          url: dupStickerUrl,
        },
      ],
      stickers: [
        { id: "st-1", name: "Wave", formatType: 1, url: dupStickerUrl },
      ],
    })
    expect(dupSticker.attachments).toHaveLength(1)
    expect(dupSticker.text).toBe("Hi")
  })

  it("forwards contentType, rejects cross-account mismatch, and enforces Discord file limits", async () => {
    const channelSend = vi.fn().mockResolvedValue({ id: "sent-2" })
    const pdf = new File(["%PDF-1.4"], "plan.pdf", { type: "application/pdf" })
    const selection = {
      service: "discord" as const,
      conversation: {
        id: "chan-shared",
        accountId: "acct-a",
        title: "general",
        kind: "channel",
        guildId: "g-1",
      },
    }

    // Mismatched localAccountId must fail closed before calling channelSend.
    await expect(
      sendLocalMessage({ channelSend }, selection, "", {
        files: [pdf],
        localAccountId: "acct-b",
      })
    ).rejects.toThrow(/does not match this conversation/i)
    expect(channelSend).not.toHaveBeenCalled()

    // Valid send passes accountId and exact contentType.
    await sendLocalMessage({ channelSend }, selection, "", {
      files: [pdf],
      localAccountId: "acct-a",
    })
    expect(channelSend).toHaveBeenCalledTimes(1)
    expect(channelSend.mock.calls[0][5]).toBe("acct-a")
    expect(channelSend.mock.calls[0][6].attachments[0]).toMatchObject({
      name: "plan.pdf",
      contentType: "application/pdf",
    })

    // >10 attachments rejected before reading bytes or calling bridge.
    const eleven = Array.from(
      { length: 11 },
      (_, i) => new File(["x"], `f${i}.txt`, { type: "text/plain" })
    )
    await expect(
      sendLocalMessage({ channelSend }, selection, "", {
        files: eleven,
        localAccountId: "acct-a",
      })
    ).rejects.toThrow(/at most 10 attachments/i)

    // >25 MB single file rejected.
    const bigFile = new File(["x"], "huge.zip", { type: "application/zip" })
    Object.defineProperty(bigFile, "size", { value: 25 * 1024 * 1024 + 1 })
    await expect(
      sendLocalMessage({ channelSend }, selection, "", {
        files: [bigFile],
        localAccountId: "acct-a",
      })
    ).rejects.toThrow(/25 MB/i)
  })
})
it("rejects a read-only Google session before invoking the bridge", async () => {
  const channelSend = vi.fn()
  await expect(
    sendLocalMessage(
      { channelSend },
      {
        service: "googlemessages",
        conversation: { id: "room", title: "Chat", kind: "direct" },
      },
      "test",
      { status: { connected: true, readOnly: true } }
    )
  ).rejects.toThrow("read-only")
  expect(channelSend).not.toHaveBeenCalled()
})
it("rejects web attachments when only the status identifies the pairing method", async () => {
  const channelSend = vi.fn()
  await expect(
    sendLocalMessage(
      { channelSend },
      {
        service: "googlemessages",
        conversation: { id: "room", title: "Chat", kind: "direct" },
      },
      "test",
      {
        status: { connected: true, pairingMethod: "web" },
        files: [new File(["hello"], "test.txt")],
      }
    )
  ).rejects.toThrow("text only")
  expect(channelSend).not.toHaveBeenCalled()
})

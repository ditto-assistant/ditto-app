import { createSignal } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"
import type { Session } from "@/api/sessions"
import type { ConnectorMessage } from "@/api/connectors"
import ConnectorChatSurface from "./ConnectorChatSurface"
import { CloudDiscordPane } from "./CloudDiscordDirectory"

function renderWithQuery(ui: () => JSX.Element) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(() => (
    <QueryClientProvider client={client}>{ui()}</QueryClientProvider>
  ))
}

const mocks = vi.hoisted(() => ({
  threadReact: vi.fn(),
  threadRefresh: vi.fn(() => Promise.resolve()),
  hydrateDesktopThread: vi.fn(() =>
    Promise.resolve({
      ok: {
        messages: [],
        oldestMessageId: "",
        hasMore: false,
        desktopOnline: true,
      },
    })
  ),
  refreshDesktopDiscordAttachments: vi.fn(),
  openThread: vi.fn(),
  registerThreadMetadata: vi.fn(),
  messages: [] as ConnectorMessage[],
  connection: {
    id: "conn-discord",
    provider: "discord",
    status: "active",
    desktopOnline: true,
    desktopOnly: true,
    desktopAccounts: ["acct-1"],
    syncPaused: false,
    capabilities: {
      canSend: true,
      canSendTyping: true,
      sendHint: "",
      sendMode: "user",
    },
  } as Record<string, unknown>,
  reactionOptions: {
    reactions: [
      { emoji: "👍", title: "Thumbs up" },
      { emoji: "❤️", title: "Heart" },
      { emoji: "🔥", title: "Fire" },
    ],
    customAllowed: true,
  },
  scopedSessions: [] as Session[],
  unreadIds: new Set<string>(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "user-1" }),
    accountScopedStateVersion: () => 0,
  }),
}))

vi.mock("@/hooks/useAudioInputAvailability", () => ({
  useAudioInputAvailability: () => ({ hasAudioInput: () => false }),
}))

vi.mock("@/hooks/useComposerDraft", () => ({
  useComposerDraft: () => ({
    scope: () => ({
      accountVersion: 0,
      uid: "user-1",
      agentID: "external:discord-1",
      kgID: null,
    }),
    scopeKey: () => "draft:user-1:external:discord-1",
    hydration: () => undefined,
    isLoading: () => false,
    isDurable: () => true,
    save: vi.fn(),
    discard: vi.fn(),
    discardSent: () => true,
  }),
}))

vi.mock("@/api/connectors", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/connectors")>()),
  hydrateDesktopThread: mocks.hydrateDesktopThread,
  refreshDesktopDiscordAttachments: mocks.refreshDesktopDiscordAttachments,
  setConnectorTyping: vi.fn(() => Promise.resolve({ ok: undefined })),
}))

vi.mock("@/hooks/useConnectorMessages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useConnectorMessages")>()),
  useConnectorMessages: () => ({
    messages: () => mocks.messages,
    refresh: mocks.threadRefresh,
    hasMore: () => false,
    fetchOlder: () => Promise.resolve(),
    isFetchingOlder: () => false,
    isPending: () => false,
    isError: () => false,
    decision: () => "native" as const,
    send: vi.fn(),
    react: mocks.threadReact,
    reactionOptions: () => mocks.reactionOptions,
    edit: vi.fn(),
    remove: vi.fn(),
    isSending: () => false,
    isMutating: () => false,
  }),
  useConnectorParticipants: () => ({
    isSuccess: true,
    isPending: false,
    isFetching: false,
    dataUpdatedAt: 1,
    data: [],
  }),
  useConnectorConnections: () => ({
    isPending: false,
    data: [mocks.connection],
  }),
  useConnectorAutoSync: () => () => false,
}))

const [scopedSessionsSig, setScopedSessionsSig] = createSignal<Session[]>([])

vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: () => ({
    sessions: () =>
      scopedSessionsSig().length > 0
        ? scopedSessionsSig()
        : mocks.scopedSessions,
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: () => Promise.resolve(),
  }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openThread: mocks.openThread,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => "external:discord-ch1",
    isThreadUnread: (session: Session) => mocks.unreadIds.has(session.id),
    registerThreadMetadata: mocks.registerThreadMetadata,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => true,
}))

vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({
    mediaUrl: () => "",
    setMediaUrl: vi.fn(),
    setMediaGallery: vi.fn(),
    updateMediaGalleryItem: vi.fn(),
  }),
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: { imageViewer: "imageViewer" },
  useModal: () => ({
    createOpenHandler: () => vi.fn(),
  }),
}))

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: (props: { provider?: string }) => (
    <span data-testid="connector-logo" data-provider={props.provider ?? ""} />
  ),
}))

vi.mock("@/components/shell/Brand", () => ({
  AppMark: () => <svg data-testid="ditto-app-mark" />,
  Glyph: () => <svg data-testid="ditto-glyph" />,
  BrandIcon: (props: { name: string }) => (
    <svg aria-hidden="true" data-v2-icon={props.name} />
  ),
}))

function makeDiscordSession(
  overrides: Partial<Session> & { metadata?: Record<string, unknown> } = {}
): Session {
  return {
    id: "external:discord-ch1",
    title: "engineering · Ditto HQ",
    status: "active",
    pinned: false,
    createdAt: "2026-11-20T12:00:00Z",
    updatedAt: "2026-11-20T12:00:00Z",
    lastActivityAt: "2026-11-20T12:00:00Z",
    ...overrides,
    type: overrides.type ?? "external",
    metadata: {
      provider: "discord",
      connector: "Discord",
      source: "desktop-local",
      threadId: "desktop:0123456789abcdef01234567:chan-10",
      threadKind: "channel",
      desktopAccountId: "acct-1",
      desktopChannelId: "chan-10",
      desktopAccountLabel: "Tester (@tester)",
      guildId: "guild-1",
      guildName: "Ditto HQ",
      guildAvatarUrl: "https://cdn.discordapp.com/icons/guild-1/icon.png",
      topic: "Shipping parity across desktop, cloud, and mobile",
      ...(overrides.metadata ?? {}),
    } as Session["metadata"],
  }
}

describe("Discord cloud/desktop/mobile rendering parity", () => {
  beforeEach(() => {
    mocks.threadReact.mockReset()
    mocks.threadRefresh.mockClear()
    mocks.hydrateDesktopThread.mockClear()
    mocks.refreshDesktopDiscordAttachments.mockReset()
    mocks.openThread.mockReset()
    mocks.registerThreadMetadata.mockReset()
    mocks.unreadIds = new Set(["external:discord-dm1"])
    mocks.connection = {
      id: "conn-discord",
      provider: "discord",
      status: "active",
      desktopOnline: true,
      desktopOnly: true,
      desktopAccounts: ["acct-1"],
      syncPaused: false,
      capabilities: {
        canSend: true,
        canSendTyping: true,
        sendHint: "",
        sendMode: "user",
      },
    }
    mocks.messages = [
      {
        id: "row-1",
        messageId: "msg-1",
        clientActionId: "",
        senderId: "user-2",
        senderName: "Alex Dev",
        senderAvatarUrl: "https://cdn.discordapp.com/avatars/user-2/hash.png",
        mentionNames: { "333333": "Sam Ops" },
        text: "Hey <@333333> deploy shipped <t:1700000000:d>",
        sentAt: "2026-11-20T12:00:00Z",
        editedAt: "2026-11-20T12:05:00Z",
        replyToMessageId: "",
        isFromSelf: false,
        reactions: [
          { emoji: "👍", customEmojiId: "", count: 2, byMe: true },
          {
            emoji: ":party:",
            customEmojiId: "discord:party:123456789012345678",
            count: 3,
            byMe: true,
          },
        ],
        attachments: [
          {
            type: "image",
            name: "release.png",
            url: "https://cdn.discordapp.com/attachments/1/2/release.png?ex=old",
            size: 1_572_864,
            contentType: "image/png",
          },
        ],
      },
    ]
  })

  it("renders Cloud Discord channel header, sender avatar, channel layout, sync pill, and matches rendering snapshot", async () => {
    const session = makeDiscordSession()
    const { container } = renderWithQuery(() => (
      <ConnectorChatSurface session={session} />
    ))

    const root = screen.getByTestId("connector-chat")
    expect(root.getAttribute("data-conversation-layout")).toBe("channel")

    // Channel header bar shows clean channel name (without duplicated guild suffix),
    // guild pill with icon, topic, and live sync pill even when messages exist.
    const bar = screen.getByTestId("cloud-discord-channel-bar")
    expect(bar.textContent).toContain("engineering")
    expect(bar.textContent).not.toContain("engineering · Ditto HQ")
    expect(bar.textContent).toContain("Ditto HQ")
    expect(bar.textContent).toContain(
      "Shipping parity across desktop, cloud, and mobile"
    )
    await waitFor(() => {
      expect(
        screen.getByTestId("cloud-discord-sync-pill").textContent
      ).toContain("Live via Ditto Desktop")
    })

    // Sender avatar renders the Discord CDN image directly instead of initials fallback.
    const avatarImg = container.querySelector("img.connector-avatar-photo")
    expect(avatarImg?.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/avatars/user-2/hash.png"
    )

    // Formatted mention and custom Discord emoji reaction render cleanly.
    expect(container.textContent).toContain("@Sam Ops")
    expect(container.textContent).not.toContain("<t:1700000000:d>")
    const customReactionImg = container.querySelector(
      '[data-testid="message-reactions"] img'
    )
    expect(customReactionImg?.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/emojis/123456789012345678.webp?size=48"
    )

    // Snapshot key rendered structure (channel bar + message metadata/reactions).
    expect({
      layout: root.getAttribute("data-conversation-layout"),
      channelTitle: bar.querySelector("strong")?.textContent,
      guildPill: bar.querySelector(".ditto-discord-guild-pill")?.textContent,
      topic: bar.querySelector(".ditto-discord-topic")?.textContent,
      syncTone: screen
        .getByTestId("cloud-discord-sync-pill")
        .getAttribute("data-sync-tone"),
      avatarSrc: avatarImg?.getAttribute("src"),
      editedMarker: Boolean(
        container.querySelector('[data-testid="edited-marker"]')
      ),
      reactionCount: container.querySelectorAll(".connector-reaction").length,
      customEmojiSrc: customReactionImg?.getAttribute("src"),
    }).toMatchInlineSnapshot(`
      {
        "avatarSrc": "https://cdn.discordapp.com/avatars/user-2/hash.png",
        "channelTitle": "engineering",
        "customEmojiSrc": "https://cdn.discordapp.com/emojis/123456789012345678.webp?size=48",
        "editedMarker": true,
        "guildPill": "Ditto HQ",
        "layout": "channel",
        "reactionCount": 2,
        "syncTone": "online",
        "topic": "Shipping parity across desktop, cloud, and mobile",
      }
    `)
  })

  it("uses channel layout for Discord threads and announcements and bubble layout for DMs", () => {
    for (const kind of ["channel", "thread", "announcement"]) {
      const { unmount } = renderWithQuery(() => (
        <ConnectorChatSurface
          session={makeDiscordSession({
            id: `external:discord-${kind}`,
            metadata: { threadKind: kind },
          })}
        />
      ))
      expect(
        screen
          .getByTestId("connector-chat")
          .getAttribute("data-conversation-layout")
      ).toBe("channel")
      unmount()
    }

    const { unmount } = renderWithQuery(() => (
      <ConnectorChatSurface
        session={makeDiscordSession({
          id: "external:discord-dm",
          title: "Alex Dev",
          metadata: {
            threadKind: "dm",
            guildId: "",
            guildName: "",
            avatarUrl: "https://cdn.discordapp.com/avatars/user-2/hash.png",
          },
        })}
      />
    ))
    expect(
      screen
        .getByTestId("connector-chat")
        .getAttribute("data-conversation-layout")
    ).toBe("bubble")
    const dmHeaderImg = screen
      .getByTestId("cloud-discord-channel-bar")
      .querySelector("img.ditto-discord-avatar")
    expect(dmHeaderImg?.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/avatars/user-2/hash.png"
    )
    unmount()
  })

  it("toggles the exact clicked reaction on Cloud Discord instead of sending an empty string", () => {
    renderWithQuery(() => (
      <ConnectorChatSurface session={makeDiscordSession()} />
    ))
    const pills = screen
      .getByTestId("message-reactions")
      .querySelectorAll("button.connector-reaction")
    expect(pills).toHaveLength(2)

    // Reactions sort by count descending: :party: (3) is first, 👍 (2) is second.
    // Clicking each byMe pill must send its exact identity key (never "").
    fireEvent.click(pills[0] as HTMLButtonElement)
    expect(mocks.threadReact).toHaveBeenCalledWith(
      "msg-1",
      "discord:party:123456789012345678"
    )
    fireEvent.click(pills[1] as HTMLButtonElement)
    expect(mocks.threadReact).toHaveBeenCalledWith("msg-1", "👍")
  })

  it("auto-refreshes expired Discord CDN attachment URLs via the cloud Desktop relay", async () => {
    mocks.refreshDesktopDiscordAttachments.mockResolvedValue({
      ok: {
        desktopOnline: true,
        refreshedUrls: [
          {
            original:
              "https://cdn.discordapp.com/attachments/1/2/release.png?ex=old",
            refreshed:
              "https://cdn.discordapp.com/attachments/1/2/release.png?ex=fresh",
          },
        ],
      },
    })

    const { container } = renderWithQuery(() => (
      <ConnectorChatSurface session={makeDiscordSession()} />
    ))

    const img = await waitFor(() => {
      const el = container.querySelector("img.connector-attachment-image")
      expect(el).not.toBeNull()
      return el as HTMLImageElement
    })
    expect(img.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/attachments/1/2/release.png?ex=old"
    )

    fireEvent.error(img)

    await waitFor(() => {
      expect(mocks.refreshDesktopDiscordAttachments).toHaveBeenCalledWith(
        "external:discord-ch1",
        ["https://cdn.discordapp.com/attachments/1/2/release.png?ex=old"],
        "msg-1"
      )
      const refreshedImg = container.querySelector(
        "img.connector-attachment-image"
      )
      expect(refreshedImg?.getAttribute("src")).toBe(
        "https://cdn.discordapp.com/attachments/1/2/release.png?ex=fresh"
      )
    })
  })

  it("renders CloudDiscordPane with DMs, collapsible Servers/Categories/Channels/Threads, avatars, and sync state on web and mobile", () => {
    mocks.scopedSessions = [
      makeDiscordSession({
        id: "external:discord-dm1",
        title: "Alex Dev",
        metadata: {
          threadKind: "dm",
          guildId: "",
          guildName: "",
          avatarUrl: "https://cdn.discordapp.com/avatars/user-2/hash.png",
        },
      }),
      makeDiscordSession({
        id: "external:discord-ch1",
        title: "engineering · Ditto HQ",
        metadata: {
          threadKind: "channel",
          desktopChannelId: "chan-10",
          categoryId: "cat-1",
          categoryName: "Product",
        },
      }),
      makeDiscordSession({
        id: "external:discord-th1",
        title: "cloud-parity · Ditto HQ",
        metadata: {
          threadKind: "thread",
          desktopChannelId: "th-11",
          parentId: "chan-10",
          parentName: "engineering",
        },
      }),
    ]

    const onBack = vi.fn()
    const onNavigate = vi.fn()
    const { container } = render(() => (
      <CloudDiscordPane mobile onBack={onBack} onNavigate={onNavigate} />
    ))

    expect(screen.getByTestId("cloud-discord-sync-bar").textContent).toContain(
      "Live via Ditto Desktop"
    )
    expect(container.textContent).toContain("Direct Messages (1)")
    expect(container.textContent).toContain("Servers (1)")
    expect(container.textContent).toContain("Ditto HQ")
    expect(container.textContent).toContain("Product")
    expect(container.textContent).toContain("engineering")
    expect(container.textContent).toContain("cloud-parity")

    const dmAvatar = container.querySelector("img.ditto-discord-avatar")
    expect(dmAvatar?.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/avatars/user-2/hash.png"
    )
    const serverIcon = container.querySelector("img.ditto-discord-server-icon")
    expect(serverIcon?.getAttribute("src")).toBe(
      "https://cdn.discordapp.com/icons/guild-1/icon.png"
    )

    // Clicking a channel opens the thread and closes the mobile drawer.
    const chBtn = container.querySelector(
      '[data-chat-thread-id="external:discord-ch1"]'
    ) as HTMLButtonElement
    fireEvent.click(chBtn)
    expect(mocks.openThread).toHaveBeenCalledWith("external:discord-ch1")
    expect(onNavigate).toHaveBeenCalled()
  })

  it("exposes unread state in accessible button names and resets account filter when its chip disappears", async () => {
    const acct1Channel = makeDiscordSession({
      id: "external:discord-acct1",
      title: "general · Alpha Server",
      metadata: {
        threadKind: "channel",
        desktopAccountId: "acct-1",
        desktopAccountLabel: "Alpha (@alpha)",
        desktopChannelId: "chan-a1",
        guildId: "guild-a",
        guildName: "Alpha Server",
      },
    })
    const acct2Channel = makeDiscordSession({
      id: "external:discord-acct2",
      title: "ops · Beta Server",
      metadata: {
        threadKind: "channel",
        desktopAccountId: "acct-2",
        desktopAccountLabel: "Beta (@beta)",
        desktopChannelId: "chan-b1",
        guildId: "guild-b",
        guildName: "Beta Server",
      },
    })
    const botSession = makeDiscordSession({
      id: "external:discord-bot1",
      title: "#bot-alerts",
      metadata: {
        source: "discord",
        threadKind: "channel",
        desktopAccountId: "",
        desktopAccountLabel: "",
        guildId: "",
        guildName: "",
      },
    })
    mocks.unreadIds = new Set([
      "external:discord-acct1",
      "external:discord-bot1",
    ])
    setScopedSessionsSig([acct1Channel, acct2Channel, botSession])

    const { container, unmount } = render(() => (
      <CloudDiscordPane mobile onBack={vi.fn()} onNavigate={vi.fn()} />
    ))

    // All three unread indicators must contribute accessible text inside their buttons.
    const rowBtn = container.querySelector(
      '[data-chat-thread-id="external:discord-acct1"]'
    ) as HTMLButtonElement
    expect(rowBtn.textContent).toContain("Unread")
    const serverHeader = container.querySelector(
      '[data-discord-guild-id="guild-a"] button.ditto-discord-server-header'
    ) as HTMLButtonElement
    expect(serverHeader.textContent).toContain("Unread channels")
    const botBtn = container.querySelector(
      '[data-chat-thread-id="external:discord-bot1"]'
    ) as HTMLButtonElement
    expect(botBtn.textContent).toContain("Unread")

    // Select Beta account chip, then remove Beta + Bot so the switcher disappears.
    fireEvent.click(screen.getByRole("button", { name: "Beta (@beta)" }))
    await waitFor(() => {
      expect(container.textContent).toContain("Beta Server")
      expect(container.textContent).not.toContain("Alpha Server")
    })

    setScopedSessionsSig([acct1Channel])
    await waitFor(() => {
      expect(container.textContent).toContain("Alpha Server")
    })

    // Also test selecting Ditto Bot chip and removing all Bot sessions.
    setScopedSessionsSig([acct1Channel, botSession])
    const botChip = await waitFor(() =>
      screen.getByRole("button", { name: /Ditto Bot/i })
    )
    fireEvent.click(botChip)
    await waitFor(() => {
      expect(container.textContent).toContain("#bot-alerts")
      expect(container.textContent).not.toContain("Alpha Server")
    })

    setScopedSessionsSig([acct1Channel])
    await waitFor(() => {
      expect(container.textContent).toContain("Alpha Server")
    })

    setScopedSessionsSig([])
    unmount()
  })
})

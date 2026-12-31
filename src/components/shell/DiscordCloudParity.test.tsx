import { createSignal, flush } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { JSX } from "@solidjs/web"
import type { Session } from "@/api/sessions"
import type { ConnectorMessage } from "@/api/connectors"
import {
  discordPinnedStorageKey,
  resetDiscordPinnedChannelsForTests,
} from "@/desktop/discord-channel-pins"
import {
  discordServerOrderStorageKey,
  resetDiscordServerOrderForTests,
} from "@/desktop/discord-server-order"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import { MOBILE_LONG_PRESS_MS } from "@/lib/mobileLongPress"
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
const [scopedErrorSig, setScopedErrorSig] = createSignal(false)
const scopedRefetchMock = vi.fn(() => Promise.resolve())

vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: () => ({
    sessions: () =>
      scopedSessionsSig().length > 0
        ? scopedSessionsSig()
        : mocks.scopedSessions,
    isPending: () => false,
    isFetching: () => false,
    isError: () => scopedErrorSig(),
    hasNextPage: () => false,
    fetchNextPage: () => Promise.resolve(),
    refetch: scopedRefetchMock,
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
    window.localStorage.clear()
    resetDiscordServerOrderForTests(null)
    resetDiscordPinnedChannelsForTests(null)
    setScopedErrorSig(false)
    scopedRefetchMock.mockClear()
    mocks.scopedSessions = []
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
      "discord:party:123456789012345678",
      "toggle"
    )
    fireEvent.click(pills[1] as HTMLButtonElement)
    expect(mocks.threadReact).toHaveBeenCalledWith("msg-1", "👍", "toggle")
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

    const onNavigate = vi.fn()
    const { container } = render(() => (
      <CloudDiscordPane mobile onNavigate={onNavigate} />
    ))

    expect(screen.getByTestId("cloud-discord-sync-bar").textContent).toContain(
      "Live via Ditto Desktop"
    )
    const dmToggle = screen.getByTestId("discord-dm-section-toggle")
    expect(dmToggle.textContent).toContain("Direct Messages")
    expect(dmToggle.textContent).toContain("1")
    const serversToggle = screen.getByTestId("discord-servers-section-toggle")
    expect(serversToggle.textContent).toContain("Servers")
    expect(serversToggle.textContent).toContain("1")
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
      <CloudDiscordPane mobile onNavigate={vi.fn()} />
    ))

    // Status bar mirrors Desktop's multi-account summary and All (N) chip.
    expect(screen.getByTestId("cloud-discord-sync-bar").textContent).toContain(
      "3 accounts connected"
    )
    expect(screen.getByRole("button", { name: "All (3)" })).toBeTruthy()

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

    // Select Beta account chip (@beta with full label tooltip), then remove Beta + Bot so the switcher disappears.
    const betaChip = screen.getByRole("button", { name: "@beta" })
    expect(betaChip.getAttribute("title")).toBe("Beta (@beta)")
    fireEvent.click(betaChip)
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

  it("matches Desktop DM cap, synced server order, pinned channels, and collapsible categories", async () => {
    window.localStorage.setItem(
      discordServerOrderStorageKey("user-1"),
      JSON.stringify({
        version: 1,
        serverOrder: ["acct-1::guild-b", "acct-1::guild-a"],
        updatedAtMs: Date.now(),
        pendingSync: false,
      })
    )
    window.localStorage.setItem(
      discordPinnedStorageKey("user-1"),
      JSON.stringify({
        version: 1,
        servers: { "acct-1::guild-b": ["chan-b2"] },
        updatedAtMs: Date.now(),
        pendingSync: false,
      })
    )

    const dms: Session[] = Array.from({ length: 8 }, (_, idx) =>
      makeDiscordSession({
        id: `external:discord-dm-${idx + 1}`,
        title: `DM Friend ${idx + 1}`,
        updatedAt: `2026-11-20T12:0${8 - idx}:00Z`,
        lastActivityAt: `2026-11-20T12:0${8 - idx}:00Z`,
        metadata: {
          threadKind: "dm",
          desktopAccountId: "acct-1",
          desktopChannelId: `dm-${idx + 1}`,
          guildId: "",
          guildName: "",
        },
      })
    )
    const alphaCh = makeDiscordSession({
      id: "external:discord-alpha-1",
      title: "general · Alpha Server",
      metadata: {
        threadKind: "channel",
        desktopAccountId: "acct-1",
        desktopChannelId: "chan-a1",
        guildId: "guild-a",
        guildName: "Alpha Server",
        guildPosition: "0",
        categoryId: "cat-alpha",
        categoryName: "General",
        position: "0",
      },
    })
    const betaReadCh = makeDiscordSession({
      id: "external:discord-beta-read",
      title: "ops-read · Beta Server",
      metadata: {
        threadKind: "channel",
        desktopAccountId: "acct-1",
        desktopChannelId: "chan-b1",
        guildId: "guild-b",
        guildName: "Beta Server",
        guildPosition: "1",
        categoryId: "cat-beta",
        categoryName: "Operations",
        position: "0",
      },
    })
    const betaPinnedCh = makeDiscordSession({
      id: "external:discord-beta-pinned",
      title: "118-ditto · Beta Server",
      metadata: {
        threadKind: "channel",
        desktopAccountId: "acct-1",
        desktopChannelId: "chan-b2",
        guildId: "guild-b",
        guildName: "Beta Server",
        guildPosition: "1",
        categoryId: "cat-beta",
        categoryName: "Operations",
        position: "1",
      },
    })
    const betaUnreadCh = makeDiscordSession({
      id: "external:discord-beta-unread",
      title: "incidents · Beta Server",
      metadata: {
        threadKind: "channel",
        desktopAccountId: "acct-1",
        desktopChannelId: "chan-b3",
        guildId: "guild-b",
        guildName: "Beta Server",
        guildPosition: "1",
        categoryId: "cat-beta",
        categoryName: "Operations",
        position: "2",
      },
    })

    mocks.unreadIds = new Set(["external:discord-beta-unread"])
    setScopedSessionsSig([
      ...dms,
      alphaCh,
      betaReadCh,
      betaPinnedCh,
      betaUnreadCh,
    ])

    const { container, unmount } = render(() => (
      <CloudDiscordPane mobile onNavigate={vi.fn()} />
    ))

    // DM list caps at 6 initially with a Show more DMs (2 more) toggle.
    const dmList = screen.getByTestId("discord-dm-list")
    expect(dmList.querySelectorAll(".ditto-discord-row--dm")).toHaveLength(6)
    const showMoreBtn = screen.getByTestId("discord-dm-show-more")
    expect(showMoreBtn.textContent).toContain("Show more DMs (2 more)")
    fireEvent.click(showMoreBtn)
    await waitFor(() => {
      expect(dmList.querySelectorAll(".ditto-discord-row--dm")).toHaveLength(8)
    })
    fireEvent.click(screen.getByTestId("discord-dm-show-less"))
    await waitFor(() => {
      expect(dmList.querySelectorAll(".ditto-discord-row--dm")).toHaveLength(6)
    })

    // Synced server order places Beta Server ahead of Alpha Server despite guildPosition.
    const serverNodes = Array.from(
      container.querySelectorAll<HTMLElement>(".ditto-discord-server")
    )
    expect(
      serverNodes.map((n) => n.getAttribute("data-discord-guild-id"))
    ).toEqual(["guild-b", "guild-a"])

    // Synced pinned channels render inside a Pinned group above categories and support quick unpin.
    const pinnedGroup = screen.getByTestId("discord-pinned-channels")
    expect(pinnedGroup.textContent).toContain("Pinned")
    expect(pinnedGroup.textContent).toContain("118-ditto")

    // Collapsing a category hides read channels while keeping unread channels visible.
    const opsCategoryBtn = screen.getByRole("button", { name: "Operations" })
    expect(container.textContent).toContain("ops-read")
    expect(container.textContent).toContain("incidents")
    fireEvent.click(opsCategoryBtn)
    await waitFor(() => {
      expect(container.textContent).not.toContain("ops-read")
      expect(container.textContent).toContain("incidents")
    })

    // Quick-unpinning removes the pinned group and returns the channel to its category.
    fireEvent.click(screen.getByTestId("discord-channel-quick-unpin"))
    await waitFor(() => {
      expect(screen.queryByTestId("discord-pinned-channels")).toBeNull()
    })

    setScopedSessionsSig([])
    unmount()
  })

  describe("moving servers and pinned channels", () => {
    const channel = (guild: string, id: string) =>
      makeDiscordSession({
        id: `external:discord-${id}`,
        title: `${id} · Server ${guild}`,
        metadata: {
          threadKind: "channel",
          desktopAccountId: "acct-1",
          desktopChannelId: id,
          guildId: `guild-${guild}`,
          guildName: `Server ${guild}`,
          categoryId: `cat-${guild}`,
          categoryName: "General",
        },
      })
    const renderPane = (mobile: boolean) => {
      window.localStorage.setItem(
        discordPinnedStorageKey("user-1"),
        JSON.stringify({
          version: 1,
          servers: { "acct-1::guild-a": ["a1", "a2"] },
          updatedAtMs: Date.now(),
          pendingSync: false,
        })
      )
      setScopedSessionsSig([
        channel("a", "a1"),
        channel("a", "a2"),
        channel("b", "b1"),
      ])
      return render(() => (
        <ContextMenuProvider>
          <CloudDiscordPane mobile={mobile} onNavigate={vi.fn()} />
        </ContextMenuProvider>
      ))
    }
    const headers = (root: HTMLElement) => [
      ...root.querySelectorAll<HTMLElement>(".ditto-discord-server-header"),
    ]
    const pins = (root: HTMLElement) => [
      ...root.querySelectorAll<HTMLElement>("[data-pinned-channel-id]"),
    ]
    const touch = (type: string) =>
      Object.defineProperties(
        new Event(type, { bubbles: true, cancelable: true }),
        {
          pointerId: { value: 1 },
          pointerType: { value: "touch" },
          isPrimary: { value: true },
          clientX: { value: 40 },
          clientY: { value: 40 },
        }
      )
    const hold = (el: HTMLElement) => {
      el.dispatchEvent(touch("pointerdown"))
      vi.advanceTimersByTime(MOBILE_LONG_PRESS_MS)
      flush()
    }

    it.each([
      ["desktop", false, "true"],
      ["mobile", true, "false"],
    ])("on %s sets draggable to the right value", (_, mobile, draggable) => {
      const { container, unmount } = renderPane(mobile)
      expect(headers(container)).toHaveLength(2)
      expect(pins(container)).toHaveLength(2)
      for (const el of [...headers(container), ...pins(container)])
        expect(el).toHaveAttribute("draggable", draggable)
      setScopedSessionsSig([])
      unmount()
    })

    it("moves both from the press and hold menu on mobile", () => {
      vi.useFakeTimers()
      try {
        const { container, unmount } = renderPane(true)
        const [first] = headers(container)
        const firstName = first.textContent
        const expanded = first.getAttribute("aria-expanded")
        hold(first)
        const down = screen.getByRole("menuitem", { name: "Move down" })
        first.dispatchEvent(touch("pointerup"))
        // Lifting the finger must not also expand or collapse the server.
        fireEvent.click(first)
        flush()
        expect(first).toHaveAttribute("aria-expanded", expanded)
        fireEvent.click(down)
        flush()
        expect(headers(container)[1].textContent).toBe(firstName)

        vi.advanceTimersByTime(1000)
        const row = pins(container)[0].querySelector<HTMLElement>(
          ".ditto-discord-row-btn"
        )!
        hold(row)
        fireEvent.click(screen.getByRole("menuitem", { name: "Move down" }))
        flush()
        expect(pins(container).map((el) => el.dataset.pinnedChannelId)).toEqual(
          ["a2", "a1"]
        )
        expect(mocks.openThread).not.toHaveBeenCalled()
        setScopedSessionsSig([])
        unmount()
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it("shows an error state with Retry action when loading the Discord directory fails", () => {
    setScopedErrorSig(true)
    const { container, unmount } = render(() => (
      <CloudDiscordPane mobile onNavigate={vi.fn()} />
    ))
    expect(container.textContent).toContain("Couldn’t load Discord chats.")
    const retryBtn = screen.getByTestId("discord-directory-retry")
    fireEvent.click(retryBtn)
    expect(scopedRefetchMock).toHaveBeenCalledTimes(1)
    unmount()
  })
})

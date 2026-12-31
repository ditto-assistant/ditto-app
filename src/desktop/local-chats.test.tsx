import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { type LocalConversation, sendLocalMessage } from "./local-chat-model"
import { setTestFlags } from "@/test/featureFlags"

const {
  mockConversations,
  openDm,
  channelStatus,
  channelConversations,
  channelLogin,
  channelLogout,
  channelFriends,
  channelSetMultiAccount,
  channelEventListeners,
} = vi.hoisted(() => {
  const conversations: LocalConversation[] = [
    {
      id: "1000000001",
      title: "Maya Chen",
      kind: "direct",
      lastMessageId: "900",
      hasUnread: true,
      mentionCount: 1,
    },
    {
      id: "2000000001",
      title: "general",
      kind: "channel",
      guildId: "3000000001",
      guildName: "Ditto HQ",
      guildPosition: 1,
      categoryId: "4000000001",
      categoryName: "Engineering",
      categoryPosition: 1,
      position: 0,
    },
    {
      id: "2000000002",
      title: "desktop-discord-launch",
      kind: "thread",
      guildId: "3000000001",
      guildName: "Ditto HQ",
      parentId: "2000000001",
      parentName: "general",
      lastMessageId: "950",
    },
  ]
  const openDmMock = vi.fn().mockResolvedValue({
    id: "1000000099",
    title: "Sam Rivera",
    kind: "direct",
    participants: [
      { id: "55555555", displayName: "Sam Rivera", handle: "samr" },
    ],
  })
  return {
    mockConversations: conversations,
    openDm: openDmMock,
    channelStatus: vi.fn().mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "99999999", displayName: "Me", handle: "me" },
    }),
    channelConversations: vi.fn().mockResolvedValue(conversations),
    channelLogin: vi.fn().mockResolvedValue({
      connected: true,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,FAKEQR",
      expiresInSeconds: 120,
    }),
    channelLogout: vi.fn().mockResolvedValue({ connected: true }),
    channelFriends: vi
      .fn()
      .mockResolvedValue([
        { id: "55555555", displayName: "Sam Rivera", handle: "samr" },
      ]),
    channelSetMultiAccount: vi
      .fn()
      .mockImplementation(async (enabled: boolean) => ({
        multiAccountEnabled: Boolean(enabled),
      })),
    channelEventListeners: new Set<
      (event: {
        service: "discord" | "telegram" | "imessage" | "googlemessages"
        event: string
        accountId?: string
        data?: Record<string, unknown>
      }) => void
    >(),
  }
})

vi.hoisted(() => {
  ;(window as { dittoDesktop?: unknown }).dittoDesktop = {
    platform: "electron",
    openExternal: vi.fn().mockResolvedValue({ ok: true }),
    channels: {
      channelStatus,
      channelConversations,
      channelMessages: vi.fn().mockResolvedValue([]),
      channelLogin,
      channelCancelLogin: vi.fn(),
      channelLogout,
      channelSend: vi.fn(),
      channelFriends,
      channelOpenDm: openDm,
      channelAck: vi.fn().mockResolvedValue({ ok: true }),
      channelSetMultiAccount,
      onChannelEvent: (
        fn: (event: {
          service: "discord" | "telegram" | "imessage" | "googlemessages"
          event: string
          accountId?: string
          data?: Record<string, unknown>
        }) => void
      ) => {
        channelEventListeners.add(fn)
        return () => channelEventListeners.delete(fn)
      },
    },
  }
})

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => null }),
}))

vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => ({
    openChat: vi.fn(),
    openChatDirectory: vi.fn(),
    openLocalChat: vi.fn(),
    openPrimary: vi.fn(),
    openSettings: vi.fn(),
  }),
}))

const [mockCloudConnections, setMockCloudConnections] = createSignal<
  { provider: string; status: string }[]
>([])
const [mockCloudConnectionsSuccess, setMockCloudConnectionsSuccess] =
  createSignal(false)
const [mockCloudConnectionsError, setMockCloudConnectionsError] =
  createSignal(false)
const [mockSidebarProviders, setMockSidebarProviders] = createSignal<
  { provider: string; total: number; unread?: number }[]
>([])

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () => ({
    get data() {
      return mockCloudConnections()
    },
    get isSuccess() {
      return mockCloudConnectionsSuccess()
    },
    get isError() {
      return mockCloudConnectionsError()
    },
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sidebarCounts: () => ({ providers: mockSidebarProviders() }),
  }),
}))

import {
  channels,
  clearLocalSelection,
  DISCORD_BOT_ACCOUNT_FILTER,
  discordAccountFilter,
  initializeLocalChannels,
  localConnection,
  localHeaderSession,
  localSelection,
  localSessions,
  markLocalConversationRead,
  openLocalConversation,
  refreshChannel,
  setChannels,
  setDiscordAccountFilter,
  setLocalSelection,
  touchLocalConversationActivity,
  upsertLocalConversation,
} from "./local-chat-state"
import { LocalChatRows, LocalChatSurface } from "./local-chats"
import { DesktopChatSync } from "./chat-sync"
import { resetDiscordPinnedChannelsForTests } from "./discord-channel-pins"
import { resetDiscordServerOrderForTests } from "./discord-server-order"
import { ContextMenuProvider } from "@/components/ui/context-menu"
import type { Session } from "@/api/sessions"
import { toast } from "@/lib/toast"

describe("Local Discord organized directory UI", () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
    resetDiscordPinnedChannelsForTests(null)
    resetDiscordServerOrderForTests(null)
    setTestFlags({})
    clearLocalSelection()
    setDiscordAccountFilter("all")
    setMockCloudConnections([])
    setMockCloudConnectionsSuccess(false)
    setMockCloudConnectionsError(false)
    setMockSidebarProviders([])
    vi.clearAllMocks()
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "99999999", displayName: "Me", handle: "me" },
    })
    channelConversations.mockResolvedValue(mockConversations)
    channelFriends.mockResolvedValue([
      { id: "55555555", displayName: "Sam Rivera", handle: "samr" },
    ])
    openDm.mockResolvedValue({
      id: "1000000099",
      title: "Sam Rivera",
      kind: "direct",
      participants: [
        { id: "55555555", displayName: "Sam Rivera", handle: "samr" },
      ],
    })
  })

  it("renders DMs and collapsible Servers -> Categories -> Channels -> Threads and supports New DM", async () => {
    await refreshChannel("discord")
    const { getByLabelText, getByText, queryByText } = render(() => (
      <LocalChatRows provider="discord" />
    ))

    await waitFor(() => {
      expect(getByText("Maya Chen")).toBeTruthy()
      expect(getByText("Ditto HQ")).toBeTruthy()
    })

    // First server expands by default and displays category, channel, and nested thread.
    expect(getByText("Engineering")).toBeTruthy()
    expect(getByText("general")).toBeTruthy()
    expect(getByText("desktop-discord-launch")).toBeTruthy()

    // Clicking a server channel selects it in localSelection.
    await fireEvent.click(getByText("general"))
    expect(localSelection()?.conversation?.id).toBe("2000000001")

    // Search filters down to matching DM and hides non-matching server.
    const filter = getByLabelText(
      "Search Discord servers, channels, and DMs"
    ) as HTMLInputElement
    await fireEvent.input(filter, { target: { value: "Maya" } })
    expect(getByText("Maya Chen")).toBeTruthy()
    expect(queryByText("Ditto HQ")).toBeNull()

    // Clear filter and open a new DM from the friend picker.
    await fireEvent.input(filter, { target: { value: "" } })
    await fireEvent.click(getByLabelText("Start a Discord direct message"))
    await waitFor(() => {
      expect(getByText("Sam Rivera")).toBeTruthy()
    })
    await fireEvent.click(getByText("Sam Rivera"))
    await waitFor(() => {
      expect(openDm).toHaveBeenCalledWith("discord", "55555555", "99999999")
      expect(localSelection()?.conversation?.id).toBe("1000000099")
    })
  })

  it("hides multi-account Add Discord account flow when desktop_multi_account_chat flag is OFF", async () => {
    setTestFlags({ desktop_multi_account_chat: false })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const { queryByText, getByText } = render(() => (
      <LocalChatSurface surface={DummySurface} />
    ))

    await waitFor(() => {
      expect(getByText("Disconnect this Mac")).toBeTruthy()
    })
    expect(queryByText(/Add.*Discord account/i)).toBeNull()
  })

  it("supports two connected Discord accounts, QR add-account (no token input), account switching, and per-account disconnect when flag is ON", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
        {
          accountId: "acct-beta",
          connected: true,
          user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" },
        },
      ],
    })
    channelConversations.mockImplementation(
      async (_service: string, acctId?: string) => {
        if (acctId === "acct-alpha") {
          return [
            {
              id: "dm-alpha",
              accountId: "acct-alpha",
              title: "Alpha Friend",
              kind: "direct",
            },
          ]
        }
        if (acctId === "acct-beta") {
          return [
            {
              id: "dm-beta",
              accountId: "acct-beta",
              title: "Beta Friend",
              kind: "direct",
            },
          ]
        }
        return []
      }
    )

    await refreshChannel("discord")

    const { getByRole, getByText, queryByText, getByLabelText } = render(() => (
      <LocalChatRows provider="discord" />
    ))

    await waitFor(() => {
      expect(getByText("2 accounts connected")).toBeTruthy()
      expect(getByText("Alpha Friend")).toBeTruthy()
      expect(getByText("Beta Friend")).toBeTruthy()
    })

    // Filter sidebar to only @beta_ops.
    await fireEvent.click(getByRole("button", { name: "@beta_ops" }))
    expect(getByText("Beta Friend")).toBeTruthy()
    expect(queryByText("Alpha Friend")).toBeNull()

    // Reset filter to All and verify + New DM requires explicit account choice.
    await fireEvent.click(getByText("All (2)"))
    await fireEvent.click(getByLabelText("Start a Discord direct message"))
    expect(
      getByText("Select which Discord account to message from.")
    ).toBeTruthy()
    const accountSelect = getByLabelText(
      "Choose Discord account for new DM"
    ) as HTMLSelectElement
    await fireEvent.change(accountSelect, { target: { value: "acct-beta" } })
    await waitFor(() => {
      expect(channelFriends).toHaveBeenCalledWith("discord", "acct-beta")
    })

    // Render account management view: QR add-account flow (no token paste), per-account disconnect.
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByTestId("add-discord-account-btn")).toBeTruthy()
      expect(
        surface.getByLabelText("Disconnect Alpha (@alpha_dev)")
      ).toBeTruthy()
      expect(surface.getByLabelText("Disconnect Beta (@beta_ops)")).toBeTruthy()
    })
    // No token paste input anywhere in the setup view.
    expect(surface.container.querySelector('input[type="password"]')).toBeNull()
    expect(surface.queryByPlaceholderText(/token/i)).toBeNull()

    // Clicking "+ Add Discord account (QR code)" initiates QR login with { addAccount: true }.
    await fireEvent.click(surface.getByTestId("add-discord-account-btn"))
    await waitFor(() => {
      expect(channelLogin).toHaveBeenCalledWith("discord", { addAccount: true })
      expect(
        surface.getByAltText("Scan with Discord on your phone")
      ).toBeTruthy()
    })

    // Cancel pending add-account QR before disconnecting a specific account.
    await fireEvent.click(surface.getByText("Cancel sign-in"))
    const disconnectAlpha = surface.getByLabelText(
      "Disconnect Alpha (@alpha_dev)"
    ) as HTMLButtonElement
    await waitFor(() => {
      expect(disconnectAlpha.disabled).toBe(false)
    })
    await fireEvent.click(disconnectAlpha)
    await waitFor(() => {
      expect(channelLogout).toHaveBeenCalledWith("discord", "acct-alpha")
    })
  })

  it("retains failed account rows while refreshing healthy accounts during multi-account directory refresh", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
        {
          accountId: "acct-beta",
          connected: true,
          user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" },
        },
      ],
    })
    channelConversations.mockImplementation(
      async (_service: string, acctId?: string) => {
        if (acctId === "acct-alpha") {
          return [
            {
              id: "dm-alpha",
              accountId: "acct-alpha",
              title: "Alpha Cached",
              kind: "direct",
            },
          ]
        }
        return [
          {
            id: "dm-beta",
            accountId: "acct-beta",
            title: "Beta Initial",
            kind: "direct",
          },
        ]
      }
    )

    await refreshChannel("discord")
    expect(channels().discord?.rows.map((r) => r.title)).toEqual([
      "Alpha Cached",
      "Beta Initial",
    ])

    // On next refresh, acct-alpha fails while acct-beta is still pending,
    // and live channel events update acct-alpha's rows before refresh commits.
    let resolveBeta!: (rows: LocalConversation[]) => void
    const betaPending = new Promise<LocalConversation[]>((resolve) => {
      resolveBeta = resolve
    })
    channelConversations.mockImplementation(
      async (_service: string, acctId?: string) => {
        if (acctId === "acct-alpha") {
          throw new Error("Discord temporary network error")
        }
        return betaPending
      }
    )

    const refreshPromise = refreshChannel("discord")
    await waitFor(() => {
      expect(channelConversations).toHaveBeenCalledWith("discord", "acct-beta")
    })
    markLocalConversationRead("discord", "dm-alpha", "msg-read-1", "acct-alpha")
    upsertLocalConversation("discord", {
      id: "dm-alpha-live",
      accountId: "acct-alpha",
      title: "Alpha Live Event",
      kind: "direct",
    })
    resolveBeta([
      {
        id: "dm-beta",
        accountId: "acct-beta",
        title: "Beta Refreshed",
        kind: "direct",
      },
    ])
    await refreshPromise

    expect(channels().discord?.rows.map((r) => r.title)).toEqual([
      "Alpha Live Event",
      "Alpha Cached",
      "Beta Refreshed",
    ])
    expect(
      channels().discord?.rows.find((r) => r.id === "dm-alpha")?.hasUnread
    ).toBe(false)
    expect(channels().discord?.error).toContain(
      "Discord temporary network error"
    )
  })

  it("detects add-account completion by identity when an existing account disconnects while a new one connects", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValueOnce({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("discord")

    // During add-account polling, acct-alpha disconnects at the same time
    // acct-gamma connects so total connected account count remains 1.
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      loginPending: false,
      accounts: [
        {
          accountId: "acct-gamma",
          connected: true,
          user: { id: "acct-gamma", displayName: "Gamma", handle: "gamma_new" },
        },
      ],
    })

    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByTestId("add-discord-account-btn")).toBeTruthy()
    })
    await fireEvent.click(surface.getByTestId("add-discord-account-btn"))

    await waitFor(() => {
      expect(
        surface.getByLabelText("Disconnect Gamma (@gamma_new)")
      ).toBeTruthy()
      expect(
        surface.queryByAltText("Scan with Discord on your phone")
      ).toBeNull()
    })
    expect(
      surface.queryByText(/Sign-in ended before an account was added/i)
    ).toBeNull()
  })

  it("shows prominent sidebar + Add another Discord account button that opens accounts and immediately starts QR login", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("discord")

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const view = render(() => (
      <>
        <LocalChatRows provider="discord" />
        <LocalChatSurface surface={DummySurface} />
      </>
    ))

    const sidebarAddBtn = view.getByTestId("sidebar-add-discord-account")
    expect(sidebarAddBtn.textContent).toContain("Add another Discord account")
    // Once add-account QR login starts, sidecar status reports loginPending with the QR image.
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      loginPending: true,
      addAccountPending: true,
      qrDataUrl: "data:image/png;base64,FAKEQR",
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await fireEvent.click(sidebarAddBtn)

    await waitFor(() => {
      expect(channelLogin).toHaveBeenCalledWith("discord", { addAccount: true })
      expect(view.getByAltText("Scan with Discord on your phone")).toBeTruthy()
    })
  })

  it("shows explicit desktop update callout instead of hiding the button silently when desktop runtime predates multi-account", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    const channelsBridge = (
      window as { dittoDesktop?: { channels?: Record<string, unknown> } }
    ).dittoDesktop!.channels!
    const originalSetMulti = channelsBridge.channelSetMultiAccount
    channelsBridge.channelSetMultiAccount = undefined
    try {
      await refreshChannel("discord")
      setLocalSelection({ service: "discord" })

      const DummySurface = (() => null) as unknown as Parameters<
        typeof LocalChatSurface
      >[0]["surface"]
      const surface = render(() => <LocalChatSurface surface={DummySurface} />)

      await waitFor(() => {
        expect(
          surface.getByTestId("discord-multi-account-update-notice")
        ).toBeTruthy()
      })
      expect(
        surface.getByText(
          /Update Ditto Desktop to connect multiple Discord accounts/i
        )
      ).toBeTruthy()
      expect(surface.queryByTestId("add-discord-account-btn")).toBeNull()
      expect(
        surface.queryByText(/Scan a QR code to add another account/i)
      ).toBeNull()
    } finally {
      channelsBridge.channelSetMultiAccount = originalSetMulti
    }
  })

  it("ignores stale channelSetMultiAccount resolutions after the feature flag turns off", async () => {
    let resolveFirst!: (val: { multiAccountEnabled: boolean }) => void
    channelSetMultiAccount.mockImplementationOnce(
      () =>
        new Promise<{ multiAccountEnabled: boolean }>((resolve) => {
          resolveFirst = resolve
        })
    )
    setTestFlags({ desktop_multi_account_chat: true })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(channelSetMultiAccount).toHaveBeenCalledWith(true)
    })

    // Turn flag OFF before the first IPC check resolves.
    setTestFlags({ desktop_multi_account_chat: false })
    resolveFirst({ multiAccountEnabled: true })

    await waitFor(() => {
      expect(surface.getByText("Disconnect this Mac")).toBeTruthy()
    })
    expect(surface.queryByTestId("add-discord-account-btn")).toBeNull()
  })

  it("header + Add account button switches out of an active Discord conversation and starts QR login", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      loginPending: true,
      addAccountPending: true,
      qrDataUrl: "data:image/png;base64,FAKEQR",
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await refreshChannel("discord")
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "1000000001",
        accountId: "acct-alpha",
        title: "Maya Chen",
        kind: "direct",
      },
    })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    const headerAddBtn = surface.getByText("+ Add account")
    await fireEvent.click(headerAddBtn)

    await waitFor(() => {
      expect(localSelection()?.conversation).toBeUndefined()
      expect(channelLogin).toHaveBeenCalledWith("discord", { addAccount: true })
      expect(
        surface.getByAltText("Scan with Discord on your phone")
      ).toBeTruthy()
    })
  })

  it("cancels a pending add-account request if the user navigates into a conversation before runtime check finishes", async () => {
    let resolveMulti!: (val: { multiAccountEnabled: boolean }) => void
    channelSetMultiAccount.mockImplementationOnce(
      () =>
        new Promise<{ multiAccountEnabled: boolean }>((resolve) => {
          resolveMulti = resolve
        })
    )
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await refreshChannel("discord")

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const view = render(() => (
      <>
        <LocalChatRows provider="discord" />
        <LocalChatSurface surface={DummySurface} />
      </>
    ))

    await fireEvent.click(view.getByTestId("sidebar-add-discord-account"))
    // User navigates to a conversation before channelSetMultiAccount resolves.
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "1000000001",
        accountId: "acct-alpha",
        title: "Maya Chen",
        kind: "direct",
      },
    })
    resolveMulti({ multiAccountEnabled: true })
    // Returning to Accounts later must NOT trigger an unsolicited QR login.
    setLocalSelection({ service: "discord" })
    await waitFor(() => {
      expect(view.getByTestId("add-discord-account-btn")).toBeTruthy()
    })
    expect(channelLogin).not.toHaveBeenCalled()
  })

  it("retains a sidebar add-account click during an in-flight disconnect and starts QR login once disconnect finishes", async () => {
    let resolveLogout!: (val: { connected: boolean }) => void
    channelLogout.mockImplementationOnce(
      () =>
        new Promise<{ connected: boolean }>((resolve) => {
          resolveLogout = resolve
        })
    )
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
        {
          accountId: "acct-beta",
          connected: true,
          user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" },
        },
      ],
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const view = render(() => (
      <>
        <LocalChatRows provider="discord" />
        <LocalChatSurface surface={DummySurface} />
      </>
    ))

    await waitFor(() => {
      expect(view.getByLabelText("Disconnect Alpha (@alpha_dev)")).toBeTruthy()
      expect(view.getByTestId("add-discord-account-btn")).toBeTruthy()
    })

    // Start disconnecting Alpha (sets busy=true).
    await fireEvent.click(view.getByLabelText("Disconnect Alpha (@alpha_dev)"))
    // Click sidebar "+ Add Discord account" while disconnect is still in flight.
    await fireEvent.click(view.getByTestId("sidebar-add-discord-account"))
    expect(channelLogin).not.toHaveBeenCalled()

    // Disconnect finishes with Beta still connected and loginPending for QR.
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      loginPending: true,
      addAccountPending: true,
      qrDataUrl: "data:image/png;base64,FAKEQR",
      accounts: [
        {
          accountId: "acct-beta",
          connected: true,
          user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" },
        },
      ],
    })
    resolveLogout({ connected: true })

    await waitFor(() => {
      expect(channelLogin).toHaveBeenCalledWith("discord", { addAccount: true })
    })
  })

  it("does not display '1 account connected' when connected Discord status has zero recorded accounts", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      accounts: [],
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("discord")

    const { getByText, queryByText } = render(() => (
      <LocalChatRows provider="discord" />
    ))
    expect(getByText("Connected on this Mac")).toBeTruthy()
    expect(queryByText(/1 account/i)).toBeNull()
  })

  it("folds cloud Ditto Bot into the Discord account switcher alongside a local user account", async () => {
    await refreshChannel("discord")
    const botSessions: Session[] = [
      {
        id: "bot-thread-1",
        type: "external",
        title: "#spec",
        status: "active",
        pinned: false,
        createdAt: "2026-11-20T00:00:00Z",
        updatedAt: "2026-11-20T00:00:00Z",
        metadata: { provider: "discord", chat: "#spec" },
      },
      {
        id: "bot-thread-2",
        type: "external",
        title: "#mining",
        status: "active",
        pinned: false,
        createdAt: "2026-11-19T00:00:00Z",
        updatedAt: "2026-11-19T00:00:00Z",
        metadata: { provider: "discord", chat: "#mining" },
      },
    ]
    const onOpenBotSession = vi.fn()
    const view = render(() => (
      <LocalChatRows
        provider="discord"
        botSessions={botSessions}
        hasCloudBot
        onOpenBotSession={onOpenBotSession}
      />
    ))

    await waitFor(() => {
      // Account switcher shows All (2), @me, and Ditto Bot even with 1 local user account.
      expect(view.getByText("All (2)")).toBeTruthy()
      expect(view.getByRole("button", { name: "@me" })).toBeTruthy()
      expect(view.getByTestId("discord-account-chip-bot")).toBeTruthy()
      // Both full local directory and Ditto Bot channels appear in All view.
      expect(view.getByText("Maya Chen")).toBeTruthy()
      expect(view.getByText("Ditto HQ")).toBeTruthy()
      expect(view.getByText("#spec")).toBeTruthy()
      expect(view.getByText("#mining")).toBeTruthy()
    })

    // Selecting @me filters strictly to the local user account (even when rows lack accountId) and hides Ditto Bot.
    await fireEvent.click(view.getByRole("button", { name: "@me" }))
    expect(view.getByText("Maya Chen")).toBeTruthy()
    expect(view.queryByTestId("discord-bot-section")).toBeNull()

    // Selecting Ditto Bot filters strictly to cloud bot chats and hides local DMs/servers.
    await fireEvent.click(view.getByTestId("discord-account-chip-bot"))
    expect(discordAccountFilter()).toBe(DISCORD_BOT_ACCOUNT_FILTER)
    expect(view.getByText("#spec")).toBeTruthy()
    expect(view.queryByText("Maya Chen")).toBeNull()
    expect(view.queryByText("Ditto HQ")).toBeNull()

    // Refreshing local channels must preserve the Ditto Bot filter.
    await refreshChannel("discord")
    expect(discordAccountFilter()).toBe(DISCORD_BOT_ACCOUNT_FILTER)

    // Clicking a Ditto Bot chat clears any local selection and delegates to onOpenBotSession.
    setLocalSelection({
      service: "discord",
      conversation: mockConversations[0],
    })
    await fireEvent.click(view.getByText("#spec"))
    expect(localSelection()).toBeNull()
    expect(onOpenBotSession).toHaveBeenCalledWith(botSessions[0])

    // Unified search in All view filters both local and Ditto Bot chats.
    await fireEvent.click(view.getByText("All (2)"))
    const search = view.getByLabelText(
      "Search Discord servers, channels, and DMs"
    ) as HTMLInputElement
    await fireEvent.input(search, { target: { value: "mining" } })
    expect(view.getByText("#mining")).toBeTruthy()
    expect(view.queryByText("Maya Chen")).toBeNull()
    expect(view.queryByText("#spec")).toBeNull()
  })

  it("shows Ditto Bot chats alongside a Connect your Discord account prompt when no local account is connected", async () => {
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      accounts: [],
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("discord")

    const botSessions: Session[] = [
      {
        id: "bot-thread-1",
        type: "external",
        title: "#feature-requests",
        status: "active",
        pinned: false,
        createdAt: "2026-11-20T00:00:00Z",
        updatedAt: "2026-11-20T00:00:00Z",
        metadata: { provider: "discord", chat: "#feature-requests" },
      },
    ]
    const view = render(() => (
      <LocalChatRows
        provider="discord"
        botSessions={botSessions}
        hasCloudBot
        onOpenBotSession={vi.fn()}
      />
    ))

    await waitFor(() => {
      expect(view.getByText("Connect your Discord account")).toBeTruthy()
      expect(view.getByText("#feature-requests")).toBeTruthy()
      expect(view.getByLabelText("Search Discord chats")).toBeTruthy()
    })
    expect(
      view.queryByLabelText("Search Discord servers, channels, and DMs")
    ).toBeNull()
    expect(view.queryByText("Direct Messages")).toBeNull()
  })

  it("lists Ditto Bot alongside local Discord accounts on the unified Discord accounts screen without mounting BotSidebar and tracks live count updates", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    setMockCloudConnections([{ provider: "discord", status: "active" }])
    setMockCloudConnectionsSuccess(true)
    setMockSidebarProviders([{ provider: "discord", total: 7, unread: 1 }])
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByRole("heading", { name: "Discord" })).toBeTruthy()
      expect(surface.getByText("Connected Discord accounts (2)")).toBeTruthy()
      expect(surface.getByTestId("discord-bot-account-card")).toBeTruthy()
      expect(
        surface.getByText(/Cloud bot · limited channel access · 7 chats/i)
      ).toBeTruthy()
    })
    expect(surface.queryByText("Discord on this Mac")).toBeNull()

    // Live sidebarCounts update reflects immediately even without BotSidebar mounted.
    setMockSidebarProviders([{ provider: "discord", total: 9, unread: 2 }])
    await waitFor(() => {
      expect(
        surface.getByText(/Cloud bot · limited channel access · 9 chats/i)
      ).toBeTruthy()
    })
  })

  it("shows Ditto Bot card and connected count even when the cloud bot is linked with zero chats", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    setMockCloudConnections([{ provider: "discord", status: "active" }])
    setMockCloudConnectionsSuccess(true)
    setMockSidebarProviders([])
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByText("Connected Discord accounts (2)")).toBeTruthy()
      expect(surface.getByTestId("discord-bot-account-card")).toBeTruthy()
      expect(
        surface.getByText("Cloud bot · limited channel access")
      ).toBeTruthy()
    })
  })

  it("does not report pending, errored, or failed-query Discord bot connections as connected", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    setMockCloudConnections([{ provider: "discord", status: "pending" }])
    setMockCloudConnectionsSuccess(true)
    setMockSidebarProviders([{ provider: "discord", total: 4 }])
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByText("Connected Discord accounts (1)")).toBeTruthy()
    })
    expect(surface.queryByTestId("discord-bot-account-card")).toBeNull()

    // Errored connection must also not count as connected.
    setMockCloudConnections([{ provider: "discord", status: "error" }])
    await waitFor(() => {
      expect(surface.getByText("Connected Discord accounts (1)")).toBeTruthy()
      expect(surface.queryByTestId("discord-bot-account-card")).toBeNull()
    })

    // Query error with cached sidebarCounts must not infer a live connection.
    setMockCloudConnections([])
    setMockCloudConnectionsSuccess(false)
    setMockCloudConnectionsError(true)
    await waitFor(() => {
      expect(surface.getByText("Connected Discord accounts (1)")).toBeTruthy()
      expect(surface.queryByTestId("discord-bot-account-card")).toBeNull()
    })
  })

  it("queues a trailing refreshChannel when triggered while another refresh is already in flight", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    let resolveFirst!: (rows: LocalConversation[]) => void
    let callCount = 0
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
        {
          accountId: "acct-beta",
          connected: true,
          user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" },
        },
      ],
    })
    channelConversations.mockImplementation(
      async (_service: string, acctId?: string) => {
        if (acctId === "acct-beta") {
          callCount += 1
          if (callCount === 1) {
            return new Promise<LocalConversation[]>((resolve) => {
              resolveFirst = resolve
            })
          }
          return [
            {
              id: "dm-beta-loaded",
              accountId: "acct-beta",
              title: "Beta Loaded",
              kind: "direct",
            },
          ]
        }
        return [
          {
            id: "dm-alpha",
            accountId: "acct-alpha",
            title: "Alpha DM",
            kind: "direct",
          },
        ]
      }
    )

    const first = refreshChannel("discord")
    await waitFor(() => {
      expect(callCount).toBe(1)
    })
    // Trigger a second refresh while the first is still in flight (e.g. directory.changed).
    void refreshChannel("discord")
    // First flight resolves empty for beta; trailing refresh must run automatically and load Beta Loaded.
    resolveFirst([])
    await first

    await waitFor(() => {
      expect(
        channels().discord?.rows.some((r) => r.id === "dm-beta-loaded")
      ).toBe(true)
    })
  })

  it("updates sidebar activity immediately via touchLocalConversationActivity including provisional new DMs", async () => {
    await refreshChannel("discord")
    const { getByText } = render(() => <LocalChatRows provider="discord" />)

    await waitFor(() => {
      expect(getByText("Maya Chen")).toBeTruthy()
    })

    // Provisional new DM appears immediately without waiting for refreshChannel.
    const found = touchLocalConversationActivity("discord", "dm-new-1", {
      messageId: "999999999999999999",
      timestamp: "2026-11-29T22:55:00Z",
      isSelf: false,
      isViewing: false,
      provisionalDM: { title: "Omar Zanji", handle: "omarzanji" },
    })
    expect(found).toBe(false)
    await waitFor(() => {
      expect(getByText("Omar Zanji")).toBeTruthy()
    })

    // Subsequent activity on existing DM updates its snowflake and moves it to the top.
    const updated = touchLocalConversationActivity("discord", "1000000001", {
      messageId: "9999999999999999999",
      timestamp: "2026-11-29T22:56:00Z",
      isSelf: true,
      isViewing: true,
    })
    expect(updated).toBe(true)
    await waitFor(() => {
      const maya = channels().discord?.rows.find((r) => r.id === "1000000001")
      expect(maya?.lastMessageId).toBe("9999999999999999999")
      expect(maya?.hasUnread).toBe(false)
    })
  })

  it("preserves optimistic read state for non-active conversations when an in-flight directory fetch resolves", async () => {
    await refreshChannel("discord")
    let resolveStale: ((rows: LocalConversation[]) => void) | undefined
    channelConversations.mockImplementationOnce(
      () =>
        new Promise<LocalConversation[]>((resolve) => {
          resolveStale = resolve
        })
    )

    const inFlight = refreshChannel("discord")
    await waitFor(() => {
      expect(resolveStale).toBeDefined()
    })
    // User reads Maya Chen then switches away to another conversation while the fetch is in flight.
    markLocalConversationRead("discord", "1000000001", "900")
    setLocalSelection({
      service: "discord",
      conversation: mockConversations[1],
    })

    resolveStale!(mockConversations)
    await inFlight

    await waitFor(() => {
      const maya = channels().discord?.rows.find((r) => r.id === "1000000001")
      expect(maya?.hasUnread).toBe(false)
      expect(maya?.mentionCount).toBe(0)
    })
  })

  it("counts a disconnected cloud Discord bot with existing threads consistently in the Accounts button", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    setMockCloudConnections([{ provider: "discord", status: "disconnected" }])
    setMockSidebarProviders([{ provider: "discord", total: 2 }])
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: [
        {
          accountId: "acct-alpha",
          connected: true,
          user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
        },
      ],
    })
    await refreshChannel("discord")
    setLocalSelection({
      service: "discord",
      conversation: {
        id: "1000000001",
        accountId: "acct-alpha",
        title: "Maya Chen",
        kind: "direct",
      },
    })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByRole("button", { name: "Accounts (2)" })).toBeTruthy()
    })
  })

  it("keeps Google verification in a private window without retrying the bridge or opening an external tab", async () => {
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const desktop = window.dittoDesktop!
    const original = desktop.googleMessages
    const openPrivateWindow = vi.fn().mockResolvedValue({ ok: true })
    desktop.googleMessages = {
      signIn: vi.fn(),
      cancelSignIn: vi.fn(),
      openPrivateWindow,
    }
    try {
      const surface = render(() => <LocalChatSurface surface={DummySurface} />)
      const open = window.dittoDesktop!.openExternal
      vi.mocked(open).mockClear()
      const privateWindow = { name: "Open private Messages window" }
      expect(surface.queryByRole("button", privateWindow)).toBeNull()
      await fireEvent.click(
        await surface.findByRole("button", { name: "Other ways to connect" })
      )
      await fireEvent.click(await surface.findByRole("button", privateWindow))
      expect(channelLogin).not.toHaveBeenCalled()
      channelLogin.mockRejectedValueOnce(
        new Error(
          "Google requires an extra security check before it can show your phone."
        )
      )
      await fireEvent.click(
        surface.getByRole("button", { name: "Sign in with Google" })
      )
      expect(await surface.findByText(/Google sign-in worked/)).toBeTruthy()
      expect(openPrivateWindow).toHaveBeenCalledTimes(1)
      expect(surface.queryByRole("button", privateWindow)).toBeNull()
      expect(
        surface
          .getByRole("button", { name: "Try pairing again" })
          .classList.contains("ditto-local-primary-action")
      ).toBe(true)
      await fireEvent.click(
        surface.getByRole("button", { name: "Other ways to connect" })
      )
      await fireEvent.click(surface.getByRole("button", privateWindow))
      expect(openPrivateWindow).toHaveBeenCalledTimes(2)
      expect(channelLogin).toHaveBeenCalledTimes(1)
      expect(open).not.toHaveBeenCalled()
    } finally {
      desktop.googleMessages = original
    }
  })

  it.each([
    { sessionReadOnly: true, chatReadOnly: false },
    { sessionReadOnly: false, chatReadOnly: true },
  ])(
    "disables Google Messages replies with %o",
    async ({ sessionReadOnly, chatReadOnly }) => {
      const conversation = {
        id: "101",
        title: "Test",
        kind: "direct",
        readOnly: chatReadOnly,
      }
      channelStatus.mockResolvedValue({
        connected: true,
        configured: true,
        readOnly: sessionReadOnly,
      })
      channelConversations.mockResolvedValue([conversation])
      await refreshChannel("googlemessages")
      const selection = { service: "googlemessages", conversation } as const
      setLocalSelection(selection)
      const DummySurface = (() => null) as unknown as Parameters<
        typeof LocalChatSurface
      >[0]["surface"]
      const surface = render(() => <LocalChatSurface surface={DummySurface} />)
      const reply = await surface.findByRole("button", {
        name: "Reply in Google Messages as yourself",
      })
      expect(reply.hasAttribute("disabled")).toBe(true)
      expect(
        localConnection(localHeaderSession()!)?.capabilities
      ).toMatchObject({
        canSend: false,
        sendHint: expect.stringContaining("Read-only"),
      })
      if (chatReadOnly) {
        const channelSend = vi.fn()
        await expect(
          sendLocalMessage({ channelSend }, selection, "hello")
        ).rejects.toThrow(/read-only/)
        expect(channelSend).not.toHaveBeenCalled()
      }
    }
  )

  it("allows confirmed texts but rejects files before sending on Google Messages Web", async () => {
    const conversation = {
      id: "102",
      title: "Test",
      kind: "direct",
      pairingMethod: "web" as const,
      readOnly: false,
    }
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      pairingMethod: "web",
      readOnly: false,
    })
    channelConversations.mockResolvedValue([conversation])
    await refreshChannel("googlemessages")
    const selection = { service: "googlemessages", conversation } as const
    setLocalSelection(selection)
    flush()
    expect(localConnection(localHeaderSession()!)?.capabilities).toMatchObject({
      canSend: true,
      sendHint: expect.stringContaining("Confirm each send"),
    })
    const channelSend = vi.fn()
    await expect(
      sendLocalMessage({ channelSend }, selection, "hello", {
        files: [new File(["test"], "test.txt")],
      })
    ).rejects.toThrow(/text only/)
    expect(channelSend).not.toHaveBeenCalled()
  })

  it("shows connected with no detail and enables sending for the current pairing", async () => {
    const desktop = window.dittoDesktop!
    const original = desktop.googleMessages
    const setSending = vi.fn().mockResolvedValue(true)
    desktop.googleMessages = {
      signIn: vi.fn(),
      cancelSignIn: vi.fn(),
      setSending,
    }
    try {
      const status = {
        connected: true,
        configured: true,
        pairingMethod: "web",
        user: { id: "gm-web-123", displayName: "Google Messages" },
      }
      channelStatus.mockResolvedValue(status)
      channelConversations.mockResolvedValue([])
      await refreshChannel("googlemessages")
      setLocalSelection({ service: "googlemessages" })
      const DummySurface = (() => null) as unknown as Parameters<
        typeof LocalChatSurface
      >[0]["surface"]
      const surface = render(() => <LocalChatSurface surface={DummySurface} />)
      const button = await surface.findByRole("button", {
        name: "Enable sending from Ditto",
      })
      expect(surface.queryByText("Checking local connection…")).toBeNull()
      channelStatus.mockResolvedValue({ ...status, sendInDitto: true })
      await fireEvent.click(button)
      expect(setSending).toHaveBeenCalledWith("gm-web-123", true)
      expect(
        await surface.findByRole("button", {
          name: "Turn off sending from Ditto",
        })
      ).toBeTruthy()
    } finally {
      desktop.googleMessages = original
    }
  })
  it("offers to open a paired window that can't be read and says when it connects", async () => {
    const desktop = window.dittoDesktop!
    const original = desktop.googleMessages
    desktop.googleMessages = {
      signIn: vi.fn(),
      cancelSignIn: vi.fn(),
      supportsWebPairing: true,
    }
    const announced = Promise.withResolvers<unknown>()
    const success = vi.spyOn(toast, "success").mockImplementation((text) => {
      announced.resolve(text)
      return ""
    })
    try {
      channelStatus.mockResolvedValue({
        connected: false,
        configured: true,
        pairingMethod: "web",
        unreadable: true,
        detail: "Google Messages is still paired. Open it to continue.",
      })
      channelConversations.mockResolvedValue([])
      await refreshChannel("googlemessages")
      setLocalSelection({ service: "googlemessages" })
      const DummySurface = (() => null) as unknown as Parameters<
        typeof LocalChatSurface
      >[0]["surface"]
      const surface = render(() => <LocalChatSurface surface={DummySurface} />)
      expect(await surface.findByText(/is still paired/)).toBeTruthy()
      expect(
        surface.queryByRole("button", { name: "Pair with Google" })
      ).toBeNull()
      channelLogin.mockResolvedValueOnce({ connected: false })
      channelStatus.mockResolvedValue({
        connected: true,
        configured: true,
        pairingMethod: "web",
        user: { id: "gm-web-123", displayName: "Google Messages" },
      })
      await fireEvent.click(
        surface.getByRole("button", { name: "Open Google Messages" })
      )
      expect(await announced.promise).toContain("running in the background")
    } finally {
      success.mockRestore()
      desktop.googleMessages = original
    }
  })
  it("can disconnect an expired Web profile before switching pairing methods", async () => {
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      pairingMethod: "web",
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    await fireEvent.click(
      await surface.findByRole("button", { name: "Disconnect this computer" })
    )
    expect(channelLogout).toHaveBeenCalledWith("googlemessages")
  })

  it("offers agent pairing first, preserves direct pairing and cancels the pending request", async () => {
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const desktop = window.dittoDesktop!
    const original = desktop.googleMessages
    desktop.googleMessages = {
      signIn: vi.fn(),
      cancelSignIn: vi.fn(),
      supportsWebPairing: true,
    }
    try {
      const surface = render(() => <LocalChatSurface surface={DummySurface} />)
      const pair = { name: "Pair with Google" }
      expect(await surface.findByRole("button", pair)).toBeTruthy()
      expect(channelLogin).not.toHaveBeenCalled()
      await fireEvent.click(
        surface.getByRole("button", { name: "Other ways to connect" })
      )
      channelLogin.mockRejectedValueOnce(
        new Error(
          "Google requires an extra security check before it can show your phone."
        )
      )
      await fireEvent.click(
        await surface.findByRole("button", { name: "Use direct pairing" })
      )
      expect(channelLogin).toHaveBeenLastCalledWith("googlemessages", {
        method: "google",
      })
      await surface.findByText(
        /Google sign-in worked, but Google blocked direct pairing/
      )
      const action = await surface.findByRole("button", pair)
      expect(
        surface.getByText(
          /authorized agents can read recent texts and request sends.*confirm each send.*mark it as read.*Attachments are unavailable/
        )
      ).toBeTruthy()
      expect(
        surface.getByText(
          /browser profile on this Mac.*stay paired after restarting.*Disconnect to remove it/
        )
      ).toBeTruthy()
      expect(channelLogin).toHaveBeenCalledTimes(1)
      const pending = Promise.withResolvers<{ connected: false }>()
      channelLogin.mockReturnValueOnce(pending.promise)
      await fireEvent.click(action)
      expect(channelLogin).toHaveBeenLastCalledWith("googlemessages", {
        method: "web",
      })
      expect(surface.queryByRole("button", pair)).toBeNull()
      expect(
        surface.getByText(/Finish pairing in the Google Messages window/)
      ).toBeTruthy()
      await fireEvent.click(
        surface.getByRole("button", { name: "Cancel sign-in" })
      )
      expect(desktop.channels!.channelCancelLogin).toHaveBeenCalledWith(
        "googlemessages"
      )
      pending.resolve({ connected: false })
    } finally {
      desktop.googleMessages = original
    }
  })

  it("offers separate web access after pairing fails and only opens it on request", async () => {
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    const open = window.dittoDesktop!.openExternal
    vi.mocked(open).mockClear()
    const web = { name: "Open Google Messages for web" }
    expect(surface.queryByRole("button", web)).toBeNull()
    channelLogin.mockRejectedValueOnce(
      new Error(
        "Google requires an extra security check before it can show your phone."
      )
    )
    await fireEvent.click(
      await surface.findByRole("button", { name: "Sign in with Google" })
    )
    expect(await surface.findByText(/extra security check/)).toBeTruthy()
    expect(surface.queryByRole("button", web)).toBeNull()
    expect(surface.queryByText(/Pair Ditto with a QR code/)).toBeNull()
    expect(surface.queryByText(/tap the matching emoji/)).toBeNull()
    expect(
      surface.getByRole("button", { name: "Try pairing again" })
    ).toBeTruthy()
    await fireEvent.click(
      surface.getByRole("button", { name: "Other ways to connect" })
    )
    const button = await surface.findByRole("button", web)
    expect(surface.getByText(/won’t connect Ditto/)).toBeTruthy()
    expect(open).not.toHaveBeenCalled()
    await fireEvent.click(button)
    expect(open).toHaveBeenCalledWith("https://messages.google.com/web/")
    expect(channelLogin).toHaveBeenCalledTimes(1)
  })

  it("pairs directly by QR on request without a Google login", async () => {
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    const action = { name: "Pair Ditto with a QR code" }
    expect(surface.queryByRole("button", action)).toBeNull()
    await fireEvent.click(
      await surface.findByRole("button", { name: "Other ways to connect" })
    )
    expect(channelLogin).not.toHaveBeenCalled()
    const qrButton = await surface.findByRole("button", action)
    const pending = {
      connected: false,
      configured: true,
      loginPending: true,
      pairingMethod: "qr",
      qrDataUrl: "data:image/png;base64,YQ==",
      expiresInSeconds: 120,
    }
    channelLogin.mockResolvedValueOnce(pending)
    channelStatus.mockResolvedValue(pending)
    await fireEvent.click(qrButton)
    expect(channelLogin).toHaveBeenLastCalledWith("googlemessages", {
      method: "qr",
    })
    expect(
      await surface.findByAltText("Scan with Google Messages on your phone")
    ).toBeTruthy()
    expect(surface.queryByText(/matching emoji/)).toBeNull()
    expect(surface.queryByRole("button", action)).toBeNull()
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    await fireEvent.click(
      surface.getByRole("button", { name: "Cancel sign-in" })
    )
    await waitFor(() =>
      expect(
        surface.queryByAltText("Scan with Google Messages on your phone")
      ).toBeNull()
    )
  })

  it("offers Google account pairing and returns to it after cancellation", async () => {
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      detail: "Sign in with Google to connect Google Messages locally.",
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(
        surface.getByRole("button", { name: "Sign in with Google" })
      ).toBeTruthy()
      expect(
        surface.getByText(/Use the Google Account on your Android phone/)
      ).toBeTruthy()
      expect(
        surface.getByText("On-demand only (default; stays on this device)")
      ).toBeTruthy()
      expect(
        surface.getByText("Vault-encrypted cloud memory (opt-in)")
      ).toBeTruthy()
      expect(
        surface.getByTestId("local-channel-data-flow-contract")
      ).toBeTruthy()
    })

    const privacy = surface
      .getByTestId("local-channel-data-flow-contract")
      .closest("details")
    expect(privacy?.open).toBe(false)
    await fireEvent.click(surface.getByText("Privacy"))
    expect(privacy?.open).toBe(true)
    // Primary flow: Sign in with Google -> emoji pairing card.
    channelLogin.mockResolvedValueOnce({
      connected: false,
      configured: true,
      loginPending: true,
      pairingMethod: "google",
      pairingEmoji: "🚀",
      expiresInSeconds: 180,
    })
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      loginPending: true,
      pairingMethod: "google",
      pairingEmoji: "🚀",
      detail: "Tap the matching emoji on your Android phone.",
    })
    await fireEvent.click(
      surface.getByRole("button", { name: "Sign in with Google" })
    )

    await waitFor(() => {
      expect(channelLogin).toHaveBeenCalledWith("googlemessages", {
        method: "google",
      })
      expect(surface.getByTestId("local-gm-pairing-emoji")).toBeTruthy()
      expect(surface.getByText("🚀")).toBeTruthy()
      expect(
        surface.getByRole("button", { name: "Cancel sign-in" })
      ).toBeTruthy()
    })

    // Cancel the current attempt without changing the device pairing.
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      loginPending: false,
      detail: "Sign in with Google to connect Google Messages locally.",
    })
    await fireEvent.click(
      surface.getByRole("button", { name: "Cancel sign-in" })
    )
    await waitFor(() => {
      expect(surface.queryByTestId("local-gm-pairing-emoji")).toBeNull()
      expect(surface.queryByText("Pair Ditto with a QR code")).toBeNull()
      expect(
        surface.getByRole("button", { name: "Sign in with Google" })
      ).toBeEnabled()
    })
  })

  it("stops Google Messages sign-in polling and displays the refresh error when status polling fails", async () => {
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
      detail: "Sign in with Google to connect Google Messages locally.",
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(
        surface.getByRole("button", { name: "Sign in with Google" })
      ).toBeTruthy()
    })

    channelLogin.mockResolvedValueOnce({
      connected: false,
      configured: true,
      loginPending: true,
      pairingMethod: "google",
      pairingEmoji: "🔥",
      expiresInSeconds: 180,
    })
    // refreshChannel catches errors and writes them into channels().googlemessages.error
    channelStatus.mockRejectedValueOnce(
      new Error("Could not reach the local Google Messages bridge.")
    )

    await fireEvent.click(
      surface.getByRole("button", { name: "Sign in with Google" })
    )

    await waitFor(() => {
      expect(
        surface.getByText(/Could not reach the local Google Messages bridge/i)
      ).toBeTruthy()
      expect(surface.queryByTestId("local-gm-pairing-emoji")).toBeNull()
    })
  })

  it("completes Google Messages sign-in even when the initial conversation fetch fails on the completion poll", async () => {
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
      detail: "Sign in with Google to connect Google Messages locally.",
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("googlemessages")
    setLocalSelection({ service: "googlemessages" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(
        surface.getByRole("button", { name: "Sign in with Google" })
      ).toBeTruthy()
    })

    channelLogin.mockResolvedValueOnce({
      connected: false,
      configured: true,
      loginPending: true,
      pairingMethod: "google",
      pairingEmoji: "🌟",
      expiresInSeconds: 180,
    })
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      loginPending: false,
      user: { id: "gm-pixel-1", displayName: "Pixel 9" },
      accounts: [
        {
          accountId: "gm-pixel-1",
          connected: true,
          user: { id: "gm-pixel-1", displayName: "Pixel 9" },
        },
      ],
    })
    channelConversations.mockRejectedValueOnce(
      new Error("Temporary sync error")
    )

    await fireEvent.click(
      surface.getByRole("button", { name: "Sign in with Google" })
    )

    await waitFor(() => {
      expect(surface.queryByTestId("local-gm-pairing-emoji")).toBeNull()
      expect(surface.getByText("Disconnect this computer")).toBeTruthy()
    })
    // A subsequent healthy refresh clears the transient directory error;
    // if pollLogin had latched a login error, it would remain stuck here.
    channelConversations.mockResolvedValueOnce([])
    await refreshChannel("googlemessages")
    await waitFor(() => {
      expect(surface.queryByText(/Temporary sync error/i)).toBeNull()
    })
  })

  it("keeps Discord add-account polling alive when a sibling account directory listing fails partially", async () => {
    setTestFlags({ desktop_multi_account_chat: true })
    const twoAccounts = [
      {
        accountId: "acct-alpha",
        connected: true,
        user: { id: "acct-alpha", displayName: "Alpha", handle: "alpha_dev" },
      },
      {
        accountId: "acct-beta",
        connected: true,
        user: { id: "acct-beta", displayName: "Beta", handle: "beta_ops" },
      },
    ]
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: twoAccounts,
    })
    channelConversations.mockResolvedValue([])
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(surface.getByTestId("add-discord-account-btn")).toBeTruthy()
    })

    // Add-account starts pending QR, status succeeds with loginPending=true,
    // while acct-beta's directory listing fails partially.
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      loginPending: true,
      addAccountPending: true,
      qrDataUrl: "data:image/png;base64,FAKEQR",
      multiAccountSupported: true,
      multiAccountEnabled: true,
      accounts: twoAccounts,
    })
    channelConversations.mockImplementation(
      async (_service: string, acctId?: string) => {
        if (acctId === "acct-beta") {
          throw new Error("Transient sibling listing error")
        }
        return []
      }
    )

    await fireEvent.click(surface.getByTestId("add-discord-account-btn"))

    await waitFor(() => {
      expect(
        surface.getByAltText("Scan with Discord on your phone")
      ).toBeTruthy()
    })
    expect(surface.queryByText(/Transient sibling listing error/i)).toBeNull()
  })

  it("explains Discord 40333 without exposing the login response", async () => {
    initializeLocalChannels()
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      detail:
        'exchange remote-auth ticket: HTTP 403 Forbidden, {"message":"PRIVATE","code":40333}',
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    await waitFor(() => {
      expect(
        surface.getByText(/Discord blocked this request.*40333/)
      ).toBeTruthy()
    })
    expect(surface.queryByText(/PRIVATE/)).toBeNull()
  })

  it("tells the person a blocked Discord sign-in did not connect", async () => {
    initializeLocalChannels()
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    channelLogin.mockRejectedValue(
      new Error(
        "Discord blocked this sign-in (Cloudflare 40333, retry after ~14m)."
      )
    )
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    await fireEvent.click(
      await surface.findByRole("button", {
        name: "Connect Discord account (QR code)",
      })
    )
    expect(
      await surface.findByText(
        /your account isn’t connected.*try again in 14 minutes/
      )
    ).toBeTruthy()
  })

  it("does not loop refreshChannel on connection.error during restore, formats 401 cleanly, and keeps Connect Discord account (QR code) clickable while loading", async () => {
    initializeLocalChannels()
    channelStatus.mockClear()
    channelLogin.mockClear()

    let resolveStatus!: (value: unknown) => void
    let statusCalls = 0
    channelStatus.mockImplementation(() => {
      statusCalls += 1
      if (statusCalls === 1) {
        return new Promise((resolve) => {
          resolveStatus = resolve
        })
      }
      return Promise.resolve({
        connected: false,
        configured: true,
        loginPending: true,
        qrDataUrl: "data:image/png;base64,RECONNECTQR",
      })
    })
    channelLogin.mockResolvedValue({
      connected: false,
      qrDataUrl: "data:image/png;base64,RECONNECTQR",
      expiresInSeconds: 180,
    })

    const flight = refreshChannel("discord")
    await waitFor(() => {
      expect(statusCalls).toBe(1)
    })

    // Emit connection.error while refreshChannel("discord") is in flight —
    // must NOT queue a trailing refresh that loops infinitely.
    for (const listener of channelEventListeners) {
      listener({
        service: "discord",
        event: "connection.error",
        data: {
          message:
            'load Discord identity: HTTP 401 Unauthorized, {"message": "401: Unauthorized", "code": 0}',
        },
      })
    }

    resolveStatus({
      connected: false,
      configured: true,
      detail:
        'load Discord identity: HTTP 401 Unauthorized, {"message": "401: Unauthorized", "code": 0}',
    })
    await flight
    await Promise.resolve()
    await Promise.resolve()
    expect(statusCalls).toBe(1)

    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)

    await waitFor(() => {
      expect(
        surface.getByText(
          "Your Discord session expired or was signed out. Scan a QR code to reconnect."
        )
      ).toBeTruthy()
    })

    // Even if a slow status refresh is currently loading, Connect Discord account (QR code)
    // must remain enabled so the user can reconnect immediately via QR.
    let resolveSlow!: (value: unknown) => void
    channelStatus.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSlow = resolve
        })
    )
    const slowFlight = refreshChannel("discord")
    const connectBtn = surface.getByRole("button", {
      name: "Connect Discord account (QR code)",
    }) as HTMLButtonElement
    expect(connectBtn.disabled).toBe(false)

    await fireEvent.click(connectBtn)
    await waitFor(() => {
      expect(channelLogin).toHaveBeenCalledWith("discord")
      expect(
        surface.getByAltText("Scan with Discord on your phone")
      ).toBeTruthy()
    })

    resolveSlow({
      connected: false,
      configured: true,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,RECONNECTQR",
    })
    await slowFlight
  })

  it("formats raw Discord Cloudflare 1015 / 429 and CAPTCHA details cleanly in setup status", async () => {
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
      detail: "exchange remote-auth ticket: HTTP 429 error code: 1015",
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    await waitFor(() => {
      expect(
        surface.getByText(
          "Discord requests paused. Wait before trying again. Do not retry automatically."
        )
      ).toBeTruthy()
    })

    const richRateLimit =
      "Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015 (retry after ~23h)). Wait or switch this computer to a different network (for example, a mobile hotspot or VPN — and keep your phone off the same Wi-Fi) and try again."
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
      detail: richRateLimit,
    })
    await refreshChannel("discord")
    await waitFor(() => {
      expect(surface.getByText(/retry after ~23h/)).toBeTruthy()
      expect(surface.queryByText(/hotspot/)).toBeNull()
      expect(
        surface.getByText(/Discord prohibits personal account automation/)
      ).toBeTruthy()
    })

    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
      detail:
        'exchange remote-auth ticket: {"captcha_key":["captcha-required"]}',
    })
    await refreshChannel("discord")
    await waitFor(() => {
      expect(
        surface.getByText(
          "Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in."
        )
      ).toBeTruthy()
    })
  })

  it("shows an active Cloudflare 1015 rate-limit warning inside the Discord QR card", async () => {
    const warning =
      "Discord is temporarily rate-limiting this network (HTTP 429 / Cloudflare 1015 (retry after ~19h)). Wait or switch this computer to a different network (for example, a mobile hotspot or VPN — and keep your phone off the same Wi-Fi) and try again."
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
    })
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,RATEWARNQR",
      rateLimitWarning: warning,
    })
    channelLogin.mockResolvedValueOnce({
      connected: false,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,RATEWARNQR",
      expiresInSeconds: 120,
      rateLimitWarning: warning,
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    fireEvent.click(
      surface.getByRole("button", {
        name: /Connect Discord/i,
      })
    )
    await waitFor(() => {
      const alert = surface.getByTestId("local-qr-rate-limit-warning")
      expect(alert.textContent).toContain("Network rate-limited by Discord")
      expect(alert.textContent).toContain("retry after ~19h")
    })
  })

  it("surfaces a prominent error banner when first-account Discord QR login ends without connecting", async () => {
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
    })
    channelLogin.mockResolvedValueOnce({
      connected: false,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,FIRSTQR",
      expiresInSeconds: 120,
    })
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      loginPending: false,
      detail:
        'exchange remote-auth ticket: {"captcha_key":["captcha-required"]}',
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    fireEvent.click(
      surface.getByRole("button", {
        name: /Connect Discord/i,
      })
    )
    await waitFor(() => {
      expect(
        surface.getByText(
          "Discord asked for a CAPTCHA to finish QR sign-in. Sign in on discord.com in your browser on this network, then retry QR sign-in."
        )
      ).toBeTruthy()
      expect(
        surface.queryByAltText("Scan with Discord on your phone")
      ).toBeNull()
    })
  })

  it("formats and toasts status-poll errors when pending Discord login fails mid-poll", async () => {
    const toastErrorSpy = vi.spyOn(toast, "error")
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
    })
    channelLogin.mockResolvedValueOnce({
      connected: false,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,POLLERRQR",
      expiresInSeconds: 120,
    })
    channelStatus.mockRejectedValueOnce(
      new Error("exchange remote-auth ticket: HTTP 429 error code: 1015")
    )
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    fireEvent.click(
      surface.getByRole("button", {
        name: /Connect Discord/i,
      })
    )
    const expectedFriendly =
      "Discord requests paused. Wait before trying again. Do not retry automatically."
    await waitFor(() => {
      expect(surface.getByText(expectedFriendly)).toBeTruthy()
      expect(toastErrorSpy).toHaveBeenCalledWith(expectedFriendly)
      expect(
        surface.queryByAltText("Scan with Discord on your phone")
      ).toBeNull()
    })
    toastErrorSpy.mockRestore()
  })

  it("shows both error banner and toast when pending Discord QR login expires", async () => {
    const toastErrorSpy = vi.spyOn(toast, "error")
    const pastExpiry = new Date(Date.now() - 5000).toISOString()
    channelStatus.mockResolvedValueOnce({
      connected: false,
      configured: true,
    })
    channelLogin.mockResolvedValueOnce({
      connected: false,
      loginPending: true,
      qrDataUrl: "data:image/png;base64,EXPQR",
      qrExpiresAt: pastExpiry,
    })
    channelStatus.mockResolvedValue({
      connected: false,
      configured: true,
      loginPending: true,
      qrExpiresAt: pastExpiry,
    })
    await refreshChannel("discord")
    setLocalSelection({ service: "discord" })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    fireEvent.click(
      surface.getByRole("button", {
        name: /Connect Discord/i,
      })
    )
    await waitFor(() => {
      expect(
        surface.getByText("Sign-in expired. Connect again to retry.")
      ).toBeTruthy()
      expect(toastErrorSpy).toHaveBeenCalledWith(
        "Sign-in expired. Connect again to retry."
      )
    })
    toastErrorSpy.mockRestore()
  })

  it("pins, reorders, unpins, and persists Discord server channels via context menu, action menu, and channel header", async () => {
    const serverChannels: LocalConversation[] = [
      {
        id: "dm-1",
        title: "Maya Chen",
        kind: "direct",
        lastMessageId: "900",
        hasUnread: true,
      },
      {
        id: "ch-general",
        title: "general",
        kind: "channel",
        guildId: "guild-hq",
        guildName: "Ditto HQ",
        guildPosition: 1,
        categoryId: "cat-core",
        categoryName: "Core",
        categoryPosition: 1,
        position: 0,
      },
      {
        id: "ch-alerts",
        title: "alerts",
        kind: "channel",
        guildId: "guild-hq",
        guildName: "Ditto HQ",
        guildPosition: 1,
        categoryId: "cat-ops",
        categoryName: "Ops",
        categoryPosition: 2,
        position: 1,
        hasUnread: true,
        mentionCount: 3,
      },
      {
        id: "ch-releases",
        title: "releases",
        kind: "announcement",
        guildId: "guild-hq",
        guildName: "Ditto HQ",
        guildPosition: 1,
        categoryId: "cat-ops",
        categoryName: "Ops",
        categoryPosition: 2,
        position: 2,
      },
    ]
    channelConversations.mockResolvedValue(serverChannels)
    await refreshChannel("discord")

    const view = render(() => (
      <ContextMenuProvider>
        <LocalChatRows provider="discord" />
      </ContextMenuProvider>
    ))

    await waitFor(() => {
      expect(view.getByText("Ditto HQ")).toBeTruthy()
      expect(view.getByText("alerts")).toBeTruthy()
    })

    // 1. Right-click #alerts to open its context menu and pin it.
    const alertsRow = view.getByText("alerts").closest(".studio-recent-row")!
    await fireEvent.contextMenu(alertsRow, { clientX: 80, clientY: 120 })
    const pinMenuItem = await screen.findByRole("menuitem", {
      name: "Pin channel",
    })
    await fireEvent.click(pinMenuItem)

    await waitFor(() => {
      const pinnedGroup = view.getByTestId("discord-pinned-channels")
      expect(pinnedGroup).toBeTruthy()
      const pinnedIds = Array.from(
        pinnedGroup.querySelectorAll("[data-pinned-channel-id]")
      ).map((el) => el.getAttribute("data-pinned-channel-id"))
      expect(pinnedIds).toEqual(["ch-alerts"])
      // Unread mention badge stays intact inside the pinned group.
      expect(pinnedGroup.textContent).toContain("3")
    })

    // 2. Pin #releases via the row's channel actions (⋯) button.
    const releasesActionsBtn = view.getByLabelText(
      "Channel actions for releases"
    )
    await fireEvent.click(releasesActionsBtn)
    const pinReleasesItem = await screen.findByRole("menuitem", {
      name: "Pin channel",
    })
    await fireEvent.click(pinReleasesItem)

    const getPinnedOrder = () =>
      Array.from(
        view
          .getByTestId("discord-pinned-channels")
          .querySelectorAll("[data-pinned-channel-id]")
      ).map((el) => el.getAttribute("data-pinned-channel-id"))

    await waitFor(() => {
      expect(getPinnedOrder()).toEqual(["ch-alerts", "ch-releases"])
    })

    // 3. Reorder #releases above #alerts via context menu "Move up".
    const pinnedReleasesRow = view
      .getByTestId("discord-pinned-channels")
      .querySelector(
        '[data-pinned-channel-id="ch-releases"] .studio-recent-row'
      )!
    await fireEvent.contextMenu(pinnedReleasesRow, {
      clientX: 90,
      clientY: 140,
    })
    const moveUpItem = await screen.findByRole("menuitem", { name: "Move up" })
    await fireEvent.click(moveUpItem)

    await waitFor(() => {
      expect(getPinnedOrder()).toEqual(["ch-releases", "ch-alerts"])
    })

    // 4. Reorder via drag-and-drop: drag #alerts back before #releases.
    const dragData: Record<string, string> = {}
    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      setData: (type: string, val: string) => {
        dragData[type] = val
      },
      getData: (type: string) => dragData[type] ?? "",
    }
    const pinnedAlertsItem = view
      .getByTestId("discord-pinned-channels")
      .querySelector('[data-pinned-channel-id="ch-alerts"]')!
    const pinnedReleasesItem = view
      .getByTestId("discord-pinned-channels")
      .querySelector('[data-pinned-channel-id="ch-releases"]')!
    vi.spyOn(pinnedReleasesItem, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 130,
      left: 0,
      right: 200,
      width: 200,
      height: 30,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    })
    await fireEvent.dragStart(pinnedAlertsItem, { dataTransfer })
    await fireEvent.dragOver(pinnedReleasesItem, {
      clientY: 105,
      dataTransfer,
    })
    await fireEvent.drop(pinnedReleasesItem, {
      clientY: 105,
      dataTransfer,
    })

    await waitFor(() => {
      expect(getPinnedOrder()).toEqual(["ch-alerts", "ch-releases"])
    })

    // 5. Simulate restart: unmount, reset in-memory store from localStorage, remount.
    view.unmount()
    resetDiscordPinnedChannelsForTests(null)

    const remounted = render(() => (
      <ContextMenuProvider>
        <LocalChatRows provider="discord" />
      </ContextMenuProvider>
    ))
    await waitFor(() => {
      const ids = Array.from(
        remounted
          .getByTestId("discord-pinned-channels")
          .querySelectorAll("[data-pinned-channel-id]")
      ).map((el) => el.getAttribute("data-pinned-channel-id"))
      expect(ids).toEqual(["ch-alerts", "ch-releases"])
    })

    // 6. Unpin #alerts via quick unpin button on the pinned row.
    const quickUnpinBtn = remounted.getByLabelText("Unpin alerts")
    await fireEvent.click(quickUnpinBtn)
    await waitFor(() => {
      const ids = Array.from(
        remounted
          .getByTestId("discord-pinned-channels")
          .querySelectorAll("[data-pinned-channel-id]")
      ).map((el) => el.getAttribute("data-pinned-channel-id"))
      expect(ids).toEqual(["ch-releases"])
    })

    // 7. Pin & unpin from the open channel header bar (LocalChatSurface).
    setLocalSelection({ service: "discord", conversation: serverChannels[1] })
    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const surface = render(() => <LocalChatSurface surface={DummySurface} />)
    const headerPinBtn = await surface.findByTestId("discord-channel-pin-btn")
    expect(headerPinBtn.getAttribute("aria-pressed")).toBe("false")
    await fireEvent.click(headerPinBtn)
    await waitFor(() => {
      expect(headerPinBtn.getAttribute("aria-pressed")).toBe("true")
      const ids = Array.from(
        remounted
          .getByTestId("discord-pinned-channels")
          .querySelectorAll("[data-pinned-channel-id]")
      ).map((el) => el.getAttribute("data-pinned-channel-id"))
      expect(ids).toEqual(["ch-releases", "ch-general"])
    })
  })

  it("reorders Discord servers via drag-and-drop and context menu, persists across restarts, and handles new, renamed, and removed servers", async () => {
    const initialServers: LocalConversation[] = [
      {
        id: "ch-a",
        title: "general",
        kind: "channel",
        guildId: "guild-alpha",
        guildName: "Alpha Guild",
        guildPosition: 1,
        position: 0,
      },
      {
        id: "ch-b",
        title: "general",
        kind: "channel",
        guildId: "guild-beta",
        guildName: "Beta Guild",
        guildPosition: 2,
        position: 0,
      },
      {
        id: "ch-c",
        title: "general",
        kind: "channel",
        guildId: "guild-gamma",
        guildName: "Gamma Guild",
        guildPosition: 3,
        position: 0,
      },
    ]
    channelConversations.mockResolvedValue(initialServers)
    await refreshChannel("discord")

    const view = render(() => (
      <ContextMenuProvider>
        <LocalChatRows provider="discord" />
      </ContextMenuProvider>
    ))

    const getServerIds = (root: ReturnType<typeof render>) =>
      Array.from(
        root
          .getByTestId("discord-servers-section")
          .querySelectorAll(".ditto-discord-server[data-discord-guild-id]")
      ).map((el) => el.getAttribute("data-discord-guild-id"))

    await waitFor(() => {
      expect(getServerIds(view)).toEqual([
        "guild-alpha",
        "guild-beta",
        "guild-gamma",
      ])
    })

    // 1. Drag Gamma Guild above Alpha Guild.
    const dragData: Record<string, string> = {}
    const dataTransfer = {
      effectAllowed: "move",
      dropEffect: "move",
      types: [] as string[],
      setData: (type: string, val: string) => {
        dragData[type] = val
        if (!dataTransfer.types.includes(type)) dataTransfer.types.push(type)
      },
      getData: (type: string) => dragData[type] ?? "",
    }
    const gammaHeader = view
      .getByTestId("discord-servers-section")
      .querySelector(
        '.ditto-discord-server[data-discord-guild-id="guild-gamma"] .ditto-discord-server-header'
      )!
    const alphaServer = view
      .getByTestId("discord-servers-section")
      .querySelector(
        '.ditto-discord-server[data-discord-guild-id="guild-alpha"]'
      )!
    vi.spyOn(alphaServer, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 140,
      left: 0,
      right: 200,
      width: 200,
      height: 40,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    })

    await fireEvent.dragStart(gammaHeader, { dataTransfer })
    await fireEvent.dragOver(alphaServer, { clientY: 105, dataTransfer })
    await fireEvent.drop(alphaServer, { clientY: 105, dataTransfer })

    await waitFor(() => {
      expect(getServerIds(view)).toEqual([
        "guild-gamma",
        "guild-alpha",
        "guild-beta",
      ])
    })

    // 2. Context-menu "Move up" on Beta Guild moves it above Alpha Guild.
    const betaHeader = view
      .getByTestId("discord-servers-section")
      .querySelector(
        '.ditto-discord-server[data-discord-guild-id="guild-beta"] .ditto-discord-server-header'
      )!
    await fireEvent.contextMenu(betaHeader, { clientX: 80, clientY: 140 })
    const moveUp = await screen.findByRole("menuitem", { name: "Move up" })
    await fireEvent.click(moveUp)

    await waitFor(() => {
      expect(getServerIds(view)).toEqual([
        "guild-gamma",
        "guild-beta",
        "guild-alpha",
      ])
    })

    // 3. Simulate restart: unmount, reset in-memory store from localStorage, remount.
    view.unmount()
    resetDiscordServerOrderForTests(null)

    // 4. On restart: Beta is removed, Gamma is renamed, and Delta is a brand-new server.
    channelConversations.mockResolvedValue([
      {
        id: "ch-a",
        title: "general",
        kind: "channel",
        guildId: "guild-alpha",
        guildName: "Alpha Guild",
        guildPosition: 1,
        position: 0,
      },
      {
        id: "ch-c",
        title: "general",
        kind: "channel",
        guildId: "guild-gamma",
        guildName: "Renamed Gamma",
        guildPosition: 3,
        position: 0,
      },
      {
        id: "ch-d",
        title: "general",
        kind: "channel",
        guildId: "guild-delta",
        guildName: "Delta New Guild",
        guildPosition: 4,
        position: 0,
      },
    ])
    await refreshChannel("discord")

    const remounted = render(() => (
      <ContextMenuProvider>
        <LocalChatRows provider="discord" />
      </ContextMenuProvider>
    ))

    await waitFor(() => {
      // Saved order persists: renamed Gamma stays first, Alpha second (Beta gone cleanly),
      // and new Delta appends at the end.
      expect(getServerIds(remounted)).toEqual([
        "guild-gamma",
        "guild-alpha",
        "guild-delta",
      ])
      expect(remounted.getByText("Renamed Gamma")).toBeTruthy()
    })

    // 5. While search filtering is active, drag-and-drop and context-menu server
    // reordering are disabled so a filtered subset cannot corrupt the global order.
    const searchInput = remounted.getByRole("searchbox")
    await fireEvent.input(searchInput, { target: { value: "Guild" } })
    await waitFor(() => {
      // Matches Alpha Guild and Delta New Guild (hides Renamed Gamma).
      expect(getServerIds(remounted)).toEqual(["guild-alpha", "guild-delta"])
    })

    const filteredDeltaHeader = remounted
      .getByTestId("discord-servers-section")
      .querySelector(
        '.ditto-discord-server[data-discord-guild-id="guild-delta"] .ditto-discord-server-header'
      )!
    expect(filteredDeltaHeader.getAttribute("draggable")).toBe("false")
    await fireEvent.contextMenu(filteredDeltaHeader, {
      clientX: 80,
      clientY: 140,
    })
    expect(screen.queryByRole("menuitem", { name: "Move up" })).toBeNull()

    // Even if a drop event fires while search is active, it must not mutate the order.
    const filteredAlphaServer = remounted
      .getByTestId("discord-servers-section")
      .querySelector(
        '.ditto-discord-server[data-discord-guild-id="guild-alpha"]'
      )!
    const staleDragData: Record<string, string> = {
      "application/x-ditto-discord-server": JSON.stringify({
        serverKey: "99999999::guild-delta",
      }),
    }
    await fireEvent.drop(filteredAlphaServer, {
      clientY: 105,
      dataTransfer: {
        types: ["application/x-ditto-discord-server"],
        getData: (type: string) => staleDragData[type] ?? "",
      },
    })

    // Clear search and confirm global saved order is untouched.
    await fireEvent.input(searchInput, { target: { value: "" } })
    await waitFor(() => {
      expect(getServerIds(remounted)).toEqual([
        "guild-gamma",
        "guild-alpha",
        "guild-delta",
      ])
    })
  })

  it("caps Direct Messages by default, supports collapsing/expanding DMs and Servers, and keeps active DMs and search results visible", async () => {
    const manyConversations: LocalConversation[] = [
      ...Array.from({ length: 12 }, (_, idx) => ({
        id: `10000001${String(idx).padStart(2, "0")}`,
        title: `DM Contact ${idx + 1}`,
        kind: "direct",
        lastMessageId: String(9000 - idx),
        hasUnread: idx === 0 || idx === 1,
        mentionCount: idx === 0 ? 3 : 0,
      })),
      {
        id: "2000000101",
        title: "announcements",
        kind: "announcement",
        guildId: "3000000101",
        guildName: "Guild Alpha",
        guildPosition: 1,
        categoryId: "4000000101",
        categoryName: "Information",
        categoryPosition: 1,
        position: 0,
        hasUnread: true,
      },
      {
        id: "2000000102",
        title: "general",
        kind: "channel",
        guildId: "3000000101",
        guildName: "Guild Alpha",
        guildPosition: 1,
        categoryId: "4000000101",
        categoryName: "Information",
        categoryPosition: 1,
        position: 1,
      },
    ]
    channelConversations.mockResolvedValue(manyConversations)
    await refreshChannel("discord")

    const view = render(() => <LocalChatRows provider="discord" />)

    await waitFor(() => {
      expect(view.getByText("DM Contact 1")).toBeTruthy()
      expect(view.getByText("Guild Alpha")).toBeTruthy()
    })

    // Direct Messages is capped at 6 items by default so Servers stay visible.
    expect(view.getByText("DM Contact 6")).toBeTruthy()
    expect(view.queryByText("DM Contact 7")).toBeNull()
    expect(view.getByTestId("discord-dm-show-more").textContent).toContain(
      "6 more"
    )

    // Expanding shows the remaining DMs and offers a Show fewer control.
    await fireEvent.click(view.getByTestId("discord-dm-show-more"))
    expect(view.getByText("DM Contact 12")).toBeTruthy()
    expect(view.getByTestId("discord-dm-show-less")).toBeTruthy()
    await fireEvent.click(view.getByTestId("discord-dm-show-less"))
    expect(view.queryByText("DM Contact 7")).toBeNull()

    // Selecting a DM beyond the cap keeps it visible even when capped.
    setLocalSelection({
      service: "discord",
      conversation: manyConversations[10],
    })
    await waitFor(() => {
      expect(view.getByText("DM Contact 11")).toBeTruthy()
    })
    clearLocalSelection()

    // Collapsing Direct Messages hides DM rows and surfaces the collapsed unread mention badge.
    const dmToggle = view.getByTestId("discord-dm-section-toggle")
    expect(dmToggle.getAttribute("aria-expanded")).toBe("true")
    expect(dmToggle.getAttribute("aria-controls")).toBe("ditto-discord-dm-body")
    await fireEvent.click(dmToggle)
    expect(dmToggle.getAttribute("aria-expanded")).toBe("false")
    expect(dmToggle.getAttribute("aria-controls")).toBeNull()
    expect(view.queryByText("DM Contact 1")).toBeNull()
    expect(view.getByLabelText("3 unread DM mentions")).toBeTruthy()
    // Guild Alpha remains immediately visible.
    expect(view.getByText("Guild Alpha")).toBeTruthy()

    // Search temporarily expands DMs and finds items beyond the initial cap; Clear resets.
    const search = view.getByLabelText(
      "Search Discord servers, channels, and DMs"
    ) as HTMLInputElement
    await fireEvent.input(search, { target: { value: "Contact 12" } })
    expect(view.getByText("DM Contact 12")).toBeTruthy()
    expect(view.queryByText("Guild Alpha")).toBeNull()

    await fireEvent.click(view.getByLabelText("Clear Discord search"))
    expect(search.value).toBe("")
    // After clearing search, DM section returns to its collapsed state.
    expect(view.queryByText("DM Contact 1")).toBeNull()

    // Re-expanding Direct Messages restores capped rows.
    await fireEvent.click(dmToggle)
    expect(dmToggle.getAttribute("aria-expanded")).toBe("true")
    expect(view.getByText("DM Contact 1")).toBeTruthy()

    // Clicking the DM section toggle while the New DM picker is open closes the picker and collapses immediately.
    await fireEvent.click(view.getByLabelText("Start a Discord direct message"))
    await waitFor(() => {
      expect(view.getByLabelText("Find a Discord contact")).toBeTruthy()
    })
    await fireEvent.click(dmToggle)
    expect(dmToggle.getAttribute("aria-expanded")).toBe("false")
    expect(view.queryByLabelText("Find a Discord contact")).toBeNull()
    expect(view.queryByText("DM Contact 1")).toBeNull()
    await fireEvent.click(dmToggle)
    expect(dmToggle.getAttribute("aria-expanded")).toBe("true")
    expect(view.getByText("DM Contact 1")).toBeTruthy()

    // Collapsing a category hides read channels while keeping unread channels visible (Discord native).
    const categoryToggle = view.getByRole("button", { name: "Information" })
    expect(view.getByText("general")).toBeTruthy()
    await fireEvent.click(categoryToggle)
    expect(view.queryByText("general")).toBeNull()
    expect(view.getByText("announcements")).toBeTruthy()

    // Collapsing Servers section hides servers and shows unread dot on the header.
    const serversToggle = view.getByTestId("discord-servers-section-toggle")
    expect(serversToggle.getAttribute("aria-controls")).toBe(
      "ditto-discord-servers-body"
    )
    await fireEvent.click(serversToggle)
    expect(serversToggle.getAttribute("aria-expanded")).toBe("false")
    expect(serversToggle.getAttribute("aria-controls")).toBeNull()
    expect(view.queryByText("Guild Alpha")).toBeNull()
    expect(view.getByLabelText("Unread server channels")).toBeTruthy()

    // Zero-match search shows a Clear search action that resets the query.
    await fireEvent.input(search, { target: { value: "no-such-channel-xyz" } })
    expect(
      view.getByText('No Discord channels or DMs match "no-such-channel-xyz".')
    ).toBeTruthy()
    await fireEvent.click(view.getByRole("button", { name: "Clear search" }))
    expect(search.value).toBe("")
  })

  it("renders a Discord loading skeleton while fetching and a helpful empty state when connected with zero conversations", async () => {
    // Clear any cached rows from prior tests so the cold loading state is exercised.
    channelConversations.mockResolvedValueOnce([])
    await refreshChannel("discord")

    let resolveRows!: (rows: LocalConversation[]) => void
    channelConversations.mockImplementationOnce(
      () =>
        new Promise<LocalConversation[]>((resolve) => {
          resolveRows = resolve
        })
    )

    const flight = refreshChannel("discord")
    const view = render(() => <LocalChatRows provider="discord" />)

    await waitFor(() => {
      expect(view.getByTestId("discord-sidebar-loading")).toBeTruthy()
    })

    resolveRows([])
    await flight

    await waitFor(() => {
      expect(view.queryByTestId("discord-sidebar-loading")).toBeNull()
      expect(view.getByTestId("discord-sidebar-empty")).toBeTruthy()
      expect(view.getByText("No servers or DMs yet")).toBeTruthy()
    })

    // Clicking New DM from the empty state opens the DM picker.
    await fireEvent.click(view.getByLabelText("Start a Discord direct message"))
    await waitFor(() => {
      expect(view.getByLabelText("Find a Discord contact")).toBeTruthy()
    })
  })

  it("keeps the directory visible while cloud Ditto Bot sessions are still loading with empty local rows", async () => {
    channelConversations.mockResolvedValueOnce([])
    await refreshChannel("discord")

    const view = render(() => (
      <LocalChatRows
        provider="discord"
        hasCloudBot
        botLoading
        botSessions={[]}
      />
    ))

    await waitFor(() => {
      expect(view.getByText("Loading Ditto Bot chats…")).toBeTruthy()
    })
    expect(view.queryByTestId("discord-sidebar-empty")).toBeNull()
  })

  it("expands DM search results beyond 50 when clicking Show more DMs during search", async () => {
    const manyDms: LocalConversation[] = Array.from({ length: 55 }, (_, i) => ({
      id: `10000002${String(i).padStart(2, "0")}`,
      title: `Searchable DM ${String(i + 1).padStart(2, "0")}`,
      kind: "direct",
      lastMessageId: String(9900 - i),
    }))
    channelConversations.mockResolvedValue(manyDms)
    await refreshChannel("discord")

    const view = render(() => <LocalChatRows provider="discord" />)
    const search = (await view.findByLabelText(
      "Search Discord servers, channels, and DMs"
    )) as HTMLInputElement

    // Keep a selected DM beyond the 50-item search cap visible while capped.
    setLocalSelection({
      service: "discord",
      conversation: manyDms[53],
    })

    await fireEvent.input(search, { target: { value: "Searchable DM" } })
    expect(view.getByText("Searchable DM 50")).toBeTruthy()
    expect(view.getByText("Searchable DM 54")).toBeTruthy()
    expect(view.queryByText("Searchable DM 55")).toBeNull()
    expect(view.getByTestId("discord-dm-show-more").textContent).toContain(
      "4 more"
    )

    await fireEvent.click(view.getByTestId("discord-dm-show-more"))
    expect(view.getByText("Searchable DM 55")).toBeTruthy()
    expect(view.queryByTestId("discord-dm-show-more")).toBeNull()

    clearLocalSelection()
    // Clearing search returns to the normal 6-DM cap without carrying over the search expansion.
    await fireEvent.click(view.getByLabelText("Clear Discord search"))
    expect(view.getByText("Searchable DM 06")).toBeTruthy()
    expect(view.queryByText("Searchable DM 07")).toBeNull()
  })
})

describe("Google Messages unified sidebar list", () => {
  afterEach(() => {
    cleanup()
    localStorage.clear()
    setTestFlags({})
    clearLocalSelection()
    vi.clearAllMocks()
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "99999999", displayName: "Me", handle: "me" },
    })
    channelConversations.mockResolvedValue(mockConversations)
  })

  it("keeps cloud messages searchable when Google Messages is disconnected", async () => {
    channelStatus.mockResolvedValue({ connected: false, configured: true })
    await refreshChannel("googlemessages")
    const cloud: Session = {
      id: "cloud-only",
      type: "external",
      title: "Cloud chat",
      status: "active",
      pinned: false,
      createdAt: "2026-12-02T10:00:00Z",
      updatedAt: "2026-12-02T10:00:00Z",
      metadata: { provider: "googlemessages", threadId: "gm-cloud-only" },
    }
    const view = render(() => (
      <LocalChatRows
        provider="googlemessages"
        botSessions={[cloud]}
        onOpenBotSession={vi.fn()}
      />
    ))
    await waitFor(() => expect(view.getByText("Cloud chat")).toBeTruthy())
    const search = view.getByLabelText("Search Google Messages chats")
    await fireEvent.input(search, { target: { value: "no match" } })
    await waitFor(() => expect(view.queryByText("Cloud chat")).toBeNull())
    expect(view.getByLabelText("Search Google Messages chats")).toBe(search)
    await fireEvent.input(search, { target: { value: "" } })
    await waitFor(() => expect(view.getByText("Cloud chat")).toBeTruthy())
  })

  it("folds cloud Google Messages chats into the main conversation list without a Cloud history section", async () => {
    const localRows: LocalConversation[] = [
      {
        id: "gm-local-new",
        title: "Alex Rivera",
        kind: "direct",
        latestMessageAt: "2026-12-03T12:00:00Z",
      },
      {
        id: "gm-local-old",
        title: "Sam Taylor",
        kind: "direct",
        latestMessageAt: "2026-12-01T08:00:00Z",
      },
      {
        id: "gm-archived-1",
        title: "Promo Shortcode",
        kind: "direct",
        archived: true,
        latestMessageAt: "2026-12-03T13:00:00Z",
      },
    ]
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "gm-user", displayName: "Me" },
    })
    channelConversations.mockResolvedValue(localRows)
    await refreshChannel("googlemessages")

    const cloudSessions: Session[] = [
      {
        id: "cloud-thread-mid",
        type: "external",
        title: "(555) 010-2020",
        status: "active",
        pinned: false,
        createdAt: "2026-12-02T10:00:00Z",
        updatedAt: "2026-12-02T10:00:00Z",
        lastActivityAt: "2026-12-02T10:00:00Z",
        metadata: { provider: "googlemessages", threadId: "gm-cloud-only" },
      },
      {
        id: "cloud-thread-dup-active",
        type: "external",
        title: "Alex Rivera Duplicate",
        status: "active",
        pinned: false,
        createdAt: "2026-12-03T11:00:00Z",
        updatedAt: "2026-12-03T11:00:00Z",
        metadata: { provider: "googlemessages", threadId: "gm-local-new" },
      },
      {
        id: "cloud-thread-dup-archived",
        type: "external",
        title: "Promo Duplicate",
        status: "active",
        pinned: false,
        createdAt: "2026-12-03T11:30:00Z",
        updatedAt: "2026-12-03T11:30:00Z",
        metadata: { provider: "googlemessages", threadId: "gm-archived-1" },
      },
    ]

    const onOpenBotSession = vi.fn()
    const onLoadMoreBotSessions = vi.fn()
    const view = render(() => (
      <LocalChatRows
        provider="googlemessages"
        botSessions={cloudSessions}
        botHasMore
        onLoadMoreBotSessions={onLoadMoreBotSessions}
        activeBotThreadId="cloud-thread-mid"
        onOpenBotSession={onOpenBotSession}
      />
    ))

    await waitFor(() => {
      expect(view.getByText("Alex Rivera")).toBeTruthy()
      expect(view.getByText("(555) 010-2020")).toBeTruthy()
      expect(view.getByText("Sam Taylor")).toBeTruthy()
    })

    // No separate Cloud history section or "Show more cloud chats" button.
    expect(view.queryByText(/Cloud history/i)).toBeNull()
    expect(view.queryByText(/Show more cloud chats/i)).toBeNull()

    // Duplicate cloud sessions matching active or archived local rows are excluded.
    expect(view.queryByText("Alex Rivera Duplicate")).toBeNull()
    expect(view.queryByText("Promo Duplicate")).toBeNull()

    // Main list is chronologically ordered in a single list before Archived (1).
    const rowTitles = Array.from(
      view.container.querySelectorAll(".ditto-discord-row-title")
    ).map((el) => el.textContent)
    expect(rowTitles).toEqual(["Alex Rivera", "(555) 010-2020", "Sam Taylor"])

    const archivedToggle = view.getByRole("button", { name: "Archived (1)" })
    const cloudBtn = view
      .getByText("(555) 010-2020")
      .closest("button") as HTMLButtonElement
    expect(
      cloudBtn.compareDocumentPosition(archivedToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()

    // Selected cloud chat reflects active selection and opens via onOpenBotSession.
    expect(cloudBtn.getAttribute("aria-current")).toBe("page")
    expect(cloudBtn.closest(".studio-recent-row")?.className).toContain(
      "is-selected"
    )
    await fireEvent.click(cloudBtn)
    expect(onOpenBotSession).toHaveBeenCalledWith(cloudSessions[0])

    // Single "Show more chats" button loads additional cloud pages when botHasMore is true.
    const showMoreBtn = view.getByRole("button", { name: "Show more chats" })
    expect(
      showMoreBtn.compareDocumentPosition(archivedToggle) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    await fireEvent.click(showMoreBtn)
    expect(onLoadMoreBotSessions).toHaveBeenCalledTimes(1)

    // Unified search filters both local and cloud chats in the single list while preserving DOM identity for unchanged rows.
    const cloudBtnBeforeSearch = cloudBtn
    const search = view.getByLabelText(
      "Search Google Messages chats"
    ) as HTMLInputElement
    await fireEvent.input(search, { target: { value: "010-2020" } })
    expect(view.getByText("(555) 010-2020")).toBeTruthy()
    expect(view.getByText("(555) 010-2020").closest("button")).toBe(
      cloudBtnBeforeSearch
    )
    expect(view.queryByText("Alex Rivera")).toBeNull()
    expect(view.queryByText("Sam Taylor")).toBeNull()
  })

  it("suppresses cloud chats and Show more chats while initial local Google Messages rows are still loading", async () => {
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "gm-user", displayName: "Me" },
    })
    channelConversations.mockResolvedValueOnce([])
    await refreshChannel("googlemessages")

    let resolveRows!: (rows: LocalConversation[]) => void
    channelConversations.mockImplementationOnce(
      () =>
        new Promise<LocalConversation[]>((resolve) => {
          resolveRows = resolve
        })
    )

    const flight = refreshChannel("googlemessages")
    const view = render(() => (
      <LocalChatRows
        provider="googlemessages"
        botSessions={[
          {
            id: "cloud-thread-1",
            type: "external",
            title: "(555) 010-9999",
            status: "active",
            pinned: false,
            createdAt: "2026-12-02T10:00:00Z",
            updatedAt: "2026-12-02T10:00:00Z",
            metadata: { provider: "googlemessages", threadId: "gm-cloud-1" },
          },
        ]}
        botHasMore
        onLoadMoreBotSessions={vi.fn()}
      />
    ))

    await waitFor(() => {
      expect(view.getByText("Checking local chats…")).toBeTruthy()
    })
    expect(view.queryByText("(555) 010-9999")).toBeNull()
    expect(view.queryByRole("button", { name: "Show more chats" })).toBeNull()

    resolveRows([])
    await flight

    await waitFor(() => {
      expect(view.getByText("(555) 010-9999")).toBeTruthy()
      expect(view.getByRole("button", { name: "Show more chats" })).toBeTruthy()
    })
  })

  it("derives disconnected setup privacy mode from sync status and hides setup privacy claims when connected with no selection", async () => {
    const channelsBridge = (
      window as { dittoDesktop?: { channels?: Record<string, unknown> } }
    ).dittoDesktop?.channels
    const prevChatSyncStatus = channelsBridge?.chatSyncStatus
    const prevChatSyncPrepare = channelsBridge?.chatSyncPrepare
    const prevChatSyncSelect = channelsBridge?.chatSyncSelect
    const prevChatSyncRegistered = channelsBridge?.chatSyncRegistered
    const prevChatSyncAck = channelsBridge?.chatSyncAck
    const prevChatSyncPaused = channelsBridge?.chatSyncPaused
    const prevChatSyncFailed = channelsBridge?.chatSyncFailed
    const chatSyncStatus = vi.fn().mockResolvedValue([
      {
        key: "k-gm-enrolled",
        provider: "googlemessages",
        accountId: "gm-1",
        syncMode: "account",
        accountEnabled: true,
        excludedChatIds: [],
        catalogCount: 4,
        chats: [],
        error: "",
        lastSynced: "2026-12-04T20:00:00Z",
        queued: false,
      },
    ])
    if (channelsBridge) {
      channelsBridge.chatSyncStatus = chatSyncStatus
      channelsBridge.chatSyncPrepare = vi.fn().mockResolvedValue(null)
      channelsBridge.chatSyncSelect = vi.fn().mockResolvedValue([])
      channelsBridge.chatSyncRegistered = vi.fn().mockResolvedValue(undefined)
      channelsBridge.chatSyncAck = vi.fn().mockResolvedValue(undefined)
      channelsBridge.chatSyncPaused = vi.fn().mockResolvedValue(undefined)
      channelsBridge.chatSyncFailed = vi.fn().mockResolvedValue(undefined)
    }
    try {
      channelStatus.mockResolvedValue({
        connected: false,
        configured: true,
        loginPending: false,
        detail: "Sign in with Google to connect Google Messages locally.",
      })
      channelConversations.mockResolvedValue([])
      await refreshChannel("googlemessages")
      setLocalSelection({ service: "googlemessages" })

      const DummySurface = (() => null) as unknown as Parameters<
        typeof LocalChatSurface
      >[0]["surface"]
      const fakeUser = { uid: "u-gm-enrolled", getIdToken: async () => "tok" }

      // 1) Enrolled account while disconnected must show cloud-vault, not on-demand.
      const enrolled = render(() => (
        <>
          <DesktopChatSync user={() => fakeUser as never} />
          <LocalChatSurface surface={DummySurface} />
        </>
      ))
      await waitFor(() => {
        expect(
          enrolled
            .getByTestId("local-channel-data-flow-contract")
            .getAttribute("data-mode")
        ).toBe("cloud-vault")
        expect(
          enrolled
            .getByTestId("privacy-mode-cloud-vault")
            .getAttribute("data-active")
        ).toBe("true")
      })
      cleanup()

      // 2) Non-enrolled account while disconnected shows on-demand.
      chatSyncStatus.mockResolvedValue([
        {
          key: "k-gm-off",
          provider: "googlemessages",
          accountId: "gm-1",
          syncMode: "account",
          accountEnabled: false,
          excludedChatIds: [],
          catalogCount: 0,
          chats: [],
          error: "",
          lastSynced: "",
          queued: false,
        },
      ])
      const offUser = { uid: "u-gm-off", getIdToken: async () => "tok" }
      const notEnrolled = render(() => (
        <>
          <DesktopChatSync user={() => offUser as never} />
          <LocalChatSurface surface={DummySurface} />
        </>
      ))
      await waitFor(() => {
        expect(
          notEnrolled
            .getByTestId("local-channel-data-flow-contract")
            .getAttribute("data-mode")
        ).toBe("on-demand")
        expect(
          notEnrolled
            .getByTestId("privacy-mode-on-demand")
            .getAttribute("data-active")
        ).toBe("true")
      })
      cleanup()

      // 3) Connected account with no selected conversation hides the disconnected setup privacy block.
      channelStatus.mockResolvedValue({
        connected: true,
        configured: true,
        user: { id: "gm-1", displayName: "Me" },
      })
      await refreshChannel("googlemessages")
      setLocalSelection({ service: "googlemessages" })
      const connectedEmpty = render(() => (
        <LocalChatSurface surface={DummySurface} />
      ))
      await waitFor(() => {
        expect(
          connectedEmpty.container.querySelector(".ditto-local-privacy-section")
        ).toBeNull()
        const contracts = connectedEmpty.getAllByTestId(
          "local-channel-data-flow-contract"
        )
        expect(contracts).toHaveLength(1)
        expect(contracts[0].className).toContain(
          "ditto-local-data-flow--compact"
        )
      })
    } finally {
      if (channelsBridge) {
        channelsBridge.chatSyncStatus = prevChatSyncStatus
        channelsBridge.chatSyncPrepare = prevChatSyncPrepare
        channelsBridge.chatSyncSelect = prevChatSyncSelect
        channelsBridge.chatSyncRegistered = prevChatSyncRegistered
        channelsBridge.chatSyncAck = prevChatSyncAck
        channelsBridge.chatSyncPaused = prevChatSyncPaused
        channelsBridge.chatSyncFailed = prevChatSyncFailed
      }
    }
  })

  it("renders pre-hydrated Google Messages chats immediately through lazy-local-chats after preloadLocalChats", async () => {
    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "gm-acct-1", displayName: "user@example.com" },
    })
    channelConversations.mockResolvedValue([
      {
        id: "conv-omar",
        accountId: "gm-acct-1",
        title: "Omar",
        kind: "direct",
        latestMessageAt: "2026-12-05T01:30:00.000Z",
      },
    ])
    const { LocalChatRows: LazyLocalChatRows, preloadLocalChats } =
      await import("./lazy-local-chats")
    await Promise.all([refreshChannel("googlemessages"), preloadLocalChats()])

    const view = render(() => (
      <LazyLocalChatRows provider="googlemessages" showSetup />
    ))
    expect(view.getByText("Omar")).toBeTruthy()
    expect(view.queryByText("Checking local chats…")).toBeNull()
  })

  it("clears loading and runs queued refreshes on the replacement bridge when the bridge swaps mid-flight", async () => {
    const prevDesktop = window.dittoDesktop
    try {
      let resolveOldStatus!: (value: unknown) => void
      const oldBridge = {
        ...prevDesktop!.channels,
        channelStatus: vi.fn(
          () =>
            new Promise((resolve) => {
              resolveOldStatus = resolve
            })
        ),
        channelConversations: vi.fn().mockResolvedValue([]),
      }
      window.dittoDesktop = {
        ...prevDesktop!,
        channels: oldBridge as never,
      }

      // Case 1: queued refresh on bridge swap must run against the new bridge.
      const firstFlight = refreshChannel("googlemessages")
      const queuedFlight = refreshChannel("googlemessages")
      flush()
      expect(channels().googlemessages?.loading).toBe(true)

      const newBridge = {
        ...prevDesktop!.channels,
        channelStatus: vi.fn().mockResolvedValue({
          connected: true,
          configured: true,
          user: { id: "gm-new", displayName: "new@example.com" },
        }),
        channelConversations: vi.fn().mockResolvedValue([
          {
            id: "conv-new",
            accountId: "gm-new",
            title: "Swapped Chat",
            kind: "direct",
          },
        ]),
      }
      window.dittoDesktop = {
        ...prevDesktop!,
        channels: newBridge as never,
      }

      resolveOldStatus({ connected: false })
      await Promise.all([firstFlight, queuedFlight])

      await waitFor(() => {
        expect(newBridge.channelStatus).toHaveBeenCalledWith("googlemessages")
        expect(newBridge.channelConversations).toHaveBeenCalledWith(
          "googlemessages"
        )
        expect(channels().googlemessages?.loading).toBe(false)
        expect(channels().googlemessages?.rows.map((r) => r.title)).toEqual([
          "Swapped Chat",
        ])
      })

      // Case 2: bridge swap without a queued or replacement refresh still clears loading,
      // and a stale flight never clears a newer bridge flight's loading flag.
      let resolveStale!: (value: unknown) => void
      const staleBridge = {
        ...prevDesktop!.channels,
        channelStatus: vi.fn(
          () =>
            new Promise((resolve) => {
              resolveStale = resolve
            })
        ),
        channelConversations: vi.fn().mockResolvedValue([]),
      }
      window.dittoDesktop = {
        ...prevDesktop!,
        channels: staleBridge as never,
      }
      const staleFlight = refreshChannel("googlemessages")
      flush()
      expect(channels().googlemessages?.loading).toBe(true)

      let resolveReplacement!: (value: unknown) => void
      const replacementBridge = {
        ...prevDesktop!.channels,
        channelStatus: vi.fn(
          () =>
            new Promise((resolve) => {
              resolveReplacement = resolve
            })
        ),
        channelConversations: vi.fn().mockResolvedValue([]),
      }
      window.dittoDesktop = {
        ...prevDesktop!,
        channels: replacementBridge as never,
      }
      const replacementFlight = refreshChannel("googlemessages")
      flush()
      expect(channels().googlemessages?.loading).toBe(true)

      resolveStale({ connected: false })
      await staleFlight
      flush()
      // Stale flight must not clear the newer bridge's loading state.
      expect(channels().googlemessages?.loading).toBe(true)

      // Swapping bridge away with no newer flight clears loading once replacement finishes.
      window.dittoDesktop = {
        ...prevDesktop!,
        channels: {
          ...prevDesktop!.channels,
          channelStatus: vi.fn().mockResolvedValue({ connected: false }),
          channelConversations: vi.fn().mockResolvedValue([]),
        } as never,
      }
      resolveReplacement({ connected: false })
      await replacementFlight
      flush()
      expect(channels().googlemessages?.loading).toBe(false)
    } finally {
      window.dittoDesktop = prevDesktop
    }
  })

  it("hides stale Messages rows and search after disconnect", () => {
    setChannels({
      googlemessages: {
        status: { connected: false, configured: true },
        rows: [{ id: "stale", kind: "direct", title: "Old phone chat" }],
      },
    })
    const view = render(() => <LocalChatRows provider="googlemessages" />)
    flush()
    expect(view.queryByLabelText("Search Google Messages chats")).toBeNull()
    expect(view.queryByText("Old phone chat")).toBeNull()
  })

  it("shows reconnect state only for an invalidated Google Messages session while keeping Discord connected", async () => {
    setChannels({
      googlemessages: {
        status: {
          connected: false,
          configured: true,
          loginPending: false,
          reconnectRequired: true,
          reconnectReason: "decryption_failed",
          detail:
            "Your saved Google Messages session could not be unlocked after this update. Reconnect Google Messages to continue syncing. Other connected chat apps are unaffected.",
        },
        rows: [],
      },
      discord: {
        status: {
          connected: true,
          configured: true,
          user: { id: "d-1", displayName: "Discord User", handle: "duser" },
        },
        rows: mockConversations,
      },
    })
    setLocalSelection({ service: "googlemessages" })

    const DummySurface = (() => null) as unknown as Parameters<
      typeof LocalChatSurface
    >[0]["surface"]
    const view = render(() => (
      <div>
        <LocalChatRows provider="googlemessages" />
        <LocalChatRows provider="discord" />
        <LocalChatSurface surface={DummySurface} />
      </div>
    ))
    flush()

    // Google Messages sidebar & setup surface explicit reconnect state.
    const gmDisconnected = view.getByTestId(
      "googlemessages-sidebar-disconnected"
    )
    expect(gmDisconnected.getAttribute("data-reconnect-required")).toBe("true")
    expect(gmDisconnected.textContent).toContain("Reconnect Google Messages")

    const reconnectNotice = view.getByTestId("local-session-reconnect-notice")
    expect(reconnectNotice.textContent).toContain("Reconnect Google Messages")
    expect(reconnectNotice.textContent).toContain(
      "Other connected chat apps are unaffected."
    )
    expect(
      view.getByRole("button", { name: "Reconnect with Google" })
    ).toBeTruthy()
    expect(view.queryByText("Pair Ditto with a QR code")).toBeNull()

    // Sibling Discord stays connected and unaffected.
    const discordHeader = view.getByTestId("discord-sidebar-header")
    expect(discordHeader.textContent).toContain("Discord User · Connected")
    expect(discordHeader.textContent).not.toContain("Reconnect Discord")
  })

  it("merges large Discord directories in linear time and keeps row/session identities stable on read click", async () => {
    const largeRows: LocalConversation[] = []
    for (let i = 0; i < 60; i++) {
      largeRows.push({
        id: `dm-${i}`,
        accountId: "self-1",
        title: `Friend ${i}`,
        kind: "direct",
        lastMessageId: String(9_000_000_000_000 + 60 - i),
        latestMessageAt: "2026-12-13T10:00:00.000Z",
        hasUnread: i === 0,
      })
    }
    for (let g = 0; g < 60; g++) {
      for (let c = 0; c < 31; c++) {
        largeRows.push({
          id: `ch-${g}-${c}`,
          accountId: "self-1",
          title: `channel-${c}`,
          kind: "channel",
          guildId: `guild-${g}`,
          guildName: `Server ${g}`,
          guildPosition: g + 1,
          position: c,
          lastMessageId: String(8_000_000_000_000 + g * 100 + c),
          latestMessageAt: "2026-12-13T09:00:00.000Z",
          hasUnread: false,
        })
      }
    }

    channelStatus.mockResolvedValue({
      connected: true,
      configured: true,
      user: { id: "self-1", displayName: "Me" },
      accounts: [
        {
          accountId: "self-1",
          connected: true,
          user: { id: "self-1", displayName: "Me" },
        },
      ],
    })
    channelConversations.mockImplementation(async () =>
      largeRows.map((row) => ({ ...row }))
    )

    await refreshChannel("discord")
    // Mark one DM as newer locally, then refresh again to verify O(N) merge preserves live state.
    touchLocalConversationActivity("discord", "dm-1", {
      accountId: "self-1",
      messageId: "9999999999999",
      timestamp: "2026-12-13T11:00:00.000Z",
      isSelf: false,
      isViewing: false,
      isMention: true,
    })
    await refreshChannel("discord")

    const mergedRows = channels().discord?.rows ?? []
    expect(mergedRows.length).toBe(largeRows.length)
    const dm1 = mergedRows.find((r) => r.id === "dm-1")
    expect(dm1?.lastMessageId).toBe("9999999999999")
    expect(dm1?.hasUnread).toBe(true)
    expect(dm1?.mentionCount).toBe(1)

    // Opening an already-read conversation must not clone rows or rebuild Session objects.
    flush()
    const sessionsBefore = localSessions()
    const readRow = mergedRows[10]!
    openLocalConversation("discord", readRow)
    flush()
    expect(channels().discord?.rows).toBe(mergedRows)
    expect(localSessions()).toBe(sessionsBefore)
    expect(localHeaderSession()?.id).toContain(readRow.id)

    // Opening an unread Discord conversation clears unread in a single update and reuses untouched Session objects.
    const unreadRow = mergedRows[0]!
    openLocalConversation("discord", unreadRow)
    flush()
    const afterUnreadRows = channels().discord?.rows ?? []
    expect(afterUnreadRows[0]?.hasUnread).toBe(false)
    expect(afterUnreadRows[0]?.mentionCount).toBe(0)
    expect(localSelection()?.conversation?.hasUnread).toBe(false)
    const sessionsAfter = localSessions()
    expect(sessionsAfter[10]).toBe(sessionsBefore[10])
  })
})

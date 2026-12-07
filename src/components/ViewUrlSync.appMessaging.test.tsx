import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { BeforeLeaveEventArgs } from "@solidjs/router"
import type { Session } from "@/api/sessions"
import {
  mainSurface,
  setMainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { clearPendingAgentThread } from "@/hooks/usePendingAgentThread"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { showChat } from "@/components/files/cardSurfaceState"
import { setSidebarDrill, sidebarDrill } from "@/components/shell/agentPane"
import {
  channels,
  clearLocalSelection,
  DISCORD_BOT_ACCOUNT_FILTER,
  discordAccountFilter,
  localSelection,
  openLocalConversation,
  setChannels,
  setDiscordAccountFilter,
  setLocalSelection,
} from "@/desktop/local-chat-state"
import type {
  LocalConversation,
  LocalService,
} from "@/desktop/local-chat-model"
import {
  appDetailRouteState,
  DESKTOP_SIDEBAR_STORAGE_KEY,
  desktopSidebarCollapsedState,
  pendingMessagingRoute,
  reportScopedProviderLane,
  resetAppPageRouteState,
  setAppDetailRouteState,
  setDesktopSidebarCollapsedState,
} from "@/lib/appPageRoutes"
import { setTestFlags } from "@/test/featureFlags"
import ViewUrlSync from "./ViewUrlSync"

const [pathname, setPathname] = createSignal("/chat")
const [search, setSearch] = createSignal("")
const [hash, setHash] = createSignal("")
const [threadId, setThreadId] = createSignal<string | null>(null)
const [sessionsSignal, setSessionsSignal] = createSignal<Session[]>([])
const [threadsPending, setThreadsPending] = createSignal(false)

const navigate = vi.fn((path: string | number) => {
  if (typeof path !== "string") return
  const [nextPath, nextQuery] = path.split("?")
  setPathname(nextPath)
  setSearch(nextQuery ? `?${nextQuery}` : "")
})

vi.mock("@solidjs/router", () => ({
  useLocation: () => ({
    get pathname() {
      return pathname()
    },
    get search() {
      return search()
    },
    get hash() {
      return hash()
    },
  }),
  useNavigate: () => navigate,
  useBeforeLeave: (_listener: (event: BeforeLeaveEventArgs) => void) => {},
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isLoading: () => false,
    user: () => ({
      uid: "user-1",
      emailVerified: true,
      providerData: [{ providerId: "password" }],
    }),
  }),
}))

vi.mock("@/hooks/useFeatures", async () => {
  const { featuresMock } = await import("@/test/featureFlags")
  return featuresMock
})

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: threadId,
    sidebarAgents: () => [],
    sessions: sessionsSignal,
    isPending: threadsPending,
    registerThreadMetadata: vi.fn(),
    setActiveThreadId: (id: string | null) => {
      setThreadId(id)
      flush()
      if (id !== null) clearPendingAgentThread()
      flush()
    },
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))

function setLocationUrl(url: string) {
  const parsed = new URL(url, "https://app.test")
  setPathname(parsed.pathname)
  setSearch(parsed.search)
  setHash(parsed.hash)
  window.history.replaceState(null, "", parsed.pathname + parsed.search)
  flush()
}

function installDesktopChannelBridge(opts: {
  service?: LocalService
  accountId?: string
  rows?: LocalConversation[]
  delayMs?: number
}) {
  const service = opts.service ?? "googlemessages"
  const accountId = opts.accountId ?? "acct-1"
  const rows = opts.rows ?? []
  const wait = () =>
    opts.delayMs
      ? new Promise((resolve) => setTimeout(resolve, opts.delayMs))
      : Promise.resolve()

  const bridge = {
    channelStatus: vi.fn(async (svc: LocalService) => {
      await wait()
      if (svc !== service) return { connected: false }
      return {
        connected: true,
        user: { id: accountId, displayName: "Test Account" },
        accounts: [
          {
            accountId,
            connected: true,
            user: { id: accountId, displayName: "Test Account" },
          },
        ],
      }
    }),
    channelConversations: vi.fn(async (svc: LocalService) => {
      await wait()
      return svc === service ? rows : []
    }),
    onChannelEvent: vi.fn(() => () => {}),
  }

  Object.defineProperty(window, "dittoDesktop", {
    configurable: true,
    value: { channels: bridge },
  })
  return bridge
}

function clearDesktopChannelBridge() {
  Object.defineProperty(window, "dittoDesktop", {
    configurable: true,
    value: undefined,
  })
}

const sampleLocalConversation: LocalConversation = {
  id: "conv-101",
  accountId: "acct-gm-1",
  title: "Test Contact",
  kind: "direct",
  latestMessageAt: "2026-12-05T15:00:00Z",
}

const sampleSlackSession: Session = {
  id: "sess-slack-1",
  type: "external",
  title: "#general",
  status: "active",
  pinned: false,
  createdAt: "2026-12-05T14:00:00Z",
  updatedAt: "2026-12-05T15:00:00Z",
  metadata: {
    provider: "slack",
    connectionId: "conn-slack-1",
    threadId: "C12345",
  },
}

beforeEach(() => {
  vi.stubEnv("VITE_SIMULATOR", "")
  delete window.__dittoInitialViewHydrated
  window.localStorage.removeItem(DESKTOP_SIDEBAR_STORAGE_KEY)
  setTestFlags({})
  clearDesktopChannelBridge()
  setChannels({})
  clearLocalSelection()
  setDiscordAccountFilter("all")
  setSidebarDrill(null)
  resetAppPageRouteState()
  setSessionsSignal([])
  setThreadsPending(false)
  showChat()
  setMainSurface("new-chat")
  setThreadId(null)
  clearPendingAgentThread()
  setLocationUrl("/chat")
  navigate.mockClear()
})

afterEach(() => {
  cleanup()
  clearDesktopChannelBridge()
  vi.unstubAllEnvs()
})

describe("ViewUrlSync app-detail and messaging-app URLs", () => {
  it("keeps app/messaging URL reflection off by default when FLAG_APP_PAGE_URLS is off", () => {
    installDesktopChannelBridge({
      service: "googlemessages",
      accountId: "acct-gm-1",
      rows: [sampleLocalConversation],
    })
    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    navigate.mockClear()

    setSidebarDrill({ kind: "app", provider: "googlemessages" })
    surfaces.openChatDirectory()
    openLocalConversation("googlemessages", sampleLocalConversation)
    flush()

    // With the feature flag off, the URL is not rewritten to /messages/...
    expect(pathname()).toBe("/")
    expect(search()).toBe("")
  })

  it("round-trips an app-detail page URL including sidebar state", () => {
    setTestFlags({ app_page_urls: true })
    setLocationUrl("/settings/apps")

    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    const first = render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()

    expect(surfaces.surface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("apps")

    // Opening an app detail writes /settings/apps/:appId with sidebar state.
    setAppDetailRouteState({ appId: "slack", connectionId: "conn-42" })
    flush()
    expect(window.location.pathname).toBe("/settings/apps/slack")
    expect(new URLSearchParams(window.location.search).get("connection")).toBe(
      "conn-42"
    )
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "open"
    )

    // Collapsing the sidebar reflects sidebar=closed into the URL.
    setDesktopSidebarCollapsedState(true)
    flush()
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "closed"
    )

    const savedUrl = window.location.pathname + window.location.search

    // Simulate a full page refresh on the saved URL.
    first.unmount()
    delete window.__dittoInitialViewHydrated
    setAppDetailRouteState(null)
    setDesktopSidebarCollapsedState(false)
    setMainSurface("chat")
    setLocationUrl(savedUrl)

    render(() => <ViewUrlSync />)
    flush()

    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("apps")
    expect(appDetailRouteState()).toEqual({
      appId: "slack",
      connectionId: "conn-42",
    })
    expect(desktopSidebarCollapsedState()).toBe(true)
  })

  it("round-trips a selected messaging chat and updates the URL on selection", () => {
    setTestFlags({ app_page_urls: true })
    installDesktopChannelBridge({
      service: "googlemessages",
      accountId: "acct-gm-1",
      rows: [sampleLocalConversation],
    })
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [{ accountId: "acct-gm-1", connected: true }],
        },
        rows: [sampleLocalConversation],
      },
    })

    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()

    // Drilling into Google Messages gives the messaging app list its own URL.
    setSidebarDrill({ kind: "app", provider: "googlemessages" })
    flush()
    expect(window.location.pathname).toBe("/messages/googlemessages")
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "open"
    )

    // Selecting a chat updates the URL with provider, conversation, connection, and sidebar state.
    surfaces.openChatDirectory()
    openLocalConversation("googlemessages", sampleLocalConversation)
    flush()

    expect(window.location.pathname).toBe("/messages/googlemessages/conv-101")
    const params = new URLSearchParams(window.location.search)
    expect(params.get("connection")).toBe("acct-gm-1")
    expect(params.get("source")).toBe("local")
    expect(params.get("sidebar")).toBe("open")
  })

  it("restores messaging app, connection, selected conversation, and sidebar state after refresh", async () => {
    setTestFlags({ app_page_urls: true })
    installDesktopChannelBridge({
      service: "googlemessages",
      accountId: "acct-gm-1",
      rows: [sampleLocalConversation],
      delayMs: 10,
    })

    // Seed localStorage with the opposite sidebar state to prove URL wins on refresh.
    window.localStorage.setItem(DESKTOP_SIDEBAR_STORAGE_KEY, "false")
    setDesktopSidebarCollapsedState(false, { persist: false })
    setLocationUrl(
      "/messages/googlemessages/conv-101?connection=acct-gm-1&source=local&sidebar=closed"
    )

    render(() => <ViewUrlSync />)
    flush()

    // Immediately restores sidebar closed state and Google Messages sidebar drill.
    expect(desktopSidebarCollapsedState()).toBe(true)
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "googlemessages" })

    // Once the local channel directory finishes loading, restores the selected conversation.
    await waitFor(() => {
      expect(localSelection()?.service).toBe("googlemessages")
      expect(localSelection()?.conversation?.id).toBe("conv-101")
      expect(localSelection()?.conversation?.accountId).toBe("acct-gm-1")
    })
    expect(pendingMessagingRoute()).toBeNull()
    expect(window.location.pathname).toBe("/messages/googlemessages/conv-101")
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "closed"
    )
  })

  it("restores a cloud messaging chat from the provider lane on refresh", () => {
    setTestFlags({ app_page_urls: true })
    reportScopedProviderLane("slack", {
      sessions: [sampleSlackSession],
      pending: false,
    })
    setLocationUrl(
      "/messages/slack/sess-slack-1?connection=conn-slack-1&sidebar=open"
    )

    render(() => <ViewUrlSync />)
    flush()

    expect(desktopSidebarCollapsedState()).toBe(false)
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "slack" })
    expect(threadId()).toBe("sess-slack-1")
    expect(pendingMessagingRoute()).toBeNull()
    expect(window.location.pathname).toBe("/messages/slack/sess-slack-1")
    expect(new URLSearchParams(window.location.search).get("connection")).toBe(
      "conn-slack-1"
    )
    expect(new URLSearchParams(window.location.search).get("source")).toBe(
      "cloud"
    )
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "open"
    )
  })

  it("falls back to the provider list when a cloud messaging chat id is missing after threads settle", () => {
    setTestFlags({ app_page_urls: true })
    setThreadsPending(true)
    reportScopedProviderLane("slack", {
      sessions: [sampleSlackSession],
      pending: false,
    })
    setLocationUrl(
      "/messages/slack/stale-cloud-999?connection=conn-slack-1&source=cloud&sidebar=open"
    )

    render(() => <ViewUrlSync />)
    flush()

    // Still waiting while threads.isPending() is true.
    expect(pendingMessagingRoute()?.conversationId).toBe("stale-cloud-999")

    // Once threads finish loading, stale cloud id falls back to the provider list.
    setThreadsPending(false)
    flush()

    expect(pendingMessagingRoute()).toBeNull()
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "slack" })
    expect(window.location.pathname).toBe("/messages/slack")
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "open"
    )
  })

  it("preserves /chat/:threadId when opening a non-messaging thread while a messaging sidebar drill is active", () => {
    setTestFlags({ app_page_urls: true })
    reportScopedProviderLane("slack", {
      sessions: [sampleSlackSession],
      pending: false,
    })
    setLocationUrl(
      "/messages/slack/sess-slack-1?connection=conn-slack-1&source=cloud&sidebar=open"
    )

    let surfaces!: ReturnType<typeof useSurfaceCoordinator>
    render(() => {
      surfaces = useSurfaceCoordinator()
      return <ViewUrlSync />
    })
    flush()
    expect(window.location.pathname).toBe("/messages/slack/sess-slack-1")

    // Opening a normal chat thread must not be overwritten back to /messages/slack.
    surfaces.openThread("regular-chat-7")
    flush()

    expect(threadId()).toBe("regular-chat-7")
    expect(window.location.pathname).toBe("/chat/regular-chat-7")
  })

  it("does not match an unscoped local row when a scoped connection does not match the resolved account", async () => {
    setTestFlags({ app_page_urls: true })
    const unscopedRow: LocalConversation = {
      id: "conv-unscoped",
      title: "Shared Channel",
      kind: "channel",
      latestMessageAt: "2026-12-05T15:00:00Z",
    }
    const bridge = {
      channelStatus: vi.fn(async () => ({
        connected: true,
        accounts: [
          { accountId: "acct-1", connected: true },
          { accountId: "acct-2", connected: true },
        ],
      })),
      channelConversations: vi.fn(async () => [unscopedRow]),
      onChannelEvent: vi.fn(() => () => {}),
    }
    Object.defineProperty(window, "dittoDesktop", {
      configurable: true,
      value: { channels: bridge },
    })
    setChannels({
      googlemessages: {
        status: {
          connected: true,
          accounts: [
            { accountId: "acct-1", connected: true },
            { accountId: "acct-2", connected: true },
          ],
        },
        rows: [unscopedRow],
        loading: false,
      },
    })

    setLocationUrl(
      "/messages/googlemessages/conv-unscoped?connection=acct-2&source=local&sidebar=open"
    )

    render(() => <ViewUrlSync />)
    flush()

    await waitFor(() => {
      expect(pendingMessagingRoute()).toBeNull()
    })

    expect(localSelection()).toBeNull()
    expect(window.location.pathname).toBe("/messages/googlemessages")
  })

  it("ignores /apps/:appId and /settings/apps/:appId hydration when FLAG_APP_PAGE_URLS is off", () => {
    setTestFlags({})
    setDesktopSidebarCollapsedState(false, { persist: false })
    setLocationUrl("/settings/apps/slack?connection=c1&sidebar=closed")

    render(() => <ViewUrlSync />)
    flush()

    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("apps")
    expect(appDetailRouteState()).toBeNull()
    expect(desktopSidebarCollapsedState()).toBe(false)
  })

  it("falls back to the messaging list view with no crash when a conversation id is unknown or stale", async () => {
    setTestFlags({ app_page_urls: true })
    installDesktopChannelBridge({
      service: "googlemessages",
      accountId: "acct-gm-1",
      rows: [sampleLocalConversation],
      delayMs: 5,
    })

    setLocationUrl(
      "/messages/googlemessages/stale-missing-999?connection=acct-gm-1&source=local&sidebar=open"
    )

    render(() => <ViewUrlSync />)
    flush()

    await waitFor(() => {
      expect(pendingMessagingRoute()).toBeNull()
    })

    expect(localSelection()).toBeNull()
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "googlemessages" })
    expect(window.location.pathname).toBe("/messages/googlemessages")
    expect(new URLSearchParams(window.location.search).get("sidebar")).toBe(
      "open"
    )
  })

  it("falls back cleanly with no crash when the messaging provider itself is unknown", () => {
    setTestFlags({ app_page_urls: true })
    setLocationUrl("/messages/unknown-provider/chat-404?sidebar=closed")

    render(() => <ViewUrlSync />)
    flush()

    expect(sidebarDrill()).toBeNull()
    expect(localSelection()).toBeNull()
    expect(pendingMessagingRoute()).toBeNull()
    expect(mainSurface()).toBe("chat")
    expect(window.location.pathname).toBe("/chat")
  })

  it("resets an unknown Discord connection filter and falls back to the list view", async () => {
    setTestFlags({ app_page_urls: true })
    installDesktopChannelBridge({
      service: "discord",
      accountId: "acct-discord-1",
      rows: [],
      delayMs: 5,
    })

    setLocationUrl(
      "/messages/discord/missing-channel?connection=stale-acct&source=local&sidebar=open"
    )

    render(() => <ViewUrlSync />)
    flush()

    await waitFor(() => {
      expect(pendingMessagingRoute()).toBeNull()
    })

    expect(discordAccountFilter()).toBe("all")
    expect(sidebarDrill()).toEqual({ kind: "app", provider: "discord" })
    expect(window.location.pathname).toBe("/messages/discord")
  })

  it("validates Discord account filters on list-view URL hydration when Discord status is already loaded", () => {
    setTestFlags({ app_page_urls: true })
    setChannels({
      discord: {
        status: {
          connected: true,
          accounts: [{ accountId: "acct-discord-1", connected: true }],
        },
        rows: [],
      },
    })

    // Stale connection on list view resets to "all".
    setLocationUrl("/messages/discord?connection=stale-acct&sidebar=open")
    const first = render(() => <ViewUrlSync />)
    flush()
    expect(discordAccountFilter()).toBe("all")
    first.unmount()

    // Valid connected account is preserved.
    delete window.__dittoInitialViewHydrated
    setLocationUrl("/messages/discord?connection=acct-discord-1&sidebar=open")
    const second = render(() => <ViewUrlSync />)
    flush()
    expect(discordAccountFilter()).toBe("acct-discord-1")
    second.unmount()

    // Bot filter is preserved.
    delete window.__dittoInitialViewHydrated
    setLocationUrl(
      `/messages/discord?connection=${encodeURIComponent(DISCORD_BOT_ACCOUNT_FILTER)}&sidebar=open`
    )
    render(() => <ViewUrlSync />)
    flush()
    expect(discordAccountFilter()).toBe(DISCORD_BOT_ACCOUNT_FILTER)
  })

  it("resets an unvalidated Discord account filter on cold web list routes with no desktop bridge", () => {
    setTestFlags({ app_page_urls: true })
    // No desktop bridge and no loaded Discord channel status.
    setLocationUrl("/messages/discord?connection=unvalidated-acct&sidebar=open")

    const first = render(() => <ViewUrlSync />)
    flush()
    expect(discordAccountFilter()).toBe("all")
    first.unmount()

    // Bot filter is still preserved on web list routes.
    delete window.__dittoInitialViewHydrated
    setLocationUrl(
      `/messages/discord?connection=${encodeURIComponent(DISCORD_BOT_ACCOUNT_FILTER)}&sidebar=open`
    )
    render(() => <ViewUrlSync />)
    flush()
    expect(discordAccountFilter()).toBe(DISCORD_BOT_ACCOUNT_FILTER)
  })

  it("restores a web cloud Discord conversation from the scoped provider lane when absent from global sessions", () => {
    setTestFlags({ app_page_urls: true })
    const cloudDiscordSession: Session = {
      id: "sess-discord-page2",
      type: "external",
      title: "#releases",
      status: "active",
      pinned: false,
      createdAt: "2026-12-05T14:00:00Z",
      updatedAt: "2026-12-05T15:00:00Z",
      metadata: {
        provider: "discord",
        connectionId: "conn-discord-1",
        threadId: "D98765",
      },
    }
    reportScopedProviderLane("discord", {
      sessions: [cloudDiscordSession],
      pending: false,
    })
    setLocationUrl(
      "/messages/discord/sess-discord-page2?connection=conn-discord-1&source=cloud&sidebar=open"
    )

    render(() => <ViewUrlSync />)
    flush()

    expect(threadId()).toBe("sess-discord-page2")
    expect(pendingMessagingRoute()).toBeNull()
    expect(window.location.pathname).toBe(
      "/messages/discord/sess-discord-page2"
    )
    expect(new URLSearchParams(window.location.search).get("source")).toBe(
      "cloud"
    )
  })

  it("keeps existing /chat/:id and /settings/apps?connect=... deep links working", () => {
    setTestFlags({ app_page_urls: true })
    setLocationUrl("/chat/research-main?graph=team-space")

    const first = render(() => <ViewUrlSync />)
    flush()
    expect(threadId()).toBe("research-main")
    expect(window.location.pathname).toBe("/chat/research-main")
    expect(new URLSearchParams(window.location.search).get("graph")).toBe(
      "team-space"
    )
    first.unmount()

    delete window.__dittoInitialViewHydrated
    setLocationUrl("/settings/apps?connect=notion&connectSource=composio")
    render(() => <ViewUrlSync />)
    flush()

    expect(mainSurface()).toBe("settings")
    expect(settingsSurfaceTab()).toBe("apps")
    expect(new URLSearchParams(window.location.search).get("connect")).toBe(
      "notion"
    )
    expect(
      new URLSearchParams(window.location.search).get("connectSource")
    ).toBe("composio")
  })
})

import { flush } from "solid-js"
const chatSectionsState = vi.hoisted(() => ({
  available: true,
  sections: [] as {
    id: string
    name: string
    position: number
    threadIds: string[]
  }[],
  created: 0,
}))
vi.mock("@/hooks/useChatSections", async () => {
  const { createSignal } = await import("solid-js")
  const [version, setVersion] = createSignal(0)
  const bump = () => setVersion((value) => value + 1)
  return {
    useChatSections: () => ({
      sections: () => (version(), [...chatSectionsState.sections]),
      available: () => chatSectionsState.available,
      sectionOf: (threadId: string) => (
        version(),
        chatSectionsState.sections.find((section) =>
          section.threadIds.includes(threadId)
        )
      ),
      create: async (name: string) => {
        const section = {
          id: `section-${++chatSectionsState.created}`,
          name,
          position: chatSectionsState.sections.length,
          threadIds: [],
        }
        chatSectionsState.sections.push(section)
        bump()
        return section
      },
      // Replace, never mutate: the real hook writes new objects through the
      // query cache, and the rail keys sections by identity.
      rename: async (id: string, name: string) => {
        chatSectionsState.sections = chatSectionsState.sections.map((section) =>
          section.id === id ? { ...section, name } : section
        )
        bump()
      },
      remove: async (id: string) => {
        chatSectionsState.sections = chatSectionsState.sections.filter(
          (section) => section.id !== id
        )
        bump()
      },
      file: async (id: string, threadId: string) => {
        for (const section of chatSectionsState.sections)
          section.threadIds = section.threadIds.filter((t) => t !== threadId)
        chatSectionsState.sections
          .find((section) => section.id === id)
          ?.threadIds.push(threadId)
        bump()
      },
      unfile: async (threadId: string) => {
        for (const section of chatSectionsState.sections)
          section.threadIds = section.threadIds.filter((t) => t !== threadId)
        bump()
      },
    }),
  }
})
vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({ isThreadStreaming: () => false }),
}))
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createEffect, createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Session } from "@/api/sessions"
import type { ChatAgent } from "@/api/chatAgents"
import type { SettingsSurfaceTab } from "@/hooks/useHomeScreen"
import { FLAG_APPS, FLAG_NOTIFICATIONS } from "@/api/features"
import V2StudioSidebar from "./V2StudioSidebar"
vi.mock("@/components/v2/V2RemoteSessions", () => ({
  default: (props: { onThreadIds?: (ids: string[]) => void }) => {
    createEffect(
      () => mocks.liveRemoteIds,
      (ids) => {
        props.onThreadIds?.(ids)
      }
    )
    return null
  },
}))
import {
  clearPendingAgentThread,
  pendingAgentThread,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  clearThreadTitlePending,
  markThreadTitlePending,
} from "@/hooks/useThreadTitlePending"
import {
  activeTemporaryChatID,
  createTemporaryChat,
  resetTemporaryChatsForTests,
  setActiveTemporaryChatID,
  temporaryChats,
} from "@/lib/temporaryChats"

// The Workflows item's suggestion count has its own tests; it reads the
// account's suggestions, which this suite does not set up.
vi.mock("@/components/workflows/WorkflowsNavCount", () => ({
  SettingsNavCount: () => null,
}))

vi.mock("@/components/appearance-provider", () => ({
  useAppearance: () => ({
    appearance: () => ({ theme: "tide-dark" }),
    effectiveTheme: () => "dark",
    setAppearance: vi.fn(),
  }),
}))
vi.mock("./V2FilesDirectory", () => ({
  useV2FilesDirectory: () => ({ selectCategory: vi.fn() }),
}))
vi.mock("./V2ChatContactsSidebar", () => ({
  default: () => (
    <nav aria-label="Dittos and chats">
      <button>Main Ditto</button>
      <button>Research agent</button>
    </nav>
  ),
}))
vi.mock("./V2AgentRowMenu", () => ({
  default: (props: { agentName: string }) => (
    <button aria-label={`Ditto actions for ${props.agentName}`}>Actions</button>
  ),
}))
vi.mock("@/hooks/useModal", () => ({
  ModalId: { newThread: 10 },
  useModal: () => ({
    createOpenHandler: mocks.createOpenHandler,
    getModalState: () => undefined,
  }),
}))
vi.mock("./V2FilesSurface", () => ({
  V2FilesSidebarDirectory: () => <nav aria-label="File folders" />,
}))
const codeView = vi.hoisted(() => ({ value: "tasks" as "tasks" | "code" }))
vi.mock("@/components/code/V2CodeSidebarPanel", () => ({
  V2CodeSidebarPanel: () => <nav aria-label="Code tasks">code tasks</nav>,
}))
const mocks = vi.hoisted(() => ({
  liveRemoteIds: [] as string[],
  openPrimary: vi.fn(),
  createOpenHandler: vi.fn(),
  openEditor: vi.fn(),
  setEditingSession: vi.fn(),
  openThread: vi.fn(),
  openMainAgent: vi.fn(),
  openSettings: vi.fn(),
  openNewChat: vi.fn(),
  mainDraftWritesMain: (() => false) as () => boolean,
  openChatDirectory: vi.fn(),
  openArchive: vi.fn(),
  returnFromSettings: vi.fn(),
  openTemporaryChats: vi.fn(),
  showAllChats: vi.fn(),
  search: vi.fn(),
  refetchThreads: vi.fn(),
  scopedCalls: [] as string[],
  scopedRows: {} as Record<string, Session[]>,
  scopedHasMore: new Set<string>(),
  fetchScoped: vi.fn(),
  avatarPaths: [] as string[],
  avatarUrls: new WeakMap<Blob, string>(),
  agents: [] as ChatAgent[],
  rows: (() => []) as () => Session[],
  surface: "chat",
  readSurface: undefined as (() => string) | undefined,
  readTab: () => "general" as SettingsSurfaceTab,
  featureVersion: (): number => 0,
  featureFlags: {} as Record<string, boolean>,
  cachedFeatures: vi.fn(),
  devVisible: false,
  pending: false,
  error: false,
  counts: (() => null) as () => null | {
    total: number
    pinnedTotal: number
    unreadTotal: number
    unreadMessages: number
    agentsTotal: number
    providers: { provider: string; total: number }[]
  },
}))
vi.mock("@/api/connectors", () => ({
  fetchConnectorAvatar: (path: string | ((uid: string) => string)) => {
    const url = typeof path === "string" ? path : path("viewer")
    mocks.avatarPaths.push(url)
    const blob = new Blob(["photo"], { type: "image/png" })
    mocks.avatarUrls.set(
      blob,
      url.includes("user:42") ? "blob:telegram-dm" : "blob:telegram-group"
    )
    return Promise.resolve({ ok: blob })
  },
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  agentTasksView: () => codeView.value,
  mainSurface: () => mocks.readSurface?.() ?? mocks.surface,
  settingsSurfaceTab: () => mocks.readTab(),
  returnFromSettings: mocks.returnFromSettings,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "sidebar-user" }) }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => mocks.featureFlags[key] === true,
  useFeatures: () => ({
    get dataUpdatedAt() {
      return mocks.featureVersion()
    },
    get data() {
      throw new Error("Settings navigation must use the feature cache")
    },
  }),
}))
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  useQueryClient: () => ({ getQueryData: mocks.cachedFeatures }),
}))
vi.mock("@/lib/apiBase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/apiBase")>()),
  isDevSettingsTabVisible: () => mocks.devVisible,
}))
vi.mock("@/hooks/activeGraphParam", () => ({ activeGraphAlias: () => "main" }))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => undefined,
}))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  useChatAgentDirectory: () => ({
    agents: () => mocks.agents,
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () => false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => mocks,
}))
vi.mock("@/hooks/useV2ChatsSidebarPrefs", () => ({
  showAllV2Chats: mocks.showAllChats,
}))
vi.mock("@/hooks/useAppScopedThreads", () => ({
  useAppScopedThreads: (options: {
    provider: () => string
    agentId?: () => string
    enabled?: () => boolean
  }) => ({
    sessions: () => {
      if (!options.enabled?.()) return []
      const scope = options.agentId?.() || options.provider()
      mocks.scopedCalls.push(scope)
      return mocks.scopedRows[scope] ?? []
    },
    isPending: () => false,
    isFetching: () => false,
    isError: () => false,
    hasNextPage: () =>
      mocks.scopedHasMore.has(options.agentId?.() || options.provider()),
    fetchNextPage: () =>
      mocks.fetchScoped(options.agentId?.() || options.provider()),
    refetch: vi.fn(),
    isSearchPending: () => false,
  }),
}))
vi.mock("./V2ShellNavigationContext", () => ({
  useV2ShellNavigation: () => ({ openQuickSearch: mocks.search }),
}))
vi.mock("./V2ProfileMenu", () => ({
  useV2ProfileIdentity: () => ({
    name: () => "Rowan Ellis",
    detail: () => "@rowan",
    initials: () => "RE",
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    sessions: () => mocks.rows(),
    setEditingSession: mocks.setEditingSession,
    sidebarAgents: () => mocks.agents,
    sidebarCounts: () => mocks.counts(),
    activeThreadId: () => "pinned",
    isThreadUnread: (row: Session) => row.id === "connected" || !!row.unread,
    isPending: () => mocks.pending,
    isError: () => mocks.error,
    refetchThreads: mocks.refetchThreads,
    hasNextPage: () => false,
    hasPinnedNextPage: () => false,
    isFetchingNextPage: () => false,
    isFetchingPinnedNextPage: () => false,
  }),
}))
vi.mock("@/hooks/useTemporaryChatsStore", () => ({
  useTemporaryChatsStore: () => {},
}))
vi.mock("./V2ThreadRowMenu", () => ({
  default: (props: { session: Session }) => (
    <button aria-label={`Chat actions for ${props.session.title}`}>
      Actions
    </button>
  ),
}))

const session = (id: string, extra: Partial<Session> = {}): Session => ({
  id,
  type: "chat",
  title: id,
  status: "active",
  pinned: false,
  metadata: null,
  createdAt: "2026-09-21T12:00:00Z",
  updatedAt: "2026-09-21T12:00:00Z",
  ...extra,
})
beforeEach(() => {
  mocks.liveRemoteIds = []
  clearPendingAgentThread()
  flush()
  codeView.value = "tasks"
  localStorage.removeItem("ditto.v2.studioRail")
  chatSectionsState.available = true
  chatSectionsState.sections = []
  chatSectionsState.created = 0
  vi.clearAllMocks()
  mocks.createOpenHandler.mockReturnValue(mocks.openEditor)
  mocks.openSettings.mockReset()
  clearThreadTitlePending()
  flush()
  mocks.surface = "chat"
  mocks.mainDraftWritesMain = () => false
  mocks.readSurface = undefined
  mocks.readTab = () => "general"
  mocks.featureVersion = () => 0
  mocks.featureFlags = {}
  mocks.cachedFeatures.mockImplementation(() => ({
    features: mocks.featureFlags,
  }))
  mocks.devVisible = false
  resetTemporaryChatsForTests()
  flush()
  mocks.pending = false
  mocks.error = false
  mocks.counts = () => null
  mocks.scopedCalls = []
  mocks.scopedRows = {}
  mocks.scopedHasMore = new Set()
  mocks.fetchScoped.mockReset()
  mocks.avatarPaths = []
  mocks.agents = []
  mocks.rows = () => [
    session("pinned", { pinned: true }),
    session("recent"),
    session("connected", { type: "external", metadata: { provider: "slack" } }),
    session("archived", { status: "archived" }),
  ]
})
afterEach(() => {
  cleanup()
  resetTemporaryChatsForTests()
  flush()
})

describe("Studio sidebar live navigation", () => {
  it("shows one italic draft under its owner and replaces it with the saved thread", async () => {
    const [surface, setSurface] = createSignal("new-chat")
    const [rows, setRows] = createSignal<Session[]>([])
    mocks.rows = rows
    mocks.readSurface = surface
    mocks.agents = [
      {
        id: "research",
        name: "Research",
        kind: "chat",
        mainThreadId: "research-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    const navigate = vi.fn()
    render(() => <V2StudioSidebar onNavigate={navigate} />)
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    const owner = screen.getByRole("region", { name: "Research threads" })
    const draft = within(owner).getByRole("button", { name: "New thread" })
    expect(draft).toBeVisible()
    expect(draft).toHaveAttribute("aria-current", "page")
    expect(draft.querySelector("em")).toHaveTextContent("New thread")
    await fireEvent.click(
      within(owner).getByRole("button", { name: "Collapse Research threads" })
    )
    flush()
    expect(draft).not.toBeVisible()
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    flush()
    expect(draft).toBeVisible()
    await fireEvent.click(draft)
    flush()
    expect(navigate).toHaveBeenCalledOnce()
    expect(mocks.openNewChat).not.toHaveBeenCalled()
    clearPendingAgentThread()
    flush()
    setRows([
      session("saved", {
        title: "Research plan",
        agentId: "research",
        threadKind: "normal",
      }),
    ])
    flush()
    setSurface("chat")
    flush()
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull()
    expect(
      within(owner).getByRole("button", { name: "Research plan" })
    ).toBeVisible()
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    flush()
    setSurface("new-chat")
    flush()
    expect(screen.getAllByRole("button", { name: "New thread" })).toHaveLength(
      1
    )
    clearPendingAgentThread()
    flush()
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull()
  })
  it("shows a draft that writes an unused Main as its selected Main chat, not a second row", () => {
    mocks.readSurface = () => "new-chat"
    mocks.rows = () => []
    // The coordinator decides; the sidebar only renders its answer.
    mocks.mainDraftWritesMain = () => pendingAgentThread()?.main === true
    startNewAgentThread({
      agentId: "main",
      agentName: "Main Ditto",
      main: true,
    })
    flush()
    render(() => <V2StudioSidebar />)
    const main = screen.getByRole("region", { name: "Main Ditto threads" })
    const mainChat = within(main).getByRole("button", { name: "Main chat" })
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull()
    expect(document.querySelector("[data-pending-agent-thread]")).toBeNull()
    expect(within(main).getAllByRole("button", { name: "Main chat" })).toEqual([
      mainChat,
    ])
    expect(mainChat).toHaveAttribute("aria-current", "page")
    expect(mainChat.closest(".v2-studio-recent-row")).toHaveClass("is-selected")

    // An explicit New Thread on Main Ditto is still a child draft beside it.
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    flush()
    expect(
      within(main).getByRole("button", { name: "New thread" })
    ).toHaveAttribute("aria-current", "page")
    expect(mainChat).not.toHaveAttribute("aria-current")

    clearPendingAgentThread()
    flush()
    expect(screen.queryByRole("button", { name: "New thread" })).toBeNull()
    expect(mainChat).not.toHaveAttribute("aria-current")
  })
  it("keeps Ditto creation available before the first saved chat", () => {
    mocks.rows = () => []
    render(() => <V2StudioSidebar />)
    expect(
      within(screen.getByRole("region", { name: "Ditto" })).getByRole(
        "button",
        { name: "Ditto options" }
      )
    ).toBeVisible()
  })
  it.each([false, true])(
    "opens Ditto creation from its group menu (mobile=%s)",
    async (mobile) => {
      const navigate = vi.fn()
      render(() => <V2StudioSidebar mobile={mobile} onNavigate={navigate} />)
      const group = screen.getByRole("region", { name: "Ditto" })
      const trigger = within(group).getByRole("button", {
        name: "Ditto options",
      })
      await fireEvent.keyDown(trigger, { key: "ArrowDown" })
      flush()
      await fireEvent.keyDown(
        await screen.findByRole("menuitem", { name: "New Ditto" }),
        { key: "Enter" }
      )
      flush()
      expect(mocks.setEditingSession).toHaveBeenCalledWith(null)
      expect(mocks.createOpenHandler).toHaveBeenCalledWith(
        10,
        undefined,
        "agent"
      )
      expect(mocks.openEditor).toHaveBeenCalledOnce()
      expect(navigate).toHaveBeenCalledOnce()
    }
  )

  it("groups real sessions and routes every chat to its actual ID", async () => {
    const navigate = vi.fn()
    render(() => <V2StudioSidebar onNavigate={navigate} />)
    expect(
      within(screen.getByRole("region", { name: "Pinned" })).getByRole(
        "button",
        { name: "pinned" }
      )
    ).toHaveAttribute("aria-current", "page")
    expect(screen.queryByRole("button", { name: "Recent" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Apps" })).toBeNull()
    const ditto = screen.getByRole("region", { name: "Ditto" })
    const slack = screen.getByRole("region", { name: "Slack" })
    expect(
      within(ditto).getByRole("button", { name: "Expand Ditto chats" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(
      within(slack).getByRole("button", { name: "Expand Slack chats" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(within(ditto).queryByRole("button", { name: "recent" })).toBeNull()
    await fireEvent.click(
      within(slack).getByRole("button", { name: "Expand Slack chats" })
    )
    flush()
    const connected = within(slack).getByRole("button", {
      name: /connected on slack, unread$/,
    })
    expect(connected).toHaveTextContent("Unread")
    expect(screen.queryByRole("button", { name: "archived" })).toBeNull()
    await fireEvent.click(connected)
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("connected")
    expect(navigate).toHaveBeenCalledOnce()
  })
  it("keeps Ditto Code tasks, their endpoint and their MCP connection out of Chats", async () => {
    mocks.rows = () => [
      session("recent"),
      session("external:inference-c0de7a5k0001", {
        type: "external",
        title: "Add a smoke test",
        metadata: {
          provider: "inference",
          kind: "inference_endpoint",
          codeTask: { jobId: "job-1" },
          inference: { slug: "ditto-code", systemKind: "ditto-code" },
        },
      }),
      session("external:inference-a37971895799", {
        type: "external",
        title: "inference:ditto-code",
        metadata: {
          provider: "inference",
          source: "inference:ditto-code",
          inference: { slug: "ditto-code", systemKind: "ditto-code" },
        },
      }),
      session("external:ditto-code-d0639fde", {
        type: "external",
        title: "ditto-code",
        metadata: {
          source: "ditto-code",
          inference: { systemKind: "ditto-code" },
        },
      }),
    ]
    render(() => <V2StudioSidebar />)
    // The app grouping has no Router group made only of code tasks.
    expect(screen.queryByRole("region", { name: "Inference" })).toBeNull()
    await fireEvent.click(
      within(screen.getByRole("region", { name: "Ditto" })).getByRole(
        "button",
        { name: "Expand Ditto chats" }
      )
    )
    flush()
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    await press(screen.getByRole("button", { name: "Chat navigation options" }))
    await press(
      await screen.findByRole("menuitem", { name: /Organize sidebar/ })
    )
    await press(await screen.findByRole("menuitemradio", { name: "One list" }))
    const recents = screen.getByRole("region", { name: "Recents" })
    expect(
      within(recents).getByRole("button", { name: "recent" })
    ).toBeVisible()
    for (const name of [/Add a smoke test/, /ditto-code/]) {
      expect(screen.queryByRole("button", { name })).toBeNull()
    }
  })
  it("shows app groups collapsed by default and expands each independently", async () => {
    mocks.rows = () => [
      session("pinned", { pinned: true }),
      session("recent"),
      session("mcp-recent", { threadKind: "mcp_session" }),
      session("mcp-pinned", { threadKind: "mcp_session", pinned: true }),
      session("slack-one", {
        type: "external",
        metadata: { provider: "slack" },
      }),
      session("slack-two", {
        type: "external",
        metadata: { provider: "slack" },
      }),
      session("telegram", {
        type: "external",
        metadata: { provider: "telegram" },
      }),
    ]
    render(() => <V2StudioSidebar />)

    expect(screen.queryByRole("button", { name: "Recent" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Apps" })).toBeNull()
    const ditto = screen.getByRole("region", { name: "Ditto" })
    const slack = screen.getByRole("region", { name: "Slack" })
    const telegram = screen.getByRole("region", { name: "Telegram" })
    expect(
      within(ditto).getByRole("button", { name: "Expand Ditto chats" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(
      within(slack).getByRole("button", { name: "Expand Slack chats" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(
      within(telegram).getByRole("button", { name: "Expand Telegram chats" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("region", { name: "Pinned" })).toBeVisible()
    expect(
      within(screen.getByRole("region", { name: "Pinned" })).getByRole(
        "button",
        { name: "mcp-pinned" }
      )
    ).toBeVisible()
    expect(
      within(slack).queryByRole("button", { name: "slack-one on slack" })
    ).toBeNull()
    expect(
      within(telegram).queryByRole("button", { name: /telegram on telegram/ })
    ).toBeNull()
    await fireEvent.click(
      within(slack).getByRole("button", { name: "Expand Slack chats" })
    )
    flush()
    expect(
      within(slack).getByRole("button", { name: "slack-one on slack" })
    ).toBeVisible()
    expect(
      within(telegram).queryByRole("button", { name: /telegram on telegram/ })
    ).toBeNull()

    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    await press(screen.getByRole("button", { name: "Chat navigation options" }))
    await press(
      await screen.findByRole("menuitem", { name: /Organize sidebar/ })
    )
    await press(await screen.findByRole("menuitemradio", { name: "One list" }))
    // One list is ONE list: Ditto chats and connected conversations share
    // the Recents section, and the app groups are gone.
    const recents = screen.getByRole("region", { name: "Recents" })
    expect(recents).toBeVisible()
    expect(
      within(recents).getByRole("button", { name: "recent" })
    ).toBeVisible()
    expect(
      within(recents).getByRole("button", { name: "slack-one on slack" })
    ).toBeVisible()
    expect(
      within(recents).getByRole("button", { name: "mcp-recent" })
    ).toBeVisible()
    expect(screen.queryByRole("region", { name: "Slack" })).toBeNull()
    expect(localStorage.getItem("ditto.v2.studioRail")).toContain(
      '"view":"recent"'
    )
  })
  it("keeps the organize menu beside New chat, whether or not chats are pinned", async () => {
    // Desktop panel: like Code's New task row, the menu is always visible in
    // the New chat row rather than on a hover-only section header.
    const toolbar = () =>
      document.querySelector<HTMLElement>(".v2-studio-panel-toolbar")!
    render(() => <V2StudioSidebar />)
    expect(
      within(toolbar()).getByRole("button", { name: "New chat" })
    ).toBeInTheDocument()
    expect(
      within(toolbar()).getByRole("button", {
        name: "Chat navigation options",
      })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: "Chat navigation options" })
    ).toHaveLength(1)
    const pinned = screen.getByRole("region", { name: "Pinned" })
    expect(
      within(pinned).queryByRole("button", { name: "Chat navigation options" })
    ).toBeNull()
    cleanup()

    mocks.rows = () => [session("recent")]
    render(() => <V2StudioSidebar />)
    expect(screen.queryByRole("region", { name: "Pinned" })).toBeNull()
    expect(
      within(toolbar()).getByRole("button", {
        name: "Chat navigation options",
      })
    ).toBeInTheDocument()
    expect(
      screen.getAllByRole("button", { name: "Chat navigation options" })
    ).toHaveLength(1)
  })
  it("keeps the organize menu on the chats section in the phone drawer", () => {
    render(() => <V2StudioSidebar mobile />)
    const chats = within(
      document.querySelector<HTMLElement>(".v2-studio-sidebar-scroll")!
    ).getByRole("region", { name: "Chats" })
    expect(
      within(chats).getByRole("button", { name: "Chat navigation options" })
    ).toBeInTheDocument()
  })
  it("folds a section and remembers it across a remount", async () => {
    render(() => <V2StudioSidebar />)
    const toggle = screen.getByRole("button", { name: "Collapse Pinned" })
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    await fireEvent.click(toggle)
    flush()
    expect(
      screen.getByRole("button", { name: "Expand Pinned" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByRole("button", { name: "pinned" })).toBeNull()
    cleanup()

    render(() => <V2StudioSidebar />)
    expect(
      screen.getByRole("button", { name: "Expand Pinned" })
    ).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByRole("button", { name: "Collapse Chats" })
    ).toHaveAttribute("aria-expanded", "true")
  })
  it("creates a section from the organize menu and names it in place", async () => {
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    render(() => <V2StudioSidebar />)
    await press(screen.getByRole("button", { name: "Chat navigation options" }))
    await press(await screen.findByRole("menuitem", { name: "New section" }))
    const field = await screen.findByRole("textbox", { name: "Section name" })
    expect(field).toHaveValue("New section")
    await fireEvent.input(field, { target: { value: "Launch week" } })
    flush()
    await fireEvent.keyDown(field, { key: "Enter" })
    flush()
    await waitFor(() =>
      expect(screen.getByRole("region", { name: "Launch week" })).toBeVisible()
    )
    expect(chatSectionsState.sections[0]?.name).toBe("Launch week")
    // Sections sit between Pinned and the chats list.
    const order = Array.from(
      document.querySelectorAll("[data-section-id]")
    ).map((node) => node.getAttribute("data-section-id"))
    expect(order).toEqual(["pinned", "custom:section-1", "chats"])
  })
  it("shows a filed chat only in its section", async () => {
    chatSectionsState.sections = [
      { id: "work", name: "Work", position: 0, threadIds: ["recent"] },
    ]
    localStorage.setItem(
      "ditto.v2.studioRail",
      JSON.stringify({
        view: "recent",
        sort: "updated",
        collapsedSections: [],
      })
    )
    render(() => <V2StudioSidebar />)
    const work = screen.getByRole("region", { name: "Work" })
    expect(within(work).getByRole("button", { name: "recent" })).toBeVisible()
    expect(
      within(screen.getByRole("region", { name: "Recents" })).queryByRole(
        "button",
        { name: "recent" }
      )
    ).toBeNull()
  })
  it("offers no sections on a backend without them", async () => {
    chatSectionsState.available = false
    const press = async (element: Element) => {
      await fireEvent.pointerDown(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(element, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(element)
      flush()
    }
    render(() => <V2StudioSidebar />)
    await press(screen.getByRole("button", { name: "Chat navigation options" }))
    await screen.findByRole("menuitem", { name: /Organize sidebar/ })
    expect(screen.queryByRole("menuitem", { name: "New section" })).toBeNull()
  })
  it("keeps Slack rows in message order when opening a chat refreshes its shell", async () => {
    const channel = session("slack-channel", {
      title: "#team",
      type: "external",
      metadata: { provider: "slack" },
      updatedAt: "2026-09-21T12:00:00Z",
      lastActivityAt: "2026-09-21T12:00:00Z",
    })
    const dm = session("slack-dm", {
      title: "Coworker",
      type: "external",
      metadata: { provider: "slack" },
      updatedAt: "2026-09-21T11:00:00Z",
      lastActivityAt: "2026-09-21T11:00:00Z",
      unread: true,
    })
    const [rows, setRows] = createSignal([channel, dm])
    mocks.rows = rows
    render(() => <V2StudioSidebar />)
    const slack = screen.getByRole("region", { name: "Slack" })
    await fireEvent.click(
      within(slack).getByRole("button", { name: "Expand Slack chats" })
    )
    flush()
    const order = () =>
      [...slack.querySelectorAll("[data-chat-thread-id]")].map((element) =>
        element.getAttribute("data-chat-thread-id")
      )
    expect(order()).toEqual(["slack-channel", "slack-dm"])
    await fireEvent.click(
      within(slack).getByRole("button", { name: "Coworker on slack, unread" })
    )
    flush()
    expect(mocks.openThread).toHaveBeenCalledWith("slack-dm")

    setRows([channel, { ...dm, unread: false }])
    flush()
    expect(
      within(slack).getByRole("button", { name: "Coworker on slack" })
    ).toBeVisible()
    await fireEvent.click(
      within(slack).getByRole("button", { name: "#team on slack" })
    )
    flush()

    setRows([
      { ...dm, unread: false, updatedAt: "2026-09-21T13:00:00Z" },
      channel,
    ])
    flush()
    expect(order()).toEqual(["slack-channel", "slack-dm"])
    await fireEvent.click(
      within(slack).getByRole("button", { name: "Coworker on slack" })
    )
    flush()
    expect(mocks.openThread).toHaveBeenLastCalledWith("slack-dm")
    expect(
      within(slack).queryByRole("button", {
        name: "Coworker on slack, unread",
      })
    ).toBeNull()

    setRows([{ ...dm, lastActivityAt: "2026-09-21T14:00:00Z" }, channel])
    flush()
    expect(order()).toEqual(["slack-dm", "slack-channel"])
  })
  it("sorts an agent's child chats by message activity instead of shell updates", async () => {
    mocks.agents = [
      {
        id: "research",
        kind: "chat",
        name: "Research",
        mainThreadId: "research-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 3,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    mocks.rows = () => [
      session("research-main", {
        title: "Research main",
        agentId: "research",
        threadKind: "main",
      }),
      session("research-active", {
        title: "Active child",
        agentId: "research",
        threadKind: "normal",
        updatedAt: "2026-09-21T11:00:00Z",
        lastActivityAt: "2026-09-21T14:00:00Z",
      }),
      session("research-renamed", {
        title: "Renamed child",
        agentId: "research",
        threadKind: "normal",
        updatedAt: "2026-09-21T15:00:00Z",
        lastActivityAt: "2026-09-21T12:00:00Z",
      }),
    ]
    render(() => <V2StudioSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    )
    flush()
    const research = screen.getByRole("region", { name: "Research threads" })
    await fireEvent.click(
      within(research).getByRole("button", { name: "Expand Research threads" })
    )
    flush()

    expect(
      [...research.querySelectorAll("[data-chat-thread-id]")].map((row) =>
        row.getAttribute("data-chat-thread-id")
      )
    ).toEqual(["research-main", "research-active", "research-renamed"])
  })
  it("shows Telegram DM and group photos only after expanding their app", async () => {
    const nativeUrl = URL
    // Fetch completion order is independent of row order.
    const createObjectURL = vi.fn(
      (blob: Blob) => mocks.avatarUrls.get(blob) ?? "blob:unknown"
    )
    const revokeObjectURL = vi.fn()
    vi.stubGlobal(
      "URL",
      class extends nativeUrl {
        static createObjectURL = createObjectURL
        static revokeObjectURL = revokeObjectURL
      }
    )
    try {
      mocks.rows = () => [
        session("telegram-dm", {
          title: "Alex",
          type: "external",
          metadata: {
            provider: "telegram",
            threadId: "user:42",
          },
        }),
        session("telegram-group", {
          title: "Project group",
          type: "external",
          metadata: {
            provider: "telegram",
            threadId: "chat:84",
          },
        }),
      ]
      render(() => <V2StudioSidebar />)
      expect(mocks.avatarPaths).toEqual([])

      const telegram = screen.getByRole("region", { name: "Telegram" })
      await fireEvent.click(
        within(telegram).getByRole("button", { name: "Expand Telegram chats" })
      )
      flush()
      await waitFor(() =>
        expect(mocks.avatarPaths).toEqual([
          "/api/v5/users/sidebar-user/connectors/telegram/avatars/user:42?cache=avatar-v2",
          "/api/v5/users/sidebar-user/connectors/telegram/avatars/chat:84?cache=avatar-v2",
        ])
      )
      await waitFor(() => {
        expect(
          within(telegram)
            .getByRole("button", { name: "Alex on telegram" })
            .querySelector("img")
        ).toHaveAttribute("src", "blob:telegram-dm")
        expect(
          within(telegram)
            .getByRole("button", { name: "Project group on telegram" })
            .querySelector("img")
        ).toHaveAttribute("src", "blob:telegram-group")
      })

      await fireEvent.click(
        within(telegram).getByRole("button", {
          name: "Collapse Telegram chats",
        })
      )
      flush()
      await fireEvent.click(
        within(telegram).getByRole("button", {
          name: "Expand Telegram chats",
        })
      )
      flush()
      expect(mocks.avatarPaths).toHaveLength(2)
      expect(revokeObjectURL).not.toHaveBeenCalled()
      expect(
        within(telegram)
          .getByRole("button", { name: "Alex on telegram" })
          .querySelector("img")
      ).toHaveAttribute("src", "blob:telegram-dm")
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("shows WhatsApp DM and group photos in their app rows", async () => {
    const nativeUrl = URL
    const createObjectURL = vi
      .fn()
      .mockReturnValueOnce("blob:whatsapp-dm")
      .mockReturnValueOnce("blob:whatsapp-group")
    vi.stubGlobal(
      "URL",
      class extends nativeUrl {
        static createObjectURL = createObjectURL
        static revokeObjectURL = vi.fn()
      }
    )
    try {
      mocks.rows = () => [
        session("whatsapp-dm", {
          title: "Alex",
          type: "external",
          metadata: {
            provider: "whatsapp",
            threadId: "15551234567@s.whatsapp.net",
            threadKind: "dm",
          },
        }),
        session("whatsapp-group", {
          title: "Project group",
          type: "external",
          metadata: {
            provider: "whatsapp",
            threadId: "123456789@g.us",
            threadKind: "group",
          },
        }),
      ]
      render(() => <V2StudioSidebar />)
      expect(mocks.avatarPaths).toEqual([])

      const whatsapp = screen.getByRole("region", { name: "WhatsApp" })
      await fireEvent.click(
        within(whatsapp).getByRole("button", {
          name: "Expand WhatsApp chats",
        })
      )
      flush()
      await waitFor(() =>
        expect(mocks.avatarPaths).toEqual([
          "/api/v5/users/viewer/connectors/whatsapp/avatars/15551234567%40s.whatsapp.net",
          "/api/v5/users/viewer/connectors/whatsapp/avatars/123456789%40g.us",
        ])
      )
      await waitFor(() => {
        expect(
          within(whatsapp)
            .getByRole("button", { name: "Alex on whatsapp" })
            .querySelector("img")
        ).toHaveAttribute("src", "blob:whatsapp-dm")
      })
      expect(
        within(whatsapp)
          .getByRole("button", { name: "Project group on whatsapp" })
          .querySelector("img")
      ).toHaveAttribute("src", "blob:whatsapp-group")
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it("loads chats for apps beyond the recent page when they are expanded", async () => {
    mocks.rows = () => [session("recent")]
    mocks.scopedRows = {
      slack: [
        session("cold-slack", {
          title: "Cold Slack conversation",
          type: "external",
          metadata: { provider: "slack" },
        }),
      ],
      ditto: [session("cold-ditto", { title: "Older Ditto chat" })],
    }
    const [counts, setCounts] =
      createSignal<ReturnType<typeof mocks.counts>>(null)
    mocks.counts = counts
    render(() => <V2StudioSidebar />)

    expect(screen.queryByRole("region", { name: "Slack" })).toBeNull()

    setCounts({
      total: 87,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 0,
      providers: [
        { provider: "ditto", total: 67 },
        { provider: "inference", total: 4 },
        { provider: "slack", total: 14 },
        { provider: "google_messages", total: 2 },
      ],
    })
    flush()

    const dittoToggle = within(
      screen.getByRole("region", { name: "Ditto" })
    ).getByRole("button", { name: "Expand Ditto chats" })
    const slackToggle = within(
      screen.getByRole("region", { name: "Slack" })
    ).getByRole("button", { name: "Expand Slack chats" })
    const messagesToggle = within(
      screen.getByRole("region", { name: "Google Messages" })
    ).getByRole("button", { name: "Expand Google Messages chats" })
    expect(dittoToggle).not.toHaveTextContent("67")
    expect(slackToggle).not.toHaveTextContent("14")
    expect(messagesToggle).not.toHaveTextContent("2")
    for (const toggle of [dittoToggle, slackToggle, messagesToggle]) {
      expect(toggle.querySelector(".v2-studio-group-title")).toBeVisible()
      expect(
        toggle.querySelector('.v2-icon[data-v2-icon="down"]')
      ).toBeVisible()
    }
    expect(screen.queryByRole("region", { name: "Inference" })).toBeNull()

    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Slack chats" })
    )
    flush()
    expect(
      screen.getByRole("button", {
        name: "Cold Slack conversation on slack",
      })
    ).toBeVisible()
    expect(mocks.scopedCalls).toContain("slack")

    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    )
    flush()
    expect(
      screen.getByRole("button", { name: "Older Ditto chat" })
    ).toBeVisible()
    expect(mocks.scopedCalls).toContain("ditto")
  })
  it("exposes a reachable GroupMe catalog pager and displays its next page", async () => {
    mocks.counts = () => ({
      total: 131,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 131,
      providers: [{ provider: "groupme", total: 131 }],
    })
    const makeRows = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        session(`groupme-${i}`, {
          title: `Synthetic group ${i + 1}`,
          type: "external",
          metadata: { provider: "groupme" },
        })
      )
    const [rows, setRows] = createSignal(makeRows(30))
    mocks.rows = () => makeRows(30)
    Object.defineProperty(mocks.scopedRows, "groupme", { get: rows })
    mocks.scopedHasMore.add("groupme")
    mocks.fetchScoped.mockImplementation(() => setRows(makeRows(60)))
    render(() => <V2StudioSidebar />)
    fireEvent.click(
      screen.getByRole("button", { name: "Expand GroupMe chats" })
    )
    flush()
    const group = screen.getByRole("region", { name: "GroupMe" })
    const pager = within(group).getByRole("button", {
      name: "Load older GroupMe chats",
    })
    expect(pager.closest(".sr-only")).toBeNull()
    fireEvent.click(pager)
    flush()
    expect(mocks.fetchScoped).toHaveBeenCalledExactlyOnceWith("groupme")
    await waitFor(() =>
      expect(
        within(group).getByRole("button", {
          name: "Synthetic group 60 on groupme",
        })
      ).toBeVisible()
    )
  })
  it("keeps cold GroupMe catalogs discoverable without loading them before expansion", () => {
    mocks.rows = () => [session("recent-ditto")]
    mocks.counts = () => ({
      total: 132,
      pinnedTotal: 0,
      unreadTotal: 0,
      unreadMessages: 0,
      agentsTotal: 131,
      providers: [{ provider: "groupme", total: 131 }],
    })
    mocks.scopedRows.groupme = [
      session("cold-groupme", {
        title: "Synthetic cold group",
        type: "external",
        metadata: { provider: "groupme" },
      }),
    ]
    render(() => <V2StudioSidebar />)
    const group = screen.getByRole("region", { name: "GroupMe" })
    expect(mocks.scopedCalls).not.toContain("groupme")
    expect(
      within(group).queryByRole("button", {
        name: "Synthetic cold group on groupme",
      })
    ).toBeNull()
    fireEvent.click(
      within(group).getByRole("button", { name: "Expand GroupMe chats" })
    )
    flush()
    expect(mocks.scopedCalls).toContain("groupme")
    expect(
      within(group).getByRole("button", {
        name: "Synthetic cold group on groupme",
      })
    ).toBeVisible()
  })
  it.each([true, false])(
    "shows opted-in clients as peers immediately after Ditto (flag %s)",
    async (enabled) => {
      mocks.featureFlags = { mcp_auto_routing: enabled }
      mocks.agents = ["codex", "claude-code", "cursor", "unverified"].map(
        (id) => ({
          id,
          kind: "chat",
          name:
            (
              {
                codex: "Codex",
                "claude-code": "Claude Code",
                cursor: "Cursor",
              } as Record<string, string>
            )[id] ?? "Codex lookalike",
          mainThreadId: `${id}-main`,
          kgId: "",
          status: "active",
          pinned: false,
          threadCount: 2,
          lastActivityAt: null,
          connections: [],
          metadata:
            id === "unverified"
              ? { source: "codex" }
              : { mcpHarness: { id, evidence: "initialize" } },
        })
      )
      mocks.rows = () =>
        mocks.agents.flatMap((agent) => [
          session(agent.mainThreadId, {
            agentId: agent.id,
            threadKind: "main",
          }),
          session(`${agent.id}-saved`, {
            title: `${agent.id} task memory`,
            agentId: agent.id,
            threadKind: "mcp_session",
          }),
        ])
      render(() => <V2StudioSidebar />)
      const ditto = screen.getByRole("region", { name: "Ditto" })
      // Client groups work with Ditto collapsed; flag-off keeps the old tree.
      if (!enabled)
        await fireEvent.click(
          within(ditto).getByRole("button", { name: "Expand Ditto chats" })
        )
      flush()
      for (const [id, name] of [
        ["codex", "Codex"],
        ["claude-code", "Claude Code"],
        ["cursor", "Cursor"],
      ]) {
        const group = screen.getByRole("region", {
          name: `${name} threads`,
        })
        expect(ditto.contains(group)).toBe(!enabled)
        expect(group.classList.contains("is-client-root")).toBe(enabled)
        expect(
          screen.getAllByRole("region", { name: `${name} threads` })
        ).toHaveLength(1)
        if (enabled) expect(group.parentElement).toBe(ditto.parentElement)
        expect(
          group.querySelector(
            ".v2-studio-agent-toggle span[aria-hidden='true'] svg"
          ) !== null
        ).toBe(enabled)
        expect(within(group).queryByRole("img")).toBeNull()
        await fireEvent.click(
          within(group).getByRole("button", { name: `Expand ${name} threads` })
        )
        flush()
        await fireEvent.click(
          within(group).getByRole("button", { name: `${id} task memory` })
        )
        flush()
        expect(mocks.openThread).toHaveBeenCalledWith(`${id}-saved`)
      }
      if (enabled) {
        const peers = Array.from(ditto.parentElement!.children)
        expect(
          peers
            .slice(peers.indexOf(ditto) + 1, peers.indexOf(ditto) + 4)
            .map((peer) => peer.getAttribute("aria-label"))
        ).toEqual(
          expect.arrayContaining([
            "Codex threads",
            "Claude Code threads",
            "Cursor threads",
          ])
        )
        await fireEvent.click(
          within(ditto).getByRole("button", { name: "Expand Ditto chats" })
        )
        flush()
      }
      const unverified = within(ditto).getByRole("region", {
        name: "Codex lookalike threads",
      })
      expect(within(unverified).queryByRole("img")).toBeNull()
    }
  )

  it("loads a root client's older threads without expanding Ditto", async () => {
    mocks.featureFlags = { mcp_auto_routing: true }
    mocks.agents = [
      {
        id: "codex",
        kind: "chat",
        name: "Compiler assistant",
        mainThreadId: "codex-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 2,
        lastActivityAt: null,
        connections: [],
        metadata: { mcpHarness: { id: "codex", evidence: "initialize" } },
      },
    ]
    mocks.rows = () => []
    mocks.scopedRows.codex = [
      session("older-codex-save", {
        agentId: "codex",
        threadKind: "mcp_session",
        title: "Older compiler task",
      }),
    ]
    render(() => <V2StudioSidebar />)
    expect(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    ).toHaveAttribute("aria-expanded", "false")
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Compiler assistant threads" })
    )
    flush()
    await fireEvent.click(
      screen.getByRole("button", { name: "Older compiler task" })
    )
    flush()
    expect(mocks.scopedCalls).toContain("codex")
    expect(mocks.openThread).toHaveBeenCalledWith("older-codex-save")
    expect(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    ).toHaveAttribute("aria-expanded", "false")
  })

  it("nests native and MCP threads under their owning agents, including older pages", async () => {
    mocks.agents = [
      {
        id: "research",
        kind: "chat",
        name: "Research",
        mainThreadId: "research-main",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 3,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      },
    ]
    mocks.rows = () => [
      session("main-note", {
        title: "Main note",
        agentId: "main",
        threadKind: "normal",
      }),
      session("main-mcp", {
        title: "Main MCP save",
        agentId: "main",
        threadKind: "mcp_session",
      }),
      session("research-main", {
        title: "Research main",
        agentId: "research",
        threadKind: "main",
      }),
      session("research-new", {
        title: "Research new",
        agentId: "research",
        threadKind: "normal",
      }),
      session("research-mcp-recent", {
        title: "Research MCP recent",
        agentId: "research",
        threadKind: "mcp_session",
      }),
    ]
    mocks.scopedRows.research = [
      session("research-mcp-recent", {
        title: "Research MCP recent",
        agentId: "research",
        threadKind: "mcp_session",
      }),
      session("research-old", {
        title: "Research old",
        agentId: "research",
        threadKind: "normal",
      }),
      session("research-mcp-scoped", {
        title: "Research MCP scoped",
        agentId: "research",
        threadKind: "mcp_session",
      }),
    ]
    render(() => <V2StudioSidebar />)

    const ditto = screen.getByRole("region", { name: "Ditto" })
    await fireEvent.click(
      within(ditto).getByRole("button", { name: "Expand Ditto chats" })
    )
    flush()
    expect(
      screen.getByRole("button", { name: "Ditto actions for Research" })
    ).toBeVisible()

    const mainAgent = within(ditto).getByRole("region", {
      name: "Main Ditto threads",
    })
    const research = within(ditto).getByRole("region", {
      name: "Research threads",
    })
    expect(
      within(mainAgent).getByRole("button", { name: "Main note" })
    ).toBeVisible()
    expect(
      within(mainAgent).getByRole("button", { name: "Main MCP save" })
    ).toBeVisible()
    await fireEvent.click(
      within(mainAgent).getByRole("button", { name: "Main chat" })
    )
    flush()
    expect(mocks.openMainAgent).toHaveBeenCalledOnce()
    expect(
      within(mainAgent).queryByRole("button", { name: "Research new" })
    ).toBeNull()
    expect(
      within(research).getByRole("button", { name: "Expand Research threads" })
    ).toHaveAttribute("aria-expanded", "false")

    await fireEvent.click(
      within(research).getByRole("button", { name: "Expand Research threads" })
    )
    flush()
    expect(
      within(research).getByRole("button", { name: "Main chat" })
    ).toBeVisible()
    expect(
      within(research).getByRole("button", { name: "Research new" })
    ).toBeVisible()
    expect(
      within(research).getByRole("button", { name: "Research old" })
    ).toBeVisible()
    expect(
      within(research).getAllByRole("button", { name: "Research MCP recent" })
    ).toHaveLength(1)
    expect(
      within(research).getByRole("button", { name: "Research MCP scoped" })
    ).toBeVisible()
    await fireEvent.click(
      within(research).getByRole("button", { name: "Research MCP scoped" })
    )
    flush()
    expect(mocks.openThread).toHaveBeenLastCalledWith("research-mcp-scoped")
    expect(mocks.scopedCalls).toContain("research")
    expect(
      within(mainAgent).queryByRole("button", { name: "Research old" })
    ).toBeNull()
  })
  it("opens All chats in the agent-inclusive directory view", async () => {
    render(() => <V2StudioSidebar />)

    await fireEvent.pointerDown(
      screen.getByRole("button", { name: "Chat navigation options" }),
      { pointerType: "mouse", button: 0 }
    )
    flush()
    const allChats = await screen.findByRole("menuitem", { name: "All chats" })
    await fireEvent.pointerDown(allChats, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.pointerUp(allChats, { pointerType: "mouse", button: 0 })
    flush()
    await fireEvent.click(allChats)
    flush()

    expect(mocks.showAllChats).toHaveBeenCalledOnce()
    expect(mocks.openChatDirectory).toHaveBeenCalledOnce()
    expect(
      screen.getByRole("navigation", { name: "Dittos and chats" })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "Main Ditto" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Research agent" })).toBeVisible()
    expect(screen.queryByRole("region", { name: "Slack" })).toBeNull()
  })
  it("keeps all primary destinations plus working create, search and account controls", async () => {
    render(() => <V2StudioSidebar />)
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(
      within(nav)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual(["/", "/code", "/files/recents", "/ai/agents"])
    expect(within(nav).getByRole("button", { name: "More" })).toBeVisible()
    await fireEvent.click(within(nav).getByRole("link", { name: /Library/ }))
    flush()
    expect(mocks.openPrimary).toHaveBeenCalledWith("files")
    // New chat and Search belong to the context panel; the rail keeps only
    // destinations, Settings and the account.
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(nav).not.toContainElement(
      screen.getByRole("button", { name: "New chat" })
    )
    await fireEvent.click(
      within(pane).getByRole("button", { name: "New chat" })
    )
    flush()
    expect(mocks.openNewChat).toHaveBeenCalledOnce()
    const search = within(pane).getByRole("button", { name: "Search" })
    expect(search.closest(".v2-studio-panel-head")).not.toBeNull()
    await fireEvent.click(search)
    flush()
    expect(mocks.search).toHaveBeenCalledOnce()
    expect(nav).toContainElement(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    )
    await fireEvent.pointerDown(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" }),
      { pointerType: "mouse", button: 0 }
    )
    flush()
    {
      // Kobalte selects on pointer up, not on click.
      const item = await screen.findByRole("menuitem", { name: "Account" })
      await fireEvent.pointerDown(item, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.pointerUp(item, { pointerType: "mouse", button: 0 })
      flush()
      await fireEvent.click(item)
      flush()
    }
    expect(mocks.openSettings).toHaveBeenCalledWith("general")
  })
  it("keeps Settings on other surfaces and turns it into Exit settings on Settings", async () => {
    render(() => <V2StudioSidebar />)
    const settings = screen.getByRole("button", { name: "Settings" })
    expect(settings).toHaveAttribute("title", "Settings")
    await fireEvent.click(settings)
    flush()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
    expect(mocks.returnFromSettings).not.toHaveBeenCalled()

    cleanup()
    mocks.surface = "settings"
    render(() => <V2StudioSidebar />)
    const back = screen.getByRole("button", { name: "Exit settings" })
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull()
    await fireEvent.click(back)
    flush()
    expect(mocks.returnFromSettings).toHaveBeenCalledOnce()
    expect(mocks.openSettings).toHaveBeenCalledOnce()
  })
  it.each(["files", "ai", "connections"])(
    "keeps primary navigation available without unrelated chat history on %s",
    (surface) => {
      mocks.surface = surface
      render(() => <V2StudioSidebar />)
      expect(
        screen.getByRole("navigation", { name: "Primary navigation" })
      ).toBeVisible()
      expect(screen.queryByRole("region", { name: "Recent chats" })).toBeNull()
      expect(
        screen.queryByRole("region", { name: "Connected conversations" })
      ).toBeNull()
      expect(screen.queryByRole("region", { name: "Ditto" })).toBeNull()
      expect(screen.queryByRole("region", { name: "Slack" })).toBeNull()
      expect(
        screen.queryByRole("button", { name: "Chat navigation options" })
      ).toBeNull()
      expect(screen.getByRole("link", { name: "Chats" })).toBeVisible()
    }
  )
  it.each([
    ["friends", "Friends"],
    ["memories", "Library"],
    ["chat", "Chats"],
  ])(
    "titles the desktop context panel for %s and shows chats everywhere but the Library",
    (surface, title) => {
      mocks.surface = surface
      render(() => <V2StudioSidebar />)
      const pane = document.getElementById("v2-desktop-context-pane")!
      expect(pane).toHaveAccessibleName(title)
      expect(within(pane).getByRole("heading", { name: title })).toBeVisible()
      const history = within(pane).queryByRole("button", {
        name: "Chat navigation options",
      })
      if (title === "Library") expect(history).toBeNull()
      else expect(history).toBeVisible()
    }
  )
  it("shows the Code panel for Code mode and the Library for the Tasks folder", () => {
    mocks.surface = "agent-tasks"
    codeView.value = "code"
    const { unmount } = render(() => <V2StudioSidebar />)
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Code")
    expect(
      within(pane).getByRole("navigation", { name: "Code tasks" })
    ).toBeVisible()
    expect(
      within(pane).queryByRole("button", { name: "Chat navigation options" })
    ).toBeNull()
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(within(nav).getByRole("link", { name: "Code" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    unmount()

    codeView.value = "tasks"
    render(() => <V2StudioSidebar />)
    expect(
      document.getElementById("v2-desktop-context-pane")
    ).toHaveAccessibleName("Library")
  })
  it("shows the folder directory only for desktop Files surfaces and preserves it while collapsed", () => {
    const [surface, setSurface] = createSignal("files")
    const [collapsed, setCollapsed] = createSignal(false)
    mocks.readSurface = surface
    render(() => <V2StudioSidebar collapsed={collapsed()} />)
    const folders = screen.getByRole("navigation", { name: "File folders" })
    for (const destination of ["files", "memories", "agent-tasks"]) {
      setSurface(destination)
      flush()
      expect(screen.getByRole("navigation", { name: "File folders" })).toBe(
        folders
      )
      expect(
        screen.getByRole("navigation", { name: "Primary navigation" })
      ).toBeVisible()
      expect(screen.getByRole("button", { name: "Settings" })).toBeVisible()
    }
    setCollapsed(true)
    flush()
    expect(folders).toBeInTheDocument()
    expect(
      screen.queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
    setCollapsed(false)
    flush()
    expect(screen.getByRole("navigation", { name: "File folders" })).toBe(
      folders
    )
    for (const destination of [
      "chat",
      "new-chat",
      "ai",
      "settings",
      "connections",
      "friends",
    ]) {
      setSurface(destination)
      flush()
      expect(
        screen.queryByRole("navigation", { name: "File folders" })
      ).toBeNull()
    }
    // The phone drawer is its own layout (desktop and mobile are separate
    // sidebar instances) and never shows the folder directory.
    cleanup()
    setSurface("files")
    flush()
    render(() => <V2StudioSidebar mobile />)
    expect(
      screen.getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()
    expect(
      screen.queryByRole("navigation", { name: "File folders" })
    ).toBeNull()
  })
  it("shows the gated Settings sections in the desktop context panel beside the rail and routes tabs", async () => {
    mocks.surface = "settings"
    const navigate = vi.fn()
    render(() => <V2StudioSidebar onNavigate={navigate} />)
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    const account = within(navigation).getByRole("tab", { name: "Profile" })
    expect(account).toHaveAttribute("id", "studio-settings-tab-general")
    expect(account).toHaveAttribute("aria-selected", "true")
    expect(account).toHaveAttribute("aria-controls", "studio-settings-content")
    expect(account).toHaveAttribute("tabindex", "0")
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(pane).toHaveAccessibleName("Settings")
    expect(pane).toContainElement(navigation)
    const rail = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(rail).toBeVisible()
    expect(rail).not.toContainElement(navigation)
    for (const link of within(rail).getAllByRole("link"))
      expect(link).not.toHaveAttribute("aria-current")
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull()
    expect(screen.queryByRole("region", { name: "Recent chats" })).toBeNull()
    for (const name of ["Notifications", "Dev", "Agents", "Connectors"]) {
      expect(within(navigation).queryByRole("tab", { name })).toBeNull()
    }
    expect(mocks.cachedFeatures).toHaveBeenCalledWith([
      "features",
      "sidebar-user",
    ])
    await fireEvent.click(
      within(navigation).getByRole("tab", { name: "Keyboard" })
    )
    flush()
    expect(mocks.openSettings).toHaveBeenCalledWith("keyboard")
    expect(navigate).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Exit settings" })).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    ).toBeVisible()
  })
  it("updates gated tabs from the feature cache without replacing focused Settings rows", () => {
    mocks.surface = "settings"
    const [version, setVersion] = createSignal(0)
    mocks.featureVersion = version
    render(() => <V2StudioSidebar />)
    const appearance = screen.getByRole("tab", { name: "Appearance" })
    appearance.focus()
    mocks.featureFlags = {
      [FLAG_APPS]: true,
      [FLAG_NOTIFICATIONS]: true,
    }
    mocks.devVisible = true
    setVersion(1)
    flush()
    expect(screen.getByRole("tab", { name: "Notifications" })).toBeVisible()
    expect(screen.getByRole("tab", { name: "Dev" })).toBeVisible()
    expect(screen.getByRole("tab", { name: "Appearance" })).toBe(appearance)
    expect(appearance).toHaveFocus()
  })
  it("retains the mounted primary navigation, history and account when entering and leaving Settings", async () => {
    const [surface, setSurface] = createSignal("chat")
    mocks.readSurface = surface
    render(() => <V2StudioSidebar />)
    const primary = screen.getByRole("navigation", {
      name: "Primary navigation",
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    )
    flush()
    const expandedGroup = screen.getByRole("button", {
      name: "Collapse Ditto chats",
    })
    const recent = screen.getByRole("button", { name: "recent" })
    const profile = screen.getByRole("button", {
      name: "Account menu for Rowan Ellis",
    })
    const context = recent.closest(".v2-studio-sidebar-scroll") as HTMLElement
    context.scrollTop = 120
    setSurface("settings")
    flush()
    // The rail stays put; only the context panel switches to Settings.
    expect(primary).toBeVisible()
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBe(
      primary
    )
    expect(recent).not.toBeVisible()
    expect(
      screen.getByRole("button", { name: "Account menu for Rowan Ellis" })
    ).toBe(profile)
    setSurface("chat")
    flush()
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBe(
      primary
    )
    expect(screen.getByRole("button", { name: "recent" })).toBe(recent)
    expect(context.scrollTop).toBe(120)
    expect(screen.getByRole("button", { name: "Collapse Ditto chats" })).toBe(
      expandedGroup
    )
    expect(expandedGroup).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
  })
  it("keeps Settings tabs keyboard navigable in the desktop panel", async () => {
    mocks.surface = "settings"
    const [tab, setTab] = createSignal<SettingsSurfaceTab>("general")
    mocks.readTab = tab
    mocks.openSettings.mockImplementation(setTab)
    render(() => <V2StudioSidebar />)
    const navigation = screen.getByRole("tablist", {
      name: "Settings sections",
    })
    expect(navigation).toHaveAttribute("aria-orientation", "vertical")
    const tabs = within(navigation).getAllByRole("tab")
    for (const tab of tabs) expect(tab).toHaveAccessibleName(tab.textContent!)
    await fireEvent.keyDown(tabs[0], { key: "End" })
    flush()
    await waitFor(() => expect(tabs.at(-1)).toHaveFocus())
    expect(tabs.at(-1)).toHaveAttribute("aria-selected", "true")
    await fireEvent.keyDown(tabs.at(-1)!, { key: "ArrowDown" })
    flush()
    await waitFor(() => expect(tabs[0]).toHaveFocus())
    expect(tabs[0]).toHaveAttribute("aria-selected", "true")
  })
  it("folds only the context panel when collapsed, leaving the rail and its names", () => {
    mocks.surface = "settings"
    const [collapsed, setCollapsed] = createSignal(true)
    render(() => <V2StudioSidebar collapsed={collapsed()} />)
    const pane = document.getElementById("v2-desktop-context-pane")!
    expect(pane).not.toBeVisible()
    const isInert = (element: HTMLElement) =>
      element.hasAttribute("inert") || element.inert === true
    expect(isInert(pane)).toBe(true)
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    const rail = screen.getByRole("navigation", { name: "Primary navigation" })
    expect(rail).toBeVisible()
    expect(
      within(rail).getByRole("button", { name: "Exit settings" })
    ).toBeVisible()
    expect(
      within(rail).getByRole("button", {
        name: "Account menu for Rowan Ellis",
      })
    ).toBeVisible()
    // The desktop toggle belongs to the shell's top bar, never the sidebar.
    expect(
      screen.queryByRole("button", { name: /(Expand|Collapse) sidebar/ })
    ).toBeNull()
    setCollapsed(false)
    flush()
    expect(pane).toBeVisible()
    expect(isInert(pane)).toBe(false)
    expect(
      screen.getByRole("tablist", { name: "Settings sections" })
    ).toBeVisible()
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBe(
      rail
    )
  })
  it("leaves the mobile app menu unchanged while Settings is open", () => {
    mocks.surface = "settings"
    render(() => <V2StudioSidebar mobile />)
    expect(
      screen.getByRole("navigation", { name: "Primary navigation" })
    ).toBeVisible()
    expect(screen.getByRole("button", { name: "New chat" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Exit settings" })).toBeVisible()
    expect(
      screen.queryByRole("tablist", { name: "Settings sections" })
    ).toBeNull()
    expect(mocks.cachedFeatures).not.toHaveBeenCalled()
  })
  it("retains row nodes and focused actions when a background refresh replaces session objects", async () => {
    const [rows, setRows] = createSignal(mocks.rows())
    mocks.rows = rows
    render(() => <V2StudioSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    )
    flush()
    const row = screen.getByRole("button", { name: "recent" })
    row.focus()
    setRows(
      rows().map((value) => ({ ...value, updatedAt: "2026-09-21T12:01:00Z" }))
    )
    flush()
    expect(screen.getByRole("button", { name: "recent" })).toBe(row)
    expect(row).toHaveFocus()
  })
  it("shows pending titles and resolves them without replacing the focused row", async () => {
    const [rows, setRows] = createSignal([
      session("naming", { title: "New Thread" }),
    ])
    mocks.rows = rows
    markThreadTitlePending("naming", "Help plan the launch")
    flush()
    render(() => <V2StudioSidebar />)
    await fireEvent.click(
      screen.getByRole("button", { name: "Expand Ditto chats" })
    )
    flush()
    const row = screen.getByRole("button", { name: "New Thread" })
    row.focus()
    expect(within(row).getByLabelText("Naming this chat…")).toHaveAttribute(
      "aria-busy",
      "true"
    )
    expect(within(row).queryByText("New Thread")).toBeNull()
    setRows([session("naming", { title: "Launch plan" })])
    flush()
    expect(screen.getByRole("button", { name: "Launch plan" })).toBe(row)
    expect(within(row).getByText("Launch plan")).toBeVisible()
    expect(within(row).queryByLabelText("Naming this chat…")).toBeNull()
    expect(row).toHaveFocus()
  })
  it("shows failed fetching distinctly from an empty collection and retries through the real hook", async () => {
    mocks.rows = () => []
    mocks.error = true
    render(() => <V2StudioSidebar />)
    expect(screen.getByText("Couldn’t load chats.")).toHaveAttribute(
      "role",
      "status"
    )
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    flush()
    expect(mocks.refetchThreads).toHaveBeenCalledOnce()
  })
  it("keeps temporary history, starting a new draft, reopening and deleting connected to the real local store", async () => {
    mocks.surface = "temporary"
    const chat = createTemporaryChat()
    setActiveTemporaryChatID(null)
    flush()
    render(() => <V2StudioSidebar mobile />)
    const history = screen.getByRole("region", { name: "Temporary chats" })
    await fireEvent.click(
      within(history).getByRole("button", { name: /Temporary chat.*left/ })
    )
    flush()
    expect(activeTemporaryChatID()).toBe(chat.id)
    expect(mocks.openTemporaryChats).toHaveBeenCalled()
    await fireEvent.click(
      screen.getByRole("button", { name: "New temporary chat" })
    )
    flush()
    expect(activeTemporaryChatID()).toBeNull()
    expect(mocks.openTemporaryChats).toHaveBeenLastCalledWith({ focus: true })
    await fireEvent.click(
      within(history).getByRole("button", { name: /Delete temporary chat/ })
    )
    flush()
    expect(temporaryChats()).toHaveLength(0)
    await fireEvent.click(screen.getByRole("button", { name: "Back to chats" }))
    flush()
    expect(mocks.openChatDirectory).toHaveBeenCalledOnce()
  })
  it("keeps all primary destinations named when the sidebar collapses", () => {
    render(() => <V2StudioSidebar collapsed />)
    const nav = screen.getByRole("navigation", { name: "Primary navigation" })
    for (const label of ["Chats", "Code", "Library", "Customize"]) {
      expect(within(nav).getByRole("link", { name: label })).toHaveAttribute(
        "aria-label",
        label
      )
    }
    // More is an icon in the rail, so it carries its name as a tooltip too.
    expect(within(nav).getByRole("button", { name: "More" })).toHaveAttribute(
      "title",
      "More"
    )
  })
})

it("keeps live directory rows out of the same client history list", async () => {
  mocks.featureFlags = { mcp_auto_routing: true }
  mocks.liveRemoteIds = ["native-live"]
  mocks.agents = [
    {
      id: "claude-agent",
      kind: "chat",
      name: "Claude Code",
      mainThreadId: "claude-main",
      kgId: "",
      status: "active",
      pinned: false,
      threadCount: 2,
      lastActivityAt: null,
      connections: [],
      metadata: { mcpHarness: { id: "claude-code", evidence: "initialize" } },
    },
  ]
  mocks.rows = () => [
    session("claude-main", { agentId: "claude-agent", threadKind: "main" }),
    session("native-live", {
      agentId: "claude-agent",
      threadKind: "mcp_session",
      title: "Duplicate native task",
    }),
  ]
  render(() => <V2StudioSidebar />)
  await fireEvent.click(
    screen.getByRole("button", { name: "Expand Claude Code threads" })
  )
  await waitFor(() =>
    expect(
      screen.queryByRole("button", { name: "Duplicate native task" })
    ).toBeNull()
  )
  expect(screen.getByRole("button", { name: "Main chat" })).toBeTruthy()
})
